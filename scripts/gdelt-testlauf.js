"use strict";
// Testlauf: Findet die offene GDELT Article List dieselben Themen wie eine Vergleichsmenge?
// Läuft nur lokal, schreibt nichts in Production und ist an keinen Betriebsweg angeschlossen.
//   env -i PATH="$PATH" node scripts/gdelt-testlauf.js laden --stunden 78 --ablage <ordner>
//   node scripts/lokal.js -- node scripts/gdelt-testlauf.js vergleich --referenz <datei.tsv> --ablage <ordner>
// Der Abruf läuft getrennt vom lokalen Netzschutz und nur ohne Zugangskennungen, alles andere über scripts/lokal.js.
// GDELT erlaubt kommerzielle Nutzung mit Nennung und Link: https://www.gdeltproject.org/about.html
// Die Rechte an den Texten bleiben bei den Verlagen: Vorspann, Autor und Bild werden deshalb nie gespeichert.

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const BASIS = "https://data.gdeltproject.org/gdeltv3/gal/";
// GDELT legt die Dateien in den ersten Minuten nach jeder Viertelstunde ab.
const MINUTEN_JE_VIERTEL = 4;
const PARALLEL = 4;
const FENSTER_MS = 36 * 3600000;
const VERSUCHE = 3;
const FUELLWOERTER = new Set(("der die das den dem des ein eine einen einem einer und oder aber auch als am an auf aus bei bis dass durch fuer gegen hat haben ich ihr im in ist "
  + "kann kein keine mehr mit nach neue neuen neuer nicht noch nur ob ohne schon sein seine sich sie sind so soll sollen ueber um unter vom von vor war warum was wegen weiter "
  + "wenn wer werden wie will wird wollen zu zum zur es er wir man jetzt heute news live ticker video").split(" "));

const zeitstempel = d => d.toISOString().slice(0, 19).replace(/[-:T]/g, "");

function dateinamen(bisMs, stunden) {
  const viertel = 15 * 60000, ende = Math.floor(bisMs / viertel) * viertel, liste = [];
  for (let v = ende - stunden * 3600000; v < ende; v += viertel) {
    for (let m = 0; m < MINUTEN_JE_VIERTEL; m++) liste.push({ viertel: v, name: zeitstempel(new Date(v + m * 60000)) + ".gal.json.gz" });
  }
  return liste;
}

