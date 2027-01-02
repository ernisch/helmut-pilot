"use strict";
// Anlass (02.01.2027): Fristen und nahe Termine fielen an vier Stellen nacheinander heraus (Vorauswahl, Platzwahl, Kontext, Kurztextfilter).
// Deshalb prüft diese Probe keine Einzelstelle, sondern 500 gemischte Bestände im echten Lagepfad: Was heute oder morgen beraten wird,
// eine laufende Frist hat oder neu ist, fehlt nie, solange Plätze frei sind, und steht vor Vorgängen ohne Anlass. Zwei Grenzen gelten:
// Warten ältere Vorgänge mit Text, bekommt Neues höchstens fünf Plätze. Füllen Termine und Fristen alles, bleiben zwei für Neues.
// Der Terminstand kommt wie im Betrieb aus der Ablage: Die Drucksachen sind sechs Wochen alt, ihre Quellen also nicht mehr frisch.
// Alle Inhalte sind erfunden. Kein Netz, kein Modell. Fester Startwert, damit ein Fehler wiederholbar ist.
require("./fixtures/quellenrechte-offen")();
const A = require("node:assert/strict"), { mock } = require("node:test");
const JETZT = Date.parse("2026-11-11T05:10:00Z"); // Mittwoch, 06:10 Uhr in Berlin
mock.timers.enable({ apis: ["Date"], now: JETZT });
const L = require("../lib/helmut/lage"), storage = require("../lib/helmut/storage"), ai = require("../lib/helmut/ai");
const E = require("../lib/helmut/quellen-bundestag-termine"), T = require("../lib/helmut/parlamentsbelege-produkt"), D = require("../lib/helmut/dedup");
const DIP = require("../lib/helmut/dip"), S = require("../lib/helmut/scheduler");
const PROBEN = 500, PLAETZE = 12, LADEGRENZE = 16, TAG = 86400000;
const vor = tage => new Date(JETZT - tage * TAG).toISOString(), tagIn = n => new Date(JETZT + n * TAG).toISOString().slice(0, 10);
const MANDAT = { id: "lokal-digital", fullName: "Mara Muster", parliamentType: "Bundestag", state: "Niedersachsen",
  committees: ["Digitales und Staatsmodernisierung"], deputyCommittees: ["Gesundheit"], focusTopics: [] };
const LANG = "Die Vorlage beschreibt ausführlich, welche Stellen zuständig sind, welche Kosten entstehen und wann die nächsten Schritte beginnen sollen. Der Bericht nennt außerdem offene Punkte aus den Ländern.";
let saat = 20270102;
const zufall = n => { saat = (Math.imul(saat, 1103515245) + 12345) & 0x7fffffff; return Math.floor(saat / 0x80000000 * n); };

const q = E.QUELLEN.find(x => T.rolle(MANDAT, x) === "Hauptausschuss");
const NUMMERN = { heute: Array.from({ length: 16 }, (_, i) => 8100 + i), morgen: Array.from({ length: 16 }, (_, i) => 8200 + i) };
const tagesordnung = (sitzung, tag, nummern, blob) => E.tagesordnung(q, { url: `https://www.bundestag.de/resource/blob/${blob}/fixture.pdf`, listedDay: "2026-11-06",
  listedMeeting: String(sitzung), revision: 0, visibility: "nichtoeffentlich" }, Buffer.from("%PDF-deklarierte-Fiktion-" + sitzung),
[`Mitteilung\nBerlin, den 5. November 2026\nDie Tagesordnung der ${sitzung}. Sitzung des Ausschusses\n${tag}, 10:30 Uhr\n`
  + nummern.map((n, i) => `Tagesordnungspunkt ${i + 1}\nSynthetischer Testgegenstand ${i + 1}\nBT-Drucksache 21/${n}`).join("\n")]);
const stand = E.baueStand(q, [tagesordnung(59, "Mittwoch, dem 11. November 2026", NUMMERN.heute, 999998),
  tagesordnung(60, "Donnerstag, dem 12. November 2026", NUMMERN.morgen, 999999)], vor(0.1), "a".repeat(64));
const leseParlamentsStaende = async () => [{ q, stand }];

const ko = (id, titel, text, am, url, mehr = {}) => ({ id: "ko-vg-" + id, vorgang_id: "vg-" + id, status: "neu", understanding_status: "complete",
  decision_level: "unknown", headline: titel, was_ist_passiert: text, updated_at: am, created_at: am, best_source_url: url, ...mehr });
