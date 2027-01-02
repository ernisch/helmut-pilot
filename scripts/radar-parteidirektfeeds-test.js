"use strict";
// Geprüft wird hier die Zuordnung der Parteifeeds, nicht das Nutzungsrecht: Die Beispieladressen sind inzwischen gesperrt.
// Die Anzeigesperre selbst prüft quellenrechte-anzeige-test.js.
require("./fixtures/abbau-e-altbestand").imKatalog(); // Testdaten: Quellen, die Schritt E aus dem Katalog nahm.
require("./fixtures/quellenrechte-offen")();
// Radar-Ergänzung der Parteiveröffentlichungen: Die aktiven Partei-Direktfeeds
// (CDU/SPD/FDP) tragen kein crawlMethod-Feld und führen ihren Feed in `url`.
// Vor der Korrektur fielen sie aus der Quellenauswahl, obwohl der Quellenmotor sie
// als RSS liest. Synthetische Daten, kein Netz, keine Produktion.
const A = require("node:assert/strict");
const { test } = require("node:test");
const M = require("../lib/helmut/radar-veroeffentlichungen");
const R = require("../lib/helmut/radarState");

const now = new Date("2026-12-30T12:00:00Z");
const leer = () => ({ mentions: [], dynamics: [], articles: [],
  environment: { party: [], committees: [], constituency: [] } });

function docFuer(sourceId, host, id) {
  const url = `https://www.${host}/aktuelles/${id}/`;
  return { id, title: `Synthetische Meldung ${id}`, url, canonical_url: url,
    source_id: sourceId, link_type: "direct", published_at: "2026-12-30T10:00:00.000Z",
    document_findings: [{ source_id: sourceId, original_url: url, link_type: "direct" }],
    ko_document_links: [] };
}

async function lese(profile, docs) {
  const anfragen = [];
  const storage = { supabaseRequest: async endpoint => {
    const q = new URL(endpoint, "https://local.invalid").searchParams;
    anfragen.push(q);
    return q.has("published_at") && !q.has("gescheitert.knowledge_objects.understanding_status") ? docs : [];
  } };
  return { karten: await M.lese(profile, { now, storage }), anfragen };
}

test("Aktive Partei-Direktfeeds werden ohne crawlMethod/rssUrl abgefragt und erscheinen in der Anzeige", async () => {
  for (const [party, sourceId, host, id] of [
    ["CDU", "partei-cdu-direkt-rss", "cdu.de", "rd-cdu-3012"],
    ["SPD", "partei-spd-direkt-rss", "spd.de", "rd-spd-3012"],
    ["FDP", "partei-fdp-direkt-rss", "fdp.de", "rd-fdp-3012"]
  ]) {
    const profile = { id: "mandat-" + party.toLowerCase(), fullName: "Synthetische Person", party };
    const doc = docFuer(sourceId, host, id);
    const { karten, anfragen } = await lese(profile, [doc]);
    A.equal(karten.length, 1, party + ": frischer Direktfeed-Artikel fehlt");
    const karte = karten[0];
    A.equal(karte.title, doc.title);
    A.equal(karte.sourceUrl, doc.url);
    A.equal(karte.beobachtungsBeleg.art, "eigene-veroeffentlichung");
    A.equal(karte.summary, undefined, "kein erfundener Zusammenfassungstext");
    const q = anfragen.find(x => x.has("published_at"));
    A.ok(q, party + ": Quellenabfrage fehlt");
    const ids = q.get("source_id").replace(/^in\.\(|\)$/g, "").split(",");
    A.ok(ids.includes(sourceId), party + ": Direktfeed fehlt in der Abfrage");
    A.ok(!ids.includes("partei-" + party.toLowerCase() + "-originalsuche"));
    A.ok(!ids.some(id => /^(?:partei-.*-originalsuche|fraction-(?:spd|gruene|linke|afd|fdp|bsw|ssw|cdu-csu))$/.test(id)),
      party + ": Google-Suchweg bleibt ausgeschlossen");
    A.equal(q.getAll("published_at").length, 2);

    const ausgabe = M.ergaenze({ currentRadarState: { ...leer(), status: "stale", anzeige: leer() } },
      karten, now);
    const anzeige = ausgabe.currentRadarState.anzeige;
    A.deepEqual(anzeige.environment.party.map(k => k.title), [doc.title]);
    A.equal(anzeige.status, "fresh");
    A.equal(anzeige.lastUpdated, new Date(doc.published_at).toISOString());
  }
});

