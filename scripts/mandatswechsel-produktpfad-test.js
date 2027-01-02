"use strict";

// Synthetische Vorher-/Nachherstände desselben Mandats. Der Test ruft
// ausschließlich vorhandene Resolver, Planer und Briefing-Leser auf.
const assert = require("node:assert/strict");
const { test } = require("node:test");
require("./fixtures/abbau-e-altbestand").imKatalog(); // Testdaten: Quellen, die Schritt E aus dem Katalog nahm.
const { buildFullModel } = require("../lib/helmut/quellenarchitektur");
const { resolveProfilePackages } = require("../lib/helmut/quellenarchitektur/profile-packages");
const { buildRelationalCrawlPlan } = require("../lib/helmut/quellenarchitektur/source-mode");
const { mandateNewsSources } = require("../lib/helmut/scheduler");
const { kompiliereQuellenbedarf, planeMandatsarbeit } = require("../lib/helmut/source-demand");
const briefing = require("../lib/helmut/briefing-speicher");

const DAY = "2026-12-12";
const NOW = Date.parse(`${DAY}T11:00:00+01:00`);
const katalog = buildFullModel();
const faelle = [
  {
    label: "Bundestag",
    basis: { id: "synthetisch-wechsel-bund", fullName: "Synthetisches Bundesmandat", parliamentType: "Bundestag", state: "Berlin" },
    vorher: { party: "CDU", faction: "CDU/CSU", committees: ["Finanzausschuss"], constituency: "Berlin-Mitte" },
    aktuell: { party: "SPD", faction: "SPD", committees: ["Gesundheitsausschuss"], constituency: "Berlin-Pankow" },
    altesPaket: "partei-cdu-bund", neuesPaket: "partei-spd-bund"
  },
  {
    label: "Berlin",
    basis: { id: "synthetisch-wechsel-berlin", fullName: "Synthetisches Berliner Mandat", parliamentType: "Landtag", state: "Berlin", wahlperiode: 20 },
    vorher: { party: "Bündnis 90/Die Grünen", faction: "Bündnis 90/Die Grünen", committees: ["Hauptausschuss"], constituency: "Mitte 1" },
    aktuell: { party: "Die Linke", faction: "Die Linke", committees: ["Inneres"], constituency: "", listenmandat: true },
    altesPaket: "partei-gruene-berlin", neuesPaket: "die-linke-berlin"
  },
  {
    label: "Brandenburg",
    basis: { id: "synthetisch-wechsel-brandenburg", fullName: "Synthetisches Brandenburger Mandat", parliamentType: "Landtag", state: "Brandenburg", wahlperiode: 8 },
    vorher: { party: "SPD", faction: "SPD", committees: ["Finanzen"], constituency: "Uckermark" },
    aktuell: { party: "CDU", faction: "CDU", committees: ["Verkehr"], constituency: "Havelland" },
    altesPaket: "partei-spd-brandenburg", neuesPaket: "partei-cdu-brandenburg"
  }
];

function profile(fall) {
  const basis = { ...fall.basis, profileActive: true };
  return [ { ...basis, ...fall.vorher }, { ...basis, ...fall.aktuell } ];
}

function paketRef(plan, key) {
  return plan.aktivierung.paketStatus.find(item => item.key === key).refCount;
}

function quellenplan(profile) {
  return buildRelationalCrawlPlan({ ...katalog, profiles: profile, env: {} });
}

async function discovery(profile) {
  const result = await kompiliereQuellenbedarf({ profile: [profile], quellenFuerProfil: mandateNewsSources, jetztMs: NOW, env: {} });
  assert.deepEqual(result.fehlerhafteProfile, []);
  return result.auftraege;
}

function auftrag(jobs, suffix) {
  const found = jobs.find(job => job.payload.quelle.id.endsWith(suffix));
  assert(found, `Erwartete Quellensuche fehlt: ${suffix}`);
  const query = new URL(found.payload.quelle.rssUrl).searchParams.get("q");
  assert(query);
  return { query, id: found.idempotencyKey };
}

