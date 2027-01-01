"use strict";

// Kurzer Originalkontext fuer bereits gespeicherte, eindeutig gebundene Artikel.
// Kein Modell, kein Volltextspeicher und keine Ersatzquelle aus einer KO-Analyse.
const crypto = require("node:crypto");
const D = require("./dedup");
const MAX = 240;
// Die Destatis-Freigabe umfasst ausschliesslich gelieferten RSS-Text. Eine
// Textluecke oeffnet auch spaeter keinen HTML-/Volltextnachladeweg.
function nurFeedText(doc = {}) {
  return [doc.sourceId, doc.source_id, doc.primary_source_id].includes("fach-destatis-aktuell-rss")
    || require("./quellen-hinweis").istNurFeedDokument(doc);
}
// `lt`, `gt` und `shy` fehlen mit Absicht: Aus Text darf kein Tag werden, und den Trennstrich bindet quellenstand-bindung.js.
const ENTITAETEN = Object.freeze({ amp: "&", quot: '"', apos: "'", nbsp: " ", ensp: " ", emsp: " ", thinsp: " ",
  auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß",
  ndash: "–", mdash: "—", bdquo: "„", ldquo: "“", rdquo: "”", sbquo: "‚", lsquo: "‘", rsquo: "’", laquo: "«", raquo: "»",
  sect: "§", para: "¶", euro: "€", deg: "°", hellip: "…", middot: "·", bull: "•", times: "×", sup2: "²", sup3: "³", frac12: "½",
  agrave: "à", aacute: "á", acirc: "â", ccedil: "ç", egrave: "è", eacute: "é", ecirc: "ê", euml: "ë", iacute: "í",
  icirc: "î", iuml: "ï", ntilde: "ñ", oacute: "ó", ocirc: "ô", uacute: "ú", Eacute: "É" });
