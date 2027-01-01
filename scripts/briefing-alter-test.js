"use strict";

// Alter zählt. Frei erfundene Vorgänge, kein Netz, kein Modell, keine Ablage.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const S = require("../lib/helmut/briefing-sachbelege");
const C = require("../lib/helmut/briefingContract");
const D = require("../lib/helmut/decisions");
const Dip = require("../lib/helmut/dip-quellfelder");
const Dedup = require("../lib/helmut/dedup");
const { bewerte } = require("./lib/bewertungsbogen");

const now = new Date("2027-01-12T06:30:00Z"), TAG = "2027-01-12";
const profile = { id: "synthetik-alter", parliamentType: "Bundestag", committees: ["Arbeit und Soziales"], focusTopics: ["Rente"] };
const ko = (id, mehr = {}) => ({ id: `ko-${id}`, vorgang_id: `vg-${id}`, status: "neu", understanding_status: "complete",
  created_at: "2026-12-18T10:00:00Z", headline: "Rente", display_title: "Rente", was_ist_passiert: "Rente.", ...mehr });
const meldung = (id, tag, title, summary) => ({ id: `rd-${id}`, title, summary, url: `https://www.bundesregierung.de/breg-de/aktuelles/${id}-1234567`,
  source_name: "Presse- und Informationsamt der Bundesregierung", source_type: "government", link_type: "direct", published_at: `${tag}T09:00:00Z` });
const ABSTIMMUNG = "Der Bundestag hat den Gesetzentwurf zur Rente beschlossen. Er regelt die Anpassung der Renten in den kommenden Jahren.";
function drucksache(nr, typ, tag, titel, text, vorgaenge, kopf = "") {
  const url = `https://dserver.bundestag.de/btd/21/${nr.slice(0, 3)}/21${nr}.pdf`, urheber = "Fraktion Beispielpartei";
  const felder = Dip.neu({ id: nr, titel, drucksachetyp: typ, dokumentart: "Drucksache", datum: tag, ressort: null, vorgangsbezug: vorgaenge.map(id => ({ id, titel, vorgangstyp: "Antrag" })),
    urheber: [{ titel: urheber, bezeichnung: null, einbringer: false, rolle: null }] }, { id: nr, title: titel, url, date: tag, type: typ });
  return { id: "rd-" + Dedup.contentHash({ url }), title: titel, url, canonical_url: Dedup.canonicalizeUrl(url), published_at: tag, document_type: typ,
    summary: `${urheber} — ${kopf}Deutscher Bundestag Drucksache 21/${Number(nr)} 21. Wahlperiode ${text}`,
    source_id: "dip", source_name: "DIP Bundestag", source_type: "bundestag", link_type: null, dip_quellfelder: felder };
}
function ausgabe(faelle, zeit = now) {
  const stand = C.toBriefingContractV3({ profile, now: zeit, originalbelege: true,
    decisions: faelle.map(({ ko: k, score, mehr }) => ({ knowledge_object_id: k.id, vorgang_id: k.vorgang_id, decision: D.decisionFromScore(score), score, priority_type: D.priorityTypeFor(score, k), ...mehr })),
    kosById: Object.fromEntries(faelle.map(({ ko: k }) => [k.id, k])), sourcesByVorgang: Object.fromEntries(faelle.map(({ ko: k, docs }) => [k.vorgang_id, docs])) });
  return S.briefingsAusgabe(stand, zeit);
}
const karte = (stand, id) => stand.items.find(i => i.vorgangId === `vg-${id}`);
const frage5 = stand => bewerte({ stand, profil: profile, tag: TAG })[5];

test("Längst Geschehenes ist nicht dringend und steht hinter aktuellen Vorgängen", () => {
  const stand = ausgabe([{ ko: ko("alt"), score: 88, docs: [meldung("alt", "2026-12-18", "Bundestag beschließt Beispielrente", ABSTIMMUNG)] },
    { ko: ko("neu"), score: 48, docs: [meldung("neu", "2027-01-11", "Kabinett berät über die Rente", "Das Bundeskabinett hat über die Rente für Beispielberufe beraten. Die Vorlage regelt den Zugang zur Rente neu.")] }]);
  assert.deepEqual(stand.items.map(i => [i.vorgangId, i.decision]), [["vg-neu", "Beobachten"], ["vg-alt", "Beobachten"]]);
  assert(karte(stand, "alt").finalScore < 60, "Zahl und Stufe bleiben gleichlautend");
  assert.deepEqual(frage5(stand), []);
});

