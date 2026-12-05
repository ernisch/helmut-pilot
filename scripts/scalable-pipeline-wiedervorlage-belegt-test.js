"use strict";

// HELMUT — beleggebundene Wiedervorlage (05.12.2026)
// =============================================================================
// Belegt die automatische Wiederaufnahme anhand der 16 modellfrei reparierbaren
// Fehlerfaelle des Laufs `cron-crawl-20261205071500-x1o63` (Beleg:
// docs/betrieb/quellen-eingangsfehler-20261205.md):
//  11 x artikel-eingangsfehler:*  -> modellfrei (loeseEingangsfehlerAuf)
//    5 x quellenstand-metadatenabweichung -> gebundene neuere Fassung, modellfrei
//    1 x artikel-pruefung-fehlgeschlagen: skipped-failed -> echter Modellfehlschlag,
//        NICHT in dieser Automatik (bestehender `erneut`-Pfad, ausdrueckliche Kostenfreigabe)
//
// NUR AKTUELL: Die Auswahl gilt nur fuer den laufenden Berliner Kalendertag. Ohne
// diese Grenze zog dieselbe Abfrage in der Produktion 732 Auftraege, davon 716
// Altbestand bis 24.11. zurueck. Hier wird belegt: 732 Zeilen -> genau 16 gewaehlt.
//
// EHRLICHKEIT ZU rd-8ce6362b: Dieser Eingangsfehler hat einen noch OFFENEN Kanon-Job
// (d65f0727...). Er wird zwar wieder vorgelegt, aber der bestehende Pfad vertagt ihn
// erneut, weil der Kanon-Job nicht `erledigt` ist. Das ist kein Falsch-Erfolg und kostet
// kein Modell. Die anderen 10 Eingangsfehler haben einen erledigten Kanon-Job.
//
// Geprueft wird die reine, SQL-gleiche Auswahl (`istWiedervorlageBelegtKandidat`)
// und die Parameteruebergabe von `wiedervorlageBelegt`. Die Datenbank-RPC
// (`helmut_jobs_wiedervorlage_belegt`) bleibt die ausfuehrende Wahrheit; die
// separate Datenbank-Suite prueft sie gegen echtes PostgreSQL.

const assert = require("node:assert/strict");
const { test } = require("node:test");
const pipeline = require("../lib/helmut/scalable-pipeline");

const JETZT = Date.parse("2026-12-05T12:00:00Z");
const ALT = new Date(JETZT - 3 * 3600000).toISOString(); // 3 h alt -> ueber dem 1-h-Vorlauf

function job(id, last_error, extra = {}) {
  return { id, status: "fehlgeschlagen", job_type: "document_understanding",
    finished_at: ALT, wiedervorlagen: 0, last_error, dlq: false, ...extra };
}

// Die echten Beleg-IDs des Laufs (docs/betrieb/quellen-eingangsfehler-20261205.md).
// 10 Eingangsfehler mit erledigtem Kanon-Job + 1 mit offenem Kanon-Job (rd-8ce6362b).
const EINGANG = [
  "rd-5a4e9ff6", "rd-6d8c7ceb", "rd-3a9c008c", "rd-9ca251ed", "rd-f3cb20c2",
  "rd-4ff078c7", "rd-057eceef", "rd-885f25f0", "rd-b335501a", "rd-b14e0205",
  "rd-8ce6362b"
];
const METADATEN = ["rd-4fa001db", "rd-4616be88", "rd-bbeb9e19", "rd-ac06f140", "rd-3e1749c9"];

// Exakt die 17 Fehlerfaelle des belegten Laufs.
const FAELLE = [
  ...EINGANG.map((id) => job(id, "artikel-eingangsfehler: quellenstand-nicht-bestaetigt")),
  ...METADATEN.map((id) => job(id, "quellenstand-metadatenabweichung")),
  job("rd-daddbd0777", "artikel-pruefung-fehlgeschlagen: skipped-failed")
];

const auswahl = (zeilen, opts = {}) => zeilen.filter((j) =>
  pipeline.istWiedervorlageBelegtKandidat(j, { jetztMs: JETZT, ...opts }));

test("Genau die 16 modellfrei reparierbaren Faelle werden ausgewaehlt, der Modellfehlschlag nicht", () => {
  const kandidaten = auswahl(FAELLE);
  assert.equal(kandidaten.length, 16, `erwartet 16, erhalten ${kandidaten.length}`);
  assert.equal(kandidaten.filter((j) => EINGANG.includes(j.id)).length, 11,
    "alle 11 Eingangsfehler werden modellfrei erneut versucht");
  assert.equal(kandidaten.filter((j) => METADATEN.includes(j.id)).length, 5);
  assert.equal(kandidaten.some((j) => j.id === "rd-daddbd0777"), false,
    "artikel-pruefung-fehlgeschlagen (Modellkosten) darf NIE automatisch wiedervorgelegt werden");
  // rd-8ce6362b wird ehrlich erneut versucht; der bestehende Pfad vertagt ihn bei
  // offenem Kanon-Job, ohne Modellkosten und ohne Falsch-Erfolg.
  assert.equal(kandidaten.some((j) => j.id === "rd-8ce6362b"), true);
  // Die Gesamtzahl bleibt durch die Obergrenze gedeckelt (unveraendert 2).
  const einmalVorgelegt = FAELLE.map((j) => ({ ...j, wiedervorlagen: 1 }));
  assert.equal(auswahl(einmalVorgelegt).length, 16, "zweite Runde bleibt zulaessig");
  const erschoepft = FAELLE.map((j) => ({ ...j, wiedervorlagen: 2 }));
  assert.equal(auswahl(erschoepft).length, 0, "nach 2 Wiedervorlagen endgueltig blockiert");
});

