"use strict";

// Keine Karte ohne Inhalt. Frei erfundene Dokumente, kein Netz, kein Modell, keine Ablage.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const S = require("../lib/helmut/briefing-sachbelege");
const K = require("../lib/helmut/briefing-karteninhalt");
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
  const bericht = { ...antrag, dip_quellfelder: undefined, document_type: "Unterrichtung", link_type: "direct", summary: "Fraktion Beispielpartei — Deutscher Bundestag Drucksache 21/9921 21. Wahlperiode "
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

const F = " II. Der Deutsche Bundestag fordert die Bundesregierung auf, 1. ein Programm für die Ausbildung in Beispielheimen vorzulegen; 2. jährlich zu berichten. Berlin, den 11. Januar 2027";
const A = "Der Bundestag wolle beschließen: I. Der Deutsche Bundestag stellt fest: ";
const LANG = " " + "Weitere Angaben zum Zustand der Heime stehen im Bericht der Länder. ".repeat(30);
const text = doc => S.original([doc], ko("x"), now).text;

test("Abkürzungen zerschneiden keinen Satz", () => {
  const faelle = {
    "3 Mrd. Euro zusätzlich. Erste Forderung": drucksache("09951", "Antrag", "Beispielheime stärken", A + "Die Träger der Beispielheime brauchen nach eigenen Angaben 3 Mrd. Euro zusätzlich. Viele Häuser schließen." + F),
    "z. B. Brandenburg, fehlen": drucksache("09952", "Antrag", "Beispielheime stärken", A + "In vielen Ländern, z. B. Brandenburg, fehlen den Beispielheimen Fachkräfte und Plätze. Viele Häuser schließen." + F),
    "Prof. Dr. Muster sieht bei den Beispielheimen einen Mehrbedarf von 500 Mio. Euro im Jahr. Erste Frage": drucksache("09953", "Kleine Anfrage", "Gutachten zu Beispielheimen",
      "Das Gutachten von Prof. Dr. Muster sieht bei den Beispielheimen einen Mehrbedarf von 500 Mio. Euro im Jahr. Wir fragen die Bundesregierung: 1. Welche Schlüsse zieht die Bundesregierung aus dem Gutachten zu den Beispielheimen? 2. Wann?"),
    "auf 1,2 Mrd. Euro im Jahr": drucksache("09954", "Gesetzentwurf", "Entwurf eines Gesetzes zu Beispielheimen", "A. Problem und Ziel Die Beispielheime erhalten bislang jährlich 800 Mio. Euro aus dem Bundeshaushalt und sind dennoch unterfinanziert. "
      + "B. Lösung Der Bund erhöht seinen Zuschuss ab 2028 auf 1,2 Mrd. Euro im Jahr und bindet ihn an Vorgaben. C. Alternativen Keine.", "Bundesregierung")
  };
  for (const [teil, doc] of Object.entries(faelle)) {
    for (const d of [doc, { ...doc, summary: doc.summary + LANG }]) {
      assert(text(d).includes(teil), text(d));
      assert.equal(textrest(text(d)), null);
    }
  }
  const Q = require("../lib/helmut/quellen-auszug");
  assert.deepEqual(Q.saetze("Es kostet 3 Mrd. Euro. Dr. Muster widerspricht. II. Der Bund zahlt."), ["Es kostet 3 Mrd. Euro.", "Dr. Muster widerspricht.", "II. Der Bund zahlt."]);
});

test("Der Stand einer Drucksache ist ihre Dokumentart, nicht eine Behauptung in ihrem Text", () => {
  const satz = "Die Bundesregierung hat die Kürzung der Mittel für Beispielheime bereits beschlossen. Der Bundesrat hat dem zugestimmt.";
  for (const [typ, stand] of [["Antrag", "Antrag"], ["Entschließungsantrag", "Entschließungsantrag"]]) for (const ende of ["", LANG]) for (const felder of [true, false]) {
    const doc = drucksache("09944", typ, "Beispielgesetz stoppen", A + satz + ende + F), d = felder ? doc : { ...doc, dip_quellfelder: undefined };
    const b = S.original([d], ko("s"), now);
    assert.deepEqual([b.verfahrenshinweis, b.stufen, b.belegteStufen], [stand, ["antrag"], ["antrag"]]);
    assert.match(b.text, /^(?:Im Antrag heißt es: .*|)$/u, "mit Zuschreibung oder nur der Titel");
  }
  const empfehlung = drucksache("09937", "Beschlussempfehlung und Bericht", "zu dem Antrag Beispielheime retten", "A. Problem Die Antragsteller fordern ein Programm für alle Beispielheime. Der Bundestag hat den Haushalt beschlossen. "
    + "B. Lösung Ablehnung des Antrags mit den Stimmen der Fraktionen Blau und Grün. C. Alternativen Keine.", "Ausschuss für Beispiele");
  assert.equal(S.original([empfehlung], ko("s"), now).verfahrenshinweis, "Ausschussempfehlung");
});

test("Ohne DIP-Felder bleibt ein brauchbarer Satz oder nur der Titel", () => {
  const ohne = (...a) => ({ ...drucksache(...a), dip_quellfelder: undefined });
  const gesetz = S.original([ohne("09955", "Gesetzentwurf", "Entwurf eines Gesetzes zu Beispielheimen", "A. Problem und Ziel Die Beispielheime sind nach Angaben der Länder unterfinanziert und brauchen Hilfe. "
    + "B. Lösung Der Bund erhöht seinen Zuschuss. C. Alternativen Keine.", "Bundesregierung")], ko("g"), now);
  assert.deepEqual([gesetz.text, gesetz.verfahrenshinweis], ["Im Gesetzentwurf heißt es: Die Beispielheime sind nach Angaben der Länder unterfinanziert und brauchen Hilfe.", "Gesetzentwurf"]);
  const bericht = S.original([ohne("09956", "Unterrichtung", "Bericht zur Lage der Beispielheime", "Inhaltsverzeichnis Seite 1 Einleitung 3 Die Bundesregierung legt hiermit den Bericht vor. Der Bundestag hat sie dazu aufgefordert.", "Bundesregierung")], ko("u"), now);
  assert.deepEqual([bericht.titel, bericht.text], ["Bericht zur Lage der Beispielheime", ""]);
  const vorwurf = S.original([drucksache("09960", "Antrag", "Aufklärung im Beispielfall", A + "Gegen den Leiter des Beispielamts läuft ein Ermittlungsverfahren wegen Korruption. Die Bundesregierung hat dazu geschwiegen." + F)], ko("v"), now);
  assert.equal(vorwurf.text, "", "kein Satz, der sich auf den weggelassenen Vorwurf bezieht");
  assert.match(text(drucksache("09940", "Antrag", "Beispielhilfe ausbauen", A + "Die Arbeitsgruppe hat Bundes- ebenso wie Landesrecht geprüft und Kinder- aber auch Jugendhilfe einbezogen." + F)), /Bundes- ebenso wie Landesrecht geprüft und Kinder- aber auch Jugendhilfe/);
});

test("Ohne DIP-Felder steht vor jeder Behauptung, wer spricht", () => {
  const SATZ = "Die Kosten der Beispielheime sind im vergangenen Jahr deutlich gestiegen.";
  const lies = (typ, rumpf, kopf = `Deutscher Bundestag Drucksache 21/9971 21. Wahlperiode 11.01.2027 ${typ} der Fraktion Beispielpartei Beispielheime stärken `) => text({ id: "x", title: "Beispielheime stärken",
    url: url("09971"), published_at: "2027-01-11", source_type: "bundestag", source_name: "DIP Bundestag", summary: kopf + rumpf });
  for (const typ of ["Entschließungsantrag", "Änderungsantrag"]) {
    assert.equal(lies(typ, SATZ), `Im Antrag heißt es: ${SATZ}`);
    assert.equal(lies(typ, `Der Bundestag wolle beschließen: Die Mittel werden erhöht. Begründung: ${SATZ}`), `Der Bundestag wolle beschließen: Die Mittel werden erhöht. Im Antrag heißt es: ${SATZ}`);
  }
  assert.equal(lies("Beschlussempfehlung", SATZ), `In der Beschlussempfehlung heißt es: ${SATZ}`);
  assert.equal(lies("Antrag", SATZ, ""), `In der Drucksache heißt es: ${SATZ}`, "Dokumentart unbekannt");
});

test("„Chance“ und „Risiko“ aus Modellfeldern stehen nie an der Karte", () => {
  for (const art of ["chance", "risk"]) {
    const k = ko("chance"), stand = S.briefingsAusgabe(C.toBriefingContractV3({ profile: { id: "synthetik-karten", parliamentType: "Bundestag", focusTopics: ["Pflege"] }, now, originalbelege: true,
      decisions: [{ knowledge_object_id: k.id, vorgang_id: k.vorgang_id, decision: "Sofort reagieren", score: 70, priority_type: art, [art]: "Modelltext ohne Beleg" }],
      kosById: { [k.id]: k }, sourcesByVorgang: { [k.vorgang_id]: [meldung("chance", "Kabinett beschließt Beispielgesetz", TEXT)] } }), now);
    assert.deepEqual([stand.items[0].priorityType, stand.personalizedRecommendations[0].priorityType, stand.homeSections.opportunities, stand.decisionMetrics.chances], ["action", "action", [], 0]);
    assert(!bewerte({ stand, profil: {}, tag: "2027-01-12" })[7].some(g => /Chance/u.test(g)));
  }
});

test("Gleiche Überschrift heißt nicht gleicher Vorgang", () => {
  const q = id => ({ name: id, title: "Unterrichtung", url: id.startsWith("http") ? id : `https://www.bundesregierung.de/breg-de/aktuelles/${id}-1234567`, publishedAt: "2027-01-11T09:00:00Z" });
  const karte = (id, adresse, summary = "") => ({ id, vorgangId: `vg-${id}`, title: "Unterrichtung", displayTitle: "Unterrichtung", summary, decision: "Beobachten", sources: [q(adresse)] });
  const ids = items => S.briefingsAusgabe({ engine: "v3", sachbelegVersion: 1, items }, now).items.map(i => i.id);
  assert.deepEqual(ids([karte("1", "u1"), karte("2", "u2")]), ["1", "2"], "nur Überschrift, andere Adresse");
  assert.deepEqual(ids([karte("1", "u1"), karte("2", "u1")]), ["1"], "gleiche Adresse");
  assert.deepEqual(ids([karte("1", url("09961"), TEXT), karte("2", url("09962"), TEXT)]), ["1", "2"], "verschiedene Drucksachen");
  const zwei = K.ordne([karte("1", url("09961"), TEXT), karte("2", url("09962"), TEXT), { ...karte("3", url("09963"), TEXT), displayTitle: "Andere Überschrift" }]);
  assert.deepEqual(zwei.map(k => /Drucksache [\d/]+/u.exec(k.displayTitle)?.[0]), ["Drucksache 21/9961", "Drucksache 21/9962", undefined], "verwechselbare Drucksachen nennen ihre Nummer");
  assert.equal(K.ordne(zwei), zwei, "die Nummer kommt nur einmal dazu");
  const doppelt = id => ({ ...karte(id, url("09961"), TEXT), sources: [q(url("09961")), q(url("09962"))] });
  const titel = beleg => K.ordne([doppelt("1"), karte("2", url("09963"), TEXT)], beleg)[0].displayTitle;
  assert.deepEqual([titel(new Map([["vg-1", [url("09962")]]])), titel()], ["Unterrichtung (Drucksache 21/9962)", "Unterrichtung"], "die Nummer kommt aus dem Beleg des Absatzes, sonst keine");
  const lage = id => ({ ...karte(id, id), displaySummary: TEXT, sachbelegVersion: 1 });
  const absatz = id => ({ text: "Absatz.", vorgangIds: [`vg-${id}`], sources: [{ url: q(id).url }] });
  const lageIds = absaetze => S.briefingsAusgabe({ engine: "v3", sachbelegVersion: 1, items: [], lageBriefing: { paragraphs: absaetze, vorgaenge: [lage("x"), lage("y")] } }, now).lageBriefing.vorgaenge.map(v => v.id);
  assert.deepEqual([lageIds([]), lageIds([absatz("y")]), lageIds([absatz("x"), absatz("y")])], [["x"], ["y"], ["x", "y"]], "ein Absatz zeigt nie auf eine entfernte Karte");
  const alt = S.briefingsAusgabe({ engine: "v3", sachbelegVersion: 1, items: [], lageBriefing: { paragraphs: [], vorgaenge: [{ id: "k", vorgangId: "vg-k", title: "x", sources: [{ ...q("k"), title: "Kabinett beschließt Beispielgesetz", publishedAtConflict: true }] }] } }, now);
  assert.equal(alt.lageBriefing.vorgaenge[0].title, "Kabinett beschließt Beispielgesetz", "echter Titel statt Quellenhinweis");
});
