"use strict";

// Helmut — strenger, rein lokaler Leser fuer die Berliner PARDOK-Open-Data-API (Teil A).
// =============================================================================================
// BELEGTER ANLASS (30.11.2026, rein lesend): Die API liefert Metadaten UND Volltexte der
// 20. Wahlperiode. Belegte Endpunkte: drucksache, vorgang, plenarprotokoll, ausschussprotokolle,
// aktivitaet. Beispiel-Drucksache D-460810: `volltext[0].text` enthaelt den vollen Text.
//
// NICHT enthalten: Netzwerk, Schluessel, Datei-, DB-, Modell- oder Productionwirkung. Der Leser
// bekommt die fertige JSON-Antwort und prueft sie. Wer sie holt, entscheidet der Aufrufer —
// so bleibt der Schluessel an genau einer Stelle und nicht in diesem Modul.
//
// Rechtsgrundlage der Inhalte: Datenlizenz Deutschland - Namensnennung 2.0 (dl-de/by-2-0).
// Der Quellenvermerk ist Pflicht; deshalb liefert `quellenvermerk()` den fertigen Textbaustein.
//
// Fail closed: falscher Host/Pfad, HTTP ungleich 200, fehlende Pflichtfelder, ungueltiges Datum,
// fremde PDF-Adresse oder doppelte Kennung brechen ab. Kein erfundener Zeitpunkt, kein Teiltitel.

const VERSION = "berlin-pardok-api-v1";

const HOST = "pardok.parlament-berlin.de";
const ENDPUNKTE = Object.freeze(["drucksache", "vorgang", "plenarprotokoll",
  "ausschussprotokolle", "aktivitaet"]);
const MAX_DOKUMENTE = 100;

const BEREITSTELLER = "Parlamentsdokumentation, Abgeordnetenhaus von Berlin";
const LIZENZ = "Datenlizenz Deutschland – Namensnennung – Version 2.0";
const LIZENZ_KURZ = "dl-de/by-2-0";
const LIZENZ_URL = "https://www.govdata.de/dl-de/by-2-0";
const WP20 = "20";
const DOKUMENTART_NACH_ENDPUNKT = Object.freeze({ drucksache: "D", plenarprotokoll: "P", ausschussprotokolle: "A" });

function fordere(bedingung, grund) {
  if (!bedingung) throw new Error("berlin-pardok-api-" + grund);
}

// --- Adresse -----------------------------------------------------------------------------------

function pruefeApiAdresse(wert) {
  let url;
  try { url = new URL(String(wert)); } catch { return null; }
  if (url.origin !== `https://${HOST}`) return null;
  if (url.username || url.password || url.hash) return null;
  const treffer = /^\/api\/v1\/([a-z]+)$/.exec(url.pathname);
  if (!treffer || !ENDPUNKTE.includes(treffer[1])) return null;
  return Object.freeze({ url: url.toString(), endpunkt: treffer[1] });
}

function pruefePdfAdresse(wert) {
  let url;
  try { url = new URL(String(wert)); } catch { return null; }
  if (url.origin !== `https://${HOST}`) return null;
  if (url.username || url.password || url.hash) return null;
  if (!/^\/starweb\/adis\/citat\/.+\.pdf$/i.test(url.pathname)) return null;
  return url.toString();
}

// --- Feldzuege ---------------------------------------------------------------------------------
// Die API liefert Felder als Liste kleiner Objekte. `main` ist der Wert; bei `titel` kommen `d`
// (Kurzsachverhalt) und `t` (Titel) hinzu, bei `volltext` heisst das Textfeld `text`.

function ersterWert(liste, feld = "main") {
  if (!Array.isArray(liste) || liste.length === 0) return null;
  const erster = liste[0];
  if (!erster || typeof erster !== "object") return null;
  const wert = erster[feld];
  return typeof wert === "string" && wert.length > 0 ? wert : null;
}

