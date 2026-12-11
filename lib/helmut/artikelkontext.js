"use strict";

// Expliziter lokaler Eingabeversuch, kein Abruf und keine Persistenz.
// Version1: manueller Originalvergleich. Version2: automatische Gewinnung
// aus einer expliziten HTML Antwort; keine implizite Abruffreigabe.
// Diese Pruefung bestaetigt Struktur und Quellenbindung, NICHT die Wahrheit
// oder Vollstaendigkeit des vom Aufrufer gelieferten Originalvergleichs.
const crypto = require("node:crypto");
const { canonicalizeUrl } = require("./dedup");
const Q = require("./quellen-zeitvertrag");
// Manuelle Belege, generische HTML-Gewinnung und Deutschlandfunk bleiben bei
// 600 Zeichen. Nur der amtliche Bundestags-Leitabsatz darf vollstaendig bis
// 1200 Zeichen belegt werden; niemals kuerzen oder einen spaeteren Absatz waehlen.
const MAX_ZEICHEN = 600;
const MAX_ZEICHEN_BUNDESTAG_LEITABSATZ = 1200;
// Nur der neue, explizite Einstieg: bis vier ganze aufeinanderfolgende Absaetze.
// Bestehende Absatzvertraege und raw_documents.summary behalten ihre Grenzen.
const MAX_ZEICHEN_EINSTIEG = 1280;
// Vollstaendiger strukturierter Artikel: hoechstens die Haelfte des vorhandenen
// Lage-Eingabebudgets. Keine Praefixauswahl und keine Artikelsonderregel.
const MAX_ZEICHEN_ARTIKEL = 8000;
const MAX_BYTES_ARTIKEL = 12000;
const istAbschnittsartikel = b => b?.gewinnung?.verfahren === "artikelabschnitte-v4";
// Absatztexte bleiben einzeln nachweisbar; sichtbarer Zwischenkontext gehoert
// zum selben unverkuerzten Originalpraefix und darf nicht verschwinden.
const einstiegText = (absaetze, zwischenTexte) => absaetze
  .flatMap((p, i) => i ? [zwischenTexte[i - 1], p] : [p]).filter(t => t !== "").join(" ");
const maxZeichenFuer = beleg => beleg?.version === 2
  && beleg?.herkunft === "strukturierter-originalartikel"
  ? beleg?.gewinnung?.verfahren === "bundestag-artikel-leitabsatz-v1"
      || beleg?.gewinnung?.verfahren === "bundestag-pressemitteilung-leitabsatz-v1"
    ? MAX_ZEICHEN_BUNDESTAG_LEITABSATZ
    : beleg?.gewinnung?.verfahren === "bundestag-drucksache-pdf-v1" ? MAX_ZEICHEN_ARTIKEL
      : istAbschnittsartikel(beleg) ? 1024 * 1024 : beleg?.gewinnung?.verfahren === "artikeltext-v3" ? MAX_ZEICHEN_ARTIKEL
        : beleg?.gewinnung?.verfahren === "artikel-einstieg-v2" ? MAX_ZEICHEN_EINSTIEG : MAX_ZEICHEN
  : MAX_ZEICHEN;
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const quellenstandHash = doc => hash(JSON.stringify(Q.understandingQuelle(doc)));
function pdfTitelTreffer(titel, text) {
  const woerter = s => new Set((String(s || "").normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []));
  const auszug = woerter(text);
  return [...woerter(titel)].filter(wort => auszug.has(wort)).length;
}
const titelKey = value => typeof value === "string"
  ? value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() : "";
