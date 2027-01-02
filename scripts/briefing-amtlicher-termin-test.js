"use strict";

// Der nächste amtliche Termin auf der Briefingkarte. Erfundene Vorgänge im Aufbau echter Tagesordnungen (Grundfassung mit
// Tagesordnungspunkten, Anhörung ohne, Ergänzung, Neufassung, Absage in der Liste). Echte Parser, kein Netz, kein Modell, keine Ablage.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const E = require("../lib/helmut/quellen-bundestag-termine");
const P = require("../lib/helmut/parlamentsbelege-produkt");
const S = require("../lib/helmut/briefing-sachbelege");
const C = require("../lib/helmut/briefingContract");
const D = require("../lib/helmut/decisions");
const Dip = require("../lib/helmut/dip-quellfelder");
const Dedup = require("../lib/helmut/dedup");
const Radar = require("../lib/helmut/radar-veroeffentlichungen");

const [ARBEIT, WIRTSCHAFT] = E.QUELLEN, PLENUM = E.QUELLEN.find(q => q.art === "plenum");
const NAMEN = new Map([[ARBEIT, "Arbeit und Soziales"], [WIRTSCHAFT, "Wirtschaft und Energie"]]);
const now = new Date("2027-01-04T06:30:00Z"), GELESEN = "2027-01-04T01:00:00.000Z";
const profile = { id: "synthetik-termin", parliamentType: "Bundestag", committees: ["Arbeit und Soziales"], focusTopics: ["Rente"] };
const blob = (nr, datei) => `https://www.bundestag.de/resource/blob/${nr}/${datei}.pdf`;
const top = (nr, zeile, zusatz = "") => `\n Tagesordnungspunkt ${nr}\n\n Antrag der Fraktion Beispielpartei\n Beispielrente stärken\n ${zeile}\n${zusatz} Beratung, Abschluss\n`;

// Eine Ausschussfassung durchläuft dieselbe Liste und denselben Leser wie im Betrieb.
function fassung({ q = ARBEIT, nr = 48, tag = "Mittwoch, dem 13. Januar 2027", zeit = "9.30", stand = "30. Dezember 2026", kopf = "Mitteilung", satz = "findet statt am",
  label = "", nachListe = "", punkte = top(3, "BT-Drucksache   21/1234"), gelistet = "30. Dezember 2026", datei = "TO", liste = `${zeit} Uhr` } = {}) {
  const url = blob(9000 + nr, `${datei}-${nr}-${label ? label[0] : 0}`), termin = tag.replace("dem", "den");
  const [link] = E.dokumentLinks(q, `<tr><td>${gelistet}</td><td><a href="${url}">${label}${nr}. Sitzung am ${termin}, ${liste}${nachListe}</a></td></tr>`);
  const text = `21. Wahlperiode\n Ausschuss für ${NAMEN.get(q)}\n ${kopf}  Berlin, den ${stand}\n Die ${nr}. Sitzung des Ausschusses für ${NAMEN.get(q)}\n ${satz}\n ${tag}, ${zeit} Uhr\n Tagesordnung\n${punkte}`;
  return E.tagesordnung(q, link, Buffer.from(`%PDF-${text}`), [text]);
}
function plenartag(nr = "121", tag = "Mittwoch, dem 13. Januar 2027, 14 Uhr", drs = "21/1234") {
  const url = blob(700 + Number(nr), "Tagesordnung-tagesaktuell-Mi-");
  const [link] = E.dokumentLinks(PLENUM, `<a href="${url}">Tagesordnung (${nr}. Sitzung)</a>`);
  const text = `${nr}. Sitzung des Deutschen Bundestages\nam ${tag}\nStand: 30. Dezember 2026\nDrucksache ${drs}`;
  return E.tagesordnung(PLENUM, link, Buffer.from(text), [text]);
}
const stand = (q, docs, gelesen = GELESEN) => ({ q, stand: docs ? E.baueStand(q, docs, gelesen, "a".repeat(64)) : null });
const arbeit = (...docs) => [stand(ARBEIT, docs)];

function drucksache(nr = "01234", { wahlperiode = 21, vorgaenge = ["880001"], tag = "2026-12-01" } = {}) {
  const url = `https://dserver.bundestag.de/btd/${wahlperiode}/${nr.slice(0, 3)}/${wahlperiode}${nr}.pdf`, titel = "Beispielrente stärken", urheber = "Fraktion Beispielpartei";
  const felder = Dip.neu({ id: `${wahlperiode}${nr}`, titel, drucksachetyp: "Antrag", dokumentart: "Drucksache", datum: tag, ressort: null,
    vorgangsbezug: vorgaenge.map(id => ({ id, titel, vorgangstyp: "Antrag" })), urheber: [{ titel: urheber, bezeichnung: null, einbringer: false, rolle: null }] },
  { id: `${wahlperiode}${nr}`, title: titel, url, date: tag, type: "Antrag" });
  return { id: "rd-" + Dedup.contentHash({ url }), title: titel, url, canonical_url: Dedup.canonicalizeUrl(url), published_at: tag, document_type: "Antrag",
    summary: `${urheber} — Deutscher Bundestag Drucksache ${wahlperiode}/${Number(nr)} ${wahlperiode}. Wahlperiode Antrag Beispielrente stärken. Der Bundestag wolle beschließen: Die Bundesregierung wird aufgefordert, die Rente für Beispielberufe zu stärken.`,
    source_id: "dip", source_name: "DIP Bundestag", source_type: "bundestag", link_type: null, dip_quellfelder: felder };
}
const ko = { id: "ko-vg-rente", vorgang_id: "vg-rente", status: "neu", understanding_status: "complete", created_at: "2026-12-01T10:00:00Z",
  headline: "Beispielrente stärken", display_title: "Beispielrente stärken", was_ist_passiert: "Beispielrente stärken." };
