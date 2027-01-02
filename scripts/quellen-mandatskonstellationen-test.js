"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
require("./fixtures/abbau-e-altbestand").imKatalog(); // Testdaten: Quellen, die Schritt E aus dem Katalog nahm.
const { buildFullModel } = require("../lib/helmut/quellenarchitektur");
const { isActivationEligible, resolveProfilePackages } = require("../lib/helmut/quellenarchitektur/profile-packages");
const { buildAbdeckungspruefung } = require("../lib/helmut/quellenarchitektur/abdeckungspruefung");
const { fraktionsLage } = require("../lib/helmut/quellenarchitektur/seeds/parlamentszusammensetzung");
const { buildRelationalCrawlPlan, mergeProfileAndPlanSources, planQuellenFuerProfil } =
  require("../lib/helmut/quellenarchitektur/source-mode");
const { fordereZulassung } = require("../lib/helmut/profil-zulassung");
const { personNewsSource, mandateNewsSources } = require("../lib/helmut/scheduler");
const { kompiliereQuellenbedarf } = require("../lib/helmut/source-demand");
const briefing = require("../lib/helmut/briefing-speicher");
const { toBriefingContractV3 } = require("../lib/helmut/briefingContract");
const lage = require("../lib/helmut/lage");
const tagespaket = require("../lib/helmut/tagespaket-auslieferung");
const morgenversorgung = require("../lib/helmut/morgenversorgung");

const TAG = "2026-12-12";
const JETZT = Date.parse(`${TAG}T11:00:00+01:00`);
const katalog = buildFullModel();
const PARTEIEN = { cdu: "CDU", spd: "SPD", gruene: "Bündnis 90/Die Grünen", linke: "Die Linke" };
const EBENEN = {
  bund: { parlament: "bundestag", parliamentType: "Bundestag", wahlperiode: 21, land: null },
  berlin: { parlament: "landtag-berlin", parliamentType: "Landtag", wahlperiode: 20, land: "berlin" },
  brandenburg: { parlament: "landtag-brandenburg", parliamentType: "Landtag", wahlperiode: 8, land: "brandenburg" }
};

// Szenariowerte für fiktive Mandate, keine Personenbelege oder Wahlergebnisse.
// Ein leerer Wahlkreis kennzeichnet die Listenfälle, deren Regionalbezug separat gesetzt ist.
const FAELLE = [
  ["bund", "cdu", "Berlin", "Berlin-Reinickendorf", "Reinickendorf", "Finanzausschuss", "Steuern", "partei-cdu-bund"],
  ["bund", "spd", "Brandenburg", "", "Havelland", "Ausschuss für Arbeit und Soziales", "Arbeitsmarkt", "partei-spd-bund"],
  ["bund", "gruene", "Berlin", "", "Friedrichshain", "Umweltausschuss", "Klimaschutz", "partei-gruene-bund"],
  ["bund", "linke", "Berlin", "Berlin-Lichtenberg", "Lichtenberg", "Gesundheitsausschuss", "Pflege", "die-linke-bund"],
  ["berlin", "cdu", "Berlin", "Steglitz-Zehlendorf 1", "Zehlendorf", "Hauptausschuss", "Haushalt", "partei-cdu-berlin"],
  ["berlin", "spd", "Berlin", "", "Neukölln", "Ausschuss für Arbeit und Soziales", "Bürgergeld", "partei-spd-berlin"],
  ["berlin", "gruene", "Berlin", "Friedrichshain-Kreuzberg 1", "Kreuzberg", "Ausschuss für Mobilität", "Verkehrswende", "partei-gruene-berlin"],
  ["berlin", "linke", "Berlin", "", "Lichtenberg", "Ausschuss für Stadtentwicklung", "Wohnungsbau", "die-linke-berlin"],
  ["brandenburg", "spd", "Brandenburg", "Potsdam I", "Potsdam", "Haushalts- und Finanzausschuss", "Kommunalhaushalt", "partei-spd-brandenburg"],
  ["brandenburg", "cdu", "Brandenburg", "", "Havelland", "Ausschuss für Infrastruktur", "Mobilität", "partei-cdu-brandenburg"]
].map(([ebene, partei, state, constituency, region, ausschuss, thema, parteipaket], index) => {
  const { parlament, parliamentType, wahlperiode, land } = EBENEN[ebene];
  const fraktionsKey = ebene === "bund" && partei === "cdu" ? "cdu-csu" : partei;
  const profil = {
    id: `synthetisch-quellen-${ebene}-${partei}`,
    fullName: "Fiktives Quellenmandat " + String.fromCharCode(65 + index),
    parliamentType, wahlperiode, state, constituency, listMandate: !constituency, regionalInterests: [region],
    party: PARTEIEN[partei], faction: fraktionsKey === "cdu-csu" ? "CDU/CSU" : PARTEIEN[partei],
    committees: [ausschuss], focusTopics: [thema], profileActive: true
  };
  return { profil, parlament, fraktionsKey, land, region, parteipaket };
});
const profile = FAELLE.map(fall => fall.profil);
const plan = buildRelationalCrawlPlan({ ...katalog, profiles: profile, env: {} });
const abdeckung = buildAbdeckungspruefung({ catalog: katalog, profiles: profile, documents: [], now: JETZT });