// Amtliche Bundestagsseiten deklarieren ihren sichtbaren Berliner Standtag als
// DD.MM.YYYY in name="date". Fehlt ein gelieferteres published_at, ist AUSSCHLIESSLICH
// dieser vom Herausgeber selbst deklarierte Kalendertag bindbar. Niemals eine Uhrzeit
// erfinden: beide Helfer liefern den UTC-Mittag-Anker des Tages (ms) oder null.
const berlinerTagesdatum = value => {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(typeof value === "string" ? value : "");
  if (!m) return null;
  const jahr = Number(m[3]), monat = Number(m[2]), tag = Number(m[1]);
  const ms = Date.UTC(jahr, monat - 1, tag, 12), d = new Date(ms);
  return d.getUTCFullYear() === jahr && d.getUTCMonth() === monat - 1 && d.getUTCDate() === tag ? ms : null;
};
const berlinerTag = value => {
  const ms = Date.parse(value || "");
  if (!Number.isFinite(ms)) return null;
  const [tag, monat, jahr] = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin",
    day: "2-digit", month: "2-digit", year: "numeric" }).format(ms).split("/").map(Number);
  return Date.UTC(jahr, monat - 1, tag, 12);
};
const bundestagArtikelUrl = value => typeof value === "string" && /^https:\/\/(?:www\.)?bundestag\.de\/(?:dokumente\/textarchiv\/\d{4}\/[a-z0-9-]+-\d+|presse\/hib\/kurzmeldungen-\d+|presse\/pressemitteilungen\/\d{4}\/pm-[a-z0-9-]+-\d+)$/.test(value);
function fordere(ok, grund) {
  if (!ok) throw new Error("artikelkontext-" + grund);
}
function artikelUrl(value) {
  if (typeof value !== "string" || value.length > 2048 || !/^https:\/\//i.test(value)
    || /[\u0000-\u0020\u007f]/u.test(value)) return null;
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" || u.username || u.password || u.port || u.hash || u.pathname === "/") return null;
    return canonicalizeUrl(value);
  } catch { return null; }
}
function pruefeArtikelkontext(documents, beleg) {
  fordere(beleg && typeof beleg === "object" && !Array.isArray(beleg), "ein-beleg-erforderlich");
  const manuell = beleg.version === 1 && beleg.herkunft === "manueller-originalvergleich";
  const automatisch = beleg.version === 2 && beleg.herkunft === "strukturierter-originalartikel";
  fordere(manuell || automatisch, "vertrag-ungueltig");
  fordere(typeof beleg.dokumentId === "string" && beleg.dokumentId.length > 0, "dokumentkennung-fehlt");
  const docs = (Array.isArray(documents) ? documents : []).filter(d => d?.id === beleg.dokumentId);
  fordere(docs.length === 1, "dokumentbindung-mehrdeutig-oder-fehlend");
  const doc = docs[0];
  fordere(!require("./quellen-hinweis").istNurFeedDokument(doc), "quelle-nur-metadaten");
  fordere(typeof beleg.quellenHash === "string" && /^[a-f0-9]{64}$/.test(beleg.quellenHash)
    && beleg.quellenHash === quellenstandHash(doc), "quellenstand-abweichend");
  const target = artikelUrl(beleg.artikelUrl);
  const urls = [doc.url, doc.canonical_url].filter(v => v != null && v !== "");
  fordere(target && urls.length > 0 && urls.every(url => artikelUrl(url) === target), "artikelziel-abweichend");
  const amtlicherDipTitel = beleg.artikelTitel === doc.title
    && (manuell || beleg.gewinnung?.verfahren === "bundestag-drucksache-pdf-v1")
    && require("./dip-volltext").istErlaubt(beleg.artikelUrl) && require("./dip-quellfelder").lese(doc);
  fordere(typeof beleg.artikelTitel === "string" && (amtlicherDipTitel || beleg.artikelTitel.length <= 300)
    && titelKey(beleg.artikelTitel) && titelKey(beleg.artikelTitel) === titelKey(doc.title), "artikeltitel-abweichend");
  fordere(Number.isSafeInteger(beleg.absatzPosition) && beleg.absatzPosition > 0, "absatzposition-ungueltig");
  fordere(typeof beleg.gelesenAm === "string" && beleg.gelesenAm.includes("T")
    && Q.publikationsdatum(beleg.gelesenAm), "lesezeit-ungueltig");
  fordere(typeof beleg.text === "string" && beleg.text.trim().length > 0
    && beleg.text.length <= maxZeichenFuer(beleg)
    && !/[\u0000-\u001f\u007f\u2028\u2029]/u.test(beleg.text), "absatz-ungueltig");
  let gewinnung;
  if (automatisch) {
    const g = beleg.gewinnung;
    const textarchiv = g?.verfahren === "bundestag-artikel-leitabsatz-v1";
    const pressemitteilung = g?.verfahren === "bundestag-pressemitteilung-leitabsatz-v1";
    const bundestag = textarchiv || pressemitteilung;
    const deutschlandfunk = g?.verfahren === "deutschlandfunk-artikel-leitabsatz-v1";
    // Amtliche Drucksachen/Protokolle aus dem PDF (dserver.bundestag.de/btd/, /btp/ oder /brd/).
    const drucksache = g?.verfahren === "bundestag-drucksache-pdf-v1";
    const abschnittsweise = istAbschnittsartikel(beleg);
    const layout = ["breg", "dlf", "bmg", "bmg-presse", "bmas", "zdf", "adhoc"].includes(g?.struktur);
    const vollstaendig = g?.verfahren === "artikeltext-v3" || abschnittsweise;
    const einstieg = g?.verfahren === "artikel-einstieg-v2" || vollstaendig;
    const leitabsatz = bundestag || deutschlandfunk;
    fordere(!layout || einstieg, "gewinnung-ungueltig");
    fordere(!textarchiv || /^https:\/\/(?:www\.)?bundestag\.de\/dokumente\/textarchiv\/\d{4}\/[a-z0-9-]+-\d+$/.test(beleg.artikelUrl), "gewinnung-ungueltig");
    fordere(!pressemitteilung || /^https:\/\/(?:www\.)?bundestag\.de\/presse\/pressemitteilungen\/\d{4}\/[a-z0-9-]+-\d+$/.test(beleg.artikelUrl), "gewinnung-ungueltig");
    // Dieselbe Quelle der Wahrheit wie der Abruf (dip-volltext.js): Drucksachen UND Sitzungsunterlagen
    // (www.bundestag.de/resource/blob/…pdf, seit 03.12.2026). Ein eigenes, engeres Muster liess
    // erfolgreich gelesene Tagesordnungs-PDFs als `gewinnung-ungueltig` scheitern.
    fordere(!drucksache || require("./dip-volltext").istErlaubt(beleg.artikelUrl), "gewinnung-ungueltig");
    fordere(!deutschlandfunk || /^https:\/\/(?:www\.)?deutschlandfunk\.de\/[a-z0-9-]+-\d+\.html$/.test(beleg.artikelUrl), "gewinnung-ungueltig");
    fordere(g && !Array.isArray(g) && (g.verfahren === "artikel-absatz-titel-v1" || leitabsatz || einstieg || drucksache)
      && g.positionsbasis === (layout ? g.struktur === "adhoc" ? "html-article-header-teaser" : g.struktur === "bmg-presse" ? "html-content-p" : ["bmg", "bmas"].includes(g.struktur) ? "html-article-p" : ["breg", "zdf"].includes(g.struktur) ? "html-main-p" : "html-article-div"
        : drucksache ? "pdf-text" : deutschlandfunk ? "html-article-div" : "html-article-p")
      && typeof g.antwortHash === "string" && /^[a-f0-9]{64}$/.test(g.antwortHash)
      && typeof g.artikelTextHash === "string" && /^[a-f0-9]{64}$/.test(g.artikelTextHash)
      && Number.isSafeInteger(g.artikelTextPosition) && g.artikelTextPosition >= 0 && g.artikelTextPosition < 128 * 1024
      && Number.isSafeInteger(g.titelTreffer) && (amtlicherDipTitel && drucksache
        ? g.titelTreffer === pdfTitelTreffer(doc.title, beleg.text)
        : g.titelTreffer >= (leitabsatz || einstieg || drucksache ? 0 : 2) && g.titelTreffer <= 100)
      && Number.isSafeInteger(g.artikelAbsatzZahl) && g.artikelAbsatzZahl >= beleg.absatzPosition && g.artikelAbsatzZahl <= 256
      && Number.isSafeInteger(g.kandidatZahl) && g.kandidatZahl >= 1 && g.kandidatZahl <= g.artikelAbsatzZahl, "gewinnung-ungueltig");
    fordere(!leitabsatz || (g.kandidatZahl === 1 && g.artikelTextPosition === 0
      && (pressemitteilung ? beleg.absatzPosition >= 1 : beleg.absatzPosition === 1)), "gewinnung-ungueltig");
    fordere(!deutschlandfunk || g.titelTreffer === 0, "gewinnung-ungueltig");
    gewinnung = { verfahren: g.verfahren, positionsbasis: g.positionsbasis, antwortHash: g.antwortHash,
      artikelTextHash: g.artikelTextHash, artikelTextPosition: g.artikelTextPosition,
      titelTreffer: g.titelTreffer, kandidatZahl: g.kandidatZahl, artikelAbsatzZahl: g.artikelAbsatzZahl };
    if (einstieg) {
      // Amtliche Bundestagsseiten binden ihren sichtbaren Berliner Standtag
      // ueber name=date und og:url. Keine erfundene Uhrzeit aus einem Datum.
      const amtlich = g.struktur === "bundestag";
      const pub = Q.publikationsdatum(doc.published_at);
      const layoutGebunden = layout && require("./artikelkontext-quellenlayout").kennung(beleg.artikelUrl) === g.struktur
        && g.layoutVersion === 1 && pub && (g.struktur === "adhoc"
          ? g.verfahren === "artikel-einstieg-v2" && g.datumsFeld === "datePublished" && g.redaktion === "boerse-global.de"
            && doc.source_name === "ad-hoc-news.de" && beleg.artikelTitel.endsWith(" - ad-hoc-news.de")
            && Q.publikationsdatum(g.originalDatum)?.original.includes("T") && Date.parse(g.originalDatum) === Date.parse(pub.iso)
            && g.artikelAbsatzZahl === 1 && g.absaetze?.length === 1 && g.artikelTextHash === hash(beleg.text)
          : ["bmg", "bmg-presse", "bmas"].includes(g.struktur)
          ? g.verfahren === "artikel-einstieg-v2" && g.datumsFeld === "sichtbarer-tag"
            && ["2-digit", "numeric"].some(day => g.originalDatum === new Intl.DateTimeFormat("de-DE", {
              timeZone: "Europe/Berlin", day, month: "long", year: "numeric"
            }).format(Date.parse(pub.iso)))
          : (g.struktur !== "zdf" || g.verfahren === "artikel-einstieg-v2")
            && g.datumsFeld === "datetime" && Q.publikationsdatum(g.originalDatum)?.original.includes("T")
            && Date.parse(g.originalDatum) === Date.parse(doc.published_at));
      // Ohne gelieferteres published_at gilt ausschliesslich der vom Herausgeber
      // selbst deklarierte Berliner Kalendertag (name="date"); er darf hoechstens
      // der Lesezeit entsprechen, nie in der Zukunft liegen und erfindet keine Uhrzeit.
      const tagesdatum = berlinerTagesdatum(g.originalDatum);
      const datumGebunden = layout ? layoutGebunden : amtlich
        ? bundestagArtikelUrl(beleg.artikelUrl) && g.datumsFeld === "date" && (doc.published_at == null
          ? tagesdatum !== null && tagesdatum <= berlinerTag(beleg.gelesenAm)
          : Q.publikationsdatum(doc.published_at) && tagesdatum !== null
            && tagesdatum === berlinerTag(doc.published_at))
        : ["datePublished", "dateCreated"].includes(g.datumsFeld)
          && Q.publikationsdatum(g.originalDatum) && Q.publikationsdatum(doc.published_at)
          && Date.parse(g.originalDatum) === Date.parse(doc.published_at);
      fordere(beleg.absatzPosition === 1 && g.kandidatZahl === 1 && g.artikelTextPosition === 0
        && Array.isArray(g.absaetze) && g.absaetze.length >= 1 && g.absaetze.length <= (vollstaendig ? 256 : 4)
        && g.absaetze.length <= g.artikelAbsatzZahl && g.absaetze.every(t => typeof t === "string" && t.trim() === t && t.length >= 1)
        && Array.isArray(g.zwischenTexte) && g.zwischenTexte.length === g.absaetze.length - 1
        && g.zwischenTexte.every(t => typeof t === "string" && t.trim() === t)
        && einstiegText(g.absaetze, g.zwischenTexte) === beleg.text
        && ["jsonld", "microdata", "bundestag", "breg", "dlf", "bmg", "bmg-presse", "bmas", "zdf", "adhoc"].includes(g.struktur)
        && datumGebunden, "einstieg-ungueltig");
      fordere(!vollstaendig || (g.absaetze.length === g.artikelAbsatzZahl
        && g.artikelTextHash === hash(beleg.text) && Buffer.byteLength(beleg.text, "utf8") <= (abschnittsweise ? 1024 * 1024 : MAX_BYTES_ARTIKEL)),
      "artikeltext-unvollstaendig");
      let canonical;
      try { canonical = new URL(g.kanonischDeklariert); } catch { /* unten ablehnen */ }
      const ziel = new URL(beleg.artikelUrl);
      // Die Schemaabweichung braucht zusaetzlich einen gebundenen Herausgeber:
      // Quellenname und exakter Titelsuffix muessen zum selben Artikelhost passen.
      // Kein HTTP-Abruf, kein beliebiger Microdata-Host und kein Herausgeberalias.
      const quelle = doc.source_name, host = ziel.hostname.replace(/^www\./, "").split(".");
      const herausgeberGebunden = typeof quelle === "string" && quelle.trim() === quelle && quelle.length > 1
        && host.length === 2 && titelKey(quelle).replace(/ /g, "") === host[0].replace(/-/g, "")
        && beleg.artikelTitel.endsWith(" - " + quelle);
      const schemaVariante = g.struktur === "microdata" && canonical?.protocol === "http:"
        && herausgeberGebunden
        && canonical.host === ziel.host && canonical.pathname === ziel.pathname && canonical.search === ziel.search
        && !canonical.username && !canonical.password && !canonical.port && !canonical.hash
        && !/^[a-z]+:\/\/[^/?#]*:/i.test(g.kanonischDeklariert);
      fordere(artikelUrl(g.kanonischDeklariert) === target || schemaVariante, "artikelziel-abweichend");
      if (abschnittsweise) {
        const bundle = require("./artikel-abschnitte").pruefeBundle(g.abschnitte);
        fordere(bundle.originalHash === hash(beleg.text) && bundle.abschnitte.map(p => p.text).join("") === beleg.text,
          "abschnitte-quellenstand-abweichend");
      }
      gewinnung = { ...gewinnung, absaetze: [...g.absaetze], zwischenTexte: [...g.zwischenTexte], struktur: g.struktur,
        datumsFeld: g.datumsFeld, originalDatum: g.originalDatum, kanonischDeklariert: g.kanonischDeklariert,
        ...(layout ? { layoutVersion: g.layoutVersion } : {}),
        ...(g.struktur === "adhoc" ? { redaktion: g.redaktion } : {}),
        ...(abschnittsweise ? { abschnitte: require("./artikel-abschnitte").pruefeBundle(g.abschnitte) } : {}) };
    }
  }
  // Niemals kuerzen, umformulieren, zeitlich klassifizieren oder beliebige
  // Felder uebernehmen. Auch ein widerspruechlicher Text bleibt Quellentext.
  return {
    version: beleg.version, dokumentId: doc.id, quellenHash: beleg.quellenHash,
    artikelUrl: beleg.artikelUrl, artikelTitel: beleg.artikelTitel,
    herkunft: beleg.herkunft, gelesenAm: beleg.gelesenAm,
    absatzPosition: beleg.absatzPosition, text: beleg.text, textHash: hash(beleg.text),
    ...(gewinnung ? { gewinnung } : {})
  };
}

function pruefeArtikelkontexte(documents, belege, ausgewaehlt) {
  fordere(Array.isArray(belege) && belege.length > 0 && belege.length <= 12, "belegmenge-ungueltig");
  fordere(Array.isArray(ausgewaehlt) && ausgewaehlt.length <= 12, "quellenauswahl-ungueltig");
  const geprueft = new Map();
  for (const beleg of belege) {
    const checked = pruefeArtikelkontext(documents, beleg);
    fordere(!geprueft.has(checked.dokumentId), "dokumentbeleg-mehrdeutig");
    fordere(ausgewaehlt.some(d => d.id === checked.dokumentId), "quelle-nicht-ausgewaehlt");
    const sicherheit = require("./sourceSafety").assessLink(checked.artikelUrl);
    fordere(!sicherheit.blocked && !sicherheit.suspicious && !sicherheit.shortener && !sicherheit.aggregator,
      "quelle-nicht-zulaessig");
    geprueft.set(checked.dokumentId, checked);
  }
  // Die bestehende Promptauswahl bestimmt die Reihenfolge, niemals die
  // Lieferreihenfolge einer Belegmap. Jeder Text bleibt bei seiner Quelle.
  return ausgewaehlt.filter(d => geprueft.has(d.id)).map(d => geprueft.get(d.id));
}

module.exports = { MAX_ZEICHEN, MAX_ZEICHEN_BUNDESTAG_LEITABSATZ, MAX_ZEICHEN_EINSTIEG,
  MAX_ZEICHEN_ARTIKEL, MAX_BYTES_ARTIKEL, einstiegText,
  quellenstandHash, pdfTitelTreffer, pruefeArtikelkontext, pruefeArtikelkontexte, bundestagArtikelUrl,
  berlinerTagesdatum, berlinerTag };
