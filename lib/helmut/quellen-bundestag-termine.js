"use strict";

// Amtliche parlamentarische Quellen; keine persoenlichen Kalender/Einladungen.
// Reine Parser + begrenzter Aufnahmeadapter im bestehenden Quellenauftrag.
// Ohne aktuellen, expliziten Katalog-/Rechtebeleg KEIN Netz und KEIN Schreiben.
const Mitteilung = require("./quellen-bundestag-mitteilung");
const crypto = require("node:crypto"), { isDeepStrictEqual: same } = require("node:util");
const PREFIX = "https://www.bundestag.de";
const QUELLEN = Object.freeze([
  { id: "bt-termine-arbeit-soziales", key: "arbeit-soziales", art: "ausschuss",
    packageId: "pkg-arbeit-und-soziales",
    url: PREFIX + "/ausschuesse/a11_arbeit_soziales/tagesordnungen" },
  { id: "bt-termine-wirtschaft-energie", key: "wirtschaft-energie", art: "ausschuss",
    packageId: "pkg-fach-wirtschaft-energie",
    url: PREFIX + "/ausschuesse/a09_wirtschaft/wp21_a09_Tagesordnung" },
  { id: "bt-termine-digitales", key: "digitales-staatsmodernisierung", art: "ausschuss",
    packageId: "pkg-fach-digitales-staatsmodernisierung",
    url: PREFIX + "/ausschuesse/a23_digitales_staatsmodernisierung/tagesordnungen" },
  { id: "bt-termine-plenum", key: "plenum", art: "plenum",
    packageId: "pkg-bund-basis", url: PREFIX + "/parlament/plenum/tagesordnungen" },
  { id: "bt-termine-sitzungswochen", key: "sitzungswochen", art: "kalender",
    packageId: "pkg-bund-basis", url: PREFIX + "/parlament/plenum/sitzungskalender" },
  // Die übrigen ständigen Ausschüsse der 21. Wahlperiode, Adressen und Listen am 02.01.2027 abgerufen. Jeder Weg hat ein eigenes
  // kleines Paket. Nur Mitglieder und Stellvertretungen brauchen es (`terminpakete`), ein Schwerpunkt allein löst keinen Abruf aus.
  // Der Petitionsausschuss fehlt: Er veröffentlicht keine Liste seiner Tagesordnungen.
  ...[
    ["wahlpruefung-immunitaet-geschaeftsordnung", "geschaeftsordnung/tagesordnungen"],
    ["auswaertiges", "a03_auswaertiges/tagesordnungen"],
    ["inneres-heimat", "inneres/tagesordnungen"],
    ["sport-ehrenamt", "sport_und_ehrenamt/tagesordnungen"],
    ["recht-verbraucherschutz", "recht-verbraucherschutz/tagesordnungen"],
    ["finanzen", "a07_finanzen/wp21_a07_Tagesordnung"],
    ["haushalt", "a08_haushalt/tagesordnungen"],
    ["landwirtschaft-ernaehrung-heimat", "Landwirtschaft/wp21_a10_Tagesordnungen"],
    ["verteidigung", "verteidigung/tagesordnungen"],
    ["bildung-familie-senioren-frauen-jugend", "a13_Bildung-Familie-Senioren-Frauen-und-Jugend/tagesordnungen"],
    ["gesundheit", "gesundheit/tagesordnungen"],
    ["verkehr", "verkehr/tagesordnungen"],
    ["umwelt-klimaschutz-naturschutz-nukleare-sicherheit", "umwelt/tagesordnungen"],
    ["menschenrechte-humanitaere-hilfe", "a17_menschenrechte/tagesordnungen"],
    ["forschung-technologie-raumfahrt", "forschung/tagesordnungen"],
    ["wirtschaftliche-zusammenarbeit-entwicklung", "entwicklung/tagesordnungen"],
    ["europaeische-union", "europa/tagesordnungen"],
    ["kultur-medien", "a22_kultur/tagesordnungen"],
    ["tourismus", "a20_tourismus/tagesordnungen"],
    ["wohnen-stadtentwicklung-bauwesen-kommunen", "a24_wohnen/Tagesordnungen"]
  ].map(([key, pfad]) => ({ id: "bt-termine-" + key, key, art: "ausschuss", packageId: "pkg-bt-termine-" + key,
    url: PREFIX + "/ausschuesse/" + pfad }))
].map(q => Object.freeze({ ...q, crawlMethod: "structured_download", retrievalPathId: "rp-" + q.id })));
const MONATE = ["januar", "februar", "märz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember"];
const MAX_DOCS = 8, MAX_BYTES = 2 * 1024 * 1024;
const MAX_LISTENBELEG_ALTER = 36 * 3600000;
// Die amtlich verlinkten Listen: die ersten drei aus dem Faktenbetriebsnachweis vom 18.11.2026, die übrigen vom 02.01.2027.
const LISTENKENNUNGEN = Object.freeze({ "arbeit-soziales": "1065836-1065836", "wirtschaft-energie": "1057676-1057676",
  "digitales-staatsmodernisierung": "1073956-1073956", "wahlpruefung-immunitaet-geschaeftsordnung": "1075016-1075016",
  auswaertiges: "a03_tagesordnungen-1067792", "inneres-heimat": "1075022-1075022", "sport-ehrenamt": "1083754-1083754",
  "recht-verbraucherschutz": "1075028-1075028", finanzen: "1057182-1057182", haushalt: "1068886-1068886",
  "landwirtschaft-ernaehrung-heimat": "1062286-1062286", verteidigung: "1075034-1075034",
  "bildung-familie-senioren-frauen-jugend": "1078282-1078282", gesundheit: "1078702-1078702",
  verkehr: "tagesordnungen-1075040", "umwelt-klimaschutz-naturschutz-nukleare-sicherheit": "1075046-1075046",
  "menschenrechte-humanitaere-hilfe": "1082588-1082588", "forschung-technologie-raumfahrt": "1075052-1075052",
  "wirtschaftliche-zusammenarbeit-entwicklung": "1078274-1078274", "europaeische-union": "1075058-1075058",
  "kultur-medien": "1073096-1073096", tourismus: "1072250-1072250",
  "wohnen-stadtentwicklung-bauwesen-kommunen": "1076648-1076648" });
const PLENUM_DATEIEN = ["/Tagesordnung-komplett.pdf", "/Tagesordnung-komplett-kommende-Woche.pdf"];
const STAND_VERSION = 2, PDF_PARSER = "pdfjs-dist-6.5.438/bundestag-termine-v2";
const PLENUM_TOP = /^(?:[IVX]+\.(?:\d+)?(?: [a-z]\))?)$/;
const DRUCKSACHENNUMMER = /\b([1-9]\d?)[ \t]*\/[ \t]*(\d{1,7})(?![\d/])/g;
const DRUCKSACHENPOSITION = `(?:${DRUCKSACHENNUMMER.source}|[1-9]\\d?[ \\t]*/[ \\t]*(?:…|\\.\\.\\.))`;
const DRUCKSACHENZEILE = new RegExp(
  `(?:^|[\\n(])[ \\t]*(?:BT[ -]?)?Drucksachen?[ \\t]*:?[ \\t]*(?:\\n[ \\t]*)?(${DRUCKSACHENPOSITION}`
  + `(?:[ \\t]*(?:,|und|;)[ \\t]*(?:\\n[ \\t]*)?${DRUCKSACHENPOSITION})*)`, "gi");
function drucksachen(text) {
  const refs = [...text.matchAll(DRUCKSACHENZEILE)].flatMap(([, line]) =>
    [...line.matchAll(DRUCKSACHENNUMMER)].map(([, periode, nr]) => `${periode}/${Number(nr)}`));
  return [...new Set(refs)].filter(r => !r.endsWith("/0"));
}
const PDF_CONFLICTS = ["publikationstag-unbekannt", "fassungsdatum-unbekannt", "sitzung-nicht-eindeutig-gelesen", "sitzungsnummer-widerspruch",
  "publikationstag-widerspruch", "sitzungstag-widerspruch", "fassungsnummer-widerspruch"];
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object"
  ? Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])])) : value;