test("Frisches bleibt dringend, auch am Montag nach einem Freitag", () => {
  const docs = [meldung("fr", "2027-01-08", "Bundestag beschließt Beispielrente", ABSTIMMUNG)];
  const stand = ausgabe([{ ko: ko("fr"), score: 88, docs }]);
  assert.deepEqual([karte(stand, "fr").decision, karte(stand, "fr").finalScore], ["Sofort reagieren", 88]);
});

test("Ein altes Dokument mit kommendem Termin bleibt dringend, mit abgelaufenem nicht", () => {
  const text = tag => `Der Ausschuss für Arbeit und Soziales hat eine öffentliche Anhörung zur Beispielrente beschlossen. Die Anhörung findet am ${tag} statt.`;
  const fall = (id, tag) => ({ ko: ko(id), score: 70, docs: [meldung(id, "2026-12-16", `Anhörung zur Beispielrente ${id}`, text(tag))] });
  const stand = ausgabe([fall("kommt", "20. Januar 2027"), fall("vorbei", "8. Januar 2027"), fall("heute", "12.01.2027")]);
  assert.deepEqual(["kommt", "vorbei", "heute"].map(id => karte(stand, id).decision), ["Sofort reagieren", "Beobachten", "Sofort reagieren"]);
});

test("Ein Datum hält nur als Termin dringend", () => {
  const { naechsterTermin, hatKommendenTermin } = require("../lib/helmut/briefing-termin");
  const faelle = [ // Satz, genannter Tag, hält dringend, Dokumenttag
    ["Die Anhörung findet am 20. Januar 2027 statt.", "2027-01-20", true],
    ["Die Anhörung findet am 20. Januar statt.", "2027-01-20", true],
    ["Die Anhörung findet am 20.01.27 um 14 Uhr statt.", "2027-01-20", true],
    ["Die Anhörung findet am 20.1. um 14.30 Uhr statt.", "2027-01-20", true],
    ["Die Anhörung findet am 20. Januar statt.", null, false, "2025-12-16"],
    ["Die Anhörung fand am 18. Dezember statt.", null, false, "2027-01-04"],
    ["Stellungnahmen sind bis 20.01.2027 möglich.", "2027-01-20", true],
    ["Nach der Abstimmung tritt das Gesetz am 1. Januar 2030 in Kraft.", null, false],
    ["Nach der Abstimmung tritt das Gesetz am 1. Februar 2027 in Kraft.", null, false],
    ["Das Gesetz, das am 1. Februar in Kraft treten soll, wird am 20. Januar beraten.", null, true],
    ["Die Anhörung ist am 20. Januar 2027, die Abstimmung am 27. Januar 2027.", null, true],
    ["Die Anhörung ist am 12. und 13. Januar 2027.", null, true],
    ["Die Anhörung am 20. Januar 2027 wurde abgesagt.", null, false],
    ["Die Anhörung wurde auf den 20. Januar verschoben.", null, true],
    ["Die Mittel stehen ab 20. Januar 2027 bereit.", null, false],
    ["Zu Punkt 3.2. wird die Beratung fortgesetzt.", null, false]
  ];
  for (const [satz, tag, dringend, vom = "2026-12-16"] of faelle) {
    assert.equal(naechsterTermin(satz, now, vom)?.tag || null, tag, satz);
    assert.equal(hatKommendenTermin(satz, now, vom), dringend, satz);
  }
  const stand = ausgabe(faelle.map(([satz, , , vom = "2026-12-16"], i) => ({ ko: ko(`d${i}`), score: 70,
    docs: [meldung(`d${i}`, vom, `Beispielrente Meldung ${i}`, `Der Bundestag hat sich mit der Beispielrente ${i} befasst. ${satz}`)] })));
  for (const [i, [satz, , dringend]] of faelle.entries()) {
    const k = karte(stand, `d${i}`);
    if (k) assert.equal(k.decision, dringend ? "Sofort reagieren" : "Beobachten", satz);
  }
  assert.deepEqual([stand.items.length, frage5(stand)], [faelle.length, []]);
});

