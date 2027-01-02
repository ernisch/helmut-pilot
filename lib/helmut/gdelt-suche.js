"use strict";
// Pressesuche über die offene GDELT Article List (GAL). Sie sagt nur, WER WORÜBER berichtet.
// GDELT erlaubt kommerzielle Nutzung mit Nennung und Link: https://www.gdeltproject.org/about.html
// Rechte an den Artikeln bleiben bei den Verlagen: Vorspann, Autor und Bild werden nie übernommen.
// Messung und Grenzen: docs/betrieb/gdelt-testlauf-20261230.md

const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), zlib = require("node:zlib");

const { ausdruecklichGesperrt } = require("./quellenrechte");
const HOST = "data.gdeltproject.org";
const BASIS = `https://${HOST}/gdeltv3/gal/`;
const NENNUNG = Object.freeze({ name: "The GDELT Project", url: "https://www.gdeltproject.org/" });
const VIERTEL_MS = 15 * 60000;
const FENSTER_STUNDEN = 72;
// Dateien erscheinen in den ersten Minuten nach der Viertelstunde und brauchen einige Minuten bis zur Ablage.
const MINUTEN_JE_VIERTEL = 4, REIFE_MS = 10 * 60000;
const PARALLEL = 8, VERSUCHE = 3, ZEITLIMIT_MS = 30000;
const MAX_GZIP = 20 * 1024 * 1024, MAX_ROH = 120 * 1024 * 1024;
// Ein Abruf gilt nur, wenn fast alle Viertelstunden lesbar sind. Sonst sähe eine Störung wie Nachrichtenruhe aus.
const MIN_ABDECKUNG = 0.9, MIN_JE_STUNDE = 100;
// Fällt der Dienst aus, enden die Abrufe früh und ruhen. Sonst hielte eine Störung alle anderen Quellen auf.
const JUENGSTE = 4, LADEFRIST_MS = 3 * 60000, PAUSE_MS = 10 * 60000;

// ── Suchadresse: nur interne Kennung einer Suche, wird nie abgerufen ────────────
function suchadresse(query) { return `${BASIS}?q=${encodeURIComponent(String(query || "").trim())}`; }
function leseSuchadresse(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.host !== HOST || u.pathname !== "/gdeltv3/gal/" || u.username || u.password || u.hash) return "";
    return [...u.searchParams.keys()].join() === "q" ? u.searchParams.get("q").trim() : "";
  } catch { return ""; }
}
// Eine GDELT-Quelle trägt ausschließlich Suchadressen. Gemischte Quellen sind ungültig.
const wegeVon = quelle => [quelle?.url, quelle?.rssUrl, ...(Array.isArray(quelle?.rssUrls) ? quelle.rssUrls : [])].filter(Boolean);
const istGdeltQuelle = quelle => { const w = wegeVon(quelle); return w.length > 0 && w.every(url => leseSuchadresse(url)); };
const beruehrtGdelt = quelle => wegeVon(quelle).some(url => { try { return new URL(url).host === HOST; } catch { return false; } });

// ── Suchsprache: Wörter, *endung, "genaue Wendung", OR, Klammern, site:, when:Nd ─
function falte(text) {
  return String(text).toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

function zerlege(query) {
  const teile = [];
  const muster = /\s*(?:(\()|(\))|"([^"]*)"|([^\s()"]+))/gy;
  const text = String(query || "").trim();
  while (muster.lastIndex < text.length) {
    const m = muster.exec(text);
    if (!m) throw new Error("gdelt-suche-unlesbar");
    if (m[1]) teile.push({ art: "(" });
    else if (m[2]) teile.push({ art: ")" });
    else if (m[3] !== undefined) teile.push({ art: "wort", wert: falte(m[3]), genau: true });
    else if (m[4] === "OR" || m[4] === "|") teile.push({ art: "oder" });
    else if (m[4] === "AND") continue;
    else if (/^site:/i.test(m[4])) teile.push({ art: "site", wert: m[4].slice(5).toLowerCase().replace(/^www\./, "").replace(/\/.*$/, "") });
    else if (/^when:\d+[dhm]$/i.test(m[4])) teile.push({ art: "zeit", wert: m[4].slice(5).toLowerCase() });
    else if (/^-|^[a-z]+:/i.test(m[4])) throw new Error("gdelt-suche-unbekannter-operator");
    else teile.push({ art: "wort", wert: falte(m[4]), genau: false, endung: m[4].startsWith("*") });
    if (["wort", "site"].includes(teile.at(-1)?.art) && !teile.at(-1).wert) throw new Error("gdelt-suche-leerer-begriff");
  }
  return teile;
}