for (const { profil, parlament, fraktionsKey, land, parteipaket } of FAELLE) {
  test(`${parlament} · ${profil.party}: belegte Fraktion und eingeschränkter Quellenbedarf`, () => {
    const amt = fraktionsLage({ parlament, wahlperiode: profil.wahlperiode, partei: fraktionsKey });
    assert(amt.bekannt && amt.hatFraktion && amt.hatMandate);
    assert.doesNotThrow(() => fordereZulassung(profil));
    assert(isActivationEligible(profil));
    assert(!isActivationEligible({ ...profil, profileActive: false }));
    const auswahl = resolveProfilePackages(profil);
    const pflicht = land ? ["bund-basis", `${land}-basis`] : ["bund-basis"];
    assert.deepEqual(auswahl.required, pflicht);
    assert(auswahl.optional.includes(parteipaket));
    if (land) {
      assert.equal(auswahl.diagnostics.landespartei?.status, "zugeordnet");
      assert.equal(auswahl.diagnostics.landespartei?.paket, parteipaket);
    } else assert.equal(auswahl.diagnostics.landespartei, null);
    const regionalschluessel = profil.state.toLowerCase();
    const regional = auswahl.diagnostics.regional;
    assert.equal(regional?.paket, `regional-${regionalschluessel}`);
    assert(auswahl.optional.includes(regional.paket));
    assert.equal(regional.status, profil.listMandate ? "listenregion" : "wahlkreis_belegt");
    assert.equal(Boolean(regional.wahlkreis), !profil.listMandate);
    assert(regional.originale.some(o => o.wahlperiode === profil.wahlperiode));
    const regionalpaket = abdeckung.packages.find(row => row.key === regional.paket);
    assert.equal(regionalpaket?.status, "eingeschraenkt");
    assert.equal(regionalpaket.healthyPathCount, 0);
    const bericht = abdeckung.profiles.find(row => row.id === profil.id);
    assert.deepEqual(bericht?.requiredPackages, pflicht);
    assert(bericht.missingPackages.includes(`regionalpaket:${regionalschluessel}`));
    const paketbeleg = abdeckung.packages.find(row => row.key === parteipaket);
    assert.equal(paketbeleg?.activeDemand, true);
    assert.equal(paketbeleg.status, "eingeschraenkt");
    assert.equal(paketbeleg.healthyPathCount, 0);
    const klassen = land ? ["partei_pilot", "fraktion_pilot"] : ["parteiquellen_bund", "bundestagsfraktionen"];
    for (const klasse of klassen) {
      assert(paketbeleg.requiredClasses.includes(klasse));
      assert([...paketbeleg.missingClasses, ...paketbeleg.unprovenClasses].includes(klasse));
    }
  });
}

test("Amtliche Sollmenge: zehn zulässige Kombinationen, Grün und Linke in Brandenburg ohne Mandat und Fraktion", () => {
  assert.deepEqual(Object.keys(EBENEN).map(key => FAELLE.filter(f => f.parlament === EBENEN[key].parlament).length), [4, 4, 2]);
  assert.equal(new Set(profile.map(p => p.id)).size, 10);
  assert.equal(new Set(profile.map(p => p.fullName)).size, 10);
  assert.equal(abdeckung.summary.activeProfiles, 10);
  assert.equal(abdeckung.status, "eingeschraenkt");
  for (const { parlament, parliamentType, land } of Object.values(EBENEN)) {
    const faelle = FAELLE.filter(f => f.parlament === parlament);
    assert(faelle.some(f => f.profil.constituency));
    assert(faelle.some(f => !f.profil.constituency && f.profil.regionalInterests.length));
    assert(faelle.every(f => f.profil.parliamentType === parliamentType && (land === null || f.land === land)));
  }
  for (const partei of ["gruene", "linke"]) {
    const amt = fraktionsLage({ parlament: "landtag-brandenburg", wahlperiode: 8, partei });
    assert.deepEqual([amt.bekannt, amt.hatMandate, amt.hatFraktion, amt.nichtVertreten], [true, false, false, true]);
  }
  assert(!plan.aktivierung.paketStatus.find(row => row.key === "die-linke-brandenburg")?.refCount);
});