// Der Weg der Briefing-Erzeugung: Terminstand an die Drucksachen des Vorgangs, daraus die Karten.
async function erzeuge(staende, { docs = [drucksache()], profil = profile, zeit = now, score = 70 } = {}) {
  const quellen = await P.mitGespeichertenStaenden(docs, { now: () => +zeit, leseParlamentsStaende: async () => staende });
  return C.toBriefingContractV3({ profile: profil, now: zeit, originalbelege: true, kosById: { [ko.id]: ko }, sourcesByVorgang: { [ko.vorgang_id]: quellen },
    decisions: [{ knowledge_object_id: ko.id, vorgang_id: ko.vorgang_id, score, decision: D.decisionFromScore(score), priority_type: D.priorityTypeFor(score, ko) }] });
}
const karte = async (...args) => (await erzeuge(...args)).items[0];
const text = async (...args) => (await karte(...args)).naechsterTermin?.text || null;
const ERWARTET = "Mittwoch, 13.01., 9:30 Uhr: Ausschuss für Arbeit und Soziales berät Drucksache 21/1234 (TOP 3)";

test("Die Karte nennt den nächsten amtlichen Termin mit Link zur Tagesordnung", async () => {
  const item = await karte(arbeit(fassung())), t = item.naechsterTermin;
  assert.equal(t.text, ERWARTET);
  assert.deepEqual([t.beginn, t.gremium, t.sitzung, t.top, t.drucksache, t.url],
    ["2027-01-13T08:30:00.000Z", "Ausschuss für Arbeit und Soziales", "48", "3", "21/1234", blob(9048, "TO-48-0")]);
  assert(!/Prüfen|sollten|halten Sie/iu.test(JSON.stringify(t)), "keine Handlungsempfehlung");
  assert.equal(S.briefingsAusgabe({ items: [item] }, now).items[0].naechsterTermin.text, ERWARTET);
});

test("Nur die exakte Drucksachennummer mit Wahlperiode zählt", async () => {
  for (const zeile of ["BT-Drucksache 20/1234", "BT-Drucksache 21/12345", "BT-Drucksache 21/123", "BT-Drucksache 21/…", "Ausschussdrucksache 21(11)1234",
    "Gegenäußerung zu 21/1234", "Beispielrente stärken"]) assert.equal(await text(arbeit(fassung({ punkte: top(3, zeile) }))), null, zeile);
  assert.equal(await text(arbeit(fassung()), { docs: [drucksache("01234", { wahlperiode: 20 })] }), null);
});

test("Zwei Drucksachen in einem Tagesordnungspunkt: Die Karte nennt die eigene", async () => {
  const punkte = top(9, "BT-Drucksachen   21/1230 ,   21/1234");
  assert.equal(await text(arbeit(fassung({ punkte }))), ERWARTET.replace("TOP 3", "TOP 9"));
  assert.match(await text(arbeit(fassung({ punkte })), { docs: [drucksache("01230")] }), /Drucksache 21\/1230 \(TOP 9\)$/u);
});

test("Mehrdeutige Zuordnung nennt keinen Termin", async () => {
  const doppelt = top(3, "BT-Drucksache 21/1234") + top(7, "BT-Drucksache 21/1234");
  assert.equal(await text(arbeit(fassung({ punkte: doppelt }))), null);
  assert.equal(await text(arbeit(fassung()), { docs: [drucksache("01234", { vorgaenge: ["880001", "880002"] })] }), null);
  assert.equal(await text(arbeit(fassung()), { docs: [drucksache(), drucksache("01300", { vorgaenge: ["880009"] })] }), null);
  assert.equal(await text(arbeit(fassung()), { docs: [drucksache(), drucksache("01300")] }), ERWARTET);
});

test("Abgesagt, geändert oder unvollständig: kein Termin", async () => {
  for (const nachListe of [" – abgesagt", " (entfällt)"]) assert.equal(await text(arbeit(fassung({ nachListe }))), null, nachListe);
  assert.equal(await text(arbeit(fassung({ punkte: top(3, "BT-Drucksache 21/1234") + "\n Tagesordnungspunkt 4 entfällt.\n" }))), ERWARTET, "nur ein anderer Punkt entfällt");
  assert.equal(await text(arbeit(fassung(), fassung({ label: "Absage der ", stand: "31. Dezember 2026", gelistet: "31. Dezember 2026", satz: "findet nicht statt", punkte: "\n" }))), null);
  const aenderung = (mehr = {}) => fassung({ label: "1. Änderungsmitteilung zur ", kopf: "1. Änderungsmitteilung", stand: "31. Dezember 2026", gelistet: "31. Dezember 2026",
    satz: "wird wie folgt geändert:", punkte: "\n Tagesordnungspunkt 3 wird abgesetzt.\n", ...mehr });
  assert.equal(await text(arbeit(fassung(), aenderung())), null);
  assert.equal(await text(arbeit(aenderung({ satz: "wird wie folgt neu gefasst:", punkte: top(3, "BT-Drucksache 21/1234") }))), null, "ohne Grundfassung");
});