test("Eine neu überwiesene alte Vorlage bleibt aktuell", () => {
  const fall = (nr, kopf) => ({ ko: ko(nr), score: 70, docs: [drucksache(nr, "Antrag", "2026-11-03", `Beispielrente ${nr}`, `Antrag Beispielrente ${nr} Der Bundestag wolle beschließen: Die Rente wird angepasst.`, ["880001"], kopf)] });
  const stand = ausgabe([fall("09931", "Ausschussüberweisung laut DIP am 2027-01-11: Ausschuss für Arbeit und Soziales (federführend) am 2027-01-11. — "), { ...fall("09932", ""), }]);
  assert.equal(karte(stand, "09931").decision, "Sofort reagieren");
  assert.equal(karte(stand, "09932")?.decision ?? "Beobachten", "Beobachten");
});

test("Ohne Datum zählt die Ersterfassung", () => {
  const docs = [{ ...meldung("od", "2027-01-11", "Bericht zur Rente", ""), published_at: null }];
  assert.equal(karte(ausgabe([{ ko: ko("od"), score: 70, docs }]), "od").decision, "Beobachten");
  assert.equal(karte(ausgabe([{ ko: ko("od", { created_at: "2027-01-11T10:00:00Z" }), score: 70, docs }]), "od").decision, "Sofort reagieren");
});

test("Ein späteres Ereignis ersetzt das frühere nur bei gleicher Vorgangsnummer", () => {
  const ANTRAG = "Antrag Beispielrente anpassen Der Bundestag wolle beschließen: Der Bundestag stellt fest: Viele Beispielrenten reichen nach Angaben der Verbände nicht aus. Die Kosten steigen seit Jahren.";
  const EMPFEHLUNG = "Beschlussempfehlung und Bericht A. Problem Die Fraktion fordert höhere Renten für alle Versicherten im ganzen Land. B. Lösung Ablehnung des Antrags mit den Stimmen der Fraktionen Blau und Grün. C. Alternativen Keine.";
  const frueh = vorgang => ({ ko: ko("frueh"), score: 50, docs: [drucksache("09941", "Antrag", "2027-01-07", "Beispielrente anpassen", ANTRAG, [vorgang])] });
  const spaet = (vorgang, text = EMPFEHLUNG) => ({ ko: ko("spaet"), score: 45, docs: [drucksache("09942", "Beschlussempfehlung und Bericht", "2027-01-11", "Empfehlung zu Beispielrente anpassen", text, [vorgang])] });
  const ids = faelle => ausgabe(faelle).items.map(i => i.vorgangId).sort();
  assert.deepEqual(ids([frueh("880001"), spaet("880001")]), ["vg-spaet"]);
  assert.deepEqual(ids([frueh("880001"), spaet("880002")]), ["vg-frueh", "vg-spaet"], "andere Vorgangsnummer");
  assert.deepEqual(ids([frueh("880001"), spaet("880001", "")]), ["vg-frueh", "vg-spaet"], "spätere Meldung ohne lesbaren Text");
  const spaetMit = score => ({ ...spaet("880001"), score });
  const dringend = { ...frueh("880001"), score: 70 };
  assert.equal(karte(ausgabe([dringend, spaetMit(20)]), "frueh")?.decision, "Sofort reagieren", "ein nicht gezeigtes späteres Dokument ersetzt nichts");
  assert.deepEqual(ids([dringend, spaetMit(45)]), ["vg-spaet"]);
  const begleitend = { ko: ko("spaet"), score: 45, docs: [drucksache("09942", "Änderungsantrag", "2027-01-11", "Änderung zu Beispielrente anpassen", ANTRAG, ["880001"])] };
  assert.deepEqual(ids([dringend, begleitend]), ["vg-frueh", "vg-spaet"], "ein Änderungsantrag ersetzt den Antrag nicht");
  const beide = { ko: ko("beide"), score: 50, docs: [...frueh("880001").docs, ...spaet("880001").docs] };
  assert.match(ausgabe([beide]).items[0].summary, /^Empfehlung des Ausschusses/, "auch innerhalb einer Karte zählt das spätere Dokument");
});