test("Altbestand vor dem Berliner Kalendertag wird nie wiedervorgelegt", () => {
  const basis = job("alt", "artikel-eingangsfehler: quellenstand-nicht-bestaetigt");
  // 04.12. 23:59 Berlin (= 22:59Z): Vortag, obwohl nur rund 13 h alt.
  assert.equal(pipeline.istWiedervorlageBelegtKandidat({ ...basis,
    finished_at: "2026-12-04T22:59:00Z" }, { jetztMs: JETZT }), false);
  // 05.12. 00:01 Berlin (= 04.12. 23:01Z): aktueller Tag, zulaessig.
  assert.equal(pipeline.istWiedervorlageBelegtKandidat({ ...basis,
    finished_at: "2026-12-04T23:01:00Z" }, { jetztMs: JETZT }), true);
  // Die 716 Altfaelle (bis 24.11.) liegen davor und bleiben ausgeschlossen.
  assert.equal(pipeline.istWiedervorlageBelegtKandidat({ ...basis,
    finished_at: "2026-11-24T10:00:00Z" }, { jetztMs: JETZT }), false);
  // Grenze ist der Berliner Tagesbeginn — SQL-gleich zur Migration.
  assert.equal(pipeline.berlinerTagesbeginnMs(JETZT), Date.parse("2026-12-04T23:00:00Z"));
});

test("Produktionsmenge 732 -> genau 16 (716 Altbestand ausgeschlossen)", () => {
  const alt = Array.from({ length: 716 }, (_, i) => job(`alt-${i}`,
    "artikel-eingangsfehler: quellenstand-nicht-bestaetigt",
    { finished_at: new Date(Date.parse("2026-11-24T10:00:00Z") + i * 60000).toISOString() }));
  const zeilen = [...alt, ...FAELLE.filter((j) => j.id !== "rd-daddbd0777")];
  assert.equal(zeilen.length, 732);
  assert.equal(auswahl(zeilen).length, 16, "nur die 16 heutigen, reparierbaren Faelle");
});

test("Strukturelle Grenzen: Typ, DLQ, Alter, Fehlerbeleg", () => {
  const basis = job("x", "artikel-eingangsfehler: quellenstand-nicht-bestaetigt");
  assert.equal(pipeline.istWiedervorlageBelegtKandidat(basis, { jetztMs: JETZT }), true);
  // Falscher Typ (source_fetch gehoert zum Erwerb, nicht zur Reparatur).
  assert.equal(pipeline.istWiedervorlageBelegtKandidat({ ...basis, job_type: "source_fetch" }, { jetztMs: JETZT }), false);
  // DLQ (Lease-/Erwerbsausfall) wird nie angefasst.
  assert.equal(pipeline.istWiedervorlageBelegtKandidat({ ...basis, dlq: true }, { jetztMs: JETZT }), false);
  // Zu jung: innerhalb des 1-h-Vorlaufs nicht erneut versuchen.
  assert.equal(pipeline.istWiedervorlageBelegtKandidat({ ...basis,
    finished_at: new Date(JETZT - 30 * 60000).toISOString() }, { jetztMs: JETZT }), false);
  // Ohne Fehlerbeleg keine Wiederaufnahme (fail closed).
  assert.equal(pipeline.istWiedervorlageBelegtKandidat({ ...basis, last_error: null }, { jetztMs: JETZT }), false);
  // Ein ANDERER Fehlertext (nicht reparierbar) bleibt gesperrt.
  assert.equal(pipeline.istWiedervorlageBelegtKandidat({ ...basis, last_error: "payload-ungueltig: artikelversion" }, { jetztMs: JETZT }), false);
});

test("Musterabgleich ist case-insensitiv wie ILIKE", () => {
  assert.equal(pipeline.istWiedervorlageBelegtKandidat(
    job("gross", "ARTIKEL-EINGANGSFEHLER: QUELLENSTAND-NICHT-BESTAETIGT"), { jetztMs: JETZT }), true);
});

test("wiedervorlageBelegt uebergibt nur die belegten Klassen und behaelt die Obergrenze", async () => {
  let erfasst = null;
  const r = await pipeline.wiedervorlageBelegt({
    env: { HELMUT_SCALABLE_PIPELINE: "on" }, trockenlauf: false,
    deps: { wiedervorlageBelegt: async (o) => { erfasst = o; return { verfuegbar: true, gefunden: 16, wiedervorgelegt: 16 }; } }
  });
  assert.deepEqual(erfasst.typen, ["document_understanding"]);
  assert.deepEqual(erfasst.muster, ["artikel-eingangsfehler%", "quellenstand-metadatenabweichung%"]);
  assert.equal(erfasst.trockenlauf, false);
  assert.equal(erfasst.maxWiedervorlagen, pipeline.WIEDERVORLAGE_MAX);
  assert.ok(erfasst.aelterAlsStunden >= 1);
  assert.equal(erfasst.aelterAlsStunden, pipeline.WIEDERVORLAGE_BELEGT_STUNDEN,
    "Produktivpfad reicht den dokumentierten Vorlauf unveraendert durch");
  assert.equal(r.belegt, true);
  assert.equal(r.wiedervorgelegt, 16);
});

test("wiedervorlageBelegt respektiert das Pfad-Flag (fail closed)", async () => {
  const r = await pipeline.wiedervorlageBelegt({ env: {}, trockenlauf: false });
  assert.deepEqual(r, { uebersprungen: true, grund: "flag-aus" });
});