function tagAusPardok(wert) {
  const m = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(String(wert || ""));
  if (!m) return null;
  const [jahr, monat, tag] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (jahr < 1990 || jahr > 2100) return null;
  const probe = new Date(Date.UTC(jahr, monat - 1, tag));
  if (probe.getUTCFullYear() !== jahr || probe.getUTCMonth() !== monat - 1 || probe.getUTCDate() !== tag) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

// --- Hauptpruefung -----------------------------------------------------------------------------

function pruefePardokAntwort(eingabe, { nurMetadaten = false } = {}) {
  fordere(eingabe && typeof eingabe === "object" && !Array.isArray(eingabe), "eingabe-ungueltig");
  const { url, http, json } = eingabe;

  fordere(Number.isInteger(http) && http === 200, "http-nicht-ok");
  const adresse = pruefeApiAdresse(url);
  fordere(adresse, "adresse-ungueltig");
  fordere(json && typeof json === "object" && !Array.isArray(json), "json-ungueltig");

  const feldnamen = Object.keys(json).sort().join(",");
  fordere(feldnamen === "cursor,documents,numFound", "huelle-unerwartet");
  fordere(Number.isInteger(json.numFound) && json.numFound >= 0, "numfound-ungueltig");
  fordere(typeof json.cursor === "string", "cursor-ungueltig");
  fordere(Array.isArray(json.documents), "documents-ungueltig");
  fordere(json.documents.length <= MAX_DOKUMENTE, "zu-viele-dokumente");

  const gesehen = new Set();
  const dokumente = [];

  for (const roh of json.documents) {
    fordere(roh && typeof roh === "object" && !Array.isArray(roh), "dokument-ungueltig");

    const id = ersterWert(roh.id);
    fordere(id !== null, "dokument-id-fehlend");
    fordere(/^[DVA]-[0-9]{1,10}$/.test(id), "dokument-id-unerwartet");
    fordere(!gesehen.has(id), "dokument-id-doppelt");
    gesehen.add(id);

    const tag = tagAusPardok(roh.datum);
    fordere(tag !== null, "datum-ungueltig");

    const wahlperiode = ersterWert(roh.wahlperiode);
    fordere(wahlperiode !== null && /^[0-9]{1,2}$/.test(wahlperiode), "wahlperiode-ungueltig");

    if (nurMetadaten) {
      dokumente.push(metadatenWp20(roh, { id, tag, wahlperiode, endpunkt: adresse.endpunkt }));
      continue;
    }

    const titelObjekt = Array.isArray(roh.titel) && roh.titel[0] && typeof roh.titel[0] === "object"
      ? roh.titel[0] : null;
    fordere(titelObjekt !== null, "titel-fehlend");
    const titel = typeof titelObjekt.t === "string" && titelObjekt.t.trim().length > 0
      ? titelObjekt.t.trim()
      : (typeof titelObjekt.d === "string" && titelObjekt.d.trim().length > 0 ? titelObjekt.d.trim() : null);
    fordere(titel !== null, "titel-leer");
    fordere(titel.length <= 500, "titel-zu-lang");

    const pdfRoh = ersterWert(roh.pdf_url);
    const pdfUrl = pdfRoh === null ? null : pruefePdfAdresse(pdfRoh);
    if (pdfRoh !== null) fordere(pdfUrl !== null, "pdf-adresse-ungueltig");

    const volltextObjekt = Array.isArray(roh.volltext) && roh.volltext[0] && typeof roh.volltext[0] === "object"
      ? roh.volltext[0] : null;
    const volltext = volltextObjekt && typeof volltextObjekt.text === "string" ? volltextObjekt.text : "";

    dokumente.push(Object.freeze({
      id,
      endpunkt: adresse.endpunkt,
      wahlperiode,
      tag,
      titel,
      dokumentart: ersterWert(roh.dokumentart),
      dokumentnummer: ersterWert(roh.dokumentnummer),
      drucksachentyp: ersterWert(roh.drucksachentyp),
      vorgangsbezug: ersterWert(roh.vorgangsbezug),
      pdfUrl,
      volltext,
      volltextZeichen: volltext.length
    }));
  }

  return Object.freeze({
    version: VERSION,
    endpunkt: adresse.endpunkt,
    numFound: json.numFound,
    cursor: json.cursor,
    dokumente: Object.freeze(dokumente)
  });
}

function urlFuerMetadaten(adresse, { seit, limit, cursor = "" }) {
  const geprueft = pruefeApiAdresse(adresse);
  fordere(geprueft, "adresse-ungueltig");
  const url = new URL(geprueft.url);
  url.search = "";
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("f.wahlperiode", WP20);
  url.searchParams.set("f.aktualisiert.start", seit);
  if (DOKUMENTART_NACH_ENDPUNKT[geprueft.endpunkt]) url.searchParams.set("f.volltext_anzeigen", "false");
  if (cursor) url.searchParams.set("cursor", cursor);
  return url.toString();
}

function metadatenWp20(roh, { id, tag, wahlperiode, endpunkt }) {
  fordere(wahlperiode === WP20, "wahlperiode-fremd");
  const istVorgang = endpunkt === "vorgang";
  fordere(istVorgang ? /^V-\d+$/.test(id) : /^D-\d+$/.test(id), "endpunkt-id-unerwartet");
  const dokumentart = ersterWert(roh.dokumentart);
  const erwarteteDokumentart = DOKUMENTART_NACH_ENDPUNKT[endpunkt];
  fordere(istVorgang || (erwarteteDokumentart ? dokumentart === erwarteteDokumentart : /^[DPA]$/.test(dokumentart || "")),
    "endpunkt-dokumentart-unerwartet");
  const dokumentnummer = ersterWert(roh.dokumentnummer);
  const pdfRoh = ersterWert(roh.pdf_url);
  // Das Verzeichnis selbst ist laut API-Dokumentation ein möglicher Platzhalter.
  // Ein fremdperiodischer Dateiverweis darf nie das bestätigte WP20-Original werden.
  const platzhalter = pdfRoh === `https://${HOST}/starweb/adis/citat`;
  const pdfUrl = pdfRoh === null || platzhalter ? null : pruefePdfAdresse(pdfRoh);
  if (pdfRoh !== null && !platzhalter) fordere(pdfUrl !== null, "pdf-adresse-ungueltig");
  const datensatzUrl = `https://${HOST}/api/v1/${endpunkt}/${id}`;
  const vorgangsnummer = istVorgang ? id : ersterWert(roh.vorgangsbezug);
  const stand = ersterWert(roh.drucksachentyp);
  const beratungsstand = (dokumentart === "P" && stand === "Behandlung im Plenum")
    || (dokumentart === "A" && stand === "Behandlung im Ausschuss") ? stand : null;
  const datei = pdfUrl ? new URL(pdfUrl) : null;
  const originalUrl = datei && !datei.search && /^\/starweb\/adis\/citat\/VT\/20\//.test(datei.pathname) ? pdfUrl : null;
  return Object.freeze({
    id, endpunkt, wahlperiode, datum: tag, dokumentart: istVorgang ? null : dokumentart,
    dokumentnummer: /^[0-9]{1,8}(?:[-/][0-9]{1,8})?$/.test(dokumentnummer || "") ? dokumentnummer : null,
    vorgangsnummer: /^V-\d{1,10}$/.test(vorgangsnummer || "") ? vorgangsnummer : null,
    beratungsstand, originalUrl, datensatzUrl,
    quellenvermerk: `${BEREITSTELLER}, ${LIZENZ_KURZ}, ${LIZENZ_URL}, ${datensatzUrl}. Daten geändert (Metadaten ausgewählt).`
  });
}

function leseMetadatenWp20(eingabe) {
  return pruefePardokAntwort(eingabe, { nurMetadaten: true });
}

// Pflichtangabe nach dl-de/by-2-0. Bereitsteller-Nennung ist von der datenhaltenden Stelle
// vorgegeben (Nutzungsbedingungen, "Ergaenzende Hinweise" Nr. 3).
function quellenvermerk(dokument) {
  const nummer = dokument && dokument.dokumentnummer ? " " + dokument.dokumentnummer : "";
  const uri = dokument && dokument.pdfUrl
    ? dokument.pdfUrl
    : `https://pardok.parlament-berlin.de/portala/opendata.tt.html`;
  return `${BEREITSTELLER}${nummer}, ${LIZENZ} (${LIZENZ_KURZ}), ${LIZENZ_URL}, ${uri}`;
}

module.exports = {
  VERSION, HOST, ENDPUNKTE, MAX_DOKUMENTE,
  BEREITSTELLER, LIZENZ, LIZENZ_KURZ, LIZENZ_URL,
  pruefeApiAdresse, pruefePdfAdresse, tagAusPardok, pruefePardokAntwort, quellenvermerk,
  urlFuerMetadaten, leseMetadatenWp20
};