test("Neu gefasst: Es gilt der neue Punkt, bei abweichender Zeit oder anderem Tag kein Termin", async () => {
  const neu = (mehr = {}) => fassung({ label: "1. Änderungsmitteilung zur ", kopf: "1. Änderungsmitteilung", stand: "31. Dezember 2026", gelistet: "31. Dezember 2026",
    satz: "wird wie folgt neu gefasst:", punkte: top(5, "BT-Drucksache 21/1234"), ...mehr });
  assert.equal(await text(arbeit(fassung(), neu())), ERWARTET.replace("TOP 3", "TOP 5"));
  assert.equal(await text(arbeit(fassung(), neu({ zeit: "14.30" }))), null, "andere Uhrzeit ohne ausdrücklichen Satz");
  assert.equal(await text(arbeit(fassung(), neu({ tag: "Donnerstag, dem 14. Januar 2027" }))), null, "zwei Tage für dieselbe Sitzung");
});

test("Vergangenes und heute schon Begonnenes entfällt, später am Tag bleibt", async () => {
  const am = iso => ({ zeit: new Date(iso) }), heute = [stand(ARBEIT, [fassung()], "2027-01-13T01:00:00.000Z")];
  assert.equal(await text(heute, am("2027-01-13T08:29:00Z")), ERWARTET);
  assert.equal(await text(heute, am("2027-01-13T08:30:00Z")), null);
  assert.equal(await text([stand(ARBEIT, [fassung()], "2027-01-14T01:00:00.000Z")], am("2027-01-14T06:30:00Z")), null);
});

test("Ohne aktuellen Terminstand kein Termin", async () => {
  assert.equal(await text([]), null);
  assert.equal(await text([stand(ARBEIT, null)]), null);
  assert.equal(await text([stand(ARBEIT, [fassung()], "2027-01-02T01:00:00.000Z")]), null, "älter als ein Tag");
});

test("Die Karte sagt, worauf sie sich stützt: der letzte bestätigte Abruf in Berliner Zeit", async () => {
  const beleg = async (gelesen, zeit) => (await karte([stand(ARBEIT, [fassung()], gelesen)], { zeit: new Date(zeit) })).naechsterTermin?.beleg || null;
  assert.equal(await beleg("2027-01-12T01:00:00.000Z", "2027-01-12T06:30:00Z"), "laut amtlicher Tagesordnung, gelesen am 12.01.");
  assert.equal(await beleg("2027-01-11T23:30:00.000Z", "2027-01-12T06:30:00Z"), "laut amtlicher Tagesordnung, gelesen am 12.01.", "nach Mitternacht in Berlin");
  assert.equal(await beleg("2027-01-11T06:30:00.000Z", "2027-01-12T06:30:00Z"), "laut amtlicher Tagesordnung, gelesen am 11.01.", "genau ein Tag");
  assert.equal(await beleg("2027-01-11T06:29:59.000Z", "2027-01-12T06:30:00Z"), null, "älter als ein Tag");
  assert.equal(await beleg("2027-01-12T06:31:00.000Z", "2027-01-12T06:30:00Z"), null, "Abruf in der Zukunft");
});

test("Die Uhrzeit stimmt vor und nach der Zeitumstellung", async () => {
  const faelle = [["Mittwoch, dem 24. März 2027", "2027-03-24T08:30:00.000Z", "Mittwoch, 24.03., 9:30 Uhr"], ["Mittwoch, dem 31. März 2027", "2027-03-31T07:30:00.000Z", "Mittwoch, 31.03., 9:30 Uhr"]];
  for (const [tag, beginn, anzeige] of faelle) {
    const t = (await karte([stand(ARBEIT, [fassung({ tag, stand: "19. März 2027", gelistet: "19. März 2027" })], "2027-03-23T01:00:00.000Z")], { zeit: new Date("2027-03-23T06:30:00Z") })).naechsterTermin;
    assert.equal(t.beginn, beginn);
    assert(t.text.startsWith(`${anzeige}: `), t.text);
  }
});

