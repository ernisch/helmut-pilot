"use strict";

// Reden im Plenum aus den DIP-Listen /aktivitaet und /plenarprotokoll-text.
// Rein: kein Netz, kein Speicher. Den Abruf führt dip.js.
//
// Eine Rede wird nur übernommen, wenn ihr Anfang im Protokolltext eindeutig ist:
// gleiche Person, passende Seite, keine zweite Wortmeldung derselben Person dort.
// Sonst entsteht kein Dokument. Lieber keine Rede als ein fremder Text.
const Bezug = require("./dip-bezug");

const JE_PROFIL = 6;       // Reden je Profil und Bezugsart (eigene Person, eigene Themen)
const MAX_PROTOKOLLE = 6;  // Protokolltexte je Abruf, jeder rund 1 MB
const THEMEN_PROTOKOLLE = 3; // jüngste Sitzungen für Reden zu Profilthemen
const NAMEN_JE_ABRUF = 40; // Redner je Personenabfrage, damit die Adresse kurz bleibt
const ART = "Plenarprotokoll";
const PDF = /^https:\/\/dserver\.bundestag\.de\/btp\/(\d{2})\/\1(\d{3})\.pdf(?:#P\.(\d{1,6}))?$/;
const SEITE = /^(\d{1,6})([A-D]?)$/;
const lesbar = (v, max) => typeof v === "string" && v.trim() && v.length <= max && !/[\u0000-\u001f\u007f]/u.test(v);

// Aus, solange der Betreiber die Reden nicht ausdrücklich mit HELMUT_DIP_REDEN=on einschaltet.
function aktiv(env = process.env) {
  return String(env.HELMUT_DIP_REDEN ?? "").trim().toLowerCase() === "on";
}

// Protokollnummer aus der amtlichen PDF-Adresse, sonst null.
function protokollAusUrl(url) {
  const m = PDF.exec(String(url || ""));
  return m && Number(m[2]) > 0 ? { nummer: `${Number(m[1])}/${Number(m[2])}`, seite: m[3] ? Number(m[3]) : null } : null;
}
const redeUrl = id => `https://dip.bundestag.de/aktivit%C3%A4t/-/${id}`;
const seitenlink = (pdfUrl, seite) => `${pdfUrl.replace(/#.*$/, "")}#P.${SEITE.exec(seite)[1]}`;
const fundstelle = rede => `BT-PlPr. ${rede.protokoll}, S. ${rede.seite}`;

// Geprüfte Rede aus einer DIP-Aktivität. Andere Aktivitätsarten und unklare Angaben ergeben null.
function ausAktivitaet(a) {
  const f = a?.fundstelle, id = String(a?.id || ""), seite = String(f?.seite || "").replace(/\s+/g, "");
  if (a?.dokumentart !== ART || !/^Rede(?:$|[ (])/.test(a.aktivitaetsart || "") || !/^[1-9]\d{0,14}$/.test(id)
    || !/^[1-9]\d{0,14}$/.test(String(a.person_id || "")) || !lesbar(a.titel, 300)
    || !/^\d{4}-\d{2}-\d{2}$/.test(a.datum || "") || f?.dokumentart !== ART || f.herausgeber !== "BT"
    || !/^[1-9]\d{0,14}$/.test(String(f.id || "")) || !SEITE.test(seite)) return null;
  const protokoll = protokollAusUrl(f.pdf_url);
  if (!protokoll || protokoll.nummer !== f.dokumentnummer) return null;
  const [name, ...rolle] = a.titel.split(",").map(t => t.trim()).filter(Boolean);
  if (!Bezug.namensschluessel(name)) return null;
  const schlagworte = (Array.isArray(a.deskriptor) ? a.deskriptor : []).map(d => d?.name)
    .filter(n => lesbar(n, 160)).slice(0, 20);
  const vorgaenge = (Array.isArray(a.vorgangsbezug) ? a.vorgangsbezug : []).filter(v => lesbar(v?.titel, 4000));
  return { id, personId: String(a.person_id), redner: name, rolle: rolle.filter(t => t !== "MdB").join(", "),
    datum: a.datum, amtlicherTitel: a.titel, protokollId: String(f.id), protokoll: protokoll.nummer, seite,
    pdfUrl: f.pdf_url.replace(/#.*$/, ""), schlagworte, vorgaenge, original: a };
}

// Seite und Viertel absteigend, damit die jüngste Rede zuerst kommt.
const neuesteZuerst = (a, b) => b.datum.localeCompare(a.datum)
  || Number(SEITE.exec(b.seite)[1]) - Number(SEITE.exec(a.seite)[1]) || b.seite.localeCompare(a.seite) || b.id.localeCompare(a.id);

// Themen zählen am Wortanfang in Schlagworten und Vorgangstiteln aus DIP, nie im Namen der Person.
const themenfeld = r => [...r.schlagworte, ...r.vorgaenge.map(v => v.titel)].join(" ; ");

// Seitenkopf: „Deutscher Bundestag – 21. Wahlperiode – 50. Sitzung. Berlin, …, den 18. Dezember 2025 5845“.
// Jahr und Seitenzahl können ohne Leerzeichen aneinanderstehen.
const SEITENKOPF = /^(\d{1,6})?\s*Deutscher Bundestag\s*[–-]\s*\d+\. Wahlperiode\s*[–-]\s*\d+\. Sitzung\..*?\b(?:19|20)\d\d\s*(\d{1,6}|[IVXLC]+)?$/u;
const NAMENSTEIL = "(?:\\p{Lu}[\\p{L}.'’-]*|von|van|der|den|de|zu|zur|vom|und|h\\.|c\\.)";
const PRAESIDIUM = /^(?:Alters|Vize)?[Pp]räsident(?:in)? [^:]{3,80}:/u;
// Regierung, Bundesrat und Beauftragte sprechen mit Amt statt mit Fraktion.
const AMT = "(?:Bundes|Staats|Minister|Parl|Senator|Erste|Zweite|Wehrbeauftragte|Beauftragte|Präsident)";
const REDNER = new RegExp(`^(${NAMENSTEIL}(?: ${NAMENSTEIL}){1,7}(?: \\([^()]{2,40}\\))?)(?: \\([^()]{2,60}\\)|, ${AMT}[^:()]{0,200}(?:\\([^()]{2,40}\\))?):(?: |$)`, "u");

function verbinde(zeilen) {
  let text = "";
  for (const zeile of zeilen) {
    if (/\p{Ll}-$/u.test(text) && /^\p{Ll}/u.test(zeile) && !/^(?:und|oder|bzw|sowie)\b/u.test(zeile)) text = text.slice(0, -1) + zeile;
    else text += (text ? " " : "") + zeile;
  }
  return text;
}

// Zerlegt den Protokolltext in Wortmeldungen mit der zuletzt gesehenen Seite.
function wortmeldungen(protokolltext) {
  const zeilen = String(protokolltext || "").replace(/\u00ad/g, "").split(/\r\n|\r|\n/)
    .map(z => z.replace(/[ \t\u00a0]+/g, " ").trim()).filter(z => z && !/^\([A-D]\)$/.test(z));
  const out = [];
  let seite = null, erste = null, offen = null;
  for (let i = 0; i < zeilen.length; i++) {
    const kopf = SEITENKOPF.exec(zeilen[i]);
    if (kopf) {
      const zahl = [kopf[1], kopf[2]].find(z => /^\d+$/.test(z || ""));
      if (zahl) { seite = Number(zahl); erste ??= seite; }
      continue;
    }
    // Ein Rednerkopf darf sich über höchstens drei Zeilen ziehen.
    let kandidat = zeilen[i], treffer = null, ende = i;
    if (/^\p{Lu}/u.test(kandidat)) for (;;) {
      const p = PRAESIDIUM.exec(kandidat), r = p ? null : REDNER.exec(kandidat);
      if (p || r) { treffer = { name: r ? r[1] : null, rest: kandidat.slice((p || r)[0].length).trim() }; break; }
      if (kandidat.includes(":") || ende - i >= 2 || ende + 1 >= zeilen.length || SEITENKOPF.test(zeilen[ende + 1])
        || PRAESIDIUM.test(zeilen[ende + 1]) || REDNER.test(zeilen[ende + 1])) break;
      kandidat = verbinde([kandidat, zeilen[++ende]]);
    }
    if (treffer) {
      offen = { name: treffer.name, seite, zeilen: treffer.rest ? [treffer.rest] : [] };
      out.push(offen);
      i = ende;
    } else if (offen) offen.zeilen.push(zeilen[i]);
  }
  // Vor dem ersten Seitenkopf mit Zahl liegt die Seite davor.
  return out.map(w => ({ ...w, seite: w.seite ?? (erste === null ? null : erste - 1) }));
}

// Beifall, Zurufe und Randvermerke stehen in eigenen Klammerzeilen und gehören nicht zur Rede.
function redetext(zeilen) {
  const out = [];
  let tiefe = 0;
  for (const zeile of zeilen) {
    if (tiefe > 0 || zeile.startsWith("(")) {
      tiefe += (zeile.match(/\(/g) || []).length - (zeile.match(/\)/g) || []).length;
      if (tiefe < 0) tiefe = 0;
      continue;
    }
    out.push(zeile);
  }
  // Eine offene Klammer bis zum Schluss heißt: Aufbau unklar.
  return tiefe > 0 ? "" : verbinde(out);
}

const MIN_ZEICHEN = 200;
// `andere`: alle bekannten Aktivitäten derselben Sitzung, auch Zwischenfragen und Kurzinterventionen.
function schneide(rede, meldungen, andere = []) {
  const seite = Number(SEITE.exec(rede.seite)[1]);
  // Je nach Satzfolge steht der Seitenkopf vor oder nach dem Text seiner Seite.
  const nah = s => s === seite || s === seite - 1;
  const zweite = andere.some(a => String(a?.id) !== rede.id && String(a?.person_id) === rede.personId
    && a.fundstelle?.dokumentnummer === rede.protokoll && nah(parseInt(a.fundstelle.seite, 10)));
  if (zweite) return null;
  const name = Bezug.namensschluessel(rede.redner);
  for (const m of meldungen) {
    if (!m.name || !nah(m.seite) || Bezug.namensschluessel(m.name.replace(/\([^()]*\)/g, " ")) !== name) continue;
    const text = redetext(m.zeilen);
    if (text.length >= MIN_ZEICHEN) return text;
  }
  return null;
}

// Dokument im Format der übrigen DIP-Einträge. Ohne Text oder Beleg null.
function dokument(rede, auszug) {
  const Q = require("./dip-quellfelder");
  const sache = rede.vorgaenge[0]?.titel.replace(/\s+/g, " ").trim();
  const normalisiert = { id: rede.id, rohId: `rede-${rede.id}`, type: "Rede",
    title: `Rede von ${rede.redner}${rede.rolle ? ` (${rede.rolle})` : ""} im Bundestag` + (sache ? `: ${sache}` : `, ${fundstelle(rede)}`),
    date: rede.datum, url: redeUrl(rede.id), urheber: [], ressort: [],
    wahlperiode: rede.original.wahlperiode || null, source: "dip" };
  const dipQuellfelder = Q.neueRede(rede, normalisiert);
  return dipQuellfelder && auszug?.ok ? { ...normalisiert, dipQuellfelder, volltext: auszug } : null;
}

// Hinweis für die Anzeige, nur aus dem geprüften Beleg.
function hinweis(doc) {
  const b = require("./dip-quellfelder").lese(doc);
  if (!b?.rede) return null;
  return { sourceId: "dip", articleUrl: b.bindung.url, articleTitle: b.bindung.titel, publishedAt: b.datum,
    scope: "dip_rede", originalUrl: seitenlink(b.rede.pdfUrl, b.rede.seite), originalLabel: "Rede im Plenarprotokoll",
    licenseUrl: "https://dip.bundestag.de/",
    text: `${fundstelle(b.rede)}. Quelle: Deutscher Bundestag/Bundesrat – DIP. Die Originaldaten sind dort kostenlos.`,
    changes: "Auszug vom Anfang der Rede. Beifall und Zwischenrufe sind ausgelassen." };
}

module.exports = { JE_PROFIL, NAMEN_JE_ABRUF, MAX_PROTOKOLLE, THEMEN_PROTOKOLLE, ART, aktiv, protokollAusUrl, redeUrl, seitenlink, fundstelle,
  ausAktivitaet, neuesteZuerst, themenfeld, wortmeldungen, schneide, dokument, hinweis };