const thema = i => i % 3 ? `Datenschutz in Behörden Teil ${i}` : `Krankenhaus ${i} ordnet die Pflege neu`;
function meldung(id, titel, text, am, mehr, ohneText) {
  const url = "https://example.org/" + id;
  return { ko: ko(id, titel, text, am, url, mehr), docs: [{ id: "rd-" + id, title: titel, summary: ohneText ? null : text, url, published_at: am, source_name: "Testquelle" }] };
}
async function beraten(id, nummer, i, mitText) {
  const titel = `Datenschutz in Behörden Vorlage ${nummer}`, am = vor(42), auszug = `Der Datenschutz in Behörden soll mit Vorlage ${nummer} einfacher werden.` + (i % 2 ? " " + LANG : "");
  const row = { ...D.toRawDocumentRow(S.dipDocToRawItem({ ...(mitText ? { volltext: { auszug, zeichen: auszug.length, hash: "a".repeat(64) } } : {}),
    ...DIP.normalizeDrucksache({ id: 990000 + nummer, titel, drucksachetyp: "Antrag", dokumentart: "Drucksache", datum: am.slice(0, 10), wahlperiode: 21,
      urheber: [{ titel: "Fraktion Beispiel", einbringer: true }], vorgangsbezug: [{ id: String(880000 + nummer), titel, vorgangstyp: "Antrag" }],
      fundstelle: { pdf_url: `https://dserver.bundestag.de/btd/21/081/210${nummer}.pdf`.replace("/081/", `/0${String(nummer).slice(0, 2)}/`) } }) })), retrieved_at: am };
  const docs = await T.mitGespeichertenStaenden([row], { leseParlamentsStaende, now: () => JETZT });
  return { ko: ko(id, titel, auszug, am, row.url || row.canonical_url, {}), docs };
}
async function mischung() {
  const n = zufall(41), dichte = zufall(4), out = [], frei = { heute: [...NUMMERN.heute], morgen: [...NUMMERN.morgen] };
  for (let i = 0; i < n; i++) {
    const art = zufall(10) < 2 + 2 * dichte ? ["heute", "morgen", "frist", "neu"][zufall(4)] : "alt", id = art + i, text = `Die zuständige Stelle hat ihren Vorschlag Nummer ${i} öffentlich vorgestellt.` + (zufall(2) ? " " + LANG : "");
    if (art === "heute" || art === "morgen") {
      const nummer = frei[art].shift();
      if (nummer) { out.push({ id, rang: art === "heute" ? 0 : 1, ...await beraten(id, nummer, i, zufall(5) > 0) }); continue; }
    }
    if (art === "frist") { const tage = [0, 1, 2, 5, 14, 15, 40, 400][zufall(8)]; out.push({ id, rang: tage > 14 ? tage + 1 : tage, ...meldung(id, thema(i), text, vor(3 + zufall(60)), { deadline: tagIn(tage) }) }); continue; }
    if (art === "neu") { out.push({ id, rang: 15, ...meldung(id, thema(i), text, vor(0.3 + zufall(9) / 10)) }); continue; }
    // Kein Anlass: alt, Frist abgelaufen oder neue bloße Überschrift.
    const sonst = zufall(6);
    out.push({ id: "alt" + i, rang: null, ...(sonst === 0 ? meldung("alt" + i, thema(i), text, vor(4), { deadline: tagIn(-3) })
      : sonst === 1 ? meldung("alt" + i, thema(i), text, vor(0.5), {}, true) : meldung("alt" + i, thema(i), text, vor(3 + zufall(10)))) });
  }
  // Parlamentarischer Kontext ohne eigenen Fachbezug belegt höchstens Plätze, die sonst frei blieben.
  for (let i = zufall(3) ? 0 : zufall(7); i > 0; i--) {
    const fach = ["Raumfahrt", "Seeschifffahrt", "Jagd", "Fischerei", "Denkmalpflege", "Münzprägung"][i - 1], v = meldung("kontext" + i, `Reform der ${fach}`,
      `Der Bundestag hat den Gesetzentwurf zur Reform der ${fach} beschlossen. Die Vorlage wurde in dritter Lesung angenommen.`, vor(0.7), { decision_level: "bund" });
    Object.assign(v.docs[0], { url: `https://www.bundestag.de/dokumente/textarchiv/2026/kw46-kontext-${i}-${100000 + i}`, source_name: "Deutscher Bundestag", source_type: "official", link_type: "direct" });
    out.push({ id: "kontext" + i, rang: null, ...v });
  }
  return out.map(x => [zufall(1e6), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
}

const namen = ["v3StoreReady", "listKnowledgeObjects", "listKnowledgeObjectsByIds", "listMatchingResults", "listAktuelleLageQuellen",
  "getSourcesForVorgang", "getRenderedBriefingV3", "saveRenderedBriefingV3", "insertRenderedBriefingV3"];
const vorher = Object.fromEntries(namen.map(n => [n, storage[n]])), kiVorher = ai.generateLageBriefing;
async function lage(liste) {
  const pool = liste.map(x => x.ko), docs = new Map(liste.map(x => [x.ko.vorgang_id, x.docs])), geladen = new Set();
  const nie = () => { throw new Error("Modell oder Schreiben unzulässig"); };
  Object.assign(storage, { v3StoreReady: () => true, listKnowledgeObjects: async () => pool,
    listKnowledgeObjectsByIds: async ids => pool.filter(k => ids.includes(k.id)), listMatchingResults: async () => [],
    // Wie im Betrieb: nur Quellen der letzten 14 Tage und ohne Terminbelege.
    listAktuelleLageQuellen: async ids => pool.filter(k => ids.includes(k.id)).flatMap(k => docs.get(k.vorgang_id)
      .filter(d => Date.parse(d.published_at) >= JETZT - 14 * TAG).map(({ parlamentsOriginalbelege, ...d }) => ({ knowledge_object_id: k.id, raw_documents: d }))),
    getSourcesForVorgang: async id => { if (!id.startsWith("vg-kontext")) geladen.add(id); return docs.get(id) || []; },
    getRenderedBriefingV3: async () => null, saveRenderedBriefingV3: nie, insertRenderedBriefingV3: nie });
  ai.generateLageBriefing = nie;
  const karten = (await L.buildLageBriefing(MANDAT, { cacheOnly: true, leseParlamentsStaende })).vorgaenge || [];
  return { karten, geladen: geladen.size };
}

(async () => {
  let kontext = 0;
  const fehler = [], ladungen = [], dringendJe = [];
  for (let p = 0; p < PROBEN; p++) {
    const liste = await mischung(), { karten, geladen } = await lage(liste), raenge = new Map(liste.map(x => [x.ko.vorgang_id, x.rang]));
    const dringend = liste.filter(x => x.rang !== null), gezeigt = karten.map(k => raenge.get(k.vorgangId));
    const nah = dringend.map(x => x.rang).filter(r => r < 15).sort((a, b) => a - b), fern = dringend.map(x => x.rang).filter(r => r > 15).sort((a, b) => a - b);
    const neu = dringend.filter(x => x.rang === 15).length, vorn = nah.slice(0, PLAETZE - Math.min(2, neu));
    const soll = [...vorn, ...Array(Math.min(5, neu)).fill(15), ...fern].slice(0, PLAETZE);
    // Was danach kommt: ältere Vorgänge, dann weiteres Neues. Ohne freie Plätze steht dort nichts.
    const rest = gezeigt.slice(soll.length), weitere = rest.filter(r => r === 15).length;
    const melde = text => fehler.push(`Probe ${p} (${liste.length} Vorgänge, ${dringend.length} mit Anlass): ${text}`);
    if (JSON.stringify(gezeigt.slice(0, soll.length)) !== JSON.stringify(soll)) melde(`Ränge ${gezeigt} statt ${soll}`);
    else if (rest.some(r => r !== null && r !== 15) || weitere > Math.max(0, neu - 5)) melde(`Danach unerwartet ${rest}`);
    // Bleibt Platz, fehlt weder weiteres Neues noch ein älterer Vorgang mit Text.
    else if (karten.length < PLAETZE && weitere !== Math.max(0, neu - 5)) melde(`Nur ${weitere} von ${Math.max(0, neu - 5)} weiteren neuen trotz freier Plätze`);
    if (karten.length > PLAETZE) melde(`${karten.length} Karten`);
    if (geladen > 2 * LADEGRENZE) melde(`${geladen} Vorgänge geladen`);
    if (karten.some(k => k.vorgangId.startsWith("vg-kontext"))) kontext++;
    ladungen.push(geladen); dringendJe.push(dringend.length);
  }
  Object.assign(storage, vorher); ai.generateLageBriefing = kiVorher;
  ladungen.sort((a, b) => a - b);
  console.log(`${PROBEN} Mischungen, ${dringendJe.filter(n => n > PLAETZE).length} davon mit mehr als ${PLAETZE} Anlässen, ${kontext} mit Kontextkarten. Geladene Vorgänge je Lage: Mitte ${ladungen[PROBEN / 2]}, höchstens ${ladungen.at(-1)}.`);
  for (const f of fehler.slice(0, 5)) console.log("FAIL " + f);
  A(kontext > 20, "Zu wenig Kontext in der Probe");
  A.equal(fehler.length, 0, `${fehler.length} von ${PROBEN} Mischungen falsch`);
  console.log("PASS Was einen Anlass hat, fehlt nie, solange Plätze frei sind, und steht vorn");
})().catch(e => { console.error(String(e.message).slice(0, 600)); process.exitCode = 1; });