test("Offene Verlagsrechte öffnen über zehn Mandate keinen vorbereiteten Fraktionsfeed", () => {
  for (const id of ["rp-fraction-spd-direkt-rss", "rp-fraction-gruene-direkt-rss"]) {
    const weg = abdeckung.paths.find(path => path.id === id);
    assert.equal(weg?.rightsReviewRequired, true);
    assert.equal(weg.state, "inaktiv");
    assert(!plan.aktiv.some(path => path.id === id));
    assert(plan.ausgeschlossen.some(path => path.id === id && path.grund.includes("paused")));
  }
  for (const { land, parteipaket } of FAELLE) {
    if (!land) continue;
    assert(!plan.aktiv.some(path => path.packageKeys.includes(parteipaket)));
  }
});

test("Gemeinsamer Compiler vereinzelt Personensuchen und bündelt den öffentlichen Regierungsweg", async () => {
  const quellenJeMandat = new Map(FAELLE.map(({ profil }) => [profil.id, mergeProfileAndPlanSources(
    [personNewsSource(profil), ...mandateNewsSources(profil)], planQuellenFuerProfil(plan, profil)
  )]));
  for (const { profil, land, region } of FAELLE) {
    const quellen = quellenJeMandat.get(profil.id);
    const query = suffix => new URL(quellen.find(q => q.id === `${profil.id}-news-${suffix}`).rssUrl).searchParams.get("q");
    const T = require("../lib/helmut/gdelt-themen"), { orte, parteien } = require("../lib/helmut/oeffentliche-suchbegriffe");
    assert(query("fraktion-partei").includes(T.PRESSE_PARTEIEN[parteien([profil.faction])[0]]));
    assert.equal(query("ausschuss-themen"), T.presseSuche(T.presseThema(profil.committees[0])));
    for (const ort of orte([profil.constituency || region])) assert(query("region").includes(ort), ort);
    assert.equal(quellen.some(q => q.id === `${profil.id}-news-landtag`), Boolean(land));
    if (land) {
      assert(query("landtag").endsWith(land === "berlin" ? "Berlin" : "Brandenburg"));
      assert(!quellen.some(q => q.id === `${profil.id}-news-bundespolitik`));
    } else assert.equal(query("bundespolitik"), T.presseSuche("bundespolitik"));
    assert(quellen.some(q => q.id === "bundesregierung"));
  }
  const ergebnis = await kompiliereQuellenbedarf({
    profile, quellenFuerProfil: p => quellenJeMandat.get(p.id), jetztMs: JETZT, env: {}
  });
  assert.deepEqual(ergebnis.fehlerhafteProfile, []);
  assert.equal(ergebnis.statistik.profilePlaene, 10);
  const gemeinsam = ergebnis.auftraege.filter(job => job.payload.quelle.id === "bundesregierung");
  assert.equal(gemeinsam.length, 1);
  assert.equal(gemeinsam[0].tenantId, null);
  const persoenlich = ergebnis.auftraege.filter(job => job.payload.quelle.type === "person");
  assert.equal(persoenlich.length, 10);
  assert.equal(new Set(persoenlich.map(job => job.idempotencyKey)).size, 10);
  for (const p of profile) {
    const auftraege = persoenlich.filter(job => job.tenantId === p.id);
    assert.deepEqual(auftraege.map(job => job.payload.art).sort(), ["person-aktuell"]);
    for (const job of auftraege) {
      const q = new URL(job.payload.quelle.rssUrl).searchParams.get("q");
      assert(q.startsWith('"' + p.fullName + '"'));
    }
  }
});