// Nur Titel, Adresse, Medium und Zeit. Alles andere gehört dem Verlag.
function leseArtikel(text, geladenMs) {
  const artikel = [];
  let unlesbar = 0;
  for (const zeile of text.split("\n")) {
    if (!zeile.trim()) continue;
    try {
      const a = JSON.parse(zeile);
      if (a.lang !== "de" || !a.title || !/^https?:\/\//.test(a.url)) continue;
      artikel.push({ titel: String(a.title).replace(/\s+/g, " ").trim(), url: a.url, zeit: geladenMs });
    } catch { unlesbar++; }
  }
  return { artikel, unlesbar };
}

function adresse(url) {
  const m = /^(?:https?:\/\/)?([^/?#]+)([^?#]*)/i.exec(String(url || ""));
  if (!m) return { host: "", schluessel: "" };
  const host = m[1].toLowerCase().replace(/:\d+$/, "").replace(/^(?:www|m|amp)\./, "");
  const pfad = m[2].replace(/\/(?:amp|index\.html?)?$/i, "").replace(/\/+$/, "");
  return { host, schluessel: pfad ? host + pfad : "" };
}

const falte = text => String(text).toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
// Google hängt den Mediennamen an den Titel.
const ohneMedium = titel => String(titel).replace(/\s+[-–|]\s+[^-–|]{2,40}$/, "");
function woerter(titel) {
  return [...new Set(falte(titel).split(/[^a-z0-9]+/).filter(w => w.length > 2 && !FUELLWOERTER.has(w)).map(w => w.slice(0, 8)))];
}

function baueIndex(artikel) {
  const eindeutig = new Map();
  for (const a of artikel) {
    const { host, schluessel } = adresse(a.url);
    if (!schluessel || eindeutig.has(schluessel)) continue;
    eindeutig.set(schluessel, { ...a, host, woerter: woerter(ohneMedium(a.titel)) });
  }
  const nachWort = new Map();
  for (const a of eindeutig.values()) for (const w of a.woerter) nachWort.has(w) ? nachWort.get(w).push(a) : nachWort.set(w, [a]);
  const anzahl = Math.max(eindeutig.size, 1);
  return { eindeutig, nachWort, gewicht: w => Math.log(1 + anzahl / (nachWort.get(w)?.length || 0.5)) };
}

// Gemeinsames Gewicht beider Titel, seltene Wörter zählen mehr. „wert“ misst am gesuchten Titel, „kurz“ am kürzeren der beiden.
function aehnlichkeit(gesucht, b, gewicht) {
  const gemeinsam = gesucht.filter(w => b.includes(w)), summe = l => l.reduce((s, w) => s + gewicht(w), 0);
  const a = summe(gesucht), teil = summe(gemeinsam);
  return { wert: a ? teil / a : 0, kurz: teil ? teil / Math.min(a, summe(b)) : 0, gemeinsam };
}

function vergleiche(referenz, index) {
  const { eindeutig, nachWort, gewicht } = index;
  const ziel = adresse(referenz.ziel), w = woerter(ohneMedium(referenz.titel));
  const gleiche = ziel.schluessel && [...(ziel.schluessel.length < 60 ? [eindeutig.get(ziel.schluessel)] : eindeutig.values())]
    .find(a => a && adresse(a.url).schluessel.startsWith(ziel.schluessel));
  if (gleiche) return { stufe: "artikel", treffer: gleiche, wert: 1 };
  const kandidaten = new Set(w.flatMap(x => nachWort.get(x) || []));
  let bester = null;
  for (const a of kandidaten) {
    if (Math.abs(a.zeit - referenz.zeit) > FENSTER_MS) continue;
    const { wert, kurz, gemeinsam } = aehnlichkeit(w, a.woerter, gewicht);
    if (gemeinsam.length < 2 || (bester && wert <= bester.wert)) continue;
    bester = { treffer: a, wert, kurz, gemeinsam };
  }
  if (!bester) return { stufe: "nichts", treffer: null, wert: 0 };
  // Ein Titel wie „Donald Trump“ steckt in jedem Trump-Titel. Deshalb zählen immer auch die Zahl der Wörter und der gesuchte Titel.
  const n = bester.gemeinsam.length;
  const stufe = n >= 3 && (bester.wert >= 0.7 || (bester.kurz >= 0.9 && bester.wert >= 0.5)) ? "meldung" : n >= 3 && bester.wert >= 0.4 ? "thema" : "nichts";
  return { stufe, ...bester };
}

function leseReferenz(text, jetztMs = Date.now()) {
  return text.split("\n").filter(z => z.trim()).map(z => {
    const [id, zeit, art, ziel, ...titel] = z.split("|");
    const [, monat, tag, stunde] = /^(\d\d)(\d\d)(\d\d)$/.exec(zeit) || [];
    if (!stunde || !titel.length) throw new Error("Referenzzeile unlesbar: " + z.slice(0, 40));
    // Die Referenz trägt kein Jahr. Funde liegen nie in der Zukunft, im Januar gehört „1230“ also zum Vorjahr.
    const jahr = new Date(jetztMs).getUTCFullYear(), heuer = Date.UTC(jahr, monat - 1, tag, stunde);
    return { id, art, ziel, titel: titel.join("|"), zeit: heuer > jetztMs + 24 * 3600000 ? Date.UTC(jahr - 1, monat - 1, tag, stunde) : heuer };
  });
}

async function hole(name) {
  for (let v = 1; ; v++) {
    try {
      const r = await fetch(BASIS + name, { signal: AbortSignal.timeout(45000) });
      if (r.status === 404) return null; // Nicht jede Minute hat eine Datei.
      if (!r.ok) throw new Error("HTTP " + r.status);
      return zlib.gunzipSync(Buffer.from(await r.arrayBuffer())).toString("utf8");
    } catch (e) {
      if (v === VERSUCHE) throw e;
      await new Promise(f => setTimeout(f, 2000 * v));
    }
  }
}

async function laden({ stunden, ablage }) {
  const kennung = Object.keys(process.env).find(k => /^(?:SUPABASE|AZURE|OPENAI|ANTHROPIC|CRON_SECRET|HELMUT)/.test(k));
  if (kennung) throw new Error("Abruf nur mit leerer Umgebung (env -i): " + kennung + " ist gesetzt.");
  fs.mkdirSync(ablage, { recursive: true });
  const liste = dateinamen(Date.now() - 20 * 60000, stunden), datei = path.join(ablage, "artikel.jsonl");
  const viertel = new Map(liste.map(l => [l.viertel, 0])), stand = { dateien: 0, fehler: 0, unlesbar: 0, artikel: 0 };
  const aus = fs.openSync(datei + ".teil", "w");
  let naechste = 0;
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (naechste < liste.length) {
      const l = liste[naechste++];
      try {
        const text = await hole(l.name);
        if (text === null) continue;
        const { artikel, unlesbar } = leseArtikel(text, l.viertel);
        stand.dateien++; stand.unlesbar += unlesbar; stand.artikel += artikel.length;
        viertel.set(l.viertel, viertel.get(l.viertel) + 1);
        if (artikel.length) fs.writeSync(aus, artikel.map(a => JSON.stringify(a)).join("\n") + "\n");
      } catch { stand.fehler++; }
    }
  }));
  fs.closeSync(aus);
  fs.renameSync(datei + ".teil", datei);
  // Lücken gehören ins Ergebnis, sonst sähe ein Ausfall wie „kein Treffer“ aus.
  const leer = [...viertel].filter(([, n]) => !n).map(([v]) => new Date(v).toISOString());
  const ergebnis = { ...stand, viertelstunden: viertel.size, ohneDatei: leer.length, ersteLuecken: leer.slice(0, 8) };
  fs.writeFileSync(path.join(ablage, "laden.json"), JSON.stringify(ergebnis, null, 1));
  return ergebnis;
}

