"use strict";
// Öffentliche Aufträge je Wahlkreis: Tagesdatei, Zuordnung, Personenschutz, Ausfälle, Planung, Hinweis. Alle Bekanntmachungen sind erfunden, kein Netz.
const A = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm"), zlib = require("node:zlib");
const O = require("../lib/helmut/quellen-oeffentliche-auftraege"), C = require("../lib/helmut/crawler"), D = require("../lib/helmut/dedup");
const H = require("../lib/helmut/quellen-hinweis"), Q = require("../lib/helmut/quellenrechte"), S = require("../lib/helmut/scheduler");
// Die Quelle ist nur mit ausdrücklichem „on“ an. Die Suite schaltet sie für ihre Läufe ein.
const AN = { HELMUT_OEFFENTLICHE_AUFTRAEGE: "on" };
Object.assign(process.env, AN);
const JETZT = Date.parse("2026-12-30T10:00:00Z"), TAGE = ["2026-12-29", "2026-12-28", "2026-12-27"];
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log("PASS " + name); };

// ── Tagesdatei bauen ───────────────────────────────────────────────────────────
function zip(dateien) {
  const teile = [], verzeichnis = [];
  let pos = 0;
  for (const [name, text] of Object.entries(dateien)) {
    const roh = Buffer.from(text), daten = zlib.deflateRawSync(roh), nb = Buffer.from(name), kopf = Buffer.alloc(30), eintrag = Buffer.alloc(46);
    kopf.writeUInt32LE(0x04034b50, 0); kopf.writeUInt16LE(8, 8); kopf.writeUInt16LE(nb.length, 26);
    eintrag.writeUInt32LE(0x02014b50, 0); eintrag.writeUInt16LE(8, 10); eintrag.writeUInt32LE(daten.length, 20); eintrag.writeUInt32LE(roh.length, 24);
    eintrag.writeUInt16LE(nb.length, 28); eintrag.writeUInt32LE(pos, 42);
    teile.push(kopf, nb, daten); verzeichnis.push(eintrag, nb); pos += 30 + nb.length + daten.length;
  }
  const v = Buffer.concat(verzeichnis), ende = Buffer.alloc(22);
  ende.writeUInt32LE(0x06054b50, 0); ende.writeUInt16LE(verzeichnis.length / 2, 8); ende.writeUInt16LE(verzeichnis.length / 2, 10);
  ende.writeUInt32LE(v.length, 12); ende.writeUInt32LE(pos, 16);
  return Buffer.concat([...teile, v, ende]);
}
const SPALTEN = { "notice.csv": ["noticeIdentifier", "noticeVersion", "procedureIdentifier", "formType", "noticeType", "publicationDate"],
  "purpose.csv": ["noticeIdentifier", "noticeVersion", "lotIdentifier", "mainNature", "title", "description"],
  "placeOfPerformance.csv": ["noticeIdentifier", "noticeVersion", "lotIdentifier", "placePerformanceCity", "placePerformancePostCode", "placePerformanceCountrySubdivision", "placePerformanceCountryCode"],
  "organisation.csv": ["noticeIdentifier", "noticeVersion", "organisationName", "organisationCity", "organisationPostCode", "organisationCountrySubdivision", "organisationNaturalPerson", "organisationRole", "buyerLegalType"] };