// OR bindet wie bei der bisherigen Suche nur die direkten Nachbarn: a OR b c = (a OR b) UND c.
function baueSuche(query) {
  const teile = zerlege(query);
  let i = 0, stunden = null;
  const faktor = () => {
    const t = teile[i++];
    if (!t || t.art === ")" || t.art === "oder") throw new Error("gdelt-suche-unlesbar");
    if (t.art !== "(") return t;
    const innen = folge();
    if (teile[i++]?.art !== ")") throw new Error("gdelt-suche-klammer-offen");
    return innen;
  };
  const folge = () => {
    const alle = [];
    while (i < teile.length && teile[i].art !== ")") {
      if (teile[i].art === "zeit") {
        const [, n, einheit] = /^(\d+)([dhm])$/.exec(teile[i++].wert);
        stunden = Number(n) * { h: 1, d: 24, m: 720 }[einheit];
        continue;
      }
      const wahl = [faktor()];
      while (teile[i]?.art === "oder") { i++; wahl.push(faktor()); }
      alle.push(wahl.length > 1 ? { art: "eines", teile: wahl } : wahl[0]);
    }
    if (!alle.length) throw new Error("gdelt-suche-leer");
    return alle.length > 1 ? { art: "alle", teile: alle } : alle[0];
  };
  const baum = folge();
  if (i < teile.length) throw new Error("gdelt-suche-klammer-zu-viel");
  return { baum, stunden };
}

function trifft(knoten, artikel) {
  if (knoten.art === "alle") return knoten.teile.every(t => trifft(t, artikel));
  if (knoten.art === "eines") return knoten.teile.some(t => trifft(t, artikel));
  if (knoten.art === "site") return artikel.host === knoten.wert || artikel.host.endsWith("." + knoten.wert);
  // Kurze Begriffe wie „SPD“ und genaue Wendungen gelten nur als ganzes Wort, sonst zählt der Wortanfang („Rente“ in „Rentenalter“).
  const { wert, genau, endung } = knoten, text = artikel.suchtext;
  if (endung) return text.includes(`${wert} `); // „*rente“ findet „Altersrente“, aber nicht „Konkurrenten“.
  return text.includes(genau || wert.length < 4 ? ` ${wert} ` : ` ${wert}`) || (genau && text.includes(` ${wert}s `));
}

// ── Artikel ────────────────────────────────────────────────────────────────────
function artikelHost(url) {
  try {
    const u = new URL(url);
    return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password ? u.hostname.toLowerCase().replace(/^(?:www|m|amp)\./, "") : "";
  } catch { return ""; }
}

function leseDatei(text, viertelMs) {
  const artikel = [], zeilen = text.split("\n");
  // Ein geändertes Dateiformat ist eine Störung, keine Nachrichtenruhe.
  const lesbar = zeile => { try { const a = JSON.parse(zeile); return ["lang", "title", "url"].every(k => typeof a[k] === "string"); } catch { return false; } };
  if (text.trim() && !zeilen.some(lesbar)) throw new Error("gdelt-format-unbekannt");
  for (const zeile of zeilen) {
    if (!zeile.includes('"de"')) continue;
    let a;
    try { a = JSON.parse(zeile); } catch { continue; }
    const titel = typeof a.title === "string" ? a.title.replace(/\s+/g, " ").trim() : "";
    const host = artikelHost(a.url);
    // Österreichische und Schweizer Medien gehören nicht zur deutschen Presselage.
    if (a.lang !== "de" || !titel || titel.length > 300 || !host || /\.(?:at|ch|li)$/.test(host)) continue;
    // Ausgeschlossene Anbieter kommen gar nicht erst in die Ablage.
    if (ausdruecklichGesperrt(a.url)) continue;
    artikel.push({ titel, url: String(a.url).replace(/^(https?:\/\/[^/:]+):(?:443|80)(?=\/|$)/, "$1"), host, zeit: viertelMs });
  }
  return artikel;
}

function dateiliste(jetztMs, stunden) {
  const ende = Math.floor((jetztMs - REIFE_MS) / VIERTEL_MS) * VIERTEL_MS, liste = [];
  for (let v = ende; v > ende - stunden * 3600000; v -= VIERTEL_MS) liste.push(v);
  return liste;
}
const dateiname = ms => new Date(ms).toISOString().slice(0, 19).replace(/[-:T]/g, "") + ".gal.json.gz";

