"use strict";

// Keine Karte ohne Inhalt. Frei erfundene Dokumente, kein Netz, kein Modell, keine Ablage.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const S = require("../lib/helmut/briefing-sachbelege");
const C = require("../lib/helmut/briefingContract");
const Dip = require("../lib/helmut/dip-quellfelder");
const Dedup = require("../lib/helmut/dedup");
const Lage = require("../lib/helmut/lage");
const { bewerte, textrest } = require("./lib/bewertungsbogen");

const now = new Date("2027-01-12T06:30:00Z");
const url = nr => `https://dserver.bundestag.de/btd/21/${String(nr).slice(0, 3)}/21${nr}.pdf`;
function drucksache(nr, typ, titel, text, urheber = "Fraktion Beispielpartei") {
  const ziel = url(nr), tag = "2027-01-11";
  const felder = Dip.neu({ id: String(nr), titel, drucksachetyp: typ, dokumentart: "Drucksache", datum: tag, ressort: null,
    urheber: [{ titel: urheber, bezeichnung: null, einbringer: false, rolle: null }] }, { id: String(nr), title: titel, url: ziel, date: tag, type: typ });
  return { id: "rd-" + Dedup.contentHash({ url: ziel }), title: titel, url: ziel, canonical_url: Dedup.canonicalizeUrl(ziel),
    summary: `${urheber} — Deutscher Bundestag Drucksache 21/${Number(nr)} 21. Wahlperiode 11.01.2027 ${typ} der ${urheber} ${titel} ${text}`,
    published_at: tag, document_type: typ, source_id: "dip", source_name: "DIP Bundestag", source_type: "bundestag", link_type: null, dip_quellfelder: felder };
}
const antrag = drucksache("09921", "Antrag", "Beispielheime besser ausstatten",
  "Der Bundestag wolle beschließen: I. Der Bundestag stellt fest: In den Beispielheimen fehlen nach Angaben der Träger 300 Fachkräfte. "
  + "Viele Häuser schließen deshalb Versor- gungsangebote am Wochenende. Die Träger melden zudem steigende Kosten. "
  + "II. Der Bundestag fordert die Bundesregierung auf, 1. ein Programm für die Ausbildung in Beispielheimen vorzulegen; 2. jährlich zu berichten. Berlin, den 11. Januar 2027");
const ko = (id, mehr = {}) => ({ id: `ko-${id}`, vorgang_id: `vg-${id}`, status: "neu", understanding_status: "complete", created_at: "2027-01-11T10:00:00Z",
  headline: "Freier Modelltitel", display_title: "Freier Modelltitel", was_ist_passiert: "Freier Modelltext.", ...mehr });
const meldung = (id, title, summary, mehr = {}) => ({ id: `rd-${id}`, title, summary, url: `https://www.bundesregierung.de/breg-de/aktuelles/${id}-1234567`,
  source_name: "Presse- und Informationsamt der Bundesregierung", source_type: "government", link_type: "direct", published_at: "2027-01-11T09:00:00Z", ...mehr });
const TEXT = "Das Bundeskabinett hat den Gesetzentwurf zu den Beispielheimen beschlossen. Er regelt die Ausbildung neuer Fachkräfte in allen Ländern.";
function ausgabe(faelle) {
  const stand = C.toBriefingContractV3({ profile: { id: "synthetik-karten", parliamentType: "Bundestag", focusTopics: ["Pflege"] }, now, originalbelege: true,
    decisions: faelle.map(({ ko: k, score }) => ({ knowledge_object_id: k.id, vorgang_id: k.vorgang_id, decision: "Beobachten", score })),
    kosById: Object.fromEntries(faelle.map(({ ko: k }) => [k.id, k])), sourcesByVorgang: Object.fromEntries(faelle.map(({ ko: k, docs }) => [k.vorgang_id, docs])) });
  return S.briefingsAusgabe(stand, now);
}
const frage3 = stand => bewerte({ stand, profil: {}, tag: "2027-01-12" })[3];

