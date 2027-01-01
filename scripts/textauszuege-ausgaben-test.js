"use strict";
// Alte Tagespakete und Lagen nach dem Leeren von Textauszügen: gleiche Ausgabe, gültige Prüfsummen, gebundene Morgenquittung.
// Nur erfundene Inhalte, kein Netz, keine Datenbank. Schreiben und Mandatstrennung prüft textauszuege-leeren-datenbank-test.js.
const A = require("node:assert/strict");
const Q = require("../lib/helmut/quellenrechte"), B = require("../lib/helmut/briefing-speicher"), E = require("../lib/helmut/lage-quellenbeleg");
const T = require("../lib/helmut/tagespaket-auslieferung"), L = require("../lib/helmut/briefing-lauf"), Beleg = require("../lib/helmut/briefing-ausgabebeleg");
const S = require("../lib/helmut/storage"), { leereFassung, stellen } = require("../lib/helmut/textauszuege-ausgaben");
const fixture = require("./fixtures/profilhash-integration"), { profile, day, now } = fixture, clone = structuredClone;
let pass = 0;
const test = async (name, fn) => { await fn(); pass++; console.log("PASS " + name); };
const recht = Q.recht, GESPERRT = /^https:\/\/(?:www\.)?example\.invalid\/dokument\/1\/?$/;
Q.recht = url => GESPERRT.test(url) ? { nutzung: "nein", grund: "Testsperre", schluessel: "test" } : recht(url);
const leeren = s => GESPERRT.test(s.url), ORIGINAL = "Wörtlicher erfundener Auszug ";

function paket({ vorher = null, zeit = now, zusatz = "" } = {}) {
  const lage = clone(fixture.fixture().text.payload), briefing = clone(fixture.briefing);
  const quelle = i => ({ name: "Quelle", title: "Erfundene Überschrift " + i, summary: ORIGINAL + i, url: "https://example.invalid/dokument/" + i, publishedAt: day + "T05:00:00Z" });
  briefing.items = briefing.items.map((v, i) => ({ ...v, title: "Synthetische Beratung " + i, summary: "Eigene Kurzfassung " + i + zusatz, sources: [quelle(i + 1)], primarySource: quelle(i + 1) }));
  briefing.currentRadarState = { status: "fresh", articles: [{ vorgangId: "vg-synth-1", url: "https://example.invalid/dokument/1", title: "Radarhinweis", summary: "Eigener Radartext" }] };
  briefing.tagespaketGrundlage = [1, 2].map(i => ({ id: "ko-synth-" + i, vorgang_id: "vg-synth-" + i }));
  const lageAnsicht = { ...B.lageAusgabe(lage), vorgaenge: [1, 2].map(i => ({ vorgangId: "vg-synth-" + i, displayTitle: "Lagekarte " + i, displaySummary: "Eigener Kartentext " + i, sources: [quelle(i)] })) };
  const payload = JSON.parse(JSON.stringify({ version: 1, mandat: profile.id, tag: day, profilHash: B.profilHash(profile), profilHashVersion: 2, briefing, lage, lageAnsicht,
    pruefung: B.pruefeInhalt(briefing, lage, lageAnsicht), erzeugtAm: zeit.toISOString() }));
  payload.quellenStand = T.quellenStand(payload); payload.inhaltHash = B.inhaltHash(payload);
  if (vorher) payload.vorherigerStand = vorher;
  return { id: `bf-${profile.id}-${B.SLOT}-${day}`, user_id: profile.id, slot: B.SLOT, generated_at: zeit.toISOString(), payload };
}
const quittung = row => ({ id: L.laufId(profile.id, day), user_id: profile.id, slot: L.SLOT_ERFOLG, generated_at: now.toISOString(),
  payload: L.quittung({ tenantId: profile.id, berlinTag: day, erzeugtAm: now, status: L.STATUS_ERFOLG, ausgabeBeleg: Beleg.ausPaket(row, 2), fensterStart: day + "T00:00:00Z" }) });
async function zeige(row, lauf) {
  const storage = { assertTenant: S.assertTenant, listKnowledgeObjectsByIds: require("./fixtures/paket-rechtestand"),
    getRenderedBriefingV3: async (_id, slot, tag) => clone(tag !== day ? null : slot === B.SLOT ? row : slot === L.SLOT_ERFOLG ? lauf : null) };
  const { briefing } = await T.lese({ userId: profile.id, profile, now, storage });
  // Nur die technischen Hashes dürfen sich unterscheiden.
  const { quellenStand, ...paketStatus } = briefing.paketStatus, { inhaltHash, pruefung, ...nachweis } = briefing.gespeicherterNachweis || {};
  if (briefing.lageBriefing.quellenBindung) delete briefing.lageBriefing.quellenBindung.quellenHash;
  return { ...briefing, paketStatus, gespeicherterNachweis: nachweis };
}
const gespeicherteAuszuege = v => [...JSON.stringify(v).matchAll(/Wörtlicher erfundener Auszug (\d)/g)].map(m => m[1]);

