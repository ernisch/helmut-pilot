"use strict";

// Prüfpunkte für `live-woche --echt`: Was liest Helmut aus den einmal aufgezeichneten echten Antworten richtig, was nicht?
// Der Bundestag-DIP und das Modell bleiben simuliert. Eingebaute Störungen gibt es in diesem Modus nicht.

const assert = require("node:assert/strict");
const W = require("./fixtures/live-woche");

// Aus der simulierten Woche gelten hier nur die Punkte, die keine bestimmte Meldung voraussetzen.
const GEMEINSAM = ["Abrufplan entsteht aus den echten Datenmigrationen", "Keine hängenden oder wachsenden Aufträge", "Modellaufrufe sind je Tag gezählt", "Laufzeiten bleiben in den Zeitgrenzen"];
const ids = W.mandate.map(m => m.id);

async function liesEinzeln() {
  const { BGBL, rufeAb } = require("../lib/helmut/quellen-amtlich"), crawler = require("../lib/helmut/crawler");
  try {
    const { results, rawItems } = await crawler.crawlAllSources([{ ...BGBL.QUELLE, active: true, retrievalPathId: BGBL.PATH_ID }]);
    return { quelle: BGBL.ID, status: results[0]?.status ?? null, fehler: results[0]?.error ?? null, funde: rawItems.length, mitText: rawItems.filter(i => i.content && i.content !== i.title).length };
  } catch (error) { return { quelle: BGBL.ID, status: "error", fehler: error.message, funde: 0, mitText: 0 }; }
}

// Eine Zeile je Quelle: Auftrag am ersten Tag, gespeicherte Meldungen, davon mit Text.
function quellenstand(b) {
  // Zwei Mandate mit derselben Suche teilen sich einen Abruf. Er zählt für die erste Kennung.
  const eigene = [...new Set(b.suchen.map(s => s.url))].map(url => b.suchen.filter(s => s.url === url).map(s => s.id))
    .map(liste => liste.find(id => W.tage.some(tag => b.tage[tag].abrufauftraege.some(j => j.quelle === id))) || liste[0]);
  return [...new Set([...b.wege.map(w => w.quelle), ...eigene])].map(quelle => {
    const jobs = W.tage.flatMap(tag => b.tage[tag].abrufauftraege.filter(j => j.quelle === quelle)), d = b.dokumente.filter(x => x.quelle === quelle);
    const gestoert = jobs.filter(j => j.status !== "erledigt");
    return { quelle, auftraege: jobs.length, gestoert: gestoert.length, ergebnis: [...new Set(jobs.map(j => j.ergebnis).filter(Boolean))], meldungen: d.length, mitText: d.filter(x => x.text).length };
  });
}