test("Eine Drucksache zeigt Sätze aus ihrem Text statt der Beschlussformel", () => {
  const b = S.original([antrag], ko("a"), now);
  assert.equal(b.text, "Im Antrag heißt es: In den Beispielheimen fehlen nach Angaben der Träger 300 Fachkräfte. "
    + "Erste Forderung an die Bundesregierung: ein Programm für die Ausbildung in Beispielheimen vorzulegen.");
  const ohneForderung = { ...antrag, summary: antrag.summary.replace(/ II\. Der Bundestag fordert.*$/u, "") };
  assert.match(S.original([ohneForderung], ko("a"), now).text, /300 Fachkräfte\. Viele Häuser schließen deshalb Versorgungsangebote am Wochenende\.$/);
  const ohneFelder = { ...antrag, dip_quellfelder: undefined, summary: antrag.summary.replace("wolle beschließen: I. ", "") };
  assert.equal(textrest(S.original([ohneFelder], ko("a"), now).text), null, "ohne bekannten Aufbau kein Dokumentkopf");
  // Auch der längere Textanfang in der fertigen Ausgabe beginnt nach dem Kopf.
  const bericht = { ...antrag, dip_quellfelder: undefined, link_type: "direct", summary: "Fraktion Beispielpartei — Deutscher Bundestag Drucksache 21/9921 21. Wahlperiode "
    + "Die Träger der Beispielheime melden steigende Kosten in allen Ländern. Der Bericht nennt 300 offene Stellen in den Heimen. Die Länder wollen bis zum Sommer neue Zahlen vorlegen." };
  const fertig = ausgabe([{ ko: ko("a"), docs: [bericht], score: 50 }]).items[0].summary;
  assert.match(fertig, /^Die Träger .*vorlegen\.$/);
  assert.equal(b.verfahrenshinweis, "Antrag");
  assert.deepEqual(frage3(ausgabe([{ ko: ko("a"), docs: [antrag], score: 50 }])), []);
});

test("Ein langer Drucksachentext füllt die Karte auch ohne Lesequittung des Modells", () => {
  const lang = drucksache("09922", "Antrag", "Beispielwege sanieren", "Der Bundestag wolle beschließen: Der Bundestag stellt fest: "
    + "Viele Beispielwege sind nach Angaben der Länder in schlechtem Zustand. Die Sanierung kostet jedes Jahr mehr. "
    + "Weitere Angaben zum Zustand der Wege stehen im Bericht der Länder. ".repeat(30));
  assert(lang.summary.length > 1400);
  assert.match(S.original([lang], ko("l"), now).text, /^Im Antrag heißt es: Viele Beispielwege/);
});

test("Textreste erreichen keine Karte", () => {
  for (const rest of ["Der Bundestag wolle beschließen: I.", "Bun d esrat Drucksache 999/27 11.01.27 AIS - G - Empfehlungen der Ausschüsse liegen dem Plenum vor.",
    "Die Träger bauen Versor- gungsangebote in allen Ländern aus."]) assert(textrest(rest), rest);
  const bundesrat = meldung("br", "Empfehlungen zum Beispielgesetz", "Bun d esrat Drucksache 999/27 11.01.27 AIS - G - Empfehlungen der Ausschüsse liegen dem Plenum zum Beispielgesetz vor. "
    + "Der Ausschuss begrüßt den Ausbau der Versor- gungsangebote in allen Ländern ausdrücklich.", { url: "https://dserver.bundestag.de/brd/2027/0999-27.pdf", source_name: "DIP Bundesrat" });
  const formel = { ...antrag, dip_quellfelder: undefined, summary: "Der Bundestag wolle beschließen: I. Der Bundestag stellt fest: " + "Die Lage in den Beispielheimen ist angespannt und betrifft alle Länder, ".repeat(5) + "sagen die Träger." };
  for (const [id, docs] of [["br", [bundesrat]], ["f", [formel]]]) {
    const text = S.original(docs, ko(id), now).text;
    assert.equal(textrest(text), null, text);
  }
  assert.match(S.original([bundesrat], ko("br"), now).text, /Versorgungsangebote/);
});