test("Fraktions-Direktfeed wird gleich behandelt, Google-Suchwege bleiben ausgeschlossen", async () => {
  const profil = { id: "mandat-spd-fraktion", fullName: "Synthetische Person",
    party: "SPD", faction: "SPD" };
  const doc = docFuer("fraction-spd-direkt-rss", "spdfraktion.de", "rd-spd-fraktion-3012");
  const { karten, anfragen } = await lese(profil, [doc]);
  A.equal(karten.length, 1);
  A.equal(karten[0].beobachtungsBeleg.art, "eigene-veroeffentlichung");
  const q = anfragen.find(x => x.has("published_at"));
  const ids = q.get("source_id").replace(/^in\.\(|\)$/g, "").split(",");
  A.ok(ids.includes("fraction-spd-direkt-rss"));
  A.ok(!ids.includes("fraction-spd"), "Google-Suchweg fraction-spd bleibt ausgeschlossen");
  A.ok(!ids.includes("partei-spd-originalsuche"));
});

test("Nur frische, datierte und richtige Partei-Quellen werden übernommen", async () => {
  const profil = { id: "mandat-cdu", fullName: "Synthetische Person", party: "CDU" };
  const alt = { ...docFuer("partei-cdu-direkt-rss", "cdu.de", "rd-cdu-alt"),
    published_at: "2026-12-20T10:00:00Z" };
  const zukunft = { ...docFuer("partei-cdu-direkt-rss", "cdu.de", "rd-cdu-zukunft"),
    published_at: "2026-12-31T10:00:00Z" };
  const ohneDatum = { ...docFuer("partei-cdu-direkt-rss", "cdu.de", "rd-cdu-ohne"),
    published_at: null };
  const fremde = docFuer("partei-spd-direkt-rss", "spd.de", "rd-spd-3012");
  const { karten } = await lese(profil, [alt, zukunft, ohneDatum, fremde]);
  A.deepEqual(karten, []);
});

test("Quellenauswahl bindet nur zur Profilpartei passende Parteiquellen", async () => {
  const profil = { id: "mandat-cdu", fullName: "Synthetische Person", party: "CDU" };
  const { anfragen } = await lese(profil, []);
  const q = anfragen.find(x => x.has("published_at"));
  A.match(q.get("source_id"), /partei-cdu-direkt-rss/);
  A.doesNotMatch(q.get("source_id"), /partei-spd-direkt-rss|partei-fdp-direkt-rss/);
});

test("Neues Verarbeitungsdatum erzeugt keine Radar-Frische fuer aeltere amtliche Veroeffentlichung", () => {
  const now = new Date("2026-12-30T10:00:00Z");
  const altVeroeffentlicht = "2026-12-29T16:54:00.000Z"; // 29.12. 17:54 Berlin
  const profil = { id: "mandat-frisch", fullName: "Synthetische Person", party: "CDU" };
  const url = "https://www.cdu.de/aktuelles/synthetische-aeltere-meldung/";
  const doc = { id: "rd-cdu-aelter", title: "CDU beschliesst synthetische Linie", url,
    canonical_url: url, source_type: "party", link_type: "direct", published_at: altVeroeffentlicht };
  // Der Vorgang wurde am 30.12. neu verarbeitet; veroeffentlicht wurde er am 29.12.
  const ko = { id: "ko-aelter", vorgang_id: "vg-aelter", status: "neu", understanding_status: "complete",
    display_title: "CDU beschliesst synthetische Linie", parteien: ["CDU"],
    created_at: "2026-12-30T08:00:00.000Z", updated_at: "2026-12-30T09:00:00.000Z" };
  const entscheidung = { knowledge_object_id: ko.id, vorgang_id: ko.vorgang_id, score: 80,
    matched_features: [{ type: "partei", value: "CDU" }] };
  const state = R.buildCurrentRadarState({ profile: profil, decisions: [entscheidung],
    kosById: { [ko.id]: ko }, knowledgeObjects: [ko],
    sourcesByVorgang: { [ko.vorgang_id]: [doc] }, now });
  A.equal(state.generatedAt, now.toISOString(), "Rechenzeitpunkt ist heute");
  A.equal(state.lastUpdated, altVeroeffentlicht, "Inhaltsstand folgt dem amtlichen Veroeffentlichungsdatum");
  A.equal(state.status, "stale");
  A.equal(state.anzeige.status, "stale");
  A.equal(state.anzeige.lastUpdated, altVeroeffentlicht);
  A.equal(state.environment.party.length, 1);

  // Gegenprobe mit echtem heutigen Veroeffentlichungsdatum: dann und nur dann frisch.
  const heute = "2026-12-30T08:30:00.000Z";
  const stateHeute = R.buildCurrentRadarState({ profile: profil, decisions: [entscheidung],
    kosById: { [ko.id]: ko }, knowledgeObjects: [ko],
    sourcesByVorgang: { [ko.vorgang_id]: [{ ...doc, id: "rd-cdu-heute", published_at: heute }] }, now });
  A.equal(stateHeute.lastUpdated, heute);
  A.equal(stateHeute.status, "fresh");
});