const id = nr => `${String(nr).padStart(8, "0")}-0000-4000-8000-000000000000`;
const feld = w => /[",\n]/.test(w) ? `"${w.replace(/"/g, '""')}"` : w;
// b: { nr, titel, ort, plz, nuts, art, leistung, name, person, version, orte, rechtsform, sitz }
function tagesdatei(tag, liste, aendere = d => d) {
  const zeilen = { "notice.csv": [], "purpose.csv": [], "placeOfPerformance.csv": [], "organisation.csv": [] };
  for (const b of liste) {
    const k = { noticeIdentifier: id(b.nr), noticeVersion: b.version || "01" };
    zeilen["notice.csv"].push({ ...k, formType: b.art || "competition", publicationDate: `${tag}T00:00:00+01:00` });
    zeilen["purpose.csv"].push({ ...k, mainNature: b.leistung || "works", title: b.titel, description: "BESCHREIBUNG, Kontakt:\nErika Beispielfrau, erika@beispiel.example" },
      { ...k, lotIdentifier: "LOT-0001", mainNature: "supplies", title: "LOSTITEL", description: "" });
    for (const o of b.orte || [b]) zeilen["placeOfPerformance.csv"].push({ ...k, placePerformanceCity: o.ort || "", placePerformancePostCode: o.plz || "", placePerformanceCountrySubdivision: o.nuts || "", placePerformanceCountryCode: "DEU" });
    zeilen["organisation.csv"].push({ ...k, organisationName: b.name || "Stadt Beispiel", organisationRole: "buyer", organisationNaturalPerson: b.person || "", buyerLegalType: b.rechtsform || "", organisationCity: b.sitz?.ort || "", organisationPostCode: b.sitz?.plz || "" },
      { ...k, organisationName: "Bieter Max Mustermann", organisationRole: "tenderer", organisationNaturalPerson: "true" }, { ...k, organisationName: "Gewinnerin Eva Musterfrau", organisationRole: "winner" });
  }
  return zip(aendere(Object.fromEntries(Object.entries(SPALTEN).map(([name, s]) => [name, [s.join(","), ...zeilen[name].map(z => s.map(x => feld(z[x] || "")).join(","))].join("\r\n") + "\r\n"]))));
}
const antworten = (jeTag, rest = [{ nr: 999, titel: "Bekanntmachung an anderem Ort", ort: "Leipzig", plz: "04109" }]) =>
  Object.fromEntries(TAGE.map(t => [t, jeTag[t] ?? tagesdatei(t, rest)]));
async function lauf(jeTag, nr = 76, opts = {}) {
  const abrufe = [], alle = antworten(jeTag);
  const items = await C.crawlSource(opts.quelle || O.quelle(nr), { now: () => JETZT, auftragsbestand: opts.bestand, fetchUrl: async (url, _t, o) => {
    Q.pruefeAbruf(url, { artikelseite: Boolean(o.allowedHost) }); A.equal(o.binary, true); A(o.maxBytes <= 5 * 1024 * 1024); abrufe.push(url);
    const a = alle[/pubDay=([\d-]+)/.exec(url)[1]];
    if (a instanceof Error) throw a;
    return Buffer.isBuffer(a) ? { bytes: a, finalUrl: url, status: 200 } : a;
  } });
  return { items, abrufe };
}
const mdb = (extra = {}) => ({ id: "mandat-a", parliamentType: "Bundestag", state: "Berlin", party: "SPD", ...extra });
const SCHULE = { nr: 1, titel: "Erweiterungsbau Beispielschule", plz: "13437", ort: "Berlin", nuts: "DE300", name: "Bezirksamt Reinickendorf von Berlin" };

(async () => {
  await test("Bekanntmachung kommt mit Titel, Art, Auftraggeber, Ort und Link zum Original an", async () => {
    const { items, abrufe } = await lauf({ [TAGE[0]]: tagesdatei(TAGE[0], [SCHULE]) });
    A.deepEqual(abrufe, TAGE.map(t => `https://oeffentlichevergabe.de/api/notice-exports?pubDay=${t}&format=csv.zip`));
    A.equal(items.length, 1);
    const row = D.toRawDocumentRow(items[0]);
    A.equal(row.title, "Erweiterungsbau Beispielschule"); A.equal(row.url, `https://oeffentlichevergabe.de/ui/de/search/details?noticeId=${id(1)}`);
    A.equal(row.summary, "Ausschreibung, Bauleistung. Auftraggeber: Bezirksamt Reinickendorf von Berlin. Ort der Ausführung: 13437 Berlin. Bekannt gemacht am 29.12.2026.");
    A.equal(row.source_id, "oeffentliche-auftraege-wk-76"); A.equal(row.published_at, "2026-12-28T23:00:00.000Z"); A(H.leseHerkunft(row));
  });
  await test("Zuordnung über Ort und Postleitzahl, im Zweifel keine", () => {
    const wk = (ort, plz, nuts) => O.wahlkreisFuerOrt({ ort, plz, nuts });
    // Ganze Gemeinde, Zusatz im Namen, Ortsteil nur über die Postleitzahl
    A.equal(wk("Prenzlau", "17291"), 57); A.equal(wk("Stadt Prenzlau, Uckermark", ""), 57); A.equal(wk("PRENZLAU", "", "DE40I"), 57); A.equal(wk("Beispielortsteil", "17291"), 57);
    A.equal(wk("Emden", "26721"), 24);
    // Berlin nur über die Postleitzahl, Grenzgebiete und Stadt ohne Postleitzahl bleiben offen
    A.equal(wk("Berlin", "13437"), 76); A.equal(wk("Berlin-Mitte", "10117"), 74); A.equal(wk("", "10117"), 74);
    for (const [ort, plz] of [["Berlin", ""], ["Berlin", "10405"], ["Berlin", "10704"], ["Berlin", "17291"]]) A.equal(wk(ort, plz), null, ort + plz);
    // Geteilte Städte, mehrdeutige Namen, Widersprüche und Unsinn
    A.equal(wk("Leipzig", "04109"), null); A.equal(wk("", "04109"), null); A.equal(wk("Neustadt", ""), null);
    A.equal(wk("Prenzlau", "80331"), null); A.equal(wk("Prenzlau", "", "DE212"), null); A.equal(wk("Berlin", "10117", "DE600"), null);
    for (const x of [["", ""], ["bundesweit", ""], ["BE", "1XXXX"], [undefined, undefined]]) A.equal(wk(...x), null);
    const zwei = [wk("Buchholz", "25712", "DEF05"), wk("Buchholz", "")]; A.equal(zwei[0], 3); A.equal(zwei[1], null);
  });
  await test("Jede Berliner Postleitzahl gehört höchstens einem Wahlkreis, und die Liste ist vollständig", () => {
    const T = require("../lib/helmut/quellenarchitektur/seeds/wahlkreis-orte.json"), plz = Object.values(T.plzBerlin).flat();
    A.equal(plz.length, new Set(plz).size); A.deepEqual(Object.keys(T.plzBerlin).map(Number), Array.from({ length: 12 }, (_, i) => 74 + i));
    A.equal(Object.keys(T.namen).length, 299); A.equal(T.geteilt.length, 18);
    A.equal(Object.values(T.wahlkreise).flat().length + T.geteilt.length, 10956); A.equal(T.quellen.length, 3);
  });
  await test("Ohne Ortsangabe zählt nur bei Kommunen der Sitz, und der Text sagt das", async () => {
    const sitz = { ort: "Prenzlau", plz: "17291" };
    const { items } = await lauf({ [TAGE[0]]: tagesdatei(TAGE[0], [
      { nr: 1, titel: "Winterdienst im Stadtgebiet", nuts: "DE40I", name: "Stadt Prenzlau", rechtsform: "kommun-beh", sitz },
      { nr: 2, titel: "Bundesweite Beratungsleistung", nuts: "DE4", name: "Beispielbundesamt", rechtsform: "omu-bbeh", sitz }]) }, 57);
    A.deepEqual(items.map(i => i.title), ["Winterdienst im Stadtgebiet"]);
    A.match(items[0].content, /Sitz des Auftraggebers: 17291 Prenzlau\./);
  });
  await test("Kein Mensch wird übernommen: nicht Bieter, Gewinner, Kontakt, Beschreibung oder Titel", async () => {
    const orte = { plz: "13437", ort: "Berlin" };
    const { items } = await lauf({ [TAGE[0]]: tagesdatei(TAGE[0], [SCHULE,
      { nr: 2, titel: "Gutachten Dr. Beispielname", ...orte }, { nr: 3, titel: "Reinigung, Auskunft Frau Beispiel", ...orte }, { nr: 4, titel: "Angebote an post@beispiel.example", ...orte },
      { nr: 5, titel: "Privater Auftraggeber", person: "true", ...orte }, { nr: 6, titel: "Kanzleibedarf", name: "Max Beispiel Rechtsanwälte Verwaltung", ...orte },
      { nr: 7, titel: "Straßenbau Beispielweg", name: "Gemeinde Handewitt vertreten durch Bürgermeister Max Beispielmann", ...orte }, { nr: 8, titel: "Lieferung Möbel", name: "Max Beispielmann", ...orte },
      // Vor- und Nachname im Titel, auch in Großbuchstaben und als „Nachname, Vorname“.
      { nr: 9, titel: "Umbau Praxis Max Beispielmann", ...orte }, { nr: 10, titel: "UMBAU PRAXIS MAX BEISPIELMANN", ...orte }, { nr: 11, titel: "Neubau Wohnhaus Beispielmann, Erika", ...orte },
      // Im Feld für den Ort steht ein Mensch. Gezeigt wird nur die Postleitzahl.
      { nr: 12, titel: "Sanierung Beispielturnhalle", plz: "13437", ort: "Berlin c/o Erika Musterfrau" }, { nr: 13, titel: "Sanierung Beispielbad", plz: "13437", ort: "bei Max Mustermann" }]) });
    A.deepEqual(items.map(i => i.title).sort(), ["Erweiterungsbau Beispielschule", "Kanzleibedarf", "Lieferung Möbel", "Sanierung Beispielbad", "Sanierung Beispielturnhalle", "Straßenbau Beispielweg"]);
    for (const titel of ["Sanierung Beispielbad", "Sanierung Beispielturnhalle"]) A.match(items.find(i => i.title === titel).content, /Ort der Ausführung: 13437\. Bekannt/);
    A(!/Mustermann|Musterfrau|Beispielfrau|Beispielmann|Beispielname|Rechtsanw|LOSTITEL|BESCHREIBUNG|@/.test(JSON.stringify(items.map(i => [i, D.toRawDocumentRow(i)]))));
    A.match(items.find(i => i.title.startsWith("Straßenbau")).content, /Auftraggeber: Gemeinde Handewitt\./);
    A(!items.find(i => i.title === "Lieferung Möbel").content.includes("Auftraggeber"));
  });
  await test("Der Ort im Text ist nur die Postleitzahl und ein amtlicher Ortsname", async () => {
    const pruefe = faelle => { for (const [plz, ort, soll] of faelle) A.equal(O.ortsangabe({ plz, ort }), soll, `${plz} ${ort}`); };
    pruefe([["26721", "Emden", "26721 Emden"], ["26721", "EMDEN", "26721 Emden"], ["", "Frankfurt (Oder)", "Frankfurt (Oder)"], ["06108", "Halle (Saale)", "06108 Halle (Saale)"],
      // Alles andere im Ortsfeld wird nicht gezeigt: Menschen, Zusätze, Straßen, Ortsteile.
      ["13437", "c/o Erika Musterfrau", "13437"], ["13437", "bei Max Mustermann", "13437"], ["13437", "Berlin c/o Erika Musterfrau", "13437"], ["13437", "Berlin z. Hd. Max Mustermann", "13437"],
      ["26721", "Emden, Beispielweg 3", "26721"], ["", "Max Mustermann", ""], ["", "Emden bei Mustermann", ""], ["1343", "Emden", "Emden"], ["13437 Max", "", ""], ["", "", ""]]);
    // Ohne brauchbare Ortsangabe entfällt der Satz im Text, statt leer zu enden.
    const { items } = await lauf({ [TAGE[0]]: tagesdatei(TAGE[0], [{ nr: 1, titel: "Sanierung Beispielhalle", ort: "Berlin, Ortsteil Mustermann", plz: "13437" },
      { nr: 2, titel: "Winterdienst Beispielweg", nuts: "DE40I", name: "Stadt Prenzlau", rechtsform: "kommun-beh", sitz: { ort: "Prenzlau bei Max Mustermann", plz: "17291" } }]) }, 57);
    A.deepEqual(items.map(i => i.title), ["Winterdienst Beispielweg"]);
    A.match(items[0].content, /Sitz des Auftraggebers: 17291\. Bekannt/); A(!/Mustermann/.test(JSON.stringify(items)));
  });
  await test("Ein Vorname vor einem Nachnamen im Titel schließt die Bekanntmachung aus", async () => {
    const pruefe = faelle => { for (const [titel, soll] of faelle) A.equal(O.nenntVornamen(titel), soll, titel); };
    pruefe([["Umbau Praxis Max Mustermann", true], ["UMBAU PRAXIS MAX MUSTERMANN", true], ["Neubau Wohnhaus Mustermann, Erika", true], ["Wohnhaus Hans-Peter Mustermann", true],
      ["Gutachten Erika Musterfrau (Statik)", true],
      // Auch eine Schule ohne Bindestriche fällt weg. Das ist die sichere Richtung.
      ["Sanierung Anne Frank Schule", true],
      // Kein Vorname vor einem Nachnamen: Bindestrich-Namen von Schulen und Straßen, Abkürzungen, „max.“.
      ["Sanierung Albert-Schweitzer-Schule", false], ["Straßenbau Karl-Marx-Allee", false], ["Lieferung von max. 3 Fahrzeugen", false], ["Lieferung von Max. 3 Fahrzeugen", false],
      ["Institut für Biochemie, EVA Erhöhung der Versorgungssicherheit", false], ["Neubau Feuerwache Hagen Mitte", false], ["Reinigung Rathaus Emden", false],
      // Grenze: Ein Nachname allein und ein kleingeschriebener Name werden nicht erkannt.
      ["Umbau Praxis Mustermann", false], ["Umbau Praxis max mustermann", false]]);
  });
  await test("Kein Muster aus Vor- und Nachname wird im Auftraggeber gezeigt", async () => {
    // Vornamen und Nachnamen, die wie Orte, Behörden, Sachgebiete oder Eigenschaftswörter heißen, und gewöhnliche.
    const vornamen = ["Max", "Erika", "Jan", "Horst", "Hagen", "Ernst", "Karl", "Rosa", "Rainer", "Werner", "Walter", "Sabine"];
    const nachnamen = ["Mustermann", "Koch", "Fischer", "Steiner", "Berger", "Bremer", "Hamburger", "Deutscher", "Kammer", "Kreis", "Markt", "Werk", "Dienst", "Stadt", "Land", "Bund",
      "Amt", "Bau", "Recht", "Hafen", "Liebau", "Feldbau", "Berg", "Roth", "Stein", "Hagen", "Lindau", "Neumarkt", "Neustadt", "Darmstadt", "Brandenburg", "Berlin", "Hessen", "West", "Nord", "Ost"];
    const gross = s => s.toUpperCase(), klein = s => s.toLowerCase();
    const muster = [(v, n) => `Bundesamt für Statistik ${v} ${n}`, (v, n) => `Stadt Emden ${v} ${n}`, (v, n) => `Stadtwerke Emden GmbH Einkauf ${v} ${n}`, (v, n) => `Bauamt ${v} ${n}`,
      (v, n) => `Landratsamt Emden ${n} ${v}`, (v, n) => `Stadt Emden ${gross(v)} ${gross(n)}`, (v, n) => `AMT FÜR BAU ${gross(v)} ${gross(n)}`, (v, n) => `Stadt Emden ${klein(v)} ${klein(n)}`,
      (v, n) => `${v} ${n}`, (v, n) => `${v} ${n} GmbH`, (v, n) => `${gross(v)} ${gross(n)} GMBH`, (v, n) => `${v} ${n} Bau GmbH`, (v, n) => `${v} ${n} Stiftung`, (v, n) => `${v}-${n}-Stiftung`,
      (v, n) => `Amt für Bau ${v} ${n}`, (v, n) => `Stadt Emden und ${v} ${n}`, (v, n) => `Bauamt ${v} von ${n}`];
    const gezeigt = [];
    for (const bau of muster) for (const v of vornamen) for (const n of nachnamen) if (O.auftraggeberName(bau(v, n))) gezeigt.push(bau(v, n));
    A.deepEqual(gezeigt, []);
    // Ein Nachname allein hinter der Organisation, ohne Vornamen und ohne Trennzeichen.
    const einzeln = [n => `Stadt Emden ${n}`, n => `Stadt Emden und ${n}`, n => `Bundesamt für Statistik ${n}`, n => `${n} GmbH`, n => `${n} AG`, n => `${n} e.V.`, n => `${n} Bau GmbH`,
      n => `${n} Stiftung`, n => `${n} Werke GmbH`, n => `${n}-Werke GmbH`, n => `${n} Kammer`, n => `${n} & Co. KG`];
    const einzelnGezeigt = [];
    for (const bau of einzeln) for (const n of nachnamen) if (O.auftraggeberName(bau(n))) einzelnGezeigt.push(bau(n));
    // Bekannte Grenze: Hinter einem Sachgebiet kann ein Land stehen („Landesbetrieb Straßenwesen Brandenburg“). Ein Nachname, der wie ein Land heißt, bleibt dort stehen.
    A.deepEqual(einzelnGezeigt, ["Bundesamt für Statistik Brandenburg", "Bundesamt für Statistik Berlin", "Bundesamt für Statistik Hessen"]);
  });
  await test("Der Auftraggeber wird nur gezeigt, wenn jedes Wort sicher zur Organisation gehört", async () => {
    const name = O.auftraggeberName, pruefe = faelle => { for (const [roh, soll] of faelle) A.equal(name(roh), soll, roh); };
    // Hinter einem Trennzeichen, „c/o“, „i. A.“ oder einem Amtstitel kann ein Mensch stehen. Gezeigt wird nur der Teil davor.
    pruefe([["Stadt Emden, Bauamt, Max Mustermann", "Stadt Emden"], ["Gemeinde Handewitt c/o Erika Musterfrau", "Gemeinde Handewitt"],
      ["Amt Eggebek, i. A. Mustermann", "Amt Eggebek"], ["Amt Eggebek i. A. Mustermann", "Amt Eggebek"],
      ["Zweckverband Emden, Verbandsvorsteher Max Mustermann", "Zweckverband Emden"], ["Zweckverband Emden Verbandsvorsteher Max Mustermann", "Zweckverband Emden"],
      ["Gemeinde Handewitt vertreten durch Bürgermeister Max Mustermann", "Gemeinde Handewitt"], ["Kreis Emden - Max Mustermann", "Kreis Emden"],
      ["Stadt Emden • Max Mustermann", "Stadt Emden"], ["Stadt Emden, Amt für Recht und Vergabe", "Stadt Emden"]]);
    // Ein Name ohne Trennzeichen lässt sich nicht sicher abtrennen. Dann bleibt der Auftraggeber ungenannt.
    pruefe([["Stadt Emden Max Mustermann", ""], ["Stadt Beispiel Max Mustermann", ""], ["Stadtwerke Emden GmbH Einkauf Sabine Beispiel", ""],
      ["Stadtwerke Beispiel GmbH Einkauf Sabine Beispiel", ""], ["Stadt Emden Mustermann", ""], ["Stadt Emden M. Mustermann", ""], ["STADT EMDEN MAX MUSTERMANN", ""],
      ["Bundesagentur für Arbeit Sabine Beispiel", ""], ["Stadt Emden Horst Berg", ""], ["Stadt Emden [Max Mustermann]", ""], ["Stadt Emden \\ Max Mustermann", ""],
      ["Stadt Emden •Mustermann", ""], ["Stadt Emden (Ansprechperson Max Mustermann)", ""], ["Stadt Emden/Max Mustermann", ""],
      ["Max Mustermann", ""], ["Max Mustermann, Stadt Emden", ""], ["Max Mustermann c/o Stadt Emden", ""], ["Mustermann (Stadt Emden)", ""], ["Dr. Mustermann Stiftung", ""]]);
    // Amtliche Ortsnamen bleiben ganz, auch mit Klammer oder Schrägstrich. Ein gekürzter Ortsname wäre eine falsche Angabe.
    pruefe([["Stadt Frankfurt (Oder)", "Stadt Frankfurt (Oder)"], ["Stadt Frankfurt (Oder), Bauamt", "Stadt Frankfurt (Oder)"], ["Stadt Halle (Saale)", "Stadt Halle (Saale)"],
      ["Stadt Brandenburg an der Havel", "Stadt Brandenburg an der Havel"], ["Stadt Schwedt/Oder", "Stadt Schwedt/Oder"], ["Landkreis Uckermark", "Landkreis Uckermark"],
      ["Bezirksamt Reinickendorf von Berlin", "Bezirksamt Reinickendorf von Berlin"], ["Handwerkskammer Halle (Saale)", "Handwerkskammer Halle (Saale)"],
      // Andere Schreibweisen des Ortszusatzes sind nicht amtlich. Sie werden nicht gekürzt, der Auftraggeber bleibt ungenannt.
      ["Stadt Frankfurt (O.)", ""], ["Stadt Frankfurt (O)", ""], ["Stadt Halle (S.)", ""], ["Stadt Halle/Saale", ""], ["Stadt Frankfurt [Oder]", ""], ["Stadt Frankfurt (Oder", ""]]);
    // Der Name wird nie so gekürzt, dass er etwas anderes sagt.
    pruefe([["Bundesagentur für Arbeit (BA)", "Bundesagentur für Arbeit"], ["Bundesanstalt für Materialforschung und -prüfung (BAM)", "Bundesanstalt für Materialforschung und -prüfung"],
      ["Beispielamt für Technik, Umwelt und Verkehr", "Beispielamt für Technik, Umwelt und Verkehr"], ["Zweckverband Emden, Flensburg und Kappeln", ""], ["Amt für Bau (AB) Emden", ""], ["Kasse Emden - Nord", ""], ["Amt für, Emden", ""], ["Landesamt für Straßenbau und Verkehr", "Landesamt für Straßenbau und Verkehr"]]);
    // Großbuchstaben allein machen keine Abkürzung. Es zählt nur eine feste Liste öffentlicher Stellen.
    pruefe([["Stadt Emden JAN KOCH", ""], ["AMT FÜR BAU JAN KOCH", ""], ["MAX KOCH GMBH", ""], ["Stadt Emden ABC", ""], ["KOCH GmbH", ""],
      ["Landesamt für Statistik NRW", "Landesamt für Statistik NRW"], ["IT-Dienstleistungszentrum Berlin", "IT-Dienstleistungszentrum Berlin"]]);
    // Ein Wort auf „-er“ ist nur mit fester Liste ein Ortsbezug und nur vor einer Organisation: „Fischer“, „Steiner“ und „Berger“ sind Familiennamen.
    pruefe([["Fischer GmbH", ""], ["Steiner AG", ""], ["Berger Bau GmbH", ""], ["Fischer e.V.", ""], ["Rainer Stadtwerke GmbH", ""], ["Bremer GmbH", ""], ["Bremer Stiftung", ""],
      ["Hamburger Bau GmbH", ""], ["Berliner Wasserbetriebe", "Berliner Wasserbetriebe"], ["Berliner Feuerwehr", "Berliner Feuerwehr"], ["Deutscher Wetterdienst", "Deutscher Wetterdienst"]]);
    // Aus einer Endung wird kein Sachgebiet: „Liebau“ ist ein Familienname. Sachgebiete stehen in einer festen Liste.
    pruefe([["Stadt Emden Liebau", ""], ["Stadt Emden Feldbau", ""], ["Amt für Mustermannwesen", ""], ["Amt für Beispielschutz", ""], ["Amt für Straßenwesen", "Amt für Straßenwesen"]]);
    // Die Reihenfolge zählt: Ein Ort steht nur direkt hinter einer Organisation, ein Sachgebiet nicht hinter einem Ort.
    pruefe([["Stadt Emden Rainer Bau", ""], ["Stadt Emden Bau", ""], ["Bundesamt für Statistik Horst Kammer", ""], ["Bundesamt für Statistik Hagen", ""], ["Bauamt Horst Kammer", ""],
      ["Horst Kammer", ""], ["Bauamt Horst West", ""], ["Bauamt Karl von Hessen", ""], ["Stadt Emden Nord", ""], ["Amt Horst", "Amt Horst"], ["Kammer GmbH", ""], ["Stadt Emden Kammer", ""], ["Hagen Stiftung", ""], ["Stadt Emden und Bau", ""], ["Bezirksamt Emden von Hagen", ""],
      ["Stadt Emden Amt für Brandschutz", "Stadt Emden Amt für Brandschutz"], ["Kliniken der Stadt und des Landkreises Emden GmbH", "Kliniken der Stadt und des Landkreises Emden GmbH"]]);
    // Ein Personenname in einem Wort mit Bindestrich macht den Auftraggeber ungenannt. Ausnahme ist eine feste Liste von Namensgebern.
    pruefe([["Müller-Werke GmbH", ""], ["Erika-Musterfrau-Stiftung", ""], ["Mustermann Stiftung", ""], ["Brand-Werke GmbH", ""], ["Kreis-Werke GmbH", ""],
      ["Verkehrs-Aktiengesellschaft", "Verkehrs-Aktiengesellschaft"], ["Max-Planck-Institut für Biophysik", "Max-Planck-Institut für Biophysik"],
      ["Max-Planck-Gesellschaft zur Förderung der Wissenschaften e.V.", "Max-Planck-Gesellschaft zur Förderung der Wissenschaften e.V."],
      ["Helmholtz-Zentrum für Umweltforschung GmbH", "Helmholtz-Zentrum für Umweltforschung GmbH"], ["Leibniz-Institut für Umweltforschung", "Leibniz-Institut für Umweltforschung"],
      ["Max-Mustermann-Institut für Umweltforschung", ""], ["Bundesamt für Migration und Flüchtlinge", "Bundesamt für Migration und Flüchtlinge"]]);
    // Kleingeschrieben zählt nur eine feste Wortliste. Ein kleingeschriebener Name oder Firmenname gehört nicht dazu.
    pruefe([["Stadt Emden max mustermann", ""], ["Stadt Emden mustermann", ""], ["stadt emden max mustermann", ""], ["degewo AG", ""]]);
    // Nach „für“ zählt nur ein Sachgebiet aus der festen Liste. „und“ verbindet nur Gleiches.
    pruefe([["Amt für Mustermann", ""], ["Stadt Emden und Mustermann", ""], ["Amt für Bau und Mustermann", ""], ["Amt für Bau, Mustermann und Meier", ""],
      ["Stadt Emden und -mustermann", ""], ["Deutsche Mustermann AG", ""], ["Max Mustermann GmbH", ""], ["Stadt Emden Deutscher", ""],
      ["Amt für Statistik", "Amt für Statistik"], ["Landesamt für Bau und Verkehr", "Landesamt für Bau und Verkehr"]]);
    // Bekannte Behörden und Unternehmen bleiben nennbar, wenn jedes Wort erklärt ist. Eine Aufzählung nach „für“ gehört zum Namen.
    pruefe([["Senatsverwaltung für Stadtentwicklung, Bauen und Wohnen", "Senatsverwaltung für Stadtentwicklung, Bauen und Wohnen"],
      ["Senatsverwaltung für Stadtentwicklung, Bauen und Wohnen, Abt. V", "Senatsverwaltung für Stadtentwicklung, Bauen und Wohnen"],
      ["Bundesministerium für Bildung, Familie, Senioren, Frauen und Jugend", "Bundesministerium für Bildung, Familie, Senioren, Frauen und Jugend"],
      ["Deutsche Bahn AG", "Deutsche Bahn AG"], ["Autobahn GmbH des Bundes", "Autobahn GmbH des Bundes"], ["Die Autobahn GmbH des Bundes", "Die Autobahn GmbH des Bundes"],
      ["Landesbetrieb Straßenwesen Brandenburg", "Landesbetrieb Straßenwesen Brandenburg"], ["Flughafen Berlin Brandenburg GmbH", "Flughafen Berlin Brandenburg GmbH"],
      ["Universität des Saarlandes", "Universität des Saarlandes"], ["Thüringer Landesamt für Statistik", "Thüringer Landesamt für Statistik"],
      ["Bau- und Liegenschaftsbetrieb NRW", "Bau- und Liegenschaftsbetrieb NRW"],
      // Ein Eigenname ohne Behördenwort oder Rechtsform lässt sich nicht von einem Personennamen unterscheiden.
      ["Charité - Universitätsmedizin Berlin", ""],
      // Hier kann die Aufzählung weitergehen. Der Name wird nicht mittendrin gekürzt.
      ["Ministerium für Landwirtschaft, ländliche Räume, Europa und Verbraucherschutz", ""]]);
    // Im ganzen Lauf: Die fünf Namen aus der Abnahme und die Namen ohne Trennzeichen kommen nie im Dokument an.
    const mitNamen = { plz: "13437", ort: "Berlin", titel: "Sanierung Beispielhalle" }, namen = ["Stadt Emden, Bauamt, Max Mustermann", "Gemeinde Handewitt c/o Erika Musterfrau",
      "Amt Eggebek, i. A. Mustermann", "Stadt Emden (Ansprechperson Max Mustermann)", "Zweckverband Emden, Verbandsvorsteher Max Mustermann", "Stadt Emden Max Mustermann",
      "Stadtwerke Emden GmbH Einkauf Sabine Beispiel", "Stadt Frankfurt (Oder)"];
    const { items } = await lauf({ [TAGE[0]]: tagesdatei(TAGE[0], namen.map((n, i) => ({ nr: 20 + i, name: n, ...mitNamen }))) });
    A.equal(items.length, namen.length); A(!/Mustermann|Musterfrau|Sabine/.test(JSON.stringify(items)));
    A.deepEqual(items.map(i => /Auftraggeber: ([^.]+)\./.exec(i.content)?.[1] || "").sort(),
      ["", "", "", "Amt Eggebek", "Gemeinde Handewitt", "Stadt Emden", "Stadt Frankfurt (Oder)", "Zweckverband Emden"]);
  });
  await test("Neue Ausschreibungen zuerst, höchstens zwölf je Lauf, keine Änderungsmeldungen, neueste Fassung", async () => {
    const o = { plz: "13437", ort: "Berlin" }, viele = Array.from({ length: 20 }, (_, i) => ({ nr: 100 + i, titel: `Vergebener Auftrag ${i}`, art: "result", ...o }));
    const { items } = await lauf({ [TAGE[0]]: tagesdatei(TAGE[0], [...viele, SCHULE, { nr: 3, titel: "Berichtigung Beispiel", art: "change", ...o },
      { nr: 4, titel: "Alte Fassung", ...o }, { nr: 4, titel: "Neue Fassung", version: "02", ...o },
      { nr: 5, titel: "Rahmenvertrag für viele Orte", orte: ["13437", "10117", "10585", "12043"].map(plz => ({ ort: "Berlin", plz })) }]) });
    A.equal(items.length, 12); const titel = items.map(i => i.title);
    A.deepEqual(titel.slice(0, 2).sort(), ["Erweiterungsbau Beispielschule", "Neue Fassung"]);
    A(!titel.some(t => /Berichtigung|Alte Fassung|viele Orte/.test(t)));
  });
  await test("Ausfall, leere Antwort und unbekanntes Format sind Störungen, kein leerer Tag", async () => {
    const gut = tagesdatei(TAGE[0], [SCHULE]), format = /format-unbekannt/;
    await A.rejects(lauf({ [TAGE[0]]: new Error("HTTP 503") }), /HTTP 503/);
    await A.rejects(lauf({ [TAGE[0]]: { bytes: gut, status: 200, finalUrl: "https://anderer.example/" } }), /unbestaetigt/);
    for (const falsch of [Buffer.alloc(0), Buffer.from("<html>Wartung</html>"), gut.subarray(0, gut.length - 40), zip({ "andere.csv": "a,b\r\n" }),
      tagesdatei(TAGE[0], [SCHULE], d => ({ ...d, "notice.csv": d["notice.csv"].replace("formType", "neuerName") })),
      tagesdatei(TAGE[0], [SCHULE], d => ({ ...d, "purpose.csv": d["purpose.csv"] + "zu,wenig\r\n" })),
      tagesdatei(TAGE[0], [SCHULE], d => ({ ...d, "purpose.csv": d["purpose.csv"] + '"offen' }))]) await A.rejects(lauf({ [TAGE[0]]: falsch }), format);
    const kaputt = Buffer.from(gut); kaputt.fill(7, 60, 90); await A.rejects(lauf({ [TAGE[0]]: kaputt }), format);
    // Eine Tagesdatei über der Größengrenze wird nicht gekürzt gelesen, sie ist eine Störung.
    await A.rejects(lauf({ [TAGE[0]]: Buffer.concat([Buffer.alloc(5 * 1024 * 1024), gut]) }), format);
    // Drei Tage ganz ohne Bekanntmachung sind unglaubwürdig. Ein Tag ohne Treffer im Wahlkreis ist ein ehrliches Leer.
    await A.rejects(lauf(Object.fromEntries(TAGE.map(t => [t, tagesdatei(t, [])]))), /unplausibel/);
    A.deepEqual((await lauf({})).items, []);
  });
  await test("Fehlt nur ein älterer Tag, kommt der Rest an; gleiche Tage werden nur einmal geladen", async () => {
    const warn = console.warn, zeilen = []; console.warn = z => zeilen.push(z);
    try {
      const bestand = O.erstelleBestand(), jeTag = { [TAGE[0]]: tagesdatei(TAGE[0], [SCHULE, { nr: 2, titel: "Neubau Kita Beispiel", ort: "Berlin", plz: "10117" }]), [TAGE[1]]: new Error("HTTP 500") };
      const [a, b] = await Promise.all([lauf(jeTag, 76, { bestand }), lauf(jeTag, 74, { bestand })]);
      A.deepEqual([a.items.length, b.items.length], [1, 1]); A(zeilen.every(z => /2026-12-28 fehlt: HTTP 500/.test(z)) && zeilen.length);
      A.equal(a.abrufe.length + b.abrufe.length, 3);
      A.deepEqual((await lauf({}, 76, { bestand })).abrufe.length, 1); // Nur der fehlende Tag wird nachgeholt.
    } finally { console.warn = warn; }
  });
  await test("Der Wahlkreis kommt nur aus dem Profil, für jedes Land, und Mandate im selben Wahlkreis teilen die Quelle", async () => {
    const wk = p => O.wahlkreiseFuerProfil(mdb(p));
    A.deepEqual(wk({ constituency: "Wahlkreis 76" }), [76]); A.deepEqual(wk({ constituency: "Berlin-Reinickendorf" }), [76]);
    A.deepEqual(wk({ state: "Brandenburg", constituency: "Uckermark – Barnim I" }), [57]); A.deepEqual(wk({ state: "Bayern", constituency: "München-Nord" }), [216]);
    // Dieser Wahlkreis besteht nur aus einem Teil der Stadt. Ohne sichere Zuordnung gibt es keine Quelle.
    A.deepEqual(O.quellenFuerProfil(mdb({ state: "Bayern", constituency: "München-Nord" }), AN), []);
    // Listenmandat: das Wahlkreisfeld zählt nicht, eine genannte Region nur bei gleichem amtlichen Namen im eigenen Land
    A.deepEqual(wk({ listenmandat: true, constituency: "76" }), []); A.deepEqual(wk({ listenmandat: true, regionalInterests: ["Reinickendorf"] }), [76]);
    A.deepEqual(wk({ state: "Niedersachsen", listenmandat: true, regionalInterests: ["Emden", "Prenzlau", "irgendwo im Norden"] }), [24]);
    for (const p of [{}, { constituency: "Fantasiekreis" }, { state: "", constituency: "76" }, { constituency: "57" }, { parliamentType: "Landtag", constituency: "Mitte 1" }]) A.deepEqual(wk(p), [], JSON.stringify(p));
    const quellen = p => S.mandateNewsSources(p).filter(O.beansprucht);
    const a = quellen(mdb({ constituency: "76" })), b = quellen(mdb({ id: "mandat-b", party: "CDU", constituency: "76" })), c = quellen(mdb({ id: "mandat-c", constituency: "74" }));
    A.deepEqual(a, b); A.equal(a.length, 1); A.notEqual(a[0].id, c[0].id); A(!JSON.stringify([a, b]).includes("mandat-"));
    // Ohne ausdrückliches „on“ gibt es keine Quelle, auch nach einem Deployment ohne gesetzten Schalter.
    for (const wert of [undefined, "", "off", "1", "true"]) A.deepEqual(O.quellenFuerProfil(mdb({ constituency: "76" }), { HELMUT_OEFFENTLICHE_AUFTRAEGE: wert }), [], String(wert));
    A.equal(O.quellenFuerProfil(mdb({ constituency: "76" }), AN).length, 1);
    // Auch eine schon geplante Quelle wird ausgeschaltet nicht abgerufen.
    let abrufe = 0;
    await A.rejects(C.crawlSource(O.quelle(76), { env: {}, now: () => JETZT, fetchUrl: async () => { abrufe++; throw new Error("kein Abruf erwartet"); } }), /oeffentliche-auftraege-ausgeschaltet/);
    A.equal(abrufe, 0);
    A.equal(Q.quelleGesperrt(a[0]), null); A.match(Q.recht(a[0].url).grund, /CC0/); A.equal(Q.recht("https://oeffentlichevergabe.de/ui/de/search").nutzung, "nein");
  });
  await test("Die Planung fasst denselben Wahlkreis zusammen, und die Nutzlast bleibt abrufbar", async () => {
    const profile = [mdb({ constituency: "76" }), mdb({ id: "mandat-b", constituency: "76" }), mdb({ id: "mandat-c", constituency: "74" })];
    const plan = await require("../lib/helmut/source-demand").kompiliereQuellenbedarf({ profile, quellenFuerProfil: p => S.mandateNewsSources(p).filter(O.beansprucht), jetztMs: JETZT, env: {} });
    const nutzlasten = []; JSON.stringify(plan, (k, v) => { if (k === "quelle" && v?.id && !nutzlasten.some(q => q.id === v.id)) nutzlasten.push(v); return v; });
    A.deepEqual(nutzlasten.map(q => q.id).sort(), ["oeffentliche-auftraege-wk-74", "oeffentliche-auftraege-wk-76"]);
    for (const q of nutzlasten) A(O.wahlkreisDerQuelle(JSON.parse(JSON.stringify(q))));
    const { items } = await lauf({ [TAGE[0]]: tagesdatei(TAGE[0], [SCHULE]) }, 76, { quelle: nutzlasten.find(q => q.id.endsWith("76")) }); A.equal(items.length, 1);
    for (const falsch of [{ url: O.quelle(74).url }, { id: "oeffentliche-auftraege-wk-999" }, { rssUrls: ["https://anderer.example/"] }, { id: "fremd" }]) await A.rejects(lauf({}, 76, { quelle: { ...O.quelle(76), ...falsch } }), /quelle-ungueltig/);
  });
  await test("Veränderter Titel, Text oder Link verliert die Herkunft; die Oberfläche nennt Quelle, Lizenz und Zuordnung", async () => {
    const { items: [item] } = await lauf({ [TAGE[0]]: tagesdatei(TAGE[0], [SCHULE]) }), row = D.toRawDocumentRow(item);
    for (const falsch of [{ title: "Anders" }, { summary: "Anderer Text." }, { url: row.url.replace("00000001", "00000002") }, { source_id: "fremd" }]) A.equal(H.leseHerkunft({ ...row, ...falsch }), null);
    A(H.leseHerkunft({ ...row, source_id: "oeffentliche-auftraege-wk-74" })); // Ein Auftrag kann zu zwei Wahlkreisen gehören.
    const code = fs.readFileSync(path.join(__dirname, "parlamentsdaten-quellen-ui-test.js"), "utf8"), start = code.indexOf("function loadClient("), ende = code.indexOf("\n}", start) + 2;
    A(start > 0 && ende > start);
    const api = vm.runInNewContext(code.slice(start, ende) + "\nloadClient()", { root: path.resolve(__dirname, ".."), fs, vm, assert: A, console, path, URL, URLSearchParams, Intl, Date });
    for (const url of [row.url, row.canonical_url]) {
      const { sourceNotice } = H.quellenhinweisFelder(row, url), zeige = extra => api.renderSourceNotice({ sourceId: row.source_id, url, sourceNotice: { ...sourceNotice, ...extra } }, url), html = zeige({});
      A.match(html, /Bekanntmachungsservice des Bundes/); A.match(html, /Lizenz: CC0/); A.match(html, /© Die Bundeswahlleiterin/); A.match(html, /publicdomain\/zero/); A.match(html, /noticeId=00000001/);
      for (const falsch of [{ licenseUrl: "https://creativecommons.org/licenses/by/4.0/" }, { originalUrl: "https://angreifer.example/" }, { changes: "" }, { scope: "x" }]) A.equal(zeige(falsch), "");
    }
  });
  console.log(`${n}/${n} bestanden`);
})().catch(e => { console.error("FAIL", e); process.exit(1); });
