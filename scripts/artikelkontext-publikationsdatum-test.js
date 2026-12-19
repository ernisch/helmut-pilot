"use strict";

// Gezielter Nachweis: amtliches Publikationsdatum ausschliesslich aus dem
// bereits gespeicherten, hashgebundenen Drucksachen-Kopf. Kein Netz, kein
// Modell, keine Schaetzung. Die Drucksachennummer muss zur PDF-URL passen.
const crypto = require("node:crypto");
const Q = require("../lib/helmut/quellen-auszug");
const A = require("../lib/helmut/artikelkontext");
const B = require("../lib/helmut/artikelkontext-belegspeicher");
const V = require("../lib/helmut/briefing-bereichsvertrag");

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed += 1; console.log(`PASS ${name}`); }
  else { failed += 1; console.log(`FAIL ${name}${detail ? " — " + detail : ""}`); }
}

const TEXT = "Deutscher Bundestag Drucksache 21/ 9440 21. Wahlperiode 26.11.2026 "
  + "Vorabfassung – wird durch die lektorierte Fassung ersetzt. Antrag der Abgeordneten "
  + "Julia-Christina Stange, Nicole Gohlke und der Fraktion Die Linke Für eine "
  + "bedarfsgerechte Endometriose- und Adenomyose-Versorgung Der Bundestag wolle beschließen.";
const BELEG = {
  version: 2,
  herkunft: "strukturierter-originalartikel",
  text: TEXT,
  textHash: "a".repeat(64),
  gelesenAm: "2026-12-03T22:45:05.119Z",
  gewinnung: { verfahren: "bundestag-drucksache-pdf-v1", positionsbasis: "pdf-text",
    antwortHash: "b".repeat(64), artikelTextHash: "d".repeat(64), artikelTextPosition: 0,
    titelTreffer: 1, kandidatZahl: 1, artikelAbsatzZahl: 1 },
  artikelUrl: "https://dserver.bundestag.de/btd/21/094/2109440.pdf",
  dokumentId: "rd-016fc7993737d2ebb9e9fa6558b13a4072fcd8da02655e459584afd748d80b32",
  quellenHash: "c".repeat(64),
  artikelTitel: "Für eine bedarfsgerechte Endometriose- und Adenomyose-Versorgung (PDF)",
  absatzPosition: 1
};
const DOC = {
  id: BELEG.dokumentId,
  url: BELEG.artikelUrl,
  canonical_url: BELEG.artikelUrl,
  title: BELEG.artikelTitel,
  summary: null,
  link_type: "direct",
  source_type: "committee",
  published_at: null,
  retrieved_at: "2026-12-02T00:02:08.85+00:00",
  source_name: "Ausschuss für Gesundheit — amtlicher RSS"
};
// Der Beleg ist an den urspruenglichen Quellenstand gebunden. Die Anreicherung
// darf diesen Hash nicht veraendern.
BELEG.textHash = crypto.createHash("sha256").update(TEXT).digest("hex");
BELEG.quellenHash = A.quellenstandHash(DOC);