// ── Laden mit Zwischenspeicher je Container ────────────────────────────────────
async function holeDatei(name, { fetchImpl = fetch, warte = ms => new Promise(f => setTimeout(f, ms)), signal } = {}) {
  for (let v = 1; ; v++) {
    try {
      const zeitlimit = AbortSignal.timeout(ZEITLIMIT_MS);
      const r = await fetchImpl(BASIS + name, { redirect: "error", signal: signal ? AbortSignal.any([signal, zeitlimit]) : zeitlimit });
      if (r.status === 404) return null; // Nicht jede Minute hat eine Datei.
      if (!r.ok) throw new Error("HTTP " + r.status);
      if (Number(r.headers?.get?.("content-length")) > MAX_GZIP) throw new Error("gdelt-datei-zu-gross");
      const roh = Buffer.from(await r.arrayBuffer());
      if (roh.length > MAX_GZIP) throw new Error("gdelt-datei-zu-gross");
      return zlib.gunzipSync(roh, { maxOutputLength: MAX_ROH }).toString("utf8");
    } catch (error) {
      if (signal?.aborted || v === VERSUCHE) throw error;
      await warte(1000 * v);
    }
  }
}

function erstelleBestand({ ordner = path.join(os.tmpdir(), "helmut-gdelt"), now = Date.now, stunden = FENSTER_STUNDEN, minJeStunde = MIN_JE_STUNDE, ladefristMs = LADEFRIST_MS, ...holen } = {}) {
  const viertel = new Map(); // Viertelstunde -> Artikel, [] = Datei ohne deutsche Artikel
  let laeuft = null, pause = null;
  const datei = v => path.join(ordner, `${v}.json`);
  const ausAblage = v => {
    try {
      const w = JSON.parse(fs.readFileSync(datei(v), "utf8"));
      return Array.isArray(w) ? w.map(([titel, url]) => ({ titel, url, host: artikelHost(url), zeit: v })) : null;
    } catch { return null; }
  };
  const inAblage = (v, artikel) => {
    try {
      fs.mkdirSync(ordner, { recursive: true, mode: 0o700 });
      const teil = `${datei(v)}.${process.pid}.teil`;
      fs.writeFileSync(teil, JSON.stringify(artikel.map(a => [a.titel, a.url])), { mode: 0o600 });
      fs.renameSync(teil, datei(v));
    } catch { /* Ohne Ablage gilt nur der Speicher dieses Prozesses. */ }
  };
  const raeumeAuf = aelteste => {
    for (const v of viertel.keys()) if (v < aelteste) viertel.delete(v);
    try { for (const n of fs.readdirSync(ordner)) if (/^\d+\.json/.test(n) && Number.parseInt(n, 10) < aelteste) fs.unlinkSync(path.join(ordner, n)); } catch { /* noch keine Ablage */ }
  };
  async function ladeViertel(v, signal) {
    const vorhanden = ausAblage(v);
    if (vorhanden) return viertel.set(v, vorhanden);
    const texte = await Promise.all(Array.from({ length: MINUTEN_JE_VIERTEL }, (_, m) => holeDatei(dateiname(v + m * 60000), { ...holen, signal })));
    if (texte.every(t => t === null)) return; // Fehlt noch oder fehlt ganz: zählt als Lücke.
    const artikel = texte.filter(Boolean).flatMap(t => leseDatei(t, v)).map(a => ({ ...a }));
    viertel.set(v, artikel);
    inAblage(v, artikel);
  }
  async function aktualisiere() {
    const soll = dateiliste(now(), stunden), juengste = soll.slice(0, JUENGSTE);
    const frist = AbortSignal.timeout(ladefristMs), erlaubteLuecken = soll.length - Math.ceil(soll.length * MIN_ABDECKUNG);
    let fehler = 0, luecken = 0;
    const lade = async liste => {
      const offen = liste.filter(v => !viertel.has(v));
      let naechste = 0;
      // Sind mehr Teile ausgefallen als erlaubt, wird der Bestand in diesem Durchgang nicht mehr brauchbar.
      await Promise.all(Array.from({ length: Math.min(PARALLEL, offen.length) }, async () => {
        while (naechste < offen.length && luecken <= erlaubteLuecken && !frist.aborted) {
          const v = offen[naechste++];
          try { await ladeViertel(v, frist); } catch { if (!frist.aborted) fehler++; }
          if (!viertel.has(v)) luecken++;
        }
      }));
    };
    // Ohne einen der jüngsten Teile ist der Bestand unbrauchbar, dann wird der Rest gar nicht erst angefragt.
    await lade(juengste);
    if (juengste.some(v => viertel.has(v))) { luecken = 0; await lade(soll); }
    raeumeAuf(soll.at(-1));
    return { soll: soll.length, da: soll.filter(v => viertel.has(v)).length, fehler, neueste: soll[0], juengste };
  }
  async function pruefe() {
    const { juengste, ...stand } = await aktualisiere();
    // Der jüngste Teil trägt die Lage. Fehlt er ganz, ist ein leeres Ergebnis keine Nachrichtenruhe.
    if (!stand.fehler && !juengste.some(v => viertel.has(v))) throw new Error("gdelt-bestand-veraltet");
    if (stand.da < Math.ceil(stand.soll * MIN_ABDECKUNG)) throw new Error("gdelt-bestand-unvollstaendig");
    if (!juengste.some(v => viertel.has(v))) throw new Error("gdelt-bestand-veraltet");
    const artikel = [...viertel.values()].flat(), neu = [...viertel].filter(([v]) => v > stand.neueste - 2 * 3600000).flatMap(([, a]) => a);
    // Gemessen sind rund 800 deutsche Überschriften je Stunde. Viel weniger heißt: Der Dienst liefert nicht mehr, was wir lesen.
    if (artikel.length < stunden * minJeStunde || !neu.length) throw new Error("gdelt-bestand-unplausibel");
    return { ...stand, artikel };
  }
  return {
    // Gleichzeitige Suchen teilen sich einen Ladevorgang. Bereits Geladenes bleibt auch nach einem Abbruch erhalten.
    async lies() {
      if (pause && now() < pause.bis) throw pause.fehler;
      pause = null;
      laeuft ||= pruefe().catch(fehler => { pause = { bis: now() + PAUSE_MS, fehler }; throw fehler; }).finally(() => { laeuft = null; });
      return laeuft;
    }
  };
}