test("Ein fremdes Gremium erscheint nicht, der früheste Termin gewinnt, bei Gleichstand der eigene Ausschuss", async () => {
  const fremd = [stand(WIRTSCHAFT, [fassung({ q: WIRTSCHAFT, tag: "Dienstag, dem 12. Januar 2027" })])];
  assert.equal(await text(fremd), null);
  assert.equal(await text([...fremd, ...arbeit(fassung())]), ERWARTET);
  assert.equal(await text([...fremd, ...arbeit(fassung())], { profil: { ...profile, deputyCommittees: ["Wirtschaft und Energie"] } }),
    "Dienstag, 12.01., 9:30 Uhr: Ausschuss für Wirtschaft und Energie berät Drucksache 21/1234 (TOP 3)");
  assert.equal(await text([stand(PLENUM, [plenartag()])]), "Mittwoch, 13.01., 14:00 Uhr: Beginn der 121. Sitzung des Bundestages, Drucksache 21/1234 steht auf der Tagesordnung");
  const gleich = [stand(PLENUM, [plenartag("121", "Mittwoch, dem 13. Januar 2027, 9.30 Uhr")]), ...arbeit(fassung())];
  assert.equal(await text(gleich), ERWARTET);
  assert.match(await text([stand(PLENUM, [plenartag("121", "Mittwoch, dem 13. Januar 2027, 9 Uhr")]), ...arbeit(fassung())]), /^Mittwoch, 13\.01\., 9:00 Uhr: Beginn der 121\. Sitzung/u);
  assert.equal(await text(arbeit(fassung()), { profil: { ...profile, parliamentType: "Landtag", state: "Berlin" } }), null);
});

test("Eine Anhörung ohne Tagesordnungspunkte nennt Sitzung und Drucksache, aber keinen TOP", async () => {
  const punkte = "\n Öffentliche Anhörung\n Anhörungsgegenstand\n a) Gesetzentwurf der Bundesregierung\n BT-Drucksache   21/1234\n b) Antrag der Fraktion Beispielpartei\n BT-Drucksache   21/1230\n";
  const t = (await karte(arbeit(fassung({ punkte })))).naechsterTermin;
  assert.equal(t.text, "Mittwoch, 13.01., 9:30 Uhr: Ausschuss für Arbeit und Soziales, Drucksache 21/1234 steht auf der Tagesordnung");
  assert.equal(t.top, null);
  const ergaenzt = fassung({ label: "1. Ergänzungsmitteilung zur ", kopf: "1. Ergänzungsmitteilung", stand: "31. Dezember 2026", gelistet: "31. Dezember 2026", punkte: top(2, "BT-Drucksache 21/1300") });
  assert.equal(await text(arbeit(fassung({ punkte }), ergaenzt)), null, "nur bei genau einer Fassung eindeutig");
  assert.equal(await text(arbeit(fassung({ punkte, nachListe: " – abgesagt" }))), null);
});

// Aufbau der amtlichen "Änderungs-/Ergänzungsmitteilung" vom Dezember 2026 mit erfundenem Inhalt.
const block = (nr, drs, zusatz = "") => `\n Tagesordnungspunkt ${nr}\n\n Gesetzentwurf der Bundesregierung\t Federführend:\n\t Ausschuss für Gesundheit\n Entwurf eines Gesetzes zur Änderung des Beispielrechts\n BT-Drucksache   ${drs}\n${zusatz} Beratung, Abschluss\n\t Frist für die Abgabe der Voten: 13.01.2027\n`;
function mitteilung({ n = 1, tag = "Mittwoch, dem 13. Januar 2027", zeit = "9.30", hinweis = "", punkte = block(10, "21/1300"), ende = "", stand = `${30 + Math.min(n, 1)}. Dezember 2026`, kopf = "",
  liste = zeit, einleitung = "wird um folgenden Tagesordnungspunkt ergänzt\n und wie folgt geändert:", titel = `${n}. Änderungs-/Ergänzungsmitteilung` } = {}) {
  const url = blob(9100 + n, `TO-48-Erg-${n}`);
  const [link] = E.dokumentLinks(ARBEIT, `<tr><td>${stand}</td><td><a href="${url}">${n}. Änderungs-/Ergänzungsmitteilung zur Tagesordnung der 48. Sitzung am ${tag}, ${liste} Uhr - nichtöffentlich</a></td></tr>`);
  const seite = `21. Wahlperiode\n\t Ausschuss für Arbeit und Soziales\n ${titel}\t  Berlin, den ${stand}\n Die Tagesordnung der 48. Sitzung des Ausschusses\t Sekretariat\n für Arbeit und Soziales am\n ${tag}, ${zeit} Uhr\n`
    + `\t Sitzungssaal\n Sitzungssaal: 4.900\n${kopf} ${einleitung}\n${hinweis}${punkte}${ende}\n Erika Beispiel, MdB\n Vorsitzende\n\n 21. Wahlperiode   Tagesordnung\t Seite   1   von   1\n 48. Sitzung\n`;
  return E.tagesordnung(ARBEIT, link, Buffer.from(`%PDF-${seite}`), [seite]);
}
const NEUE_ZEIT = " Achtung: Der Sitzungsbeginn wird von 9:30 Uhr auf 14:30 Uhr geändert\n";
const GRUND = top(3, "BT-Drucksache 21/1234") + "\n Tagesordnungspunkt 9\n\n Verschiedenes\n";
const neu1300 = { docs: [drucksache("01300")] };

const tagesauftrag = async (docs, mehr = {}) => (await erzeuge([stand(ARBEIT, docs, "2027-01-11T01:00:00.000Z")],
  { zeit: new Date("2027-01-11T06:30:00Z"), ...mehr })).currentHelmutState.tagesAnlass?.beleg?.terminOriginal || null;