const hash = value => crypto.createHash("sha256").update(Buffer.isBuffer(value) ? value : JSON.stringify(canonical(value))).digest("hex");
const fail = reason => { throw Error("bundestag-termine-" + reason); };
function plain(s) {
  return String(s || "").replace(/<svg\b[\s\S]*?<\/svg>/gi, "").replace(/<[^>]*>/g, " ")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;|&#160;/g, " ").replace(/\s+/g, " ").trim();
}
function datum(s) {
  const m = /^(\d{1,2})\s*\.\s*(?:(\d{1,2})\s*\.|([A-Za-zäÄ]+))\s*(\d{4})$/.exec(String(s).trim());
  if (!m) return null;
  const month = m[2] ? +m[2] : MONATE.indexOf(m[3].toLowerCase()) + 1;
  const iso = `${m[4]}-${String(month).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return day(iso);
}
function day(iso) {
  if (typeof iso !== "string" || !/^\d{4}-\d\d-\d\d$/.test(iso)) return null;
  const d = new Date(iso + "T00:00:00Z");
  return Number.isFinite(+d) && d.toISOString().slice(0, 10) === iso ? iso : null;
}
// "9.30 Uhr", "9 Uhr" und "9 Uhr 30". Folgt auf "Uhr" eine andere Zahl (Postleitzahl, Datum), gehört sie nicht zur Uhrzeit.
const UHRZEIT = "(\\d{1,2})(?:[.:](\\d{2})\\s*Uhr|\\s*Uhr(?:\\s*(\\d{2})(?![\\d.:]))?)";
// Eine Spanne ("9.30 - 11.00 Uhr") steht für ihren Beginn.
const ZEITSPANNE = /(?<![\d.:])(\d{1,2}(?:[.:]\d{2})?)(?:\s*Uhr)?\s*(?:[-–—]|bis)\s*\d{1,2}(?:[.:]\d{2})?\s*Uhr/g;
const datePattern = "\\d{1,2}\\s*\\.\\s*(?:[A-Za-zäÄ]+|\\d{1,2}\\s*\\.)\\s*\\d{4}";
// Viele Ausschüsse schreiben "am 16. Dezember 2026", "Mittwoch, 16. Dezember 2026" oder "64. Sitzung - 16. Dezember 2026". Ohne den Tag
// fiele von zwei Sitzungen derselben Woche eine weg. Ein Datum hinter "Stand:" ist kein Sitzungstag.
const STAND_ANGABE = new RegExp(`\\(Stand:\\s*${datePattern}[^)]*\\)`, "gu");
const SITZUNGSTAG = new RegExp(`(?:(?<!\\p{L})am|(?:Mon|Diens|Donners|Frei|Sams|Sonn)tag|Mittwoch|\\d\\.\\s*Sitzung\\s*[-–—])\\s*,?\\s*(${datePattern})`, "u");
function amtlich(url) {
  try { const u = new URL(url); return u.protocol === "https:" && u.hostname === "www.bundestag.de"
    && !u.username && !u.password && !u.port && !u.search && !u.hash ? u.href : null; } catch { return null; }
}
function quelle(q) {
  const s = QUELLEN.find(s => s.id === q?.id);
  if (!s || s.url !== q.url || s.crawlMethod !== q.crawlMethod || s.retrievalPathId !== q.retrievalPathId) return null;
  if (q.rssUrl || q.rssUrls?.length) return null;
  return s;
}
function endpoint(q, html) {
  if (!QUELLEN.includes(q) || q.art !== "ausschuss") fail("quelle");
  const text = String(html).replace(/&quot;/g, '"');
  const values = [...text.matchAll(/"endpoint"\s*:\s*"([^"]+)"/g)].map(m => new URL(m[1], PREFIX).href)
    .filter(url => gueltigerListenpfad(q, url));
  if (new Set(values).size !== 1) fail("listen-endpoint");
  return values[0];
}
function gueltigerListenpfad(q, url) {
  if (q.art !== "ausschuss" || !amtlich(url)) return false;
  const base = PREFIX + "/ajax/filterlist/de" + new URL(q.url).pathname + "/";
  const kennung = url.startsWith(base) ? url.slice(base.length) : "";
  // Zwei Listen tragen einen Namen statt der ersten Nummer. Sie gelten nur genau so, wie sie belegt sind.
  return /^\d+-\d+$/.test(kennung) || Boolean(kennung) && kennung === LISTENKENNUNGEN[q.key];
}
function amtlicheListenUrl(q) {
  const kennung = QUELLEN.includes(q) && LISTENKENNUNGEN[q.key];
  return kennung ? PREFIX + "/ajax/filterlist/de" + new URL(q.url).pathname + "/" + kennung : null;
}
function robots(bytes) {
  const groups = [];
  let group = null;
  for (const line of bytes.toString("utf8").split(/\r?\n/)) {
    const entry = /^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i.exec(line.split("#", 1)[0]);
    if (!entry) continue;
    const [, key, value] = entry;
    switch (key.toLowerCase()) {
      case "user-agent":
        if (!group || group.rules.length) {
          group = { agents: [], rules: [] };
          groups.push(group);
        }
        group.agents.push(value.toLowerCase());
        break;
      case "allow":
      case "disallow":
        if (!group || value && !value.startsWith("/")) fail("robots-format");
        group.rules.push({ allow: key.toLowerCase() === "allow", path: value });
        break;
      case "tdm-reservation":
        if (value !== "0") fail("nutzungsvorbehalt");
        break;
    }
  }
  if (!groups.length) fail("robots-format");
  const specific = groups.filter(g => g.agents.includes("helmutbot"));
  const rules = (specific.length ? specific : groups.filter(g => g.agents.includes("*"))).flatMap(g => g.rules);
  return url => {
    const path = new URL(url).pathname;
    const matching = rules.filter(r => {
      if (!r.path) return false;
      const exact = r.path.endsWith("$"), pattern = exact ? r.path.slice(0, -1) : r.path;
      const literal = pattern.split("*").map(s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*");
      return new RegExp("^" + literal + (exact ? "$" : "")).test(path);
    }).sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow));
    if (matching[0]?.allow === false) fail("robots-gesperrt");
  };
}
function htmlOhneVorbehalt(html) {
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = new Map([...tag.matchAll(/\b(name|content)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)]
      .map(([, k, a, b, c]) => [k.toLowerCase(), (a ?? b ?? c).trim().toLowerCase()]));
    const name = attrs.get("name"), content = attrs.get("content") || "";
    if (name === "tdm-reservation" && content !== "0"
      || ["robots", "helmutbot"].includes(name) && /\b(?:noai|notdm)\b/.test(content)) fail("nutzungsvorbehalt");
  }
  return html;
}
function plenarEinzeltagesordnung(url) {
  return Boolean(amtlich(url) && /\/Tagesordnung-tagesaktuell-(?:Mi|Do|Fr)-\.pdf$/u.test(url));
}
// Adressen, die der belegte Faktenweg einer Quelle abrufen darf (docs/betrieb/bundestag-faktenbetrieb-20261118.md):
// ihre Einstiegsseite, ihre amtliche Liste und die Dateiart ihrer Originale. Die Rechteliste fragt hier nach.
// Welche Datei zur Quelle gehört, sagt die Adresse allein nicht. Das entscheidet `dokumentLinks` anhand der Liste.
function faktenadresse(id, url) {
  const q = QUELLEN.find(q => q.id === id);
  if (!q || amtlich(url) !== url || /%(?:2f|5c|2e|25)|;/i.test(url)) return false;
  if (url === q.url || gueltigerListenpfad(q, url)) return true;
  if (!/^\/resource\/blob\/\d+\/[^/]+\.(?:pdf|ics)$/.test(new URL(url).pathname)) return false;
  return url.endsWith(q.art === "kalender" ? ".ics" : ".pdf")
    && (q.art !== "plenum" || plenarEinzeltagesordnung(url) || PLENUM_DATEIEN.some(datei => url.endsWith(datei)));
}
// Absage der ganzen Sitzung: nur der amtliche Listeneintrag zählt, und nur, wenn zwischen "N. Sitzung" und dem Vermerk nichts
// außer Termin und Öffentlichkeit steht, oder eine eigene Zelle der Zeile genau den Vermerk enthält. Aus dem PDF zählt daneben nur ein
// Satz vor dem ersten TOP, der ausdrücklich die ganze Sitzung nennt (`sitzungFaellt`). Teile und andere Sitzungen zählen nicht.
const ABSAGEVERMERK = "(?:abgesagt|entfällt|aufgehoben)";
const SITZUNG_ABGESAGT = new RegExp("(\\d+)\\.\\s*Sitzung(?:[\\s,:(–—-]|am|dem|den|(?:Mon|Diens|Donners|Frei|Sams|Sonn)tag|Mittwoch|" + datePattern
  + "|\\d{1,2}(?:[.:]\\d{2})?\\s*Uhr|(?:(?:nicht|teilweise)[\\s-]*)?öffentlich)*[\\s,:(–—-]" + ABSAGEVERMERK + "\\s*[).!]*$", "iu");
function listeSagtAb(label, zellen, nummer) {
  const eintrag = label.replace(/\s+PDF(?:\s.*)?$/u, "");
  return Boolean(nummer) && ((eintrag.match(/Sitzung/gi) || []).length === 1 && SITZUNG_ABGESAGT.exec(eintrag)?.[1] === nummer
    || zellen.some(z => new RegExp("^" + ABSAGEVERMERK + "[.!]?$", "iu").test(z)));
}
// Zusätzliche Gründe aus der Liste: "Sitzung entfällt/abgesagt" als eigene Angabe, "verschoben auf …" und Kurzvermerke zur Verlegung.
// Ein Listeneintrag ist kurz und meint seine Sitzung. "neue Uhrzeit" und "musste verschoben werden" zählen darum überall. "Folgetag" kann auch im Sachtitel stehen und zählt nur als Verlegung.
const LISTE_VERLEGT = /(?<!\p{L})(?:neue (?:Uhrzeit|Sitzungszeit)|musste (?:verschoben|verlegt) werden|(?:verschoben|verlegt) auf den Folgetag|auf den Folgetag (?:verschoben|verlegt)|am Folgetag statt)(?!\p{L})|(?<!\p{L})(?:Sitzung|öffentlich|Uhr)(?: (?:am|auf den))? Folgetag(?= ?[).!]*$)|(?<!\p{L})(?:Sitzung|öffentlich|Uhr) (?:wurde|wird|ist) (?:verschoben|verlegt)(?!\p{L}| (?:in|auf|ins) )/iu;
function listeAendert(label, zellen, nummer) {
  const angaben = [label.replace(/\s+PDF(?:\s.*)?$/u, ""), ...zellen];
  const lesarten = angaben.flatMap(a => [a, a.replace(/\u2011/gu, "-").replace(/\s+/gu, " ").trim()]);
  return lesarten.some(a => /(?:^|[–—(,]|\s-)\s*(?:Sitzung )?verschoben auf /iu.test(a) || /(?:[–—]|\s-)\s*Sitzung (?:entfällt|abgesagt)\s*[).!]*$/iu.test(a)
    || LISTE_VERLEGT.test(a)) || Mitteilung.stempel(zellen, nummer) || Mitteilung.verlegt(angaben);
}
function dokumentLinks(q, html) {
  if (!QUELLEN.includes(q)) fail("quelle");
  const rows = q.art === "ausschuss" ? [...String(html).matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)].map(m => m[0]) : [String(html)];
  const docs = [];
  for (const row of rows) for (const m of row.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = new URL(m[1].replace(/&amp;/g, "&"), PREFIX).href;
    if (!amtlich(url) || !/^\/resource\/blob\/\d+\/[^/]+\.(?:pdf|ics)$/i.test(new URL(url).pathname)) continue;
    if (q.art === "kalender" && !url.endsWith(".ics") || q.art !== "kalender" && !url.endsWith(".pdf")) continue;
    const einzeltag = q.art === "plenum" && plenarEinzeltagesordnung(url);
    if (q.art === "plenum" && !einzeltag && !PLENUM_DATEIEN.some(datei => url.endsWith(datei))) continue;
    const label = plain(m[2]);
    // Anlagen zum Kurzprotokoll stehen in manchen Listen neben den Tagesordnungen, gehören aber nicht dazu.
    if (q.art === "ausschuss" && /Kurzprotokoll/u.test(label)) continue;
    if (einzeltag && !/\(\d+\.\s*Sitzung\)\s*$/u.test(label)) continue;
    const date = plain(row.match(/<td\b[^>]*>([\s\S]*?)<\/td>/i)?.[1]);
    const number = /\b(\d+)\.\s*Sitzung/.exec(label)?.[1] || null;
    // Ausdruecklicher Listenbeleg der Fassung: "N. Ergaenzungs-/Aenderungsmitteilung".
    // Die Nummer und die Art stehen bereits im amtlichen Linktext; der PDF-Header
    // traegt sie nicht immer maschinenlesbar. Beides bleibt als Hinweis erhalten.
    const fassung = /\b(\d+)\.\s*(Ergänzungs|Änderungs)/.exec(label);
    const revision = fassung ? +fassung[1] : 0;
    const revisionHint = fassung ? (fassung[2].startsWith("Erg") ? "ergaenzung" : "aenderung") : null;
    const meetingDay = datum((new RegExp(`(?:dem|den)\\s+(${datePattern})`).exec(label) || SITZUNGSTAG.exec(label))?.[1] || "");
    // Die Liste nennt eine Absage teils nur im Linktext oder in einer Nachbarspalte derselben Zeile.
    const zellen = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(z => plain(z[1]));
    const abgesagt = q.art === "ausschuss" && (listeSagtAb(label, zellen, number) || listeAendert(label, zellen, number));
    const listedTimes = q.art === "ausschuss" ? [...new Set([...label.replace(STAND_ANGABE, "").replace(ZEITSPANNE, "$1 Uhr").matchAll(new RegExp(UHRZEIT, "g"))]
      .map(m => `${+m[1]}:${m[2] || m[3] || "00"}`))] : [];
    docs.push({ url, listedDay: datum(date), listedMeeting: number, meetingDay, ...(abgesagt ? { abgesagt } : {}),
      ...(listedTimes.length ? { listedTimes } : {}),
      revision, revisionHint,
      visibility: /nicht[\s-]*öffentlich/i.test(label) ? "nichtoeffentlich"
        : /teilweise\s*öffentlich/i.test(label) ? "unbekannt" : /öffentlich/i.test(label) ? "oeffentlich" : "unbekannt" });
  }
  const unique = [...new Map(docs.map(d => [d.url, d])).values()];
  if (!unique.length) fail("dokumentliste-leer");
  return unique;
}
function zeit(date, h, m = "0") {
  if (!day(date) || +h > 23 || +m > 59) return null;
  const [jahr, monat, tag] = date.split("-").map(Number);
  const z = require("./kalender/zeitzonen").wanduhrZuUtc({ jahr, monat, tag, stunde: +h, minute: +m, sekunde: 0 }, "Europe/Berlin");
  if (z.hinweis) return null;
  return new Date(z.utcMs).toISOString();
}
function sitzungen(text, art) {
  const pattern = art === "plenum" ? /(\d+)\.\s*Sitzung des Deutschen Bundestages/g : /(?:der|Die)\s+(\d+)\.\s*Sitzung/g;
  const matches = [...text.matchAll(pattern)].filter(m => art !== "plenum" || /^\s+am\s/.test(text.slice(m.index + m[0].length)));
  return matches.map((m, i) => {
    const block = text.slice(m.index, Math.min(matches[i + 1]?.index ?? text.length, m.index + 1400));
    const termin = `(${datePattern})\\s*,\\s*${UHRZEIT}`;
    const d = new RegExp(`(?:dem|den)\\s+${termin}`).exec(block)
      // Der Verteidigungsausschuss schreibt "findet statt am Mittwoch, 16. Dezember 2026, 9:30 Uhr".
      || art === "ausschuss" && new RegExp(`findet\\s+statt\\s+am\\s+\\p{L}+,\\s*${termin}`, "u").exec(block);
    return { number: m[1], day: d ? datum(d[1]) : null,
      startsAt: d ? zeit(datum(d[1]), d[2], d[3] || d[4]) : null, timezone: "Europe/Berlin" };
  });
}
function tagesordnung(q, link, bytes, pages) {
  if (!QUELLEN.includes(q) || !amtlich(link?.url) || !Array.isArray(pages) || !pages.length
    || pages.some(p => typeof p !== "string") || pages.join("\n").length > 160000 || !Buffer.isBuffer(bytes)) fail("pdf-eingabe");
  const text = pages.join("\n\f\n"), header = text.slice(0, 2400);
  const versionDay = datum(new RegExp(`(?:Berlin,\\s*den|Stand:)\\s*(${datePattern})`).exec(header)?.[1] || "");
  const publishedDay = q.art === "ausschuss" ? link.listedDay || null : null;
  const meetings = sitzungen(header, q.art), conflicts = [];
  if (q.art === "ausschuss" && !publishedDay) conflicts.push("publikationstag-unbekannt");
  if (!versionDay) conflicts.push("fassungsdatum-unbekannt");
  if (!meetings.length || meetings.some(m => !m.day || !m.startsAt)) conflicts.push("sitzung-nicht-eindeutig-gelesen");
  const einzeltag = q.art === "plenum" && plenarEinzeltagesordnung(link.url);
  if ((q.art === "ausschuss" && link.listedMeeting && meetings[0]?.number !== link.listedMeeting)
    || (einzeltag && (meetings.length !== 1 || meetings[0].number !== link.listedMeeting)))
    conflicts.push("sitzungsnummer-widerspruch");
  if (publishedDay && versionDay && publishedDay < versionDay) conflicts.push("publikationstag-widerspruch");
  if (link.meetingDay && meetings[0]?.day !== link.meetingDay) conflicts.push("sitzungstag-widerspruch");
  const revision = /\b(\d+)\.\s*(?:Änderungs-\/)?(?:Ergänzungs|Änderungs)mitteilung/.exec(header);
  const revisionNumber = revision ? +revision[1] : 0;
  // Ein ausdruecklicher Listenbeleg ("N. Ergaenzungs-/Aenderungsmitteilung") gilt
  // auch dann, wenn der PDF-Header die Fassungsnummer nicht maschinenlesbar
  // traegt. Widerspruch nur, wenn BEIDE Seiten eine Nummer nennen und abweichen.
  const fassungsnummer = Math.max(revisionNumber, link.revision || 0);
  if (revisionNumber && link.revision && revisionNumber !== link.revision)
    conflicts.push("fassungsnummer-widerspruch");
  // Eine abgesagte Sitzung hat keinen Beginn mehr. Der bestehende Konflikt hält sie überall zurück, ohne neues Speicherformat.
  if (q.art === "ausschuss" && !conflicts.includes("sitzung-nicht-eindeutig-gelesen") && link.abgesagt)
    conflicts.push("sitzung-nicht-eindeutig-gelesen");
  // Nennt die Liste eine andere Uhrzeit als das Original, bleibt das am Dokument stehen. Die Liste wird teils nachgezogen, das Original
  // nicht: Erst eine Mitteilung mit genau dieser Uhrzeit löst den Widerspruch (`parlamentsbelege-produkt`).
  const beginn = meetings[0]?.startsAt, listedTimes = link.listedTimes || [];
  const beginnLautListe = beginn && listedTimes.length === 1 ? zeit(meetings[0].day, ...listedTimes[0].split(":")) : null;
  if (listedTimes.length > 1 && !conflicts.includes("sitzung-nicht-eindeutig-gelesen")) conflicts.push("sitzung-nicht-eindeutig-gelesen");
  const neufassung = /wird wie folgt neu gefasst\s*:/.test(header);
  const gelesen = q.art === "ausschuss" && fassungsnummer && !neufassung && meetings.length === 1 && beginn ? Mitteilung.lies(text) : null;
  const ergaenzung = gelesen?.nummer === fassungsnummer ? gelesen : null;
  const beginnVorher = ergaenzung?.vorher ? zeit(meetings[0].day, ...ergaenzung.vorher) : null;
  const markers = [...text.matchAll(/(?:Tagesordnungspunkt\s+(\d+[a-z]?)|Einziger Tagesordnungspunkt)/g)];
  const bloecke = markers.map((m, i) => text.slice(m.index + m[0].length, markers[i + 1]?.index ?? text.length));
  // Steht vor dem ersten TOP, dass die Sitzung nicht wie angekündigt stattfindet, trägt sie keinen Termin.
  if (q.art === "ausschuss" && !ergaenzung && !conflicts.includes("sitzung-nicht-eindeutig-gelesen")
    && Mitteilung.sitzungFaellt(text.slice(0, markers[0]?.index), meetings[0]?.number)) conflicts.push("sitzung-nicht-eindeutig-gelesen");
  // Ein Vermerk wie "- abgesetzt -" nimmt seinem TOP Drucksachen und Fristen, ebenso jedem TOP und jeder Drucksache, die er nennt.
  const topNummer = m => m[1] ? String(parseInt(m[1], 10)) : "einzig";
  const absetzungen = q.art === "ausschuss" ? [text.slice(0, markers[0]?.index), ...bloecke].flatMap((b, i) => {
    const a = Mitteilung.absetzung(b);
    return a ? [...a.punkte, ...a.drucksachen, ...(i ? [topNummer(markers[i - 1])] : [])] : [];
  }) : [];
  const tops = markers.map((m, i) => {
    const block = bloecke[i], abgesetzt = absetzungen.includes(topNummer(m));
    const references = abgesetzt ? [] : drucksachen(block).filter(nr => !absetzungen.includes(nr));
    // Nur ausdruecklich bezeichnete Fristen; Tagesdatum bleibt ein Tag ohne Uhrzeit.
    const deadlines = abgesetzt ? [] : [...block.matchAll(new RegExp(`(Voten angefordert für den:|Votenfrist:|Frist für die Abgabe der Voten:|Stellungnahmen bis:)\\s*(${datePattern})(?:\\s*,\\s*(\\d{1,2})[.:](\\d{2})\\s*Uhr)?`, "g"))]
      .map(d => ({ kind: d[1], day: datum(d[2]), at: d[3] ? zeit(datum(d[2]), d[3], d[4]) : null,
        timezone: d[3] ? "Europe/Berlin" : null })).filter(d => d.day);
    return { number: m[1] || "einzig", references, deadlines, textHash: hash(block) };
  });
  // Bei einer Änderungsangabe ohne eindeutig abgegrenzten TOP trägt die
  // Einzeldatei keinen positiven Befassungsbeleg.
  const references = einzeltag && /\b(?:abgesetzt|entfällt|entfallen|gestrichen|abgesagt)\b/iu.test(text) ? []
    : drucksachen(text).filter(nr => markers.length || !absetzungen.includes(nr));
  // Römische Plenar-TOPs/Unterpunkte werden nur als Kennungen erfasst; keine
  // automatische Zuordnung einer gemeinsamen Beratung zu einem einzelnen Tag.
  const plenumTops = q.art === "plenum" ? [...text.matchAll(/(?:^|\n)[^\n]*?\b([IVX]+\.(?:\d+)?(?:[ \t]*[a-z]\))?)[ \t]+(?=\S)/g)]
    .map(m => ({ number: m[1].replace(/[ \t]*([a-z]\))$/, " $1") })) : [];
  return { url: link.url, byteHash: hash(bytes), textHash: hash(text), publishedDay, versionDay,
    listedMeeting: link.listedMeeting, revision: fassungsnummer,
    changeKind: neufassung ? "neufassung" : !fassungsnummer ? "grundfassung" : ergaenzung ? "ergaenzung" : "aenderung",
    visibility: link.visibility, meetings, tops, plenumTops, references, conflicts,
    parser: PDF_PARSER, fullTextStored: false,
    // Nur wenn vorhanden: Fassungen ohne abweichende Uhrzeit behalten genau das bisherige Speicherformat.
    ...(beginnLautListe && beginnLautListe !== beginn ? { beginnLautListe } : {}), ...(beginnVorher ? { beginnVorher } : {}) };
}
function kalender(q, link, bytes) {
  if (!QUELLEN.includes(q) || q.art !== "kalender" || !Buffer.isBuffer(bytes) || bytes.length > MAX_BYTES) fail("ics-eingabe");
  const ICAL = require("ical.js");
  let root;
  try { root = new ICAL.Component(ICAL.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))); }
  catch { fail("ics-format"); }
  if (root.name !== "vcalendar") fail("ics-format");
  const components = root.getAllSubcomponents("vevent");
  if (!components.length || components.length > 100) fail("ics-anzahl");
  const events = components.map(c => {
    // Oeffentliche Sitzungswochen sind keine individuellen Einladungen.
    if (["attendee", "organizer", "rrule", "rdate", "recurrence-id", "attach", "url"].some(p => c.hasProperty(p)) || c.getAllSubcomponents().length) fail("ics-fremdstruktur");
    for (const key of ["uid", "dtstart", "dtend", "summary"]) if (c.getAllProperties(key).length !== 1) fail("ics-pflichtfeld");
    const start = c.getFirstPropertyValue("dtstart"), end = c.getFirstPropertyValue("dtend");
    if (!start?.isDate || !end?.isDate || !day(start.toString()) || !day(end.toString()) || start.toString() >= end.toString()) fail("ics-zeit");
    if (c.getFirstPropertyValue("summary") !== "Sitzungswoche Deutscher Bundestag") fail("ics-thema");
    const uid = c.getFirstPropertyValue("uid");
    if (typeof uid !== "string" || !uid.trim() || uid.length > 300) fail("ics-uid");
    return { uidHash: hash(uid), startDay: start.toString(), endDayExclusive: end.toString(),
      allDay: true, kind: "sitzungswoche", status: c.getFirstPropertyValue("status") === "CANCELLED" ? "abgesagt" : "geplant" };
  });
  if (new Set(events.map(e => e.uidHash)).size !== events.length) fail("ics-uid-mehrdeutig");
  return { url: link.url, byteHash: hash(bytes), publishedDay: null, events, fullTextStored: false };
}
function fasseZusammen(documents) {
  const groups = new Map();
  for (const doc of documents) {
    // Eine Plenartagesordnung kann mehrere getrennte Sitzungen belegen.
    // Deren Beginn bleibt an genau die jeweilige Sitzung gebunden.
    for (const meeting of doc.meetings?.length ? doc.meetings : [null]) {
      const key = meeting?.day ? `${doc.listedMeeting || meeting.number}|${meeting.day}` : doc.url;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ doc, meeting });
    }
  }
  return [...groups.entries()].map(([key, entries]) => {
    const rows = entries.slice().sort((a, b) => a.doc.revision - b.doc.revision || String(a.doc.publishedDay).localeCompare(String(b.doc.publishedDay)));
    const ordered = rows.map(r => r.doc);
    const conflicts = [...new Set(ordered.flatMap(d => d.conflicts))];
    const revisions = ordered.map(d => d.revision), max = Math.max(...revisions);
    if (new Set(revisions).size !== revisions.length) conflicts.push("mehrere-fassungen-gleichen-ranges");
    if (!revisions.includes(0) || Array.from({ length: max + 1 }, (_, i) => i).some(n => !revisions.includes(n))) conflicts.push("fassungskette-unvollstaendig");
    if (["publishedDay", "versionDay"].some(key => {
      const dates = ordered.map(d => d[key]).filter(Boolean);
      return dates.some((d, i) => i && d < dates[i - 1]);
    })) conflicts.push("fassungsdatum-rangkonflikt");
    const last = ordered.at(-1), resolved = !conflicts.length;
    const reset = ordered.findLastIndex(d => ["grundfassung","neufassung"].includes(d.changeKind));
    const current = ordered.slice(Math.max(0,reset));
    const needsReview = current.some(d => d.changeKind === "aenderung");
    // Gemeinsame TOPs eines Mehrsitzungsdokuments bleiben am Original;
    // ohne eigene Zuordnung darf daraus kein TOP je Sitzung entstehen.
    const versions = ordered.flatMap((d,i) => (d.meetings.length <= 1 ? d.tops : []).map(t => ({ ...t, sourceUrl: d.url,
      byteHash: d.byteHash, revision: d.revision, superseded: i < reset })));
    return { key, documents: ordered.map(d => ({ url: d.url, byteHash: d.byteHash, revision: d.revision })),
      conflicts, startsAt: resolved ? rows.at(-1).meeting?.startsAt || null : null,
      // Nur ein ausdrueckliches "neu gefasst" ersetzt die alte Tagesordnung.
      // Ergänzungen erhalten frühere TOPs. Unklare Änderungen/Nummernkonflikte
      // haben ausschliesslich historische Belege, keine aktuelle TOP-Liste.
      tops: resolved && !needsReview ? versions.filter(t => !t.superseded) : [], topVersions: versions,
      state: resolved ? (needsReview ? "aenderung-pruefen" : "geplant") : "ungeklaert",
      visibility: new Set(ordered.map(d => d.visibility)).size === 1 ? last.visibility : "unbekannt" };
  });
}
function baueStand(q, documents, retrievedAt, listHash) {
  if (!QUELLEN.includes(q) || !Array.isArray(documents) || !documents.length || documents.length > MAX_DOCS
    || !Number.isFinite(Date.parse(retrievedAt)) || !/^[a-f0-9]{64}$/.test(listHash)) fail("stand");
  documents.forEach(d => pruefeDokument(q, d));
  const base = { version: STAND_VERSION, sourceId: q.id, sourceUrl: q.url, key: q.key, art: q.art,
    publisher: "Deutscher Bundestag", listHash, documents,
    meetings: q.art === "kalender" ? [] : fasseZusammen(documents),
    // Keine Vollstaendigkeitsbehauptung aus einem begrenzten Listenfenster.
    coverage: "partial", plannedIsDecision: false, personalAttendanceRequired: false };
  const standHash = hash(base), time = new Date(retrievedAt).toISOString();
  return { ...base, standHash, retrievedAt: time, belegHash: hash([standHash, time]) };
}
function pruefeDokument(q, d) {
  const zeitstempel = s => typeof s === "string" && Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;
  const keys = q.art === "kalender" ? ["url", "byteHash", "publishedDay", "events", "fullTextStored"]
    : ["url", "byteHash", "textHash", "publishedDay", "versionDay", "listedMeeting", "revision", "changeKind", "visibility",
      "meetings", "tops", "plenumTops", "references", "conflicts", "parser", "fullTextStored",
      ...["beginnLautListe", "beginnVorher"].filter(k => q.art === "ausschuss" && zeitstempel(d?.[k]))];
  const exact = (value, names) => value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).sort().join() === names.slice().sort().join();
  const sha = s => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
  const nummer = n => typeof n === "string" && /^\d{1,4}$/.test(n);
  if (!exact(d, keys) || !amtlich(d.url) || !/^\/resource\/blob\/\d+\/[^/]+\.(pdf|ics)$/.test(new URL(d.url).pathname)
    || !sha(d.byteHash) || d.fullTextStored !== false || d.publishedDay !== null && !day(d.publishedDay)) fail("dokument-bindung");
  if (q.art === "kalender") {
    if (!d.url.endsWith(".ics") || d.publishedDay !== null || !Array.isArray(d.events) || d.events.length > 100) fail("dokument-bindung");
    for (const e of d.events) if (!exact(e, ["uidHash","startDay","endDayExclusive","allDay","kind","status"])
      || !sha(e.uidHash) || !day(e.startDay) || !day(e.endDayExclusive) || e.startDay >= e.endDayExclusive
      || e.allDay !== true || e.kind !== "sitzungswoche" || !["geplant","abgesagt"].includes(e.status)) fail("dokument-bindung");
    return;
  }
  if (!d.url.endsWith(".pdf") || !sha(d.textHash) || d.versionDay !== null && !day(d.versionDay)
    || d.listedMeeting !== null && !nummer(d.listedMeeting)
    || !Number.isInteger(d.revision) || d.revision < 0 || d.revision > 30
    || !["grundfassung","ergaenzung","aenderung","neufassung"].includes(d.changeKind) || !["oeffentlich","nichtoeffentlich","unbekannt"].includes(d.visibility)
    || !Array.isArray(d.meetings) || d.meetings.length > 12 || !Array.isArray(d.tops) || d.tops.length > 100
    || !Array.isArray(d.plenumTops) || d.plenumTops.length > 200 || !Array.isArray(d.references) || d.references.length > 300
    || d.references.some(r => !/^\d{1,2}\/\d{1,7}$/.test(r)) || !Array.isArray(d.conflicts) || d.conflicts.length > 20
    || d.conflicts.some(c => !PDF_CONFLICTS.includes(c)) || d.parser !== PDF_PARSER) fail("dokument-bindung");
  for (const m of d.meetings) if (!exact(m,["number","day","startsAt","timezone"]) || !nummer(m.number)
    || m.day !== null && !day(m.day) || m.startsAt !== null && !zeitstempel(m.startsAt) || m.timezone !== "Europe/Berlin") fail("dokument-bindung");
  for (const t of d.tops) {
    if (!exact(t,["number","references","deadlines","textHash"]) || typeof t.number !== "string" || !/^(?:\d{1,4}[a-z]?|einzig)$/.test(t.number)
      || !sha(t.textHash)
      || !Array.isArray(t.references) || t.references.length > 100 || t.references.some(r => !/^\d{1,2}\/\d{1,7}$/.test(r))
      || !Array.isArray(t.deadlines) || t.deadlines.length > 30) fail("dokument-bindung");
    for (const f of t.deadlines) if (!exact(f,["kind","day","at","timezone"]) || !["Voten angefordert für den:","Votenfrist:","Frist für die Abgabe der Voten:","Stellungnahmen bis:"].includes(f.kind)
      || !day(f.day) || f.at !== null && !zeitstempel(f.at) || f.timezone !== (f.at ? "Europe/Berlin" : null)) fail("dokument-bindung");
  }
  for (const t of d.plenumTops) if (!exact(t,["number"]) || typeof t.number !== "string"
    || t.number.length > 40 || !PLENUM_TOP.test(t.number)) fail("dokument-bindung");
}
function leseStand(stand) {
  const q = QUELLEN.find(q => q.id === stand?.sourceId);
  if (!q || stand.version !== STAND_VERSION || !same(stand, baueStand(q, stand.documents, stand.retrievedAt, stand.listHash))) fail("stand-bindung");
  return stand;
}
function listenQuittung(stand, nachweis) {
  const q = QUELLEN.find(q => q.id === stand.sourceId);
  const { url, ursprungBelegHash, ursprungGelesenAm } = nachweis || {};
  if (!q || !gueltigerListenpfad(q, url)) fail("listenbindung");
  if (!same(nachweis, { url })) {
    const alter = typeof ursprungGelesenAm === "string" ? Date.parse(stand.retrievedAt) - Date.parse(ursprungGelesenAm) : NaN;
    if (url !== amtlicheListenUrl(q) || !same(nachweis, { url, http: 503, ursprungBelegHash, ursprungGelesenAm })
      || !/^[a-f0-9]{64}$/.test(ursprungBelegHash || "") || ursprungBelegHash === stand.belegHash
      || !(alter > 0 && alter <= MAX_LISTENBELEG_ALTER)) fail("listenersatz-bindung");
  }
  const basis = { version: 1, sourceId: stand.sourceId, belegHash: stand.belegHash, listHash: stand.listHash, nachweis };
  return { ...basis, hash: hash(basis) };
}
function teilstand(q, snapshot, dokument, geprueftAm) {
  pruefeDokument(q, dokument);
  if (!/^[a-f0-9]{64}$/.test(snapshot) || !Number.isFinite(Date.parse(geprueftAm))
    || new Date(geprueftAm).toISOString() !== geprueftAm) fail("teilstand-bindung");
  const basis = { version: 1, sourceId: q.id, snapshot, geprueftAm, dokument };
  return { ...basis, hash: hash(basis) };
}

function speicher({ request, storeId, now = Date.now, deadlineMs = Infinity, signal }) {
  if (typeof request !== "function" || !/^[a-zA-Z0-9_-]{1,100}$/.test(storeId || "") || storeId.includes("-p-")) fail("speicher-konfiguration");
  const check = () => { signal?.throwIfAborted(); if (now() >= deadlineMs) fail("zeitbudget"); };
  const id = h => { if (!/^[a-f0-9]{64}$/.test(h || "")) fail("belegkennung"); return storeId + "-bt-terminstand-" + h; };
  async function lesen(belegHash) {
    check();
    const rows = await request(`/rest/v1/helmut_store?id=eq.${id(belegHash)}&select=id,data`);
    check();
    if (!Array.isArray(rows) || rows.length > 1) fail("speicher-leseantwort");
    if (!rows.length) return null;
    const s = leseStand(rows[0].data);
    if (rows[0].id !== id(belegHash) || s.belegHash !== belegHash) fail("speicher-bindung");
    return s;
  }
  const teilPrefix = snapshot => {
    if (!/^[a-f0-9]{64}$/.test(snapshot || "")) fail("teilstand-bindung");
    return storeId + "-bt-originalteil-" + snapshot + "-";
  };
  const teilId = (snapshot, url) => teilPrefix(snapshot) + hash(url);
  const leseTeil = (q, snapshot, r) => {
    const d = r?.data;
    if (!d?.dokument || r.id !== teilId(snapshot, d.dokument.url)
      || !same(d, teilstand(q, snapshot, d.dokument, d.geprueftAm))
      || Date.parse(d.geprueftAm) > now()) fail("teilstand-bindung");
    return d;
  };
  // Eigene Quittung neben dem unveränderten Terminstand. Alte Leser können
  // weiterhin alle Terminbelege nutzen, auch während eines getrennten Rollouts.
  const listenId = stand => `${storeId}-bt-listennachweis-${leseStand(stand).belegHash}`;
  async function leseListenNachweis(stand) {
    const rowId = listenId(stand);
    check();
    const rows = await request(`/rest/v1/helmut_store?id=eq.${rowId}&select=id,data&limit=2`);
    check();
    if (!Array.isArray(rows) || rows.length > 1) fail("listennachweis-leseantwort");
    if (!rows.length) return null;
    const { id, data } = rows[0];
    if (id !== rowId || !same(data, listenQuittung(stand, data?.nachweis))) fail("listennachweis-bindung");
    return data.nachweis;
  }
  return { lesen, leseListenNachweis, async sichereListenNachweis(stand, nachweis) {
    const data = listenQuittung(stand, nachweis);
    const rowId = listenId(stand);
    const vorhanden = await leseListenNachweis(stand);
    if (vorhanden) {
      if (!same(vorhanden, nachweis)) fail("listennachweis-konflikt");
      return;
    }
    check();
    try { await request("/rest/v1/helmut_store?select=id", { method: "POST",
      headers: { Prefer: "return=representation" }, body: JSON.stringify({ id: rowId, data }) }); }
    catch { /* Auch hier entscheidet ausschließlich der gespeicherte Beleg. */ }
    if (!same(await leseListenNachweis(stand), nachweis)) fail("listennachweis-unbestaetigt");
  }, async sichern(stand) {
    leseStand(stand);
    if (Buffer.byteLength(JSON.stringify(stand)) > 512 * 1024) fail("standlimit");
    const before = await lesen(stand.belegHash);
    if (before && !same(before, stand)) fail("speicher-konflikt");
    if (!before) {
      check();
      try { await request("/rest/v1/helmut_store?select=id", { method: "POST",
        headers: { Prefer: "return=representation" }, body: JSON.stringify({ id: id(stand.belegHash), data: stand }) }); }
      catch { /* Verlorene Schreibantwort nur durch exakten Readback aufloesen. */ }
    }
    const after = await lesen(stand.belegHash);
    if (!after || !same(after, stand)) fail("persistenz-unbestaetigt");
    return { ok: true, standHash: stand.standHash, belegHash: stand.belegHash };
  }, async leseVorgaenger(q, vorZeit) {
    check();
    const rows = await request(`/rest/v1/helmut_store?id=like.${storeId}-bt-terminstand-*`
      + `&data-%3E%3EsourceId=eq.${q.id}&data-%3E%3EretrievedAt=lt.${encodeURIComponent(vorZeit)}`
      + "&select=id,data&order=data-%3E%3EretrievedAt.desc&limit=2");
    check();
    if (!Array.isArray(rows) || rows.length > 2) fail("speicher-leseantwort");
    const checked = rows.map(r => {
      const d = leseStand(r.data);
      if (r.id !== id(d.belegHash) || d.sourceId !== q.id || d.retrievedAt >= vorZeit) fail("speicher-bindung");
      return d;
    });
    if (checked.length === 2 && checked[0].retrievedAt === checked[1].retrievedAt
      && checked[0].belegHash !== checked[1].belegHash) return null;
    return checked[0] || null;
  }, async leseTeile(q, snapshot) {
    check();
    const rows = await request(`/rest/v1/helmut_store?id=like.${teilPrefix(snapshot)}*&select=id,data&limit=${MAX_DOCS + 1}`);
    check();
    if (!Array.isArray(rows) || rows.length > MAX_DOCS) fail("teilstand-leseantwort");
    return rows.map(r => leseTeil(q, snapshot, r));
  }, async sichereTeil(q, vor) {
    check();
    const rowId = teilId(vor.snapshot, vor.dokument.url);
    if (!same(vor, teilstand(q, vor.snapshot, vor.dokument, vor.geprueftAm))
      || Buffer.byteLength(JSON.stringify(vor)) > 128 * 1024) fail("teilstand-bindung");
    let rows;
    try {
      rows = await request("/rest/v1/helmut_store?select=id,data", { method: "POST",
        headers: { Prefer: "return=representation" }, body: JSON.stringify({ id: rowId, data: vor }) });
    } catch { /* Bei verlorener Schreibantwort entscheidet der exakte Readback. */ }
    check();
    if (!Array.isArray(rows) || rows.length !== 1) {
      rows = await request(`/rest/v1/helmut_store?id=eq.${rowId}&select=id,data`);
      check();
    }
    if (rows?.length !== 1 || !same(leseTeil(q, vor.snapshot, rows[0]), vor)) fail("teilstand-unbestaetigt");
  } };
}
function codeNutzungsbeleg(sourceId) {
  // Der Rechtsbeleg erzeugt keine Legacy-Quelle und keine Katalogaktivierung.
  const sources = require("./quellenarchitektur/seeds/fach-parteiquellen").BUNDESTAG_TERMINE_NUTZUNGSBELEGE;
  const matches = sources.filter(s => s.id === sourceId);
  return matches.length === 1 ? matches[0] : null;
}
function nutzungsfreigabe(q, source = codeNutzungsbeleg(q.id)) {
  const policy = source?.usagePolicy;
  return source?.id === q.id && source.url === q.url
    && source.preparedOnly !== true && source.rightsReviewRequired === false
    && policy?.commercialUseApproved === true && policy.scope === "structured_parliamentary_facts"
    && policy.fullTextAllowed === false && policy.imagesAllowed === false && policy.aiTrainingAllowed === false
    && Array.isArray(policy.evidenceUrls) && policy.evidenceUrls.length > 0
    && policy.evidenceUrls.every(url => typeof url === "string" && /^https:\/\//.test(url));
}
function freigabe(q, katalog, source = codeNutzungsbeleg(q?.id)) {
  const s = quelle(q), paths = katalog?.retrievalPaths;
  if (!s || !Array.isArray(paths) || !Array.isArray(katalog.packages) || !Array.isArray(katalog.packagePaths)) return false;
  const matches = paths.filter(p => p.id === s.retrievalPathId);
  if (matches.length !== 1) return false;
  const p = matches[0];
  return p.url === s.url && p.method === s.crawlMethod && ["needs_review", "healthy", "degraded"].includes(p.status)
    && p.legacy_source_id === s.id && p.publisher_id === "publisher-bundestag.de"
    && p.activation_mode === "auto"
    && katalog.packages.some(pkg => pkg.id === s.packageId && pkg.status === "active")
    && katalog.packagePaths.some(link => link.package_id === s.packageId && link.retrieval_path_id === p.id)
    && nutzungsfreigabe(s, source);
}
async function aufnahme(qInput, { katalog, fetchUrl, pdfText = require("./quellen-bundestag-termine-pdf").lesen,
  save, reserveOriginal, rightsForSource = codeNutzungsbeleg, now = Date.now, deadlineMs, signal,
  auftragId = null, teilspeicher = null, originaleWiederverwendenSeit = null } = {}) {
  const q = quelle(qInput);
  if (!q) fail("quelle");
  const rechte = rightsForSource(qInput.id);
  if (!freigabe(qInput, katalog, rechte)) return { ok: false, uebersprungen: true, grund: "bundestag-termine-rechte-oder-aktivierung-offen" };
  if (typeof save !== "function" || typeof fetchUrl !== "function" || typeof reserveOriginal !== "function") fail("adapter-fehlt");
  const check = () => { signal?.throwIfAborted(); if (!Number.isFinite(deadlineMs) || now() >= deadlineMs) fail("zeitbudget"); };
  const get = async (url) => {
    check(); if (!amtlich(url)) fail("url");
    const result = await fetchUrl(url, 0, { allowedHost: "bundestag.de", abbruchSignal: signal,
      deadlineMs, now, meldeStatus: true, binary: true, maxBytes: MAX_BYTES, bundestagFakten: true, faktenweg: q.id });
    check();
    if (result?.status !== 200 || result.finalUrl !== url) fail("antwort");
    const bytes = result.bytes;
    if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > MAX_BYTES) fail("antwortlimit");
    return bytes;
  };
  const erlaubt = robots(await get(PREFIX + "/robots.txt"));
  erlaubt(q.url);
  let listUrl = q.url, listeVorher, listenErsatz, ersatzAusloeser;
  let list;
  try { list = await get(q.url); }
  catch (error) {
    // Die HTML-Seite benennt den Listenweg. Nur eine exakt belegte frühere
    // Fassung kann ihre Ermittlung bei einem isolierten HTTP 503 ersetzen.
    if (error?.statusCode !== 503 || error.retryAfterMs !== undefined || error.retryAfterVorhanden
      || error.anbieterVertagung || !amtlicheListenUrl(q) || !teilspeicher?.leseVorgaenger
      || !teilspeicher.leseListenNachweis || !teilspeicher.sichereListenNachweis
      || Number.isFinite(originaleWiederverwendenSeit)) throw error;
    check();
    const vor = await teilspeicher.leseVorgaenger(q, new Date(now() + 1).toISOString());
    check();
    if (!vor) throw error;
    listeVorher = leseStand(vor);
    const vorherigerListenNachweis = await teilspeicher.leseListenNachweis(listeVorher);
    check();
    const ursprungGelesenAm = vorherigerListenNachweis?.ursprungGelesenAm ?? listeVorher.retrievedAt;
    const alter = now() - Date.parse(ursprungGelesenAm);
    if (listeVorher.sourceId !== q.id || vorherigerListenNachweis?.url !== amtlicheListenUrl(q)
      || !(alter > 0 && alter <= MAX_LISTENBELEG_ALTER)
      || listeVorher.meetings.some(m => m.conflicts.length)) throw error;
    listUrl = amtlicheListenUrl(q);
    ersatzAusloeser = error;
    listenErsatz = { url: listUrl, http: 503, ursprungGelesenAm,
      ursprungBelegHash: vorherigerListenNachweis.ursprungBelegHash ?? listeVorher.belegHash };
  }
  if (q.art === "ausschuss") {
    if (!listenErsatz) listUrl = endpoint(q, htmlOhneVorbehalt(list.toString("utf8")));
    erlaubt(listUrl);
    list = await get(listUrl);
  }
  const listHtml = htmlOhneVorbehalt(list.toString("utf8"));
  const links = dokumentLinks(q, listHtml);
  // Neueste Sitzung samt allen im Fenster sichtbaren Ergänzungen/Änderungen.
  // Niemals acht beliebige Einzeldateien als vollstaendige Kette ausgeben.
  const latest = links.slice().sort((a,b) => String(b.meetingDay || "").localeCompare(String(a.meetingDay || ""))
    || Number(b.listedMeeting || 0) - Number(a.listedMeeting || 0))[0];
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year:"numeric",month:"2-digit",day:"2-digit" }).format(new Date(now()));
  const upcoming = links.filter(l => l.meetingDay && l.meetingDay >= today);
  const upcomingNumbers = new Set(upcoming.map(l => l.listedMeeting).filter(Boolean));
  const selected = q.art === "ausschuss" ? (upcoming.length
    ? links.filter(l => upcoming.includes(l) || upcomingNumbers.has(l.listedMeeting))
    : links.filter(l => l.listedMeeting === latest.listedMeeting)) : links;
  if (selected.length > MAX_DOCS) fail("dokumentlimit");
  // Die gesamte Auswahl muss erlaubt sein, bevor eine Originalbuchung anfällt.
  for (const link of selected) erlaubt(link.url);
  const listHash = hash(list);
  if (listenErsatz && (!upcoming.length || listHash !== listeVorher.listHash
    || !same(listeVorher.documents.map(d => d.url), selected.map(l => l.url)))) throw ersatzAusloeser;
  if (Number.isFinite(originaleWiederverwendenSeit) && teilspeicher?.leseVorgaenger) {
    const gelesenBis = now();
    const vor = await teilspeicher.leseVorgaenger(q, new Date(gelesenBis + 1).toISOString());
    check();
    if (vor) {
      const stand = leseStand(vor), gelesenAm = Date.parse(stand.retrievedAt);
      if (stand.sourceId === q.id && gelesenAm >= originaleWiederverwendenSeit && gelesenAm <= gelesenBis
        && stand.listHash === listHash && same(stand.documents.map(d => d.url), selected.map(l => l.url))) {
        // Eine alte Fälligkeit holt die bereits bestätigte heutige Beobachtung
        // nach. Der Beleg behält die tatsächliche Abrufzeit.
        return { ok: true, standHash: stand.standHash, belegHash: stand.belegHash,
          documents: stand.documents.length, coverage: "partial", wiederverwendet: true,
          conflicts: stand.meetings.flatMap(m => m.conflicts) };
      }
    }
  }
  const basis = [auftragId, q.id, q.url, rechte.usagePolicy, STAND_VERSION, PDF_PARSER];
  // Innerhalb desselben Auftrags darf sich die Darstellung ändern. Listenweg,
  // sichtbarer Text, sämtliche Originalverweise und die Auswahl bleiben gebunden.
  // Die aktuelle HTML-Antwort bleibt separat über listHash nachvollziehbar.
  const snapshot = teilspeicher && auftragId
    ? hash([...basis, listUrl, plain(listHtml), links, selected]) : null;
  const bestaetigt = new Map();
  async function leseTeile(kennung) {
    const teile = await teilspeicher.leseTeile(q, kennung);
    const urls = new Set();
    for (const d of teile) {
      const url = d.dokument.url;
      if (urls.has(url) || !selected.some(l => l.url === url)
        || !same(d, teilstand(q, kennung, d.dokument, d.geprueftAm)) || Date.parse(d.geprueftAm) > now())
        fail("teilstand-bindung");
      urls.add(url);
      const vorhanden = bestaetigt.get(url);
      if (vorhanden && !same(vorhanden.dokument, d.dokument)) fail("teilstand-bindung");
      if (!vorhanden || d.geprueftAm < vorhanden.geprueftAm) bestaetigt.set(url, d);
    }
  }
  if (snapshot) {
    await leseTeile(snapshot);
    if (bestaetigt.size < selected.length) await leseTeile(hash([...basis, listHash, selected]));
  }
  const documents = [];
  let aeltesterTeilMs = Infinity;
  for (const link of selected) {
    check();
    const teil = bestaetigt.get(link.url);
    if (teil) {
      documents.push(teil.dokument);
      aeltesterTeilMs = Math.min(aeltesterTeilMs, Date.parse(teil.geprueftAm));
      // Teilstände früherer Jobs bleiben unangetastet. Ein exakt gelesener
      // Teil des aktuellen Auftrags erhält die neue Bindung für weitere Retries.
      if (teil.snapshot !== snapshot)
        await teilspeicher.sichereTeil(q, teilstand(q, snapshot, teil.dokument, teil.geprueftAm));
      continue;
    }
    const quota = await reserveOriginal();
    check();
    if (quota?.erlaubt !== true || quota.geprueft !== true) {
      const tagesgrenze = quota?.geprueft === true && quota.grund === "arbeitslimit-tagesgrenze"
        && Number.isSafeInteger(quota.wartenMs) && quota.wartenMs >= 1000 && quota.wartenMs <= 86400000;
      return { ok: false, zurueckgestellt: true,
        grund: "bundestag-termine-originalquote-nicht-freigegeben", geleseneDokumente: documents.length,
        ...(tagesgrenze ? { langeWarten: true, bundestagAbrufpauseMs: quota.wartenMs } : {}) };
    }
    const bytes = await get(link.url);
    let dokument;
    if (q.art === "kalender") {
      dokument = kalender(q, link, bytes);
    } else {
      let pages;
      try { pages = await pdfText(bytes, { signal }); }
      catch (error) {
        check();
        const grund = ["bundestag-pdf-bytes", "bundestag-pdf-beschaedigt", "bundestag-pdf-seitenlimit",
          "bundestag-pdf-textlimit", "bundestag-pdf-ohne-text"].includes(error?.message)
          ? error.message.slice("bundestag-pdf-".length) : "laufzeit";
        fail("pdf-lesefehler-" + grund);
      }
      dokument = tagesordnung(q, link, bytes, pages);
    }
    check();
    if (snapshot) {
      const zeit = now();
      await teilspeicher.sichereTeil(q, teilstand(q, snapshot, dokument, new Date(zeit).toISOString()));
      aeltesterTeilMs = Math.min(aeltesterTeilMs, zeit);
    }
    documents.push(dokument);
  }
  check();
  const stand = baueStand(q, documents, new Date(Math.min(now(), aeltesterTeilMs)).toISOString(), listHash);
  const vorher = await teilspeicher?.leseVorgaenger?.(q, stand.retrievedAt).catch(() => null);
  check();
  const result = await save(stand, { now, deadlineMs, signal });
  check();
  if (result?.ok !== true || result.standHash !== stand.standHash || result.belegHash !== stand.belegHash) fail("persistenz-unbestaetigt");
  if (q.art === "ausschuss" && teilspeicher?.sichereListenNachweis) {
    try { await teilspeicher.sichereListenNachweis(stand, listenErsatz || { url: listUrl }); }
    catch (error) { if (listenErsatz) throw error; }
  }
  return { ok: true, standHash: stand.standHash, belegHash: stand.belegHash, documents: documents.length, coverage: "partial",
    ...(listenErsatz ? { listenErsatz: true } : {}),
    ...(vorher?.standHash === stand.standHash ? { unveraendertBelegHash: vorher.belegHash } : {}),
    conflicts: stand.meetings.flatMap(m => m.conflicts) };
}
module.exports = { QUELLEN, MAX_DOCS, MAX_BYTES, hash, quelle, datum, endpoint, amtlicheListenUrl, faktenadresse, dokumentLinks, plenarEinzeltagesordnung, tagesordnung,
  kalender, fasseZusammen, baueStand, leseStand, speicher, codeNutzungsbeleg, nutzungsfreigabe, freigabe, aufnahme,
  robots, htmlOhneVorbehalt };