let gemeinsamerBestand = null;
const bestand = () => gemeinsamerBestand ||= erstelleBestand();

// Vertreter einer Agenturmeldung, die in vielen Medien steht: möglichst ein bundesweites Haus ohne reine Regionalausgabe.
const BUNDESWEIT = ["zeit.de", "faz.net", "sueddeutsche.de", "spiegel.de", "welt.de", "handelsblatt.com",
  "taz.de", "n-tv.de", "wiwo.de", "zdfheute.de", "t-online.de", "stern.de"];
const rang = host => { const i = BUNDESWEIT.indexOf(host); return i < 0 ? BUNDESWEIT.length : i; };

// „Grüne“ ist auch ein Alltagswort: „Grüne Woche“, „Wohnen im Grünen“, „Grüne Happen fürs Brot“. Für die Parteisuche fallen diese
// Stellen weg. Am Satzanfang vor einem Hauptwort zählt „Grüne“ nur mit einem politischen Wort. Die Partei schreibt sich groß.
const GRUENER_BEGRIFF = /^\s+(?:Woche|Minna|Lunge|Tonne|Welle|Wiese|Karte|Insel|Hölle|Soße|Hauptstadt)/u;
const AMT = "Jugend|Abgeordnete|\\p{L}*(?:[Mm]inister|[Pp]olitiker|[Ss]precher|[Ss]enator|[Ff]raktion|[Pp]artei|[Vv]orsitz|[Cc]hef|[Vv]orst(?:and|änd|aend)|[Kk]andidat|[Bb]ürgermeister|[Bb]uergermeister)|(?:Co-|Ko-)|Spitze|Basis|Kritik|Forderung|Landes|Bundes|Stadtr|Opposition|Parteitag";
const POLITISCH = new RegExp(`^\\s+(?:${AMT})`, "u");
// „im Grünen-Vorstand“ nennt die Partei, „im Grünen“ die Natur.
const PARTEIVERBUND = /^-\p{Lu}/u;
function ohneAlltagsgruen(titel) {
  return String(titel).replace(/(?<!\p{L})(?:gr(?:ü|ue)nen?|GR(?:Ü|UE)NEN?|Gr(?:ü|ue)nen?)(?!\p{L})/gu, (wort, stelle, text) => {
    const davor = text.slice(0, stelle), danach = text.slice(stelle + wort.length);
    return wort[0] === "g" || (/(?<!\p{L})(?:im|ins)\s$/iu.test(davor) && !PARTEIVERBUND.test(danach)) || GRUENER_BEGRIFF.test(danach)
      || (/(?:^|[:.!?–|„"»])\s*$/u.test(davor) && /^\s+\p{Lu}/u.test(danach) && !POLITISCH.test(danach)) ? " " : wort;
  });
}

// Gleiche Überschrift in mehreren Medien ist eine Meldung. Worüber viele berichten, steht vorn.
function suche(query, artikel, { jetztMs = Date.now(), max = 12 } = {}) {
  const { baum, stunden } = baueSuche(query);
  const parteiGruene = /"Grünen?"/u.test(query);
  const seit = stunden ? jetztMs - stunden * 3600000 : 0, meldungen = new Map();
  for (const a of artikel) {
    if (a.zeit < seit || a.zeit > jetztMs) continue;
    a.suchtext ||= ` ${falte(a.titel)} `;
    if (!trifft(baum, a) || (parteiGruene && !trifft(baum, { ...a, suchtext: ` ${falte(ohneAlltagsgruen(a.titel))} ` })) || ausdruecklichGesperrt(a.url)) continue;
    const m = meldungen.get(a.suchtext);
    if (!m) meldungen.set(a.suchtext, { ...a, medien: [a.host] });
    else {
      if (!m.medien.includes(a.host)) m.medien.push(a.host);
      if (rang(a.host) < rang(m.host)) Object.assign(m, { titel: a.titel, url: a.url, host: a.host });
      m.zeit = Math.min(m.zeit, a.zeit); // Erste Fundzeit, damit ein Nachdruck eine alte Meldung nicht neu macht.
    }
  }
  return [...meldungen.values()]
    .sort((x, y) => y.medien.length - x.medien.length || y.zeit - x.zeit || (x.url < y.url ? -1 : 1)).slice(0, max);
}

// Von einer fremden Presse-Überschrift bleibt höchstens ein sehr kurzer Auszug, gekürzt an der Wortgrenze.
const UEBERSCHRIFT_MAX = 160;
function kurzeUeberschrift(titel) {
  const text = String(titel || "").trim();
  if (text.length <= UEBERSCHRIFT_MAX) return text;
  const teil = text.slice(0, UEBERSCHRIFT_MAX - 1), grenze = /\s/.test(text[UEBERSCHRIFT_MAX - 1]) ? teil.length : teil.search(/\s\S*$/);
  // Ohne Leerzeichen wird hart gekürzt, aber nie mitten in einem Zeichenpaar.
  return (grenze > 0 ? teil.slice(0, grenze) : teil.replace(/[\uD800-\uDBFF]$/, "")).replace(/[\s,;:–-]+$/, "") + "…";
}

// Einträge in der Form des Feedlesers. Kein Vorspann, `content` bleibt leer.
async function rufeAb(quelle, { bestand: b = bestand(), now = Date.now, max, signal } = {}) {
  const adressen = [...new Set([quelle.rssUrl, ...(quelle.rssUrls || [])].filter(Boolean))];
  if (!istGdeltQuelle(quelle) || adressen.length > 1) throw new Error("gdelt-quelle-ungueltig");
  const query = leseSuchadresse(adressen[0] || quelle.url);
  baueSuche(query); // Eine unlesbare Suche scheitert vor dem Laden.
  // Der gemeinsame Ladevorgang läuft weiter, nur dieser Auftrag wartet nicht länger als erlaubt.
  const abbruch = signal && new Promise((_, nein) => signal.aborted ? nein(signal.reason) : signal.addEventListener("abort", () => nein(signal.reason), { once: true }));
  const { artikel } = await (abbruch ? Promise.race([b.lies(), abbruch]) : b.lies());
  return suche(query, artikel, { jetztMs: now(), max: max || quelle.maxItems || 12 }).map(a => ({
    title: a.titel, url: a.url, publishedAt: new Date(a.zeit).toISOString(), content: "",
    medien: a.medien, publisherName: a.host, publisherUrl: `https://${a.host}`
  }));
}

module.exports = { UEBERSCHRIFT_MAX, kurzeUeberschrift, HOST, BASIS, NENNUNG, FENSTER_STUNDEN, suchadresse, leseSuchadresse, istGdeltQuelle, beruehrtGdelt, baueSuche, suche, leseDatei, dateiliste, dateiname, erstelleBestand, rufeAb };