function suchbegriffe(query) {
  return [...query.matchAll(/"([^"]+)"|[^\s()"]+/g)].map(treffer => treffer[1] || treffer[0]);
}

// Überschriftensuchen fragen Fachwörter statt des Ausschussnamens ab; das erste Wort steht für die ganze Suche.
const P = require("../lib/helmut/gdelt-themen"), S = require("../lib/helmut/oeffentliche-suchbegriffe");
const presseWort = query => suchbegriffe(query)[0];

function briefZeile(profile) {
  const payload = {
    version: briefing.VERSION, mandat: profile.id, tag: DAY,
    profilHash: briefing.profilHash(profile), profilHashVersion: 2,
    briefing: { items: [{ vorgangId: "vg-synthetischer-altstand" }] }, lage: null
  };
  payload.inhaltHash = briefing.inhaltHash(payload);
  return { user_id: profile.id, id: `bf-${profile.id}-${briefing.SLOT}-${DAY}`, slot: briefing.SLOT, payload };
}

for (const fall of faelle) {
  test(`${fall.label}: bestätigter Profilwechsel ändert Referenzen und Discovery-Aufträge im bestehenden Produktpfad`, async () => {
    const [vorher, aktuell] = profile(fall);
    const altPlan = quellenplan([vorher]), neuPlan = quellenplan([aktuell]);
    assert.equal(paketRef(altPlan, fall.altesPaket), 1);
    assert.equal(paketRef(neuPlan, fall.altesPaket), 0);
    assert.equal(paketRef(neuPlan, fall.neuesPaket), 1);
    assert.equal(paketRef(neuPlan, "bund-basis"), 1);

    const [altAuftraege, neuAuftraege] = await Promise.all([discovery(vorher), discovery(aktuell)]);
    for (const [suffix, alterWert, neuerWert] of [
      ["-news-fraktion-partei", presseWort(P.PRESSE_PARTEIEN[S.parteien([vorher.faction])[0]]), presseWort(P.PRESSE_PARTEIEN[S.parteien([aktuell.faction])[0]])],
      ["-news-ausschuss-themen", presseWort(P.presseSuche(P.presseThema(vorher.committees[0]))), presseWort(P.presseSuche(P.presseThema(aktuell.committees[0])))],
      ["-news-region", S.orte([vorher.constituency])[0], S.orte([aktuell.constituency || aktuell.state])[0]]
    ]) {
      // Landtagsmandat ohne bekanntes Gebiet: die Landessuche deckt das Land bereits ab.
      if (suffix === "-news-region" && !aktuell.constituency && neuAuftraege.some(j => j.payload.quelle.id.endsWith("-news-landtag"))) {
        assert(!neuAuftraege.some(j => j.payload.quelle.id.endsWith(suffix)));
        continue;
      }
      const altSuche = auftrag(altAuftraege, suffix), neuSuche = auftrag(neuAuftraege, suffix);
      assert(suchbegriffe(altSuche.query).includes(alterWert), suffix);
      const neueBegriffe = suchbegriffe(neuSuche.query);
      assert(neueBegriffe.includes(neuerWert), suffix);
      assert(!neueBegriffe.includes(alterWert), suffix);
      assert.notEqual(altSuche.id, neuSuche.id, suffix);
    }
    assert(neuPlan.ausgeschlossen.some(item => item.id === "rp-fraction-spd-direkt-rss" && item.grund.includes("paused")));
    assert(neuPlan.ausgeschlossen.some(item => item.id === "rp-fraction-gruene-direkt-rss" && item.grund.includes("paused")));
  });

  test(`${fall.label}: alter gespeicherter Briefingstand bleibt an das vorherige Profil gebunden`, async () => {
    const [vorher, aktuell] = profile(fall);
    const row = briefZeile(vorher), archiv = structuredClone(row);
    const storage = {
      assertTenant: id => assert.equal(id, vorher.id),
      getRenderedBriefingV3: async (id, slot, tag) => {
        assert.deepEqual([id, slot, tag], [vorher.id, briefing.SLOT, DAY]);
        return row;
      }
    };
    const lesen = p => briefing.lese({ userId: p.id, profile: p, day: DAY, storage });
    assert.equal(await lesen(vorher), row);
    // Jede Änderung für sich muss den alten Ausgabebeleg sperren.
    for (const field of ["faction", "committees", "constituency"]) {
      await assert.rejects(lesen({ ...vorher, [field]: aktuell[field] }), /briefing-nachweis-abweichend/);
    }
    assert.deepEqual(row, archiv);
  });
}