(async () => {
  const proof = Q.drucksachePubliziertAm(BELEG);
  check("Drucksachen-Kopf liefert das amtliche Datum", proof?.datum === "2026-11-26", JSON.stringify(proof));
  check("Datum wird als Berliner Tagesbeginn gebunden", proof?.timestamp === "2026-11-25T23:00:00.000Z", proof?.timestamp);
  check("Beleg enthaelt die exakte Kopfpassage", proof?.passage === "Deutscher Bundestag Drucksache 21/ 9440 21. Wahlperiode 26.11.2026", proof?.passage);
  check("Passage ist gehasht", /^[a-f0-9]{64}$/.test(proof?.passageHash || ""));
  check("Falsche Drucksachennummer zur URL wird abgewiesen",
    Q.drucksachePubliziertAm({ ...BELEG, artikelUrl: "https://dserver.bundestag.de/btd/21/095/2109523.pdf" }) === null);
  check("Plenarprotokoll erhaelt kein erfundenes Drucksachendatum",
    Q.drucksachePubliziertAm({ ...BELEG, artikelUrl: "https://dserver.bundestag.de/btp/21/21108.pdf",
      text: "Plenarprotokoll 21/108 Deutscher Bundestag Stenografischer Bericht 108. Sitzung Berlin, Donnerstag, den 12. November 2026" }) === null);
  check("Datum nach dem Lesebeginn wird abgewiesen",
    Q.drucksachePubliziertAm({ ...BELEG, gelesenAm: "2026-11-01T00:00:00.000Z" }) === null);
  check("Fremder Host wird abgewiesen",
    Q.drucksachePubliziertAm({ ...BELEG, artikelUrl: "https://example.org/btd/21/094/2109440.pdf" }) === null);

  const original = B.leseArtikelkontext;
  B.leseArtikelkontext = async () => ({ ok: true, beleg: BELEG });
  try {
    const [mitDatum] = await Q.mitGespeichertemArtikelkontext([{ ...DOC }]);
    check("Lesepfad uebernimmt den gespeicherten Volltext", mitDatum?.summary === TEXT);
    check("Lesepfad veraendert den Quellenstand nicht", mitDatum?.published_at == null, mitDatum?.published_at);
    check("Lesepfad traegt das angezeigte Datum", mitDatum?.artikelkontextPubliziertAm?.timestamp === proof?.timestamp,
      mitDatum?.artikelkontextPubliziertAm?.timestamp);
    let herkunft = null, herkunftFehler = null;
    try { herkunft = Q.artikelkontextHerkunft(mitDatum); } catch (error) { herkunftFehler = error.message; }
    check("Anreicherung entwertet den gespeicherten Beleg nicht",
      !herkunftFehler && herkunft?.quellenHash === BELEG.quellenHash && herkunft?.textHash === BELEG.textHash,
      herkunftFehler || JSON.stringify(herkunft));

    const S = require("../lib/helmut/storage");
    const bericht = { id: "rd-webbericht", url: "https://example.invalid/bericht",
      summary: "Ein älterer Werkstattbericht mit Zeitstempel.", published_at: "2026-11-20T08:00:00.000Z" };
    B.leseArtikelkontext = async d => d.id === DOC.id ? { ok: true, beleg: BELEG } : { ok: false };
    const roh = [{ ...DOC }, bericht];
    const lageQuellen = await S.bereiteVorgangsquellenAuf(roh);
    const briefingQuellen = await S.bereitePruefquellenAuf({ vorgang: roh }, async () => []);
    check("Lage sortiert nach belegtem Kopfdatum, ohne den gemeinsamen Rohbeleg zu verändern",
      lageQuellen[0]?.id === DOC.id && roh[0].published_at == null && roh[0].summary == null);
    check("Briefing behält seine Standardreihenfolge vor der Kopfanreicherung", briefingQuellen.vorgang[0]?.id === bericht.id);

    const [vorhanden] = await Q.mitGespeichertemArtikelkontext([{ ...DOC, published_at: "2026-12-01T10:00:00.000Z" }]);
    check("Vorhandenes Quellendatum wird nicht ueberschrieben", vorhanden?.published_at === "2026-12-01T10:00:00.000Z", vorhanden?.published_at);

    B.leseArtikelkontext = async () => ({ ok: true, beleg: { ...BELEG,
      artikelUrl: "https://dserver.bundestag.de/btp/21/21108.pdf",
      text: "Plenarprotokoll 21/108 Deutscher Bundestag Stenografischer Bericht 108. Sitzung Berlin, Donnerstag, den 12. November 2026" } });
    const [ohneDatum] = await Q.mitGespeichertemArtikelkontext([{ ...DOC }]);
    check("Ohne belegtes Kopfdatum bleibt das Datum leer", ohneDatum?.published_at == null, ohneDatum?.published_at);
  } finally {
    B.leseArtikelkontext = original;
  }

  const belege = Array.from({ length: 8 }, (_, i) => ({ ...DOC,
    id: "rd-" + i.toString(16).repeat(64), url: `https://www.bundestag.de/synthetisch-${i}`,
    canonical_url: `https://www.bundestag.de/synthetisch-${i}` }));
  const lesepfade = [];
  const speicher = B.erzeugeBelegspeicher({ storeId: "main", request: async url => {
    lesepfade.push(url);
    return [];
  } });
  check("Acht Artikel mit je zwei fehlenden Belegarten bleiben unverändert",
    JSON.stringify(await Q.mitGespeichertemArtikelkontext(belege, { speicher }))
      === JSON.stringify(belege.map(Q.geleseneQuelle)));
  check("Acht Artikel benötigen zwei gebündelte statt sechzehn Einzelabrufe",
    lesepfade.length === 2 && lesepfade.every(pfad => pfad.includes("id=in.")));

  const jetzt = new Date("2026-12-04T10:00:00Z");
  const mitDatum = { ...DOC, summary: TEXT, artikelkontextPubliziertAm: proof };
  const ohneDatum = { ...DOC, summary: TEXT };
  check("Belegtes Datum macht die Quelle zeitlich anzeigbar", V.quellen([mitDatum], jetzt).length === 1);
  check("Ohne Datum bleibt die Quelle aus der Zeitauswahl", V.quellen([ohneDatum], jetzt).length === 0);

  console.log(`\n${passed}/${passed + failed} Publikationsdatum-Assertions erfolgreich.`);
  if (failed > 0) process.exit(1);
})().catch((error) => { console.error(error); process.exit(1); });