test("Eine Ergänzungsmitteilung lässt bestehende Termine stehen und fügt neue hinzu", async () => {
  const ende = " Der bisherige Tagesordnungspunkt 9 – Verschiedenes – wird Tagesordnungspunkt 11.\n";
  const docs = [fassung({ punkte: GRUND }), mitteilung({ punkte: block(9, "21/1299") + block(10, "21/1300"), ende, einleitung: "wird um folgende Tagesordnungspunkte ergänzt\n und wie folgt geändert:" })];
  assert.equal(await text(arbeit(...docs)), ERWARTET);
  const t = (await karte(arbeit(...docs), neu1300)).naechsterTermin;
  assert.deepEqual([t.text, t.url, t.beginnUrl], [ERWARTET.replace("21/1234 (TOP 3)", "21/1300 (TOP 10)"), blob(9101, "TO-48-Erg-1"), undefined]);
  const zweite = mitteilung({ n: 2, punkte: block(11, "21/1301"), ende: " Der bisherige Tagesordnungspunkt 11 – Verschiedenes – wird Tagesordnungspunkt 12.\n" });
  for (const [nr, punkt] of [["01234", 3], ["01299", 9], ["01300", 10], ["01301", 11]])
    assert.match(await text(arbeit(...docs, zweite), { docs: [drucksache(nr)] }), new RegExp(`Drucksache 21/${Number(nr)} \\(TOP ${punkt}\\)$`, "u"));
  assert.equal(await text(arbeit(docs[0], zweite)), null, "Die erste Mitteilung fehlt");
});

test("Ein ausdrücklich geänderter Beginn gilt für alle Punkte, belegt durch die Mitteilung", async () => {
  const docs = [fassung({ punkte: GRUND }), mitteilung({ zeit: "14:30", hinweis: NEUE_ZEIT })];
  const t = (await karte(arbeit(...docs))).naechsterTermin;
  assert.deepEqual([t.text, t.beginn, t.url, t.beginnUrl], [ERWARTET.replace("9:30", "14:30"), "2027-01-13T13:30:00.000Z", blob(9048, "TO-48-0"), blob(9101, "TO-48-Erg-1")]);
  assert.equal((await karte(arbeit(...docs), neu1300)).naechsterTermin.beginnUrl, undefined, "Die Mitteilung belegt Punkt und Beginn selbst");
  const kontext = await P.leseKontext(profile, { now: () => +now, leseParlamentsStaende: async () => arbeit(...docs) });
  assert.deepEqual(kontext.belege.flatMap(b => b.sitzungen.map(s => [s.stand, s.beginn])), [["geplant", t.beginn]], "Das Radar liest dieselbe Zeit");
  const am = { zeit: new Date("2027-01-13T09:00:00Z") }, heute = [stand(ARBEIT, docs, "2027-01-13T01:00:00.000Z")];
  assert.equal(await text(heute, am), ERWARTET.replace("9:30", "14:30"), "Nach der alten, vor der neuen Zeit");
  // Ein Tagesauftrag verlinkt nur ein Original. Nennt es den alten Beginn, entsteht weiterhin keiner.
  assert.ok(await tagesauftrag([docs[0], mitteilung()]));
  assert.equal(await tagesauftrag(docs), null);
  assert.equal((await tagesauftrag(docs, neu1300)).url, blob(9101, "TO-48-Erg-1"), "Für einen Punkt aus der Mitteilung selbst entsteht er");
  for (const mehr of [{ hinweis: NEUE_ZEIT }, { zeit: "15:00", hinweis: NEUE_ZEIT }, { zeit: "14:30", hinweis: " Achtung: Die Sitzung beginnt später.\n" }])
    assert.equal(await text(arbeit(docs[0], mitteilung(mehr))), null, JSON.stringify(mehr));
});

test("Jede nicht eindeutig belegte Änderung lässt den Termin weiter entfallen", async () => {
  const faelle = { "abgesetzt am Ende": { ende: " Tagesordnungspunkt 3 wird abgesetzt.\n" }, "abgesetzt als Block": { punkte: "\n Tagesordnungspunkt 3\n wird abgesetzt\n" + block(10, "21/1300") },
    "abgesetzt ohne Nummer": { punkte: block(10, "21/1300", " Der Antrag wird von der Tagesordnung abgesetzt.\n") }, "Kurzform": { ende: " TOP 3 wird mit TOP 10 beraten.\n" },
    "Absage im Kopf": { kopf: " Die Sitzung wird abgesagt.\n" }, "Absage im Text": { ende: " Die Sitzung findet nicht statt.\n" }, "Hinweis vor den Punkten": { hinweis: " Die Reihenfolge ist offen.\n" },
    "fremde Umnummerierung": { ende: " Der bisherige Tagesordnungspunkt 3 – Beispielrente – wird Tagesordnungspunkt 11.\n" }, "unpassende Umnummerierung": { ende: " Der bisherige Tagesordnungspunkt 9 – Verschiedenes – wird Tagesordnungspunkt 11.\n" },
    "Lücke beim Umnummerieren": { punkte: block(9, "21/1300"), ende: " Der bisherige Tagesordnungspunkt 9 – Verschiedenes – wird Tagesordnungspunkt 12.\n" },
    "Beginn bleibt gleich": { hinweis: " Achtung: Der Sitzungsbeginn wird von 9:30 Uhr auf 9:30 Uhr geändert\n" }, "lückenhafte Nummern": { punkte: block(10, "21/1300") + block(12, "21/1301") }, "ohne neuen Punkt": { punkte: "" }, "leerer Punkt": { punkte: "\n Tagesordnungspunkt 10\n" + block(11, "21/1300") },
    "andere Einleitung": { einleitung: "wird wie folgt geändert:" }, "andere Nummer im Kopf": { titel: "2. Änderungs-/Ergänzungsmitteilung" }, "späterer Beginn im Text": { ende: " Beginn ist um 10 Uhr.\n" },
    "Fußzeile einer anderen Sitzung": { ende: "\n 21. Wahlperiode   Tagesordnung\t Seite   1   von   2\n 49. Sitzung\n" } };
  for (const [name, mehr] of Object.entries(faelle)) for (const mit of [{}, neu1300])
    assert.equal(await text(arbeit(fassung({ punkte: GRUND }), mitteilung(mehr)), mit), null, name);
  assert.equal(await text(arbeit(fassung({ punkte: GRUND, nachListe: " – abgesagt" }), mitteilung())), null, "Absage in der Liste");
  assert.equal(await text(arbeit(fassung({ punkte: GRUND }), mitteilung({ tag: "Donnerstag, dem 14. Januar 2027" }))), null, "anderer Tag");
});