const punkte = simuliert => [
  ...simuliert.filter(([name]) => GEMEINSAM.includes(name)),
  ["Alle benötigten Antworten sind aufgezeichnet", b => {
    assert.deepEqual(b.aufnahme.fehlend.map(f => f.url).slice(0, 10), [], `${b.aufnahme.fehlend.length} Adressen fehlen, erst aufzeichnen`);
    return `${b.aufnahme.antworten.length} Adressen vom ${b.aufnahme.am}, ${b.aufnahme.gesperrt.length} durch robots.txt ausgelassen`;
  }],
  ["Kein Abruf an einen gesperrten Anbieter", b => {
    assert(b.abrufe.length > 500, "Abrufe wurden nicht aufgezeichnet");
    assert.deepEqual(b.abrufe.filter(a => !a.erlaubt).slice(0, 5), []);
    return `${b.abrufe.length} Abrufe geprüft`;
  }],
  ["Helmut liest jede aufgezeichnete Quelle", b => {
    const stand = quellenstand(b), schlecht = stand.filter(q => !q.auftraege || q.gestoert || !q.ergebnis.length);
    const offen = b.tage[W.tage[0]].offen.filter(o => o.art === "source_fetch").map(o => o.grund);
    assert.deepEqual(schlecht.map(q => q.quelle), [], `Nicht gelesen (${[...new Set(offen)].join("; ")})`);
    return stand.map(q => `${q.quelle} ${q.meldungen}/${q.mitText}`).join(", ");
  }],
  ["Jede Katalogquelle liefert Inhalt", b => {
    // Eine beantwortete Anfrage ohne Inhalt wäre ein stiller Ausfall. Terminquellen speichern Termine statt Meldungen.
    const text = ["amt-eu-vertretung-rss", "amt-statistik-bbb-presse", "bundesregierung-presse-govdata-rss", "fach-destatis-aktuell-rss", "fach-diw-wochenbericht-rss", "fach-iab-forum-rss", "fach-rki-johm-14611", "fach-wirtschaftsdienst-rss"];
    const stand = quellenstand(b).filter(q => !ids.some(id => q.quelle.startsWith(id))), termin = q => b.termine.find(t => t.quelle === q.quelle);
    const leer = stand.filter(q => q.quelle.startsWith("bt-termine-") ? !(termin(q)?.termine > 0) : !q.meldungen || (text.includes(q.quelle) && !q.mitText));
    assert.deepEqual(leer.map(q => q.quelle), [], "Antwort ohne lesbaren Inhalt");
    assert(text.every(quelle => stand.some(q => q.quelle === quelle) || !W.neueQuellen), "Textquelle fehlt im Plan");
    return `${stand.length} Quellen; Termine: ` + b.termine.map(t => `${t.quelle} ${t.termine} in ${t.dokumente} Dateien bis ${t.spaetester}`).join(", ");
  }],
  ["Bundesgesetzblatt ist lesbar und bleibt ausgeschaltet", b => {
    assert(!b.wege.some(w => w.quelle === b.einzeln.quelle), "Bundesgesetzblatt im Abrufplan");
    assert(b.einzeln.status === "ok" && b.einzeln.funde > 0, `Nicht lesbar: ${b.einzeln.fehler || b.einzeln.status}`);
    assert.equal(b.einzeln.mitText, 0, "Text trotz Titelfreigabe");
    return `${b.einzeln.funde} Einträge`;
  }],
  ["Titelquellen speichern keinen Text", b => {
    const { recht, ausdruecklichGesperrt } = require("../lib/helmut/quellenrechte"), pressesuche = new Set(b.suchen.map(s => s.id)), art = d => recht(d.url).nutzung;
    // Zwei Quellen mit eigener Lizenz verlinken auf eine Adresse ohne Textfreigabe: die Textdatei der Bundesregierung auf GovData und die RKI-Zeitschrift (doi.org).
    const eigeneLizenz = ["bundesregierung-presse-govdata-rss", "fach-rki-johm-14611"], mitUrl = b.dokumente.filter(d => d.url && !eigeneLizenz.includes(d.quelle));
    const titel = mitUrl.filter(d => art(d) === "titel"), ungeprueft = mitUrl.filter(d => art(d) === "nein");
    assert.deepEqual([...titel, ...ungeprueft].filter(d => d.text).map(d => d.url).slice(0, 5), [], "Text ohne Textfreigabe");
    assert.deepEqual(mitUrl.filter(d => ausdruecklichGesperrt(d.url)).map(d => d.url).slice(0, 5), [], "Meldung eines gesperrten Anbieters gespeichert");
    assert.deepEqual(ungeprueft.filter(d => !pressesuche.has(d.quelle)).map(d => d.url).slice(0, 5), [], "Ungeprüfter Anbieter außerhalb der Pressesuche");
    return `${titel.length} Titelmeldungen von ${b.dokumente.length} Meldungen`;
  }],
  ["Dieselben Antworten an sieben Tagen verdoppeln nichts", b => {
    const urls = b.dokumente.filter(d => d.quelle !== "bundestag-abstimmungslisten").map(d => d.url);
    assert.deepEqual(urls.filter((u, i) => urls.indexOf(u) !== i).slice(0, 5), [], "Dokument doppelt gespeichert");
    const verstehen = b.modellarbeit.filter(m => m.art === "verstehen").map(m => m.url);
    assert.deepEqual(verstehen.filter((u, i) => verstehen.indexOf(u) !== i).slice(0, 5), [], "Artikel mehrfach ausgewertet");
    return `${urls.length} Meldungen, ${verstehen.length} Auswertungen`;
  }],
  ["Lage, Briefing und Radar sind jeden Tag lesbar", b => W.tage.map(tag => ids.map(id => {
    const { stand, html } = b.tage[tag].gelesen[id];
    assert.equal(stand.paketStatus?.quittungGebunden, true, `${tag} ${id}: Ausgabe ohne Quittung`);
    for (const [bereich, text] of Object.entries(html)) assert(!/undefined|\[object Object\]|\bNaN\b/.test(text.replace(/<[^>]+>/g, " ")), `${tag} ${id}: ${bereich} enthält technische Platzhalter`);
    return stand.lageBriefing?.paragraphs?.length || 0;
  }).join("/")).join(" · ")]
];

module.exports = { punkte, quellenstand, liesEinzeln };