test("Auch die Lage ersetzt nur durch einen gezeigten späteren Stand", async () => {
  const storage = require("../lib/helmut/storage"), L = require("../lib/helmut/lage");
  const tag = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10), jetzt = new Date(Date.now() - 3600000).toISOString();
  const ANTRAG = "Antrag Rente für Beispielberufe anpassen Der Bundestag wolle beschließen: Der Bundestag stellt fest: Die Rente reicht nach Angaben der Verbände vielen Beschäftigten nicht aus. Die Kosten steigen seit Jahren.";
  const EMPFEHLUNG = "Beschlussempfehlung und Bericht A. Problem Die Fraktion fordert eine höhere Rente für alle Versicherten im ganzen Land. B. Lösung Ablehnung des Antrags mit den Stimmen der Fraktionen Blau und Grün. C. Alternativen Keine.";
  const kos = ["frueh", "spaet"].map(id => ko(id, { created_at: jetzt, updated_at: jetzt, headline: "Arbeit und Soziales: Beispielrente", politikfelder: ["Arbeit und Soziales"] }));
  const original = { ...storage };
  const ids = async (nummer, text) => {
    const quellen = { "vg-frueh": [drucksache("09941", "Antrag", tag(3), "Rente für Beispielberufe anpassen", ANTRAG, ["880001"])],
      "vg-spaet": [drucksache("09942", "Beschlussempfehlung und Bericht", tag(1), "Empfehlung zur Rente für Beispielberufe", text, [nummer])] };
    Object.assign(storage, { v3StoreReady: () => true, listKnowledgeObjects: async () => kos, listMatchingResults: async () => [],
      getSourcesForVorgang: async id => quellen[id], getRenderedBriefingV3: async () => null });
    storage.listAktuelleLageQuellen = require("./fixtures/lage-quellenmetadaten")(kos, id => storage.getSourcesForVorgang(id));
    return (await L.buildLageBriefing(profile, { cacheOnly: true })).vorgaenge.map(v => v.vorgangId).sort();
  };
  try {
    assert.deepEqual(await ids("880001", EMPFEHLUNG), ["vg-spaet"]);
    assert.deepEqual(await ids("880002", EMPFEHLUNG), ["vg-frueh", "vg-spaet"], "andere Vorgangsnummer");
    assert((await ids("880001", "")).includes("vg-frueh"), "späteres Dokument ohne lesbaren Text");
  } finally { Object.assign(storage, original); }
});

test("Die Kopfzeile wiederholt an ruhigen Tagen keine alte Meldung", () => {
  const docs = [{ ...meldung("kz", "2027-01-06", "Bundestag beschließt Beispielrente", ABSTIMMUNG), published_at: "2027-01-06T17:00:00Z" }];
  const kopf = zeit => C.toBriefingContractV3({ profile, now: new Date(zeit), originalbelege: true, decisions: [{ knowledge_object_id: "ko-kz", vorgang_id: "vg-kz", decision: "Beobachten", score: 50 }],
    kosById: { "ko-kz": ko("kz") }, sourcesByVorgang: { "vg-kz": docs } }).executiveSummary;
  assert.match(kopf("2027-01-07T06:30:00Z"), /Bundestag beschließt Beispielrente/);
  assert.equal(kopf("2027-01-10T06:30:00Z"), "Kein neuer Tagesanlass. Bekannte Vorgänge stehen mit ihrem Datum in der Lage.");
});

test("Eine abgelaufene Frist gibt keinen Dringlichkeitszuschlag", () => {
  const treffer = { similarity: 0, matched_features: [{ type: "ausschuss", value: "X" }] };
  const punkte = (deadline, jetzt) => D.scoreKnowledgeObject({ deadline, zeitdruck: "hoch" }, treffer, {}, jetzt);
  assert.deepEqual([punkte("2027-01-20", now), punkte("2027-01-12", now), punkte("2026-12-18", now), punkte("2026-12-18")], [42, 42, 34, 42]);
});