// Abnahme vom 02.01.2027: Diese erfundenen Sätze ließen den Termin stehen, weil nur nach bekannten Reizwörtern gesucht wurde.
test("Unerklärter Text in einer Mitteilung: kein Termin und kein Tagesauftrag, egal wo er steht", async () => {
  const grund = fassung({ punkte: GRUND });
  const titel = satz => block(10, "21/1300").replace("\n BT-Drucksache", `\n ${satz}\n BT-Drucksache`);
  for (const satz of ["Punkt 3 der Tagesordnung wird nicht beraten.", "Die Beratung der BT-Drucksache 21/1234 wird zurückgestellt.", "Der Antrag auf Drucksache 21/1234 wurde zurückgenommen.",
    "Beginn: 14.30", "Die Sitzung fällt aus.", "- abgesetzt -", "Punkt 3 ist vertagt", "TOP 3 entfällt", "Die Sitzung findet nicht statt.", "Neuer Ort: Saal 2.200", "Neuer Tag: Donnerstag",
    "Die Beratung zu Punkt 3 wird abge-\n setzt.", "Die Vorlage wird\n nicht\n aufgerufen.", "DIE SITZUNG ENTFÄLLT", "die beratung beginnt eine stunde später", "a b g e s e t z t"])
    for (const [stelle, mehr] of Object.entries({ Kopf: { kopf: ` ${satz}\n` }, "vor den Punkten": { hinweis: ` ${satz}\n` }, "im Titel": { punkte: titel(satz) }, "im Punkt": { punkte: block(10, "21/1300", ` ${satz}\n`) },
      "am Ende": { ende: ` ${satz}\n` }, "rechte Spalte": { ende: `\t ${satz.replace(/\n/g, "\n\t")}\n` } })) {
      const docs = [grund, mitteilung(mehr)];
      for (const mit of [{}, neu1300]) assert.equal(await text(arbeit(...docs), mit), null, `${stelle}: ${satz}`);
      assert.equal(await tagesauftrag(docs), null, `${stelle}: ${satz}`);
    }
  assert.equal(await text(arbeit(grund, mitteilung({ ende: " Die Liste liegt im Sekretariat aus.\n" }))), null, "auch harmloser Text bleibt unerklärt");
  assert.equal(await text(arbeit(grund, mitteilung({ titel: "1. Ergänzungsmitteilung", punkte: block(10, "21/1300") + " x".repeat(1300), ende: " Punkt 3 der Tagesordnung entfällt.\n" }))), null, "ältere Form der Mitteilung");
  assert.equal(await text(arbeit(grund, mitteilung({ titel: "1. Ergänzungsmitteilung" }))), ERWARTET);
});

test("Andere Uhrzeit im Kopf ohne anschließenden Änderungssatz: kein Termin", async () => {
  const grund = fassung({ punkte: GRUND }), erste = mitteilung({ zeit: "14:30", hinweis: NEUE_ZEIT });
  const satz = (von, auf) => ({ zeit: auf, hinweis: ` Achtung: Der Sitzungsbeginn wird von ${von} Uhr auf ${auf} Uhr geändert\n` });
  const zweite = mehr => mitteilung({ n: 2, punkte: block(11, "21/1301"), ...mehr });
  for (const [name, docs] of Object.entries({ "neue Zeit ohne Satz": [mitteilung({ zeit: "14:30" })], "zurück zur alten Zeit ohne Satz": [erste, zweite()], "dritte Zeit ohne Satz": [erste, zweite({ zeit: "16:00" })],
    "Satz passt nicht zur Grundfassung": [mitteilung(satz("11:00", "14:30"))], "Satz passt nicht zur ersten Mitteilung": [erste, zweite(satz("9:30", "16:00"))] })) {
    for (const mit of [{}, neu1300]) assert.equal(await text(arbeit(grund, ...docs), mit), null, name);
    assert.equal(await tagesauftrag([grund, ...docs]), null, name);
    const kontext = await P.leseKontext(profile, { now: () => +now, leseParlamentsStaende: async () => arbeit(grund, ...docs) });
    assert.deepEqual(kontext.belege.flatMap(b => b.sitzungen.map(s => [s.stand, s.beginn])), [["ungeklaert", null]], `Radar: ${name}`);
  }
  assert.equal(await text(arbeit(grund, erste, zweite({ zeit: "14:30" }))), ERWARTET.replace("9:30", "14:30"));
  assert.equal(await text(arbeit(grund, erste, zweite(satz("14:30", "16:00")))), ERWARTET.replace("9:30", "16:00"));
});