test("Zehn Kundenausgaben zeigen die vorhandenen Belege und Grenzen in Lage, Radar, Briefing und Büro", async () => {
  assert.equal(process.env.HELMUT_LOKALER_SCHUTZ, "aktiv");
  const { __prepareBriefingResponse: kundenAusgabe } = require("../server");
  const now = new Date(JETZT);
  const versorgung = { version: 1, zustand: "offen" };
  // Ein gemeinsamer synthetischer Titel-/Link-Beleg. Er enthält weder einen
  // freigegebenen Originalauszug noch einen belegten persönlichen Tagesauftrag.
  const gemeinsam = {
    id: "rd-offline-verfahren", url: "https://dserver.bundestag.de/dokumente/helmut-offline-pruefbeleg",
    title: "Synthetische Meldung zum parlamentarischen Verfahren",
    source_id: "bundestag", source_name: "Deutscher Bundestag", source_type: "parliament",
    published_at: "2026-12-12T08:00:00.000Z", link_type: "direct"
  };
  const zeilen = new Map(), ergebnisse = [];
  let gebundenesMandat;
  const storage = {
    assertTenant: id => assert.equal(id, gebundenesMandat),
    listKnowledgeObjectsByIds: require("./fixtures/paket-rechtestand"), getRenderedBriefingV3: async (id, slot, tag) => structuredClone(zeilen.get(`bf-${id}-${slot}-${tag}`) || null),
    insertRenderedBriefingV3: async row => {
      assert.equal(row.user_id, gebundenesMandat);
      assert(!zeilen.has(row.id));
      zeilen.set(row.id, structuredClone(row));
      return { saved: true };
    }
  };
  for (const p of profile) {
    gebundenesMandat = p.id;
    const vorgang = `vg-${p.id}`;
    const ko = { id: `ko-${vorgang}`, vorgang_id: vorgang, headline: gemeinsam.title,
      status: "laufend", understanding_status: "complete", updated_at: gemeinsam.published_at };
    const documents = [gemeinsam];
    const v3 = toBriefingContractV3({ profile: p, kosById: { [ko.id]: ko },
      decisions: [{ user_id: p.id, knowledge_object_id: ko.id, score: 80, decision: "Beobachten" }],
      sourcesByVorgang: { [vorgang]: documents }, now, versorgung, originalbelege: true });
    const lageAnsicht = lage.finalize({ generatedAt: now.toISOString() },
      [lage.koToVorgangCard(ko, documents, now)], { [vorgang]: documents }, { pendingNarrative: true, versorgung });

    const gesichert = await morgenversorgung.speicherePaket({ profile: p, userId: p.id,
      briefing: v3, lageAnsicht, storage, tag: TAG, now });
    assert.equal(gesichert.beleg.gespeichert, true);
    assert.equal(gesichert.beleg.fachlichGeprueft, false);
    assert.equal(gesichert.beleg.vollstaendig, false);
    ergebnisse.push({ politicianId: p.id, paketBeleg: gesichert.beleg });

    const paket = await tagespaket.lese({ userId: p.id, profile: p, storage, now });
    const ausgabe = kundenAusgabe(paket.briefing, { frischeKontext: paket.frischeKontext });
    assert.equal(ausgabe.paketStatus.zustand, "teilweise");
    assert.equal(ausgabe.paketStatus.fachlicheVollabnahme, false);
    assert.equal(ausgabe.paketStatus.quittungGebunden, false);
    assert(ausgabe.paketStatus.fehler.includes("quellenversorgung-unvollstaendig"));
    assert.equal(ausgabe.gespeicherterNachweis.profilHash, briefing.profilHash(p));
    assert.equal(ausgabe.currentHelmutState.profileId, p.id);
    assert.equal(ausgabe.currentHelmutState.primaryItem, null);
    assert.equal(ausgabe.currentHelmutState.emptyState?.kind, "gap");
    assert(ausgabe.items.some(item => item.vorgangId === vorgang && item.sources.some(q => q.url === gemeinsam.url)));
    assert.equal(ausgabe.lageBriefing.versorgung.zustand, "offen");
    assert.equal(ausgabe.lageBriefing.pendingNarrative, true);
    assert.deepEqual(ausgabe.lageBriefing.paragraphs, []);
    assert.deepEqual(ausgabe.lageBriefing.vorgaenge.map(item => item.vorgangId), [vorgang]);
    assert(ausgabe.lageBriefing.vorgaenge[0].sources.some(q => q.url === gemeinsam.url));
    // Der Titel ist ein Radar-Kandidat. Ohne belegte Entwicklung bleibt die
    // Radar-Anzeige ehrlich leer, während Lage und Briefing den Link behalten.
    assert(v3.currentRadarState.articles.some(item => item.vorgangId === vorgang));
    assert.equal(ausgabe.currentRadarState.anzeige.status, "empty");
    assert.deepEqual(ausgabe.currentRadarState.anzeige.articles, []);
    assert.deepEqual(ausgabe.currentRadarState.anzeige.dynamics, []);
    assert.deepEqual(ausgabe.officeTopics, []);
  }

  const bilanz = morgenversorgung.bilanziere({ tenants: 10, results: ergebnisse }, TAG, true);
  assert.deepEqual([bilanz.status, bilanz.paketeGespeichert, bilanz.versorgt, bilanz.fachlicheAbnahme],
    ["partial", 10, 0, "offen"]);
  for (const [index, p] of profile.entries()) {
    gebundenesMandat = p.id;
    const fremd = profile[(index + 1) % profile.length];
    const falscherAdapter = { ...storage, getRenderedBriefingV3: (_id, slot, tag) =>
      storage.getRenderedBriefingV3(fremd.id, slot, tag) };
    // Auch ein formal gültiger Fremdstand aus demselben Speicher bleibt gesperrt.
    const fremdpaket = await tagespaket.lese({ userId: p.id, profile: p, storage: falscherAdapter, now });
    assert.equal(fremdpaket.briefing.reason, "tagespaket-nicht-bestaetigt");
    assert.deepEqual(fremdpaket.briefing.items, []);
  }
});
