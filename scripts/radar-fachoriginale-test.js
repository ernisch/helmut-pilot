"use strict";
// Amtliche Artikel aus den Fachbereichen des Mandats bleiben sichtbar, wenn ihre KI-Auswertung
// endgueltig verworfen wurde (22.12.2026). Rein synthetisch, kein Netz, kein Modell.
const A = require("node:assert/strict");
const { test } = require("node:test");
const M = require("../lib/helmut/radar-veroeffentlichungen");

const now = new Date("2026-12-22T12:00:00Z");
const bund = { id: "mandat-a", parliamentType: "Bundestag", committees: ["Ausschuss für Gesundheit"], party: "" };
const HIB = "https://dserver.bundestag.de/presse/hib/kurzmeldungen-1000";
const link = (status, id = "ko-1") => ({ knowledge_object_id: id,
  knowledge_objects: { id, vorgang_id: "vg-" + id, best_source_url: HIB, understanding_status: status } });
const doc = (extra = {}) => ({ id: "rd-1", title: "Synthetischer Bericht zur Pflege", url: HIB, link_type: "direct",
  published_at: null, created_at: "2026-12-21T09:00:00Z", document_findings: [{ source_id: "bt-fach-gesundheit-rss" }],
  ko_document_links: [link("failed")], ...extra });
async function lese(docs, profile = bund) {
  const anfragen = []; let luecken = 0;
  const karten = await M.lese(profile, { now, meldeLeseluecke: () => { luecken += 1; }, storage: {
    supabaseRequest: async endpoint => {
      const q = new URL(endpoint, "https://local.invalid").searchParams;
      if (!q.has("gescheitert.knowledge_objects.understanding_status")) return [];
      anfragen.push(q);
      if (docs instanceof Error) throw docs;
      return docs;
    }, getPublicationSourceIdentities: async kos => Object.fromEntries(kos.map(k => [k.id, [{ url: HIB }]]))
  } });
  return { karten: karten.filter(k => k.segment === "committees"), anfragen, luecken };
}

test("Gescheiterter amtlicher Artikel erscheint mit Original, Link und ehrlichem Hinweis", async () => {
  const { karten: [karte], anfragen: [q] } = await lese([doc()]);
  A.equal(karte.title, "Synthetischer Bericht zur Pflege");
  A.equal(karte.sourceUrl, HIB);
  A.equal(karte.publishedAt, null, "Der Fundzeitpunkt wird nie als Veröffentlichung ausgegeben");
  A.match(karte.evidence, /Ausschuss für Gesundheit.*Eine Auswertung liegt nicht vor/);
  A.equal(karte.beobachtungsBeleg.art, "ausschuss-veroeffentlichung");
  A.equal(karte.summary, undefined);
  A.match(q.get("document_findings.source_id"), /bt-fach-gesundheit-rss/);
  A.doesNotMatch(q.get("document_findings.source_id"), /verteidigung|committee-/, "nur Fachbereiche des eigenen Mandats");
  A.equal(q.get("gescheitert.knowledge_objects.understanding_status"), "in.(failed,failed-final)");
  A.equal((await lese([doc({ ko_document_links: [link("failed-final")] })])).karten.length, 1, "auch endgültig gescheitert");
  A.equal(q.get("limit"), "24");
});

test("Kundenansicht zeigt das Original im Umfeld und zählt es als Veröffentlichung", async () => {
  const { karten } = await lese([doc(), doc({ id: "rd-2", title: "Neuerer Bericht - Deutscher Bundestag", url: HIB + "1",
    published_at: "2026-12-22T08:00:00Z" })]);
  const leer = { mentions: [], dynamics: [], articles: [], environment: { party: [], committees: [], constituency: [] } };
  const stand = M.ergaenze({ currentRadarState: { ...leer, status: "stale", anzeige: structuredClone(leer) } }, karten, now);
  const { environment, summary } = stand.currentRadarState.anzeige;
  A.deepEqual(environment.committees.map(k => k.title), ["Neuerer Bericht", "Synthetischer Bericht zur Pflege"]);
  A.match(summary.text, /2 Originalveröffentlichungen aus Ihrem Umfeld sind abrufbar/);
});

test("Ausgewertete, fremde, alte und nicht lesbare Einträge erscheinen nicht", async () => {
  for (const [name, d] of Object.entries({
    ausgewertet: doc({ ko_document_links: [link("failed"), link("complete", "ko-2")] }),
    "ohne Vorgang": doc({ ko_document_links: [] }),
    Mediathek: doc({ url: "https://dserver.bundestag.de/mediathek?videoid=1" }),
    "fremde Seite": doc({ url: "https://example.org/meldung" }),
    Listenbruchstück: doc({ title: "über die an die Ausschüsse überwiesenen Vorlagen" }),
    Vorabvermerk: doc({ title: "Vorabfassung - wird durch die lektorierte Fassung ersetzt." }),
    "älter als sieben Tage": doc({ created_at: "2026-12-10T09:00:00Z" }),
    "alte Meldung neu gefunden": doc({ published_at: "2026-11-01T09:00:00Z" }),
    "fremder Fachbereich": doc({ document_findings: [{ source_id: "bt-fach-verteidigung-rss" }] })
  })) A.deepEqual((await lese([d])).karten, [], name);
});

test("Eine langsame Fachabfrage endet vor der gemeinsamen Zeitgrenze und wird als Lücke gemeldet", async () => {
  let luecken = 0;
  const start = Date.now();
  const karten = await M.lese(bund, { now, meldeLeseluecke: () => { luecken += 1; }, storage: {
    supabaseRequest: endpoint => endpoint.includes("gescheitert") ? new Promise(() => {}) : Promise.resolve([]) } });
  A.deepEqual([karten, luecken], [[], 1]);
  A.ok(Date.now() - start < 2000);
});

test("Landtagsmandate lösen keine Bundestagsabfrage aus, ein Leseausfall wird gemeldet", async () => {
  const land = await lese([doc()], { id: "mandat-b", parliamentType: "Landtag", state: "Berlin", committees: ["Ausschuss für Gesundheit"] });
  A.deepEqual([land.karten, land.anfragen.length], [[], 0]);
  const ausfall = await lese(Error("synthetischer Leseausfall"));
  A.deepEqual([ausfall.karten, ausfall.luecken], [[], 1]);
});