(async () => {
  await test("Die Ausgabe bleibt nach dem Leeren gleich, die Lage und die Quittung bleiben gültig", async () => {
    const row = paket(), lauf = quittung(row), vorher = await zeige(row, lauf), titel = row.payload.lage.quellen.flatMap(v => v.quellenbelege).map(q => [q.titel, q.url, q.veroeffentlichtAm]);
    A.equal(vorher.paketStatus.quittungGebunden, true); A(vorher.items.length >= 1); A(vorher.lageBriefing.paragraphs.length >= 1); A.equal(vorher.lageBriefing.pendingNarrative, false); A(E.gespeicherterTextGueltig(row.payload.lage, { datumsteilstand: true }));
    A(leereFassung(row, leeren) > 0);
    A.deepEqual(new Set(gespeicherteAuszuege(row)), new Set(["2"]), "nur der freie Auszug bleibt");
    A.doesNotThrow(() => B.pruefeZeile(row, { userId: profile.id, day, profile }));
    A(Beleg.quittiert(lauf.payload, row)); A(E.gespeicherterTextGueltig(row.payload.lage, { datumsteilstand: true })); A(B.lageAnsichtGebunden(row.payload.lage, row.payload.lageAnsicht));
    A.deepEqual(row.payload.lage.quellen.flatMap(v => v.quellenbelege).map(q => [q.titel, q.url, q.veroeffentlichtAm]), titel);
    A.deepEqual(await zeige(row, lauf), vorher);
    for (const text of ["Eigene Kurzfassung 0", "Eigener Radartext", "Eigener Kartentext 1", "Erfundene Überschrift 1"]) A(JSON.stringify(row).includes(text), text);
  });
  await test("Ein zweiter Durchgang findet nichts und ändert nichts", () => {
    const row = paket(); leereFassung(row, leeren); const stand = JSON.stringify(row);
    A.equal(leereFassung(row, leeren), 0); A.equal(JSON.stringify(row), stand);
    A.equal([...stellen(row.payload.briefing), ...stellen(row.payload.lage)].filter(leeren).length, 0);
  });
  await test("Eine quittierte frühere Fassung in der Vorgängerkette bleibt auffindbar", async () => {
    const erste = paket({ zeit: new Date(now.getTime() - 60000) }), lauf = quittung(erste), row = paket({ vorher: erste, zusatz: " neu" });
    const vorher = await zeige(row, lauf); A.equal(vorher.paketStatus.quittungGebunden, true);
    for (const z of [row, row.payload.vorherigerStand]) A(leereFassung(z, leeren) > 0);
    A(!gespeicherteAuszuege(row).includes("1")); A.deepEqual(await zeige(row, lauf), vorher);
  });
  await test("Eine vorher ungültige Prüfsumme wird nicht gültig gerechnet", () => {
    const row = paket(); row.payload.inhaltHash = "0".repeat(64); A(leereFassung(row, leeren) > 0);
    A.equal(row.payload.inhaltHash, "0".repeat(64)); A.equal(row.payload.pruefung.textauszuegeGeleert, undefined);
    const lage = { slot: "lage", payload: clone(fixture.fixture().text.payload) }; lage.payload.quellenHash = "1".repeat(64);
    leereFassung(lage, leeren); A.equal(lage.payload.quellenHash, "1".repeat(64)); A.equal(E.gespeicherterTextGueltig(lage.payload), false);
  });
  await test("Ein Tagesanlass verliert nur seinen zitierten Satz, gepinnte Ereignisse und amtliche Fakten bleiben", () => {
    const url = "https://example.invalid/dokument/1", p = { briefing: { currentHelmutState: { tagesAnlass: { recommendation: "Eigener Vorschlag", beleg: { documentId: "rd-1", url, text: ORIGINAL + "1" } } },
      items: [{ vorgangId: "vg-a", ereignisUrspruenge: [{}], sources: [{ url, summary: ORIGINAL + "1" }] }], parlamentsBelege: [{ url, summary: "Amtlicher Termin" }] } };
    const gefunden = [...stellen(p.briefing)]; A.deepEqual(gefunden.map(s => [s.felder, s.gepinnt]), [[["text"], false], [["summary"], true]]);
    leereFassung({ slot: B.SLOT, payload: p }, leeren);
    A.equal(p.briefing.currentHelmutState.tagesAnlass.beleg.text, ""); A.equal(p.briefing.currentHelmutState.tagesAnlass.recommendation, "Eigener Vorschlag");
    A.equal(p.briefing.items[0].sources[0].summary, ORIGINAL + "1"); A.equal(p.briefing.parlamentsBelege[0].summary, "Amtlicher Termin");
  });
  console.log(`\n${pass}/${pass} bestanden`);
})().catch(e => { console.error("FAIL", e); process.exit(1); });