test("Entfall der Berliner Fraktionszugehörigkeit entfernt nur die Fraktionsbindung", () => {
  const [berlin] = profile(faelle[1]);
  const neu = { ...berlin, faction: "Fraktionslos" };
  const vorher = resolveProfilePackages(berlin), jetzt = resolveProfilePackages(neu);
  assert(vorher.optional.includes("partei-gruene-berlin"));
  assert(!jetzt.optional.includes("partei-gruene-berlin"));
  assert(jetzt.optional.includes("partei-gruene-bund"));
  assert(jetzt.optionalMissing.includes("landesparteipaket:berlin:gruene"));
});

test("Listenprofil und widersprüchliche Länderangaben erzeugen keinen erfundenen regionalen Abruf", async () => {
  const [basis] = profile(faelle[1]);
  const liste = { ...basis, listenmandat: true, location: "Alter Wahlkreisort", regionalInterests: ["Pankow"] };
  const quellen = await discovery(liste);
  const region = suchbegriffe(auftrag(quellen, "-news-region").query);
  assert(region.includes("Pankow"));
  assert(!region.includes(basis.constituency) && !region.includes(liste.location));
  assert(suchbegriffe(auftrag(quellen, "-news-landtag").query).includes("Berlin"));
  assert(suchbegriffe(auftrag(quellen, "-news-fraktion-partei").query).includes("Berlin"));
  const konflikt = await discovery({ ...liste, bundesland: "Brandenburg" });
  assert(!konflikt.some(job => /-(?:news-region|news-landtag|news-bundespolitik|news-ausschuss-themen)$/.test(job.payload.quelle.id)));
});

test("Deaktivierung beendet die Paketnachfrage des Mandats und erhält das zweite Mandat", () => {
  const [vorher] = profile(faelle[1]), [, bleibt] = profile(faelle[2]);
  const start = quellenplan([vorher, bleibt]);
  const ende = quellenplan([{ ...vorher, profileActive: false }, bleibt]);
  assert.equal(paketRef(start, "partei-gruene-berlin"), 1);
  assert.equal(paketRef(ende, "partei-gruene-berlin"), 0);
  assert.equal(paketRef(ende, "partei-cdu-brandenburg"), 1);
  assert.equal(paketRef(ende, "bund-basis"), 1);
});

// Diagnose zum separaten Warteschlangenpfad. Eine künftige profilgebundene
// Nachfolge wird als neue Schlüssel sichtbar, ohne den Altzustand festzuschreiben.
for (const fall of faelle) {
  const [vorher, aktuell] = profile(fall);
  const plane = p => planeMandatsarbeit({ profile: [p], jetztMs: NOW, env: {} }).auftraege.map(job => job.idempotencyKey);
  const alt = plane(vorher), neu = plane(aktuell);
  assert(alt.length > 0 && neu.length > 0);
  console.log(`Projektion und Materialisierung im selben Fenster · ${fall.label}: ${JSON.stringify(alt) === JSON.stringify(neu) ? "identische Schlüssel" : "neue Schlüssel"}`);
}
