"use strict";

const { open } = require("node:fs/promises");
const { createHash } = require("node:crypto");
const { lesen } = require("../lib/helmut/quellen-bundestag-termine-pdf");

const MAX_BYTES = 512 * 1024;
const ZAHLEN = {
  abgegeben: "Abgegebene Stimmen insgesamt",
  nichtAbgegeben: "Nicht abgegebene Stimmen",
  ja: "Ja-Stimmen",
  nein: "Nein-Stimmen",
  enthaltungen: "Enthaltungen",
  ungueltig: "Ungültige"
};

function einzigeAngabe(text, muster, feld) {
  const treffer = [...text.matchAll(muster)];
  if (treffer.length !== 1) throw Error("Abstimmungsnachweis: " + feld + " fehlt oder ist mehrdeutig");
  return treffer[0].slice(1);
}

function auswerten(seite, originalUrl, sha256) {
  const adresse = /^https:\/\/www\.bundestag\.de\/resource\/blob\/[1-9]\d{0,14}\/(\d{4})(\d{2})(\d{2})_([1-9]\d{0,2})\.pdf$/.exec(originalUrl);
  if (!adresse || !/^[a-f0-9]{64}$/.test(sha256)) throw Error("Abstimmungsnachweis: Originalbindung ungültig");
  const [, jahr, monat, tag, dateinummer] = adresse;
  const datum = `${jahr}-${monat}-${tag}`;
  const zeitwert = Date.parse(datum);
  if (!Number.isFinite(zeitwert) || new Date(zeitwert).toISOString().slice(0, 10) !== datum)
    throw Error("Abstimmungsnachweis: Originaldatum ungültig");
  const text = seite.normalize("NFC").replace(/[\t\u00a0\u202f ]+/gu, " ");
  const [sitzung] = einzigeAngabe(text, /^ *(\d{1,4})\. Sitzung des Deutschen Bundestages *$/gm, "Sitzung");
  const [nummer] = einzigeAngabe(text, /^ *Endgültiges Ergebnis der Namentlichen Abstimmung Nr\. ([1-9]\d{0,2}) *$/gim, "endgültige Abstimmungsnummer");
  const [tagImPdf, monatImPdf, jahrImPdf, beginn] = einzigeAngabe(text,
    /^ *Berlin, den (\d{2})\.(\d{2})\.(\d{4}) +Beginn: +([01]\d:[0-5]\d|2[0-3]:[0-5]\d) *$/gm, "Datum und Beginn");
  const [ende] = einzigeAngabe(text, /^ *Ende: +([01]\d:[0-5]\d|2[0-3]:[0-5]\d) *$/gm, "Ende");
  if (!Number(sitzung) || nummer !== dateinummer || `${jahrImPdf}-${monatImPdf}-${tagImPdf}` !== datum || ende < beginn)
    throw Error("Abstimmungsnachweis: widersprüchliche Originalangaben");

  const [zuordnung] = einzigeAngabe(text, /^ *Drucksachen? +([^\n]+)$/gm, "Drucksachen");
  const teile = zuordnung.trim().replace(/,? und /g, ", ").split(/, */u);
  const drucksachen = teile.map(teil => {
    const beleg = /^(\d{1,2}\/[1-9]\d{0,6})(?: Buchstabe ([a-z]))?$/.exec(teil);
    if (!beleg) throw Error("Abstimmungsnachweis: Drucksachenbezug ungültig");
    const [, nummer, buchstabe] = beleg;
    return buchstabe ? { nummer, buchstabe } : { nummer };
  });
  if (drucksachen.length > 12 || new Set(drucksachen.map(d => d.nummer)).size !== drucksachen.length)
    throw Error("Abstimmungsnachweis: mehrdeutiger Drucksachenbezug");
  const stimmen = Object.fromEntries(Object.entries(ZAHLEN).map(([feld, bezeichnung]) => {
    const [zahl] = einzigeAngabe(text, new RegExp(`^ *${bezeichnung}: +(\\d{1,4}) *$`, "gm"), bezeichnung);
    return [feld, Number(zahl)];
  }));
  if (stimmen.abgegeben !== stimmen.ja + stimmen.nein + stimmen.enthaltungen + stimmen.ungueltig
    || stimmen.abgegeben <= 0 || stimmen.abgegeben + stimmen.nichtAbgegeben > 1000)
    throw Error("Abstimmungsnachweis: Stimmensummen widersprechen sich");

  return { quelle: "Deutscher Bundestag", originalUrl, sha256, datum, sitzung: Number(sitzung),
    abstimmungsnummer: Number(nummer), beginn, ende, zeitzone: "Europe/Berlin", drucksachen, stimmen };
}

async function main() {
  const [datei, originalUrl, erwarteterHash, ...rest] = process.argv.slice(2);
  if (process.env.HELMUT_LOKALER_SCHUTZ !== "aktiv" || !datei || !originalUrl || rest.length
    || !/^[a-f0-9]{64}$/.test(erwarteterHash || ""))
    throw Error("Aufruf unter scripts/lokal.js mit PDF-Datei, Original-URL und bestätigtem SHA-256");
  const original = await open(datei, "r");
  let bytes;
  try {
    const stat = await original.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > MAX_BYTES)
      throw Error("Abstimmungsnachweis: Dateigröße ungültig");
    const puffer = Buffer.alloc(MAX_BYTES + 1);
    const { bytesRead } = await original.read(puffer);
    if (bytesRead !== stat.size) throw Error("Abstimmungsnachweis: Dateigröße hat sich geändert");
    bytes = puffer.subarray(0, bytesRead);
  } finally { await original.close(); }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== erwarteterHash) throw Error("Abstimmungsnachweis: Originalhash abweichend");
  const [seite] = await lesen(bytes, { grenzen: { maxBytes: MAX_BYTES, maxPages: 1, maxText: 12000, seitenKappen: true } });
  console.log(JSON.stringify(auswerten(seite, originalUrl, sha256), null, 2));
}

if (require.main === module) main().catch(error => {
  const meldung = error?.message;
  console.error(typeof meldung === "string" && /^(Abstimmungsnachweis:|Aufruf unter scripts\/lokal\.js)/.test(meldung)
    ? meldung : "Abstimmungsnachweis: Original konnte lokal nicht gelesen werden");
  process.exitCode = 1;
});

module.exports = { auswerten };