test("Ohne Datum bleibt der echte Titel, ohne Titel entfällt die Karte", () => {
  const ohneDatum = meldung("od", "Bericht zu den Beispielheimen", "", { published_at: null });
  const konflikt = [meldung("kf", "Beispielmeldung", TEXT), { ...meldung("kf", "Beispielmeldung", TEXT), published_at: "2027-01-10T09:00:00Z" }];
  const stand = ausgabe([{ ko: ko("kf"), docs: konflikt, score: 90 }, { ko: ko("od"), docs: [ohneDatum], score: 70 },
    { ko: ko("t"), docs: [meldung("t", "Kabinett beschließt Entwurf zu Beispielheimen", TEXT)], score: 50 }]);
  assert.deepEqual(stand.items.map(i => i.title), ["Kabinett beschließt Entwurf zu Beispielheimen", "Bericht zu den Beispielheimen"]);
  assert.equal(stand.items[1].summary, "");
  assert.doesNotMatch(JSON.stringify(stand.items), /Quellenhinweis/);
  assert.deepEqual(frage3(stand), []);
});

test("Ein gespeichertes Paket bekommt dieselbe Ordnung", () => {
  const karte = (id, title, summary, mehr = {}) => ({ id, vorgangId: `vg-${id}`, title, displayTitle: title, summary, decision: "Beobachten",
    sources: [{ name: id, title, url: `https://www.bundesregierung.de/${id}`, publishedAt: "2027-01-11" }], ...mehr });
  const lagekarte = (id, displayTitle, displaySummary) => ({ ...karte(id, displayTitle, ""), displaySummary, sachbelegVersion: 1 });
  const hinweis = "Artikelauszug fehlt; nur Quellentitel verfügbar.";
  const alt = { engine: "v3", sachbelegVersion: 1,
    items: [karte("p", "Quellenhinweis", ""), karte("u", "Nur eine Überschrift", ""), karte("a", "Antrag zu Beispielheimen", TEXT), karte("b", "Antrag zu Beispielheimen", TEXT)],
    lageBriefing: { paragraphs: [], vorgaenge: [lagekarte("p", "Quellenhinweis", hinweis), lagekarte("u", "Nur eine Überschrift", hinweis),
      lagekarte("a", "Antrag zu Beispielheimen", TEXT), lagekarte("b", "Antrag zu Beispielheimen", TEXT), lagekarte("c", "Antrag zu Beispielheimen", TEXT + " Die Länder stimmen zu.")] } };
  assert(frage3(alt).length >= 6);
  const neu = S.briefingsAusgabe(alt, now);
  assert.deepEqual(frage3(neu), []);
  assert.deepEqual(neu.items.map(i => i.id), ["a", "u"]);
  assert.deepEqual(neu.items[0].sources.map(q => q.name), ["a", "b"], "beide Originale bleiben verlinkt");
  assert.deepEqual(neu.lageBriefing.vorgaenge.map(v => v.id), ["a", "c", "u"], "gleicher Titel mit anderem Text bleibt eigenständig");
  assert.equal(alt.items.length, 4, "gespeicherter Stand bleibt unverändert");
});

test("Ein Plenarprotokoll heißt Plenarprotokoll, auch wenn ein Ausschuss-Feed es verlinkt", () => {
  const protokoll = meldung("pp", "Stenografischer Bericht", "", { url: "https://dserver.bundestag.de/btp/21/21099.pdf", source_name: "Ausschuss für Beispiele — amtlicher RSS" });
  assert.equal(C.buildSources(ko("pp"), [protokoll])[0].name, "Deutscher Bundestag – Plenarprotokoll 21/99");
  assert.equal(Lage.mapSource(protokoll).name, "Deutscher Bundestag – Plenarprotokoll 21/99");
  assert.equal(C.buildSources(ko("a"), [antrag])[0].name, "DIP Bundestag");
});