function vergleich({ referenz, ablage }) {
  const artikel = fs.readFileSync(path.join(ablage, "artikel.jsonl"), "utf8").split("\n").filter(Boolean).map(z => JSON.parse(z));
  const index = baueIndex(artikel), zeilen = leseReferenz(fs.readFileSync(referenz, "utf8"));
  const ergebnisse = zeilen.map(r => ({ ...r, ...vergleiche(r, index) }));
  const zaehle = liste => Object.fromEntries(["artikel", "meldung", "thema", "nichts"].map(s => [s, liste.filter(e => e.stufe === s).length]));
  fs.writeFileSync(path.join(ablage, "vergleich.tsv"), ergebnisse.map(e =>
    [e.id, e.stufe, e.wert.toFixed(2), e.art, ohneMedium(e.titel), e.treffer?.titel || "", e.treffer?.host || ""].join("\t")).join("\n") + "\n");
  const arten = [...new Set(ergebnisse.map(e => e.art))].sort();
  return { referenz: zeilen.length, gdeltArtikel: index.eindeutig.size, medien: new Set([...index.eindeutig.values()].map(a => a.host)).size, gesamt: zaehle(ergebnisse),
    jeArt: Object.fromEntries(arten.map(a => [a, zaehle(ergebnisse.filter(e => e.art === a))])) };
}

module.exports = { dateinamen, leseArtikel, adresse, ohneMedium, woerter, baueIndex, vergleiche, leseReferenz };

if (require.main === module) {
  const [befehl, ...rest] = process.argv.slice(2), o = {};
  for (let i = 0; i < rest.length; i += 2) o[rest[i].replace(/^--/, "")] = rest[i + 1];
  o.stunden = Number(o.stunden);
  const gueltig = o.ablage && ((befehl === "laden" && o.stunden > 0 && o.stunden <= 168) || (befehl === "vergleich" && o.referenz));
  if (!gueltig) { console.error("Aufruf: laden --stunden <1-168> --ablage <ordner> | vergleich --referenz <datei> --ablage <ordner>"); process.exit(2); }
  Promise.resolve(befehl === "laden" ? laden(o) : vergleich(o)).then(e => console.log(JSON.stringify(e, null, 1)))
    .catch(e => { console.error(e.message); process.exit(1); });
}