test("Ein abgesetzter Tagesordnungspunkt der Grundfassung hat keinen Termin, die übrigen behalten ihn", async () => {
  const anderer = top(4, "BT-Drucksache 21/1300");
  for (const vermerk of ["- abgesetzt -", "(vertagt)", "von der Tagesordnung genommen", "abge-\n setzt", "ABGESETZT", "a b g e s e t z t", "wird nicht beraten", "\t abgesetzt"]) {
    const docs = [fassung({ punkte: top(3, "BT-Drucksache 21/1234", ` ${vermerk}\n`) + anderer })];
    assert.equal(await text(arbeit(...docs)), null, vermerk);
    assert.equal(await tagesauftrag(docs), null, vermerk);
    assert.match(await text(arbeit(...docs), neu1300), /21\/1300 \(TOP 4\)$/u, vermerk);
  }
  for (const satz of ["Tagesordnungspunkt 3 entfällt.", "Punkt 3 wird abgesetzt.", "Die TOP 2 bis 5 werden vertagt.", "Die Beratung der BT-Drucksache 21/1234 entfällt."])
    assert.equal(await text(arbeit(fassung({ punkte: top(3, "BT-Drucksache 21/1234") + `\n Tagesordnungspunkt 9\n\n Verschiedenes\n ${satz}\n` }))), null, satz);
  const anhoerung = "\n Öffentliche Anhörung\n a) Antrag der Fraktion Beispielpartei\n BT-Drucksache 21/1234\n";
  assert.ok(await text(arbeit(fassung({ punkte: anhoerung }))));
  assert.equal(await text(arbeit(fassung({ punkte: `${anhoerung} Die Beratung der BT-Drucksache 21/1234 entfällt.\n` }))), null);
});

test("Nennt die amtliche Liste eine andere Uhrzeit als das Original: kein Termin, bis eine Mitteilung sie erklärt", async () => {
  // Amtliche Liste vom 16.12.2026: Der Eintrag der Tagesordnung trug schon 14.30 Uhr, das Original 13:00 Uhr, die Mitteilung den Satz dazu.
  const nachgezogen = fassung({ punkte: GRUND, liste: "14.30 Uhr" }), erste = mitteilung({ zeit: "14:30", hinweis: NEUE_ZEIT });
  assert.equal(await text(arbeit(nachgezogen)), null);
  assert.equal(await tagesauftrag([nachgezogen]), null);
  assert.equal(await text(arbeit(nachgezogen, erste)), ERWARTET.replace("9:30", "14:30"));
  assert.equal(await text(arbeit(nachgezogen, mitteilung())), null);
  assert.equal(await text(arbeit(fassung({ punkte: GRUND, liste: "16.00 Uhr" }), erste)), null);
  assert.equal(await text(arbeit(fassung({ punkte: GRUND }), mitteilung({ liste: "11.00" }))), null);
  assert.equal(await text(arbeit(fassung({ nachListe: ", neuer Beginn 11 Uhr" }))), null, "zwei Uhrzeiten im Listeneintrag");
  assert.equal(await text(arbeit(fassung({ punkte: "\n Öffentliche Anhörung\n BT-Drucksache 21/1234\n", liste: "14.30 Uhr" }))), null, "Anhörung ohne Tagesordnungspunkte");
  for (const liste of ["09:30 Uhr", "9 Uhr 30"]) assert.equal(await text(arbeit(fassung({ liste }))), ERWARTET, liste);
  // Der gespeicherte Stand trägt die Abweichung nur, wenn es eine gibt, und bleibt an seine Dokumente gebunden.
  const gespeichert = (...d) => JSON.parse(JSON.stringify(stand(ARBEIT, d).stand));
  assert.deepEqual(gespeichert(nachgezogen, erste).documents.map(d => [d.beginnLautListe, d.beginnVorher]), [["2027-01-13T13:30:00.000Z", undefined], [undefined, "2027-01-13T08:30:00.000Z"]]);
  assert(!/beginnLautListe|beginnVorher/u.test(JSON.stringify(gespeichert(fassung(), mitteilung()))));
  assert.ok(E.leseStand(gespeichert(nachgezogen, erste)));
  assert.throws(() => E.leseStand({ ...gespeichert(nachgezogen), documents: [{ ...nachgezogen, beginnLautListe: "14.30 Uhr" }] }));
});