function plain(value) {
  return String(value || "").replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ").replace(/<[^>]*>/g, " ")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d{0,2});/gi, (whole, key) => {
      if (!key.startsWith("#")) return Object.hasOwn(ENTITAETEN, key) ? ENTITAETEN[key] : whole;
      const n = key[1].toLowerCase() === "x" ? parseInt(key.slice(2), 16) : Number(key.slice(1));
      return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : " ";
    }).replace(/\s+/g, " ").trim();
}
function words(value) { return plain(value).toLocaleLowerCase("de").match(/[\p{L}\p{N}]{3,}/gu) || []; }
function institutionellerMetatext(value) {
  const s = plain(value).toLocaleLowerCase("de");
  if (!s) return false;
  return /\b(?:willkommen auf|auf dieser seite finden sie|hier finden sie informationen|wir informieren (?:sie )?über)\b/u.test(s)
    || /\b(?:das|die) (?:bundesministerium|ministerium|behörde|verwaltung|bundesamt)\b.{0,100}\b(?:ist zuständig|informiert über seine aufgaben|stellt sich vor|arbeitet für|engagiert sich für)\b/u.test(s);
}
// Cookie-/JavaScript-/Zugriffs-/Login-Hinweise sind Bedienmetatext, kein
// Artikelauszug. Derselbe Praedikat-Helfer gilt im excerpt() UND im
// Lage-Kartenpfad, damit solche Störtexte keine freie KO-Prosa freischalten.
function stoertext(value) {
  // Beide Aufrufer liefern bereits normalisierten Text. Nicht erneut HTML
  // dekodieren: excerpt() behaelt damit exakt seinen bisherigen Vertrag.
  return /cookie|javascript|zugriff verweigert|access denied|enable cookies|abonnieren sie|jetzt anmelden|datenschutzeinstellungen/iu.test(String(value || ""));
}
function titleMatches(actual, expected) {
  const a = new Set(words(actual)), e = new Set(words(expected));
  if (a.size < 3 || e.size < 3) return false;
  const same = [...a].filter(w => e.has(w)).length;
  return same >= 3 && same / Math.min(a.size, e.size) >= 0.75;
}
function kalenderdatumVorPunkt(text, mitMonatsname) {
  const m = /(\b\d{4}-\d{2}-\d{2}|\b(\d{1,2})\.(\d{1,2})\.(\d{4}))\.$/u.exec(text);
  if (!m) {
    const datum = mitMonatsname && /\b(\d{1,2}\.\s+\p{L}+\s+\d{4})\.$/u.exec(text)?.[1];
    return Boolean(datum && require("./quellen-bundestag-termine").datum(datum));
  }
  const tag = m[2] ? `${m[4]}-${m[3].padStart(2, "0")}-${m[2].padStart(2, "0")}` : m[1];
  const datum = new Date(`${tag}T12:00:00Z`);
  return Number.isFinite(datum.getTime()) && datum.toISOString().slice(0, 10) === tag;
}
// Einzige Liste der Abkürzungen, nach denen ein Punkt keinen Satz beendet.
const ABKUERZUNG = /^(?:\p{L}|\d+|Dr|Prof|Dipl|Ing|bzw|ca|Nr|Abs|Art|Mio|Mrd|Tsd|Str|usw|etc|vgl|ggf|sog|Drs|Ziff)$/iu;
const wortVorPunkt = text => /([\p{L}\p{N}]+)\.$/u.exec(text)?.[1] || "";
const SATZWECHSEL = /(?<!\d\.)(?<=[.!?][“”"'’»)]?)\s+(?=[A-ZÄÖÜ])/gu;
/** Ganze Sätze. Im Zweifel bleiben zwei Sätze zusammen, statt einen an „3 Mrd.“ zu zerschneiden. */
function saetze(text) {
  const ganz = String(text || ""), out = [];
  let start = 0;
  for (const m of ganz.matchAll(SATZWECHSEL)) {
    const wort = wortVorPunkt(ganz.slice(start, m.index));
    if (ABKUERZUNG.test(wort) || /^[IVX]{2,4}$/u.test(wort)) continue; // „II. Der Bundestag …“ bleibt zusammen
    out.push(ganz.slice(start, m.index));
    start = m.index + m[0].length;
  }
  return [...out, ganz.slice(start)];
}
function satzpraefix(text, max = MAX, { kalenderdatumAmSatzende = false } = {}) {
  // Auch kurze Publisher Metadaten koennen mitten im Wort enden. Eine
  // vorhandene Ellipse oder ein Titel wie Dr. ist keine Satzgrenze.
  let ende = 0;
  for (const m of text.matchAll(/[.!?][”"“'’»)]*(?=\s|$)/gu)) {
    const bis = m.index + m[0].length;
    if (bis > max) break;
    if (m[0][0] === ".") {
      if (text[m.index - 1] === ".") continue;
      if (ABKUERZUNG.test(wortVorPunkt(text.slice(0, m.index + 1)))
        && !(kalenderdatumAmSatzende && kalenderdatumVorPunkt(text.slice(0, m.index + 1), kalenderdatumAmSatzende === "ausgeschrieben"))) continue;
      if (/^[\p{Ll}]/u.test(text.slice(bis).trimStart())) continue;
    }
    ende = bis;
  }
  return text.slice(0, ende);
}
function excerpt(value, title) {
  let text = plain(value);
  if (institutionellerMetatext(text)) return null;
  text = satzpraefix(text);
  if (text.length < 60 || text.length > MAX) return null;
  const extra = words(text).filter(w => !new Set(words(title)).has(w));
  if (new Set(extra).size < 5) return null;
  if (stoertext(text)) return null;
  return text;
}
function geleseneQuelle(document) {
  const fachpublikationen = require("./quellen-fachpublikationen");
  if (document && fachpublikationen.beansprucht(document)) {
    const { quellenauszug_beleg, ...quelle } = document;
    const beleg = fachpublikationen.belegt(quelle);
    return { ...quelle, summary: beleg?.text ?? null, content: null, excerpt: null };
  }
  if (!document || !Object.hasOwn(document, "quellenauszug_beleg")) return document;
  // Ein validierter Artikelstand (Bundestag, Berlin ODER Brandenburg) traegt seinen vollstaendigen
  // gebundenen Absatz exakt hashgebunden als summary. Die generische 240-Zeichen-Reparatur
  // darf ihn niemals still verkuerzen; der Stand wird dabei selbst strikt validiert.
  const stand = require("./artikelstand").leseStand(document);
  // Nur der kleine Herkunftsbeleg wird projiziert, keine fremden Rohmetadaten.
  // Gespeicherte Originale bleiben unveraendert. Fuer alle Verbraucher gilt
  // derselbe Vertrag wie bei einer neuen Uebernahme aus diesem Quellenpfad.
  const { quellenauszug_beleg: beleg, ...quelle } = document;
  // Auch ein amtlicher, exakt hashgebundener Originalabsatz bleibt vollstaendig.
  if (stand || require("./quellen-eurlex-auszug").read(document)) return quelle;
  if (beleg?.status === "ergaenzt") quelle.summary = excerpt(quelle.summary, quelle.title);
  // An der bekannten alten Speichergrenze koennen auch RSS Auszuege vom
  // Motor abgeschnitten worden sein. Kurze freie RSS Kontexte sind kein
  // Beweis eines Abbruchs und werden nicht pauschal verworfen.
  else if (typeof quelle.summary === "string" && quelle.summary.length === MAX)
    quelle.summary = satzpraefix(quelle.summary) || null;
  return quelle;
}
function inhaltsauftragAusEnv(env = process.env) {
  if (env.HELMUT_ARTIKELKONTEXT !== "on") return null;
  const hosts = String(env.HELMUT_SUCHWEGAUSZUEGE_HOSTS || "").split(",").map(h => h.trim().toLowerCase()).filter(Boolean);
  const gueltig = hosts.every(host => {
    try { return require("./artikelkontext-abrufschutz").artikelHost(`https://${host}/artikel`) === host; }
    catch { return false; }
  });
  // Ohne gueltige exakte Freigabe ausschliesslich vorhandene Belege lesen.
  // Ein gesetztes Artikelkontextflag ist keine pauschale Hostfreigabe.
  return { vorbereitet: true, hosts: gueltig ? [...new Set(hosts)] : [] };
}
function hatOriginalinhalt(doc, optionen) {
  const legal = require("./quellen-eurlex-auszug");
  if (legal.isLegal(doc)) return Boolean(legal.text(doc));
  const text = plain(geleseneQuelle(doc)?.summary);
  if (!text || institutionellerMetatext(text) || stoertext(text)) return false;
  // Native G-BA-Meldungen zu Nutzenbewertungen liefern ganze Sätze mit
  // ausgeschriebenen Stellungnahmefristen. Nur die Satzgrenze korrigieren.
  const gbaNutzenbewertung = doc?.source_id === "fach-g-ba-rss" && doc.link_type === "direct"
    && /^https:\/\/www\.g-ba\.de\/bewertungsverfahren\/nutzenbewertung\/\d+\/$/.test(doc.url);
  const ganz = satzpraefix(text, text.length, optionen ?? { kalenderdatumAmSatzende: gbaNutzenbewertung ? "ausgeschrieben" : false });
  const woerter = s => String(s || "").toLocaleLowerCase("de").match(/[\p{L}\p{N}]{3,}/gu) || [];
  const titel = new Set(woerter(require("./herausgeber").titelRumpf(doc)));
  // Das Anzeigeauszuglimit240 ist kein Qualitaetslimit fuer vorhandenes RSS.
  return ganz.length >= 60 && new Set(woerter(ganz).filter(w => !titel.has(w))).size >= 5;
}
function brauchtInhalt(doc) {
  return !require("./artikelstand").leseStand(doc)
    && !nurFeedText(doc)
    && !require("./dip-quellfelder").lese(doc)
    && !hatOriginalinhalt(doc);
}
function brauchtOriginal(doc) {
  return (doc?.amtlicheDirektNachfolge === true && doc.amtlicheDirektFeedfassung !== true)
    || brauchtInhalt(doc);
}
// Anzeige-/Sortierzeit einer Quelle. Das amtliche PDF-Datum ist eine
// Leseanreicherung und wird NICHT in `published_at` geschrieben, weil dieser
// Wert in den Quellenstand-Hash des gespeicherten Belegs eingeht. Der
// gespeicherte Stand bleibt unveraendert; nur die Ausgabe nutzt das Datum.
function publikationszeit(document) {
  return document?.published_at || document?.publishedAt
    || document?.artikelkontextPubliziertAm?.timestamp || null;
}
function publikationsanzeige(document) {
  const zeit = publikationszeit(document);
  if ((document?.source_id || document?.sourceId) !== "dip") return zeit;
  const tag = require("./dip-quellfelder").lese(document)?.datum;
  // Postgres kann ein DIP-Kalenderdatum als Mitternacht UTC zurückgeben.
  // Der gebundene Originalbeleg trägt weiterhin nur das Tagesdatum.
  return /^\d{4}-\d{2}-\d{2}$/.test(tag || "") && /^\d{4}-\d{2}-\d{2}T00:00:00(?:\.\d+)?(?:Z|\+00:00)$/.test(zeit || "")
    && zeit.slice(0, 10) === tag ? tag : zeit;
}
// Amtliches Publikationsdatum aus dem bereits gespeicherten Drucksachen-Kopf.
// Nur der exakt gebundene PDF-Text kommt in Frage; die Drucksachennummer muss
// zur gespeicherten PDF-URL passen. Kein Netz, kein Modell, keine Schaetzung.
function drucksachePubliziertAm(beleg = {}) {
  if (!beleg || typeof beleg !== "object") return null;
  if (beleg.gewinnung?.verfahren !== "bundestag-drucksache-pdf-v1") return null;
  const kopf = String(beleg.text || "").slice(0, 800).replace(/\s+/gu, " ").trim();
  const m = /Deutscher Bundestag\s+Drucksache\s+(\d{1,2})\s*\/\s*(\d{1,5})\s+(\d{1,2})\.\s*Wahlperiode\s+(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/u.exec(kopf);
  if (!m) return null;
  const wahlperiode = m[1], nummer = m[2];
  if (wahlperiode !== m[3]) return null;
  const tag = `${m[6]}-${m[5].padStart(2, "0")}-${m[4].padStart(2, "0")}`;
  if (!require("./quellen-zeitvertrag").publikationsdatum(tag)) return null;
  let zeitpunkt;
  try { zeitpunkt = require("./briefing-frische").berlinZeitpunkt(tag)?.getTime(); }
  catch { return null; }
  if (!Number.isFinite(zeitpunkt)) return null;
  const gelesen = Date.parse(beleg.gelesenAm || "");
  if (Number.isFinite(gelesen) && zeitpunkt > gelesen) return null;
  let datei;
  try { datei = new URL(String(beleg.artikelUrl || "")); } catch { return null; }
  if (datei.protocol !== "https:" || datei.hostname !== "dserver.bundestag.de") return null;
  const pfad = /^\/btd\/(\d{1,2})\/\d{1,3}\/(\d+)\.pdf$/u.exec(datei.pathname);
  if (!pfad || pfad[1] !== wahlperiode || !pfad[2].startsWith(wahlperiode)
    || pfad[2].slice(wahlperiode.length) !== nummer.padStart(5, "0")) return null;
  const passage = m[0];
  return {
    datum: tag,
    timestamp: new Date(zeitpunkt).toISOString(),
    feld: "drucksache-kopf",
    passage,
    passageHash: crypto.createHash("sha256").update(passage).digest("hex"),
    quellenHash: beleg.quellenHash,
    textHash: beleg.textHash,
    dokumentId: beleg.dokumentId,
    verfahren: beleg.gewinnung.verfahren
  };
}
// Nur eine Leseprojektion fuer die bestehenden Lage-/Briefingpruefer. Der
// Quellenhash wird VOR der Projektion gegen dieselbe gelesene Quelle wie beim Understanding geprueft.
// Bereits brauchbarer RSS-Text bleibt erhalten. Kein Abruf beim App-Oeffnen.
// Das Lesen eines bereits gespeicherten, hashgebundenen Belegs ist kein neuer
// Originalabruf. Deshalb gelten HELMUT_ARTIKELKONTEXT und die Hostfreigabe hier
// nicht: Sie schuetzen ausschliesslich neue Abrufe in der Beschaffung. Sonst
// blieben amtliche PDF-Belege (dserver.bundestag.de) unsichtbar, obwohl sie
// bereits rechtmaessig beschafft und gespeichert wurden.
async function mitGespeichertemArtikelkontext(documents, deps = {}) {
  const normal = documents.map(geleseneQuelle);
  const ergebnisse = new Map();
  const kandidaten = [];
  for (let i = 0; i < documents.length; i++) {
    const d = normal[i];
    if (d?.artikelkontext || d?.link_type !== "direct" || !brauchtInhalt(d)) continue;
    let key;
    try { key = JSON.stringify(d); } catch { continue; }
    if (!ergebnisse.has(key)) { ergebnisse.set(key, null); kandidaten.push({ key, document: d }); }
  }
  const { leseArtikelkontext, erzeugeStapelLeser } = require("./artikelkontext-belegspeicher");
  let leseDeps = deps;
  if (!deps.stapelLesen && kandidaten.length > 1) {
    let speicher;
    try { speicher = deps.speicher || require("./storage").artikelkontextSpeicher(); }
    catch { return normal; }
    if (typeof speicher.leseStapel === "function") {
      const leser = erzeugeStapelLeser(speicher, { deadlineAt: Infinity });
      leseDeps = { ...deps, speicher: leser };
    }
  }
  // Normale Aufrufer behalten die bestehende Achtergrenze. Der Bericht
  // liefert schon eigene, zeitlich begrenzte Stapel.
  const schritt = deps.stapelLesen === true ? Math.max(1, kandidaten.length) : 8;
  for (let start = 0; start < kandidaten.length; start += schritt) {
    await Promise.all(kandidaten.slice(start, start + schritt).map(async ({ key, document }) => {
      const result = await leseArtikelkontext(document, leseDeps);
      if (result.ok) ergebnisse.set(key, result.beleg);
    }));
  }
  return normal.map((d, i) => {
    const original = normal[i];
    let beleg;
    try { beleg = ergebnisse.get(JSON.stringify(original)); }
    catch { return d; }
    if (!beleg) return d;
    const enriched = { ...d, summary: beleg.text,
      artikelkontext: { beleg, auszugVorher: original.summary ?? null } };
    // Nur der belegte Dokumentkopf ergaenzt ein fehlendes Datum. Ein bereits
    // vorhandenes Quellendatum bleibt unangetastet; der Beleg bleibt am
    // gespeicherten Text-/Quellenhash gebunden.
    const publikation = drucksachePubliziertAm(beleg);
    if (publikation) enriched.artikelkontextPubliziertAm = publikation;
    return enriched;
  });
}
function gepruefterArtikelkontext(document) {
  if (!document?.artikelkontext) return null;
  const { beleg, auszugVorher } = document.artikelkontext;
  const checked = require("./artikelkontext").pruefeArtikelkontext([{ ...document, summary: auszugVorher }], beleg);
  if (!checked) return null;
  if (document.summary !== checked.text || beleg.textHash !== checked.textHash)
    throw new Error("artikelkontext-leseprojektion-abweichend");
  return checked;
}
function artikelkontextHerkunft(document) {
  const checked = gepruefterArtikelkontext(document);
  if (!checked) return null;
  return { dokumentId: checked.dokumentId, quellenHash: checked.quellenHash, textHash: checked.textHash,
    verfahren: checked.gewinnung.verfahren, antwortHash: checked.gewinnung.antwortHash,
    gelesenAm: checked.gelesenAm };
}
function istAbschnittsquelle(document) {
  return document?.artikelkontext?.beleg?.gewinnung?.verfahren === "artikelabschnitte-v4"
    || !document?.artikelkontext && typeof document?.summary === "string"
      && (document.summary.length > 1400 || Buffer.byteLength(document.summary, "utf8") > 12000);
}
// Textverfuegbarkeit kommt ausschliesslich aus dem streng geprueften Vollbeleg.
// Die KO-Quittung bestaetigt nur, WELCHE dieser Abschnitte verstanden wurden;
// sie erzeugt weder Text noch eine fingierte Original-/Modelllektüre.
function geleseneArtikelabschnitte(document, ko) {
  if (!istAbschnittsquelle(document)) return [];
  const checked = gepruefterArtikelkontext(document);
  if (document?.artikelkontext && !checked) return [];
  const L = require("./quellen-lektuerebeleg");
  const gelesen = L.leseQuellenLektuere(ko).find(q => q.dokumentId === document.id);
  const bundle = checked?.gewinnung?.abschnitte || require("./artikel-abschnitte").segmentiere(document.summary);
  if (!gelesen?.abschnitt || gelesen.abschnitt.bundleHash !== bundle.bundleHash
      || gelesen.abschnitt.count !== bundle.count || ko?.understanding_status !== "complete") return [];
  const original = checked ? { ...document, summary: document.artikelkontext.auszugVorher } : document;
  const teile = [];
  for (let index = 0; index < gelesen.geleseneAbschnitte.length; index++) {
    const { abschnitte, ...meta } = bundle;
    const quelle = L.quelleMitAbschnitt(original, 0, checked, { ...meta, ...abschnitte[index] });
    const beleg = L.quellenLektuereBeleg(quelle, gelesen.hashVersion);
    if (beleg.quellenHash !== gelesen.quellenHash || beleg.textstandHash !== gelesen.geleseneAbschnitte[index]
        || index === gelesen.abschnitt.index && beleg.textstandHash !== gelesen.textstandHash) return [];
    const { text, ...piece } = quelle.quellenabschnitt;
    // Merkle-Mitgliedschaft ist gegen den vollstaendigen, zuvor validierten
    // Originalstand geprueft. In den kleinen Verbraucher-Kontext gehen nur die
    // noetigen Bindungswerte, nicht alle bis zu256 Abschnittshashes.
    teile.push({ text, abschnitt: { index: piece.index, count: piece.count, start: piece.start, end: piece.end,
      textHash: piece.textHash, originalHash: piece.originalHash, bundleHash: piece.bundleHash } });
  }
  return teile;
}
function waehleGelesenenArtikelabschnitt(document, ko) {
  const teile = geleseneArtikelabschnitte(document, ko);
  if (!teile.length) return null;
  const normal = s => plain(s).toLocaleLowerCase("de");
  const aussage = normal(ko?.was_ist_passiert);
  const stop = new Set(["diese", "dieser", "diesem", "dieses", "einen", "einer", "einem", "eines", "haben", "werden", "wurde", "wird", "sowie", "durch", "unter", "einer", "wurde", "bereits"]);
  const anker = new Set(words([ko?.headline, ko?.was_ist_passiert, ko?.wer_ist_betroffen].filter(Boolean).join(" "))
    .filter(w => w.length >= 5 && !stop.has(w)));
  const ranked = teile.map(p => {
    const woerter = new Set(words(p.text));
    const gemeinsam = [...anker].filter(w => woerter.has(w)).length;
    return { ...p, score: gemeinsam + (aussage.length >= 24 && normal(p.text).includes(aussage) ? 1000 : 0) };
  }).filter(p => p.score >= 2).sort((a, b) => b.score - a.score || a.abschnitt.index - b.abschnitt.index);
  if (!ranked.length) return null;
  const { score, ...auswahl } = ranked[0];
  const herkunft = artikelkontextHerkunft(document);
  return { ...auswahl, ...(herkunft ? { artikelkontext: { ...herkunft,
    abschnitt: auswahl.abschnitt, auswahl: "ko-wortuebereinstimmung-kein-fachurteil" } }
    : { quellenabschnitt: { ...auswahl.abschnitt, auswahl: "ko-wortuebereinstimmung-kein-fachurteil" } }) };
}
function attrs(tag) {
  return Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gu)]
    .map(m => [m[1].toLowerCase(), plain(m[2] ?? m[3] ?? m[4])]));
}
function fromHtml(document, response) {
  if (nurFeedText(document)) return { ok: false, reason: "quelle-nur-metadaten" };
  const expected = new Set([document.canonical_url, document.url].filter(Boolean).map(D.canonicalizeUrl));
  const final = D.canonicalizeUrl(response?.finalUrl);
  if (!final || !expected.has(final)) return { ok: false, reason: "artikelziel-abweichend" };
  const html = String(response.body || "");
  if (!html || html.length > 10 * 1024 * 1024) return { ok: false, reason: "artikelantwort-ungueltig" };
  const metas = [...html.matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)].map(m => attrs(m[0]));
  const links = [...html.matchAll(/<link\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)].map(m => attrs(m[0]));
  const canonical = links.find(l => l.rel?.toLowerCase() === "canonical")?.href;
  if (canonical) {
    let resolved;
    try { resolved = D.canonicalizeUrl(new URL(canonical, response.finalUrl).href); } catch { return { ok: false, reason: "artikelziel-abweichend" }; }
    if (!expected.has(resolved)) return { ok: false, reason: "artikelziel-abweichend" };
  }
  const meta = key => metas.find(m => (m.property || m.name || "").toLowerCase() === key)?.content;
  const title = meta("og:title") || plain(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]);
  if (!titleMatches(title, document.title)) return { ok: false, reason: "artikeltitel-abweichend" };
  const befund = require("./artikelkontext-gewinnung").artikelMetadatenBefund(html, response.finalUrl, title);
  if (befund) return { ok: false, reason: befund };
  for (const key of ["og:description", "description", "twitter:description"]) {
    const summary = excerpt(meta(key), document.title);
    if (summary) return { ok: true, summary, origin: "artikel-metadaten", method: key, finalUrl: response.finalUrl };
  }
  return { ok: false, reason: "kein-belastbarer-artikelauszug" };
}
function fromMirror(document, items) {
  if (nurFeedText(document)) return { ok: false, reason: "quelle-nur-metadaten" };
  for (const item of items || []) {
    const row = D.toRawDocumentRow(item);
    if (!row || row.id !== document.id || !titleMatches(row.title, document.title)
      || Date.parse(row.published_at) !== Date.parse(document.published_at)) continue;
    for (const value of [item.summary, item.content, item.excerpt]) {
      const summary = excerpt(value, document.title);
      if (summary) return { ok: true, summary, origin: "gespeicherter-rohspiegel", method: "identische-quellkennung", finalUrl: row.canonical_url };
    }
  }
  return { ok: false, reason: "kein-belastbarer-rohauszug" };
}
// Bereits als NEU geplante Suchweg-Dokumente: genau ein begrenzter
// Originalmetadatenabruf vor der atomaren Neuanlage. Keine Altzeilenkorrektur,
// kein Volltext, kein Modell. Eigener Schalter; der Understanding-Anschluss
// HELMUT_ARTIKELKONTEXT bleibt davon unabhaengig und standardmaessig aus.
async function ergaenzeNeueSuchwegAuszuege(documents, deps = {}) {
  let readRequests = 0;
  const out = (reason, attempted = 0, prepared = 0, rows = documents) => ({
    documents: rows, metadatenAuszug: { attempted, prepared, readRequests, reason }
  });
  const env = deps.env || process.env;
  if (env.HELMUT_SUCHWEGAUSZUEGE !== "on") return out("ausgeschaltet");
  // Qualitaetsvertrauen ist keine Abruf-/Nutzungsfreigabe. Nur ausdruecklich
  // benannte exakte Hosts, keine Wildcards oder pauschale Medienfreigabe.
  const hosts = String(env.HELMUT_SUCHWEGAUSZUEGE_HOSTS || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
  if (!hosts.length || hosts.some(host => {
    try { return require("./artikelkontext-abrufschutz").artikelHost(`https://${host}/artikel`) !== host; }
    catch { return true; }
  })) return out("herausgeber-nicht-freigegeben");
  if (!Array.isArray(documents) || typeof deps.leseVorhandene !== "function"
    || typeof deps.fetchUrl !== "function") return out("anschluss-unvollstaendig");
  if (deps.abbruchSignal?.aborted) return out("abgebrochen");
  const safety = require("./sourceSafety");
  const { zielOhneTextleser } = require("./quellen-inhaltstyp");
  const candidates = documents.filter(doc => {
    if (!doc || !doc.id || doc.summary || doc.raw?.helmutQuellenkontext || doc.link_type !== "direct" || !doc.url
      || !doc.canonical_url || D.canonicalizeUrl(doc.url) !== D.canonicalizeUrl(doc.canonical_url)
      || nurFeedText(doc) || zielOhneTextleser(doc.url, env)) return false;
    try { if (!hosts.includes(new URL(doc.url).hostname.toLowerCase())) return false; }
    catch { return false; }
    // Die aufgeloeste Herausgeberdomain entscheidet, NICHT der ministry/media
    // Typ des Google Suchkanals. Unbekannte oder gesperrte Herausgeber auslassen.
    if (safety.categorizeSource({ url: doc.url }) !== "medien"
      || !["hoch", "mittel"].includes(safety.trustForSource({ url: doc.url }))) return false;
    // Dokumentziel und Google-Fundstelle bleiben getrennt. Fuer die Abrufauswahl
    // nur die zuvor gebundenen Eingabe IDs verwenden, keine Herkunft erraten.
    return Array.isArray(deps.suchwegDokumentIds) && deps.suchwegDokumentIds.includes(doc.id);
  }).slice(0, 100);
  if (!candidates.length) return out("keine-neuen-suchwegluecken");
  let existing;
  try { readRequests++; existing = await deps.leseVorhandene(candidates.map(d => d.id)); }
  catch { return out("bestand-nicht-lesbar"); }
  // Der Dedup Bestand deckt nur14 Tage ab. Exakte IDs erneut lesen, bevor ein
  // aelteres Dokument versehentlich einen weiteren Artikelabruf ausloest.
  if (!Array.isArray(existing) || existing.some(d => !d || !candidates.some(c => c.id === d.id)))
    return out("bestand-nicht-bestaetigt");
  if (deps.abbruchSignal?.aborted) return out("abgebrochen");
  const doc = candidates.find(d => !existing.some(e => e.id === d.id));
  if (!doc) return out("nur-bestandsdokumente");
  let result;
  try {
    const host = new URL(doc.url).hostname.replace(/^www\./, "");
    // Der vorhandene Fetch erzwingt DNS/SSRF, HTTPS, TLS, Status200,
    // Herausgeberbindung,1MiB,20s und die bestehende Anbietersteuerung.
    const response = await deps.fetchUrl(doc.url, 0,
      { env, artikelkontext: true, allowedHost: host, abbruchSignal: deps.abbruchSignal });
    // Respektiere explizite Metadatenbeschraenkungen des Originaldokuments.
    const restricted = [...String(response.body || "").matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)]
      .map(m => attrs(m[0])).some(m => /^(?:robots|helmutbot)$/i.test(m.name || "")
        && /(?:^|[\s,])(?:nosnippet|noai|noindex|max-snippet\s*:\s*0)(?:$|[\s,])/i.test(m.content || ""));
    if (restricted) return out("original-metadaten-gesperrt", 1);
    result = fromHtml(doc, response);
  } catch (error) {
    return out(error?.statusCode === 402 ? "bezahlschranke" : "originalabruf-nicht-bestaetigt", 1);
  }
  if (!result.ok) return out(result.reason, 1);
  const rows = documents.map(d => d === doc ? { ...d, summary: result.summary,
    raw: { ...(d.raw || {}), helmutQuellenkontext: {
      version: 1, status: "ergaenzt", methode: result.method, herkunft: result.origin,
      auszugHash: require("node:crypto").createHash("sha256").update(result.summary).digest("hex")
    } }
  } : d);
  // Nur vorbereitet: erst der bestehende Insert mit Rueckantwort belegt Speicherung.
  return out("originalauszug-vorbereitet", 1, 1, rows);
}
module.exports = { MAX, plain, excerpt, saetze, satzpraefix, geleseneQuelle, mitGespeichertemArtikelkontext,
  publikationszeit, publikationsanzeige, drucksachePubliziertAm,
  artikelkontextHerkunft, inhaltsauftragAusEnv, hatOriginalinhalt, brauchtInhalt, brauchtOriginal,
  istAbschnittsquelle, geleseneArtikelabschnitte, waehleGelesenenArtikelabschnitt,
  institutionellerMetatext, stoertext, titleMatches, fromHtml, fromMirror, ergaenzeNeueSuchwegAuszuege };