test("„9 Uhr 30“ ist halb zehn, eine Zahl der nächsten Zeile gehört nicht zur Uhrzeit", async () => {
  const mit = async zeit => text(arbeit(fassung({ liste: "9.30 Uhr", zeit })));
  const ohne = async zeit => text(arbeit(fassung({ liste: "9 Uhr", zeit })));
  assert.equal(await mit("9 Uhr 30\n Paul-Löbe-Haus, 9.30"), ERWARTET);
  for (const danach of ["", "\n 10557 Berlin, 9", "\n 21. Wahlperiode, 9"]) assert.equal(await ohne(`9 Uhr${danach}`), ERWARTET.replace("9:30", "9:00"), danach);
});

test("Eine neu belegte TOP-Nummer verdrängt die frühere Drucksache", async () => {
  const docs = [fassung({ punkte: GRUND }), mitteilung({ punkte: block(3, "21/1300") })];
  assert.equal(await text(arbeit(...docs)), null);
  assert.match(await text(arbeit(...docs), neu1300), /21\/1300 \(TOP 3\)$/u);
});

test("Der amtliche Termin hält einen alten Vorgang dringend, ohne ihn zum Arbeitsauftrag zu machen", async () => {
  const mit = await erzeuge(arbeit(fassung())), ohne = await erzeuge([]);
  assert.deepEqual([mit.items[0].decision, mit.items[0].finalScore], ["Sofort reagieren", 70]);
  assert.equal(ohne.items[0].decision, "Beobachten");
  assert.equal(mit.items[0].recommendedAction, ohne.items[0].recommendedAction);
  assert.equal(mit.currentHelmutState.primaryItem, null, "neun Tage vorher noch kein Tagesauftrag");
});

test("Auch der wichtigste Vorgang trägt den Termin, mit derselben Zeit wie der Tagesanlass", async () => {
  const stand7 = await erzeuge([stand(ARBEIT, [fassung()], "2027-01-11T01:00:00.000Z")], { zeit: new Date("2027-01-11T06:30:00Z") });
  const { primaryItem, tagesAnlass } = stand7.currentHelmutState;
  assert.equal(primaryItem.naechsterTermin.text, ERWARTET);
  assert.equal(tagesAnlass.beleg.terminOriginal.zeitpunkt, primaryItem.naechsterTermin.beginn);
});

test("Beim Lesen gilt der aktuelle Terminstand: Absage, Verlegung, Zeitablauf", async () => {
  const paket = JSON.parse(JSON.stringify(await erzeuge(arbeit(fassung()))));
  paket.themeOfDay = paket.items[0];
  const vorher = structuredClone(paket);
  const lese = async (staende, zeit = now) => (await P.ergaenzeAusgabe(paket, profile, { now: () => +zeit,
    leseParlamentsStaende: async () => { if (!staende) throw Error("Lesefehler"); return staende; }, storage: { getPruefSourcesByVorgaenge: async () => ({}) } }));
  const gezeigt = async (...args) => { const a = await lese(...args); assert.deepEqual(a.themeOfDay.naechsterTermin, a.items[0].naechsterTermin); return a.items[0].naechsterTermin?.text || null; };
  assert.equal(await gezeigt(arbeit(fassung())), ERWARTET);
  assert.equal(await gezeigt(arbeit(fassung({ nachListe: " – abgesagt" }))), null);
  assert.equal(await gezeigt(arbeit(fassung({ zeit: "11.00" }))), ERWARTET.replace("9:30", "11:00"));
  assert.equal(await gezeigt([stand(ARBEIT, null)]), null);
  const spaeter = new Date("2027-01-05T06:30:00Z"), neu = (await lese([stand(ARBEIT, [fassung()], "2027-01-05T01:00:00.000Z")], spaeter)).items[0].naechsterTermin;
  assert.equal(neu.beleg, "laut amtlicher Tagesordnung, gelesen am 05.01.");
  assert.equal(await gezeigt(arbeit(fassung()), spaeter), null, "Der gespeicherte Beleg vom Vortag trägt nicht weiter");
  assert.equal(await gezeigt(arbeit(fassung()), new Date("2027-01-13T09:00:00Z")), null);
  assert.deepEqual(paket, vorher, "Das gespeicherte Paket bleibt unverändert");
});

test("Radar und Briefingkarte nennen dieselbe Sitzung zur selben Zeit, eine abgesagte nennt keiner", async () => {
  const sicht = async staende => {
    const briefing = await erzeuge(staende), kontext = await P.leseKontext(profile, { now: () => +now, leseParlamentsStaende: async () => staende });
    const radar = Radar.ergaenze({ ...briefing, lageBriefing: { parlamentsKontext: kontext } }, [], now, profile).currentRadarState;
    return { karte: briefing.items[0].naechsterTermin, radar: (radar.anzeige || radar).environment.committees.filter(k => k.beobachtungsBeleg?.art === "geplanter-ausschusstermin") };
  };
  const geplant = await sicht(arbeit(fassung()));
  assert.deepEqual(geplant.radar.map(r => [r.beobachtungsBeleg.beginn, r.sourceUrl]), [[geplant.karte.beginn, geplant.karte.url]]);
  const abgesagt = await sicht(arbeit(fassung({ nachListe: " – abgesagt" })));
  assert.deepEqual([abgesagt.karte, abgesagt.radar], [undefined, []]);
});
