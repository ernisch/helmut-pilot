"use strict";

// Erfundene Bundestagsdrucksachen in realistischer Länge und im Satzbild der DIP-Textfassung: Seitenkopf am Seitenanfang,
// Zeilenumbrüche, Silbentrennung, Tabellen. Kein echter Inhalt, keine echten Personen oder Fraktionen.
const TITEL = "Trinkwasserbrunnen in Städten und Gemeinden";
const THEMEN = ["Förderung", "Wartung", "Hitzeschutz", "Barrierefreiheit", "Wasserqualität", "Kosten", "Zuständigkeit", "Personal", "Planung", "Statistik"];
const fuellsatz = (i, j) => `Die Lage bei ${THEMEN[(i + j) % 10]} und ${THEMEN[(i * 3 + j + 1) % 10]} wird in den Kommunen unterschiedlich beschrieben, weil Zuschnitt und Aufgaben vor Ort voneinander abweichen.`;
const fuell = (i, n) => Array.from({ length: n }, (_, j) => fuellsatz(i, j)).join(" ");

// Bricht nach rund 88 Zeichen um und trennt lange Wörter, wie es der amtliche Satz tut.
function umbrechen(absatz) {
  const zeilen = [];
  let zeile = "";
  for (const wort of absatz.split(" ")) {
    if ((zeile + " " + wort).length <= 88) { zeile = zeile ? zeile + " " + wort : wort; continue; }
    const m = /^(\p{L}{5,})(\p{Ll}{5,}[.,;?]?)$/u.exec(wort);
    if (m && (zeile + " " + m[1]).length < 87) { zeilen.push(`${zeile} ${m[1]}-`); zeile = m[2]; } else { zeilen.push(zeile); zeile = wort; }
  }
  return [...zeilen, zeile];
}
function setze(nummer, absaetze, zeilenJeSeite = 34) {
  const zeilen = absaetze.flatMap(a => Array.isArray(a) ? a : umbrechen(a));
  const seiten = [];
  for (let i = 0; i < zeilen.length; i += zeilenJeSeite) seiten.push(zeilen.slice(i, i + zeilenJeSeite).join("\n"));
  return { seiten: seiten.length, text: seiten.map((s, i) => (i === 0 ? `Deutscher Bundestag Drucksache ${nummer}\n21. Wahlperiode 18.12.2026`
    : i % 2 ? `Drucksache ${nummer} – ${i + 1} – Deutscher Bundestag – 21. Wahlperiode`
      : `Deutscher Bundestag – 21. Wahlperiode – ${i + 1} – Drucksache ${nummer}`) + "\n" + s).join("\n") };
}

const kurzerAntrag = nummer => setze(nummer, [["Antrag"], "der Abgeordneten Max Muster, Erika Beispiel und der Fraktion Beispielpartei", [TITEL], ["Der Bundestag wolle beschließen:"],
  "I. Der Deutsche Bundestag stellt fest: In den Städten fehlen nach Angaben der Kommunen 4 200 öffentliche Trinkwasserbrunnen. " + fuell(1, 20),
  ["II. Der Deutsche Bundestag fordert die Bundesregierung auf,"],
  "1. bis zum 30. Juni 2027 ein Förderprogramm über 120 Millionen Euro vorzulegen;", "2. den Ländern dafür einen Anteil von 75 Prozent zu erstatten und Satz 2 Nummer",
  "3. der bisherigen Richtlinie zu streichen;", "3. jährlich über die Zahl der neu gebauten Brunnen zu berichten.", ["Berlin, den 16. Dezember 2026"], ["Paula Vorsitz, Karl Vorsitz und Fraktion"], ["Begründung"],
  "Im Sommer 2026 mussten 310 Kommunen die Wasserentnahme einschränken. " + fuell(2, 4)]);

const SCHLUESSEL = 41;
function langeAntwort(nummer, { fragen = 60, saetze = 11 } = {}) {
  const teile = [["Antwort"], ["der Bundesregierung"], "auf die Kleine Anfrage der Abgeordneten Max Muster, Erika Beispiel und der Fraktion Beispielpartei", ["– Drucksache 21/8800 –"], [TITEL],
    ["Vorbemerkung der Fragesteller"], "In vielen Städten fehlen nach Ansicht der Fragesteller öffentliche Brunnen. " + fuell(3, 10),
    ["Vorbemerkung der Bundesregierung"], "Die Bundesregierung verweist auf die Zuständigkeit der Länder und Kommunen. " + fuell(4, 10)];
  for (let n = 1; n <= fragen; n++) {
    if (n === 12) {
      teile.push("12. Wie viele Brunnen wurden in Brandenburg gefördert?", "13. Wie viele Brunnen wurden in Berlin gefördert (bitte nach Bezirken aufschlüsseln)?",
        "Die Fragen 12 und 13 werden aufgrund ihres Sachzusammenhangs gemeinsam beantwortet.", "In Brandenburg wurden 86 Brunnen gefördert, in Berlin 142 Brunnen. " + fuell(n, 4));
      n = 13; continue;
    }
    if (n === SCHLUESSEL) {
      teile.push("41. Wie viele der geförderten Trinkwasserbrunnen sind nach Kenntnis der Bundesregierung außer Betrieb, und wenn ja, aus welchen Gründen?",
        "Nach Kenntnis der Bundesregierung waren zum 30. September 2026 insgesamt 1 874 geförderte Brunnen außer Betrieb. Häufigster Grund sind fehlende Mittel für die Wartung. " + fuell(n, 3));
      continue;
    }
    if (n === 20) {
      teile.push("20. Welche Mittel wurden je Land abgerufen?", "Die Mittel je Land zeigt die folgende Übersicht.", ["Tabelle 1: Abgerufene Mittel in Tausend Euro", "Land 2024 2025 2026",
        "Bayern 1 310 1 450 1 620", "Berlin 905 977 1 033", "Hessen 411 502 618"], "Die Angaben beruhen auf Meldungen der Länder. " + fuell(n, 4));
      continue;
    }
    if (n === 33) {
      teile.push("33. Welche Erkenntnisse hat die Bundesregierung", "a) zu Schließungen von Brunnen?", "Hierzu liegen der Bundesregierung keine Erkenntnisse vor.",
        "b) zu den jährlichen Betriebskosten je Brunnen?", "Die Betriebskosten liegen im Mittel bei 2 350 Euro je Brunnen und Jahr. " + fuell(n, 3));
      continue;
    }
    teile.push(`${n}. Welche Schritte plant die Bundesregierung im Bereich ${THEMEN[n % 10]} für öffentliche Brunnen (Stand ${n}), und bis wann sollen sie abgeschlossen sein?`,
      `Im Bereich ${THEMEN[n % 10]} prüft die Bundesregierung derzeit mehrere Maßnahmen. ` + fuell(n, saetze)
      + (n === 30 ? " Dazu gehören:\n1. Beratung\n31. Ausbau der Anlaufstellen" : ""));
  }
  return setze(nummer, teile.flatMap(t => typeof t === "string" && t.includes("\n") ? t.split("\n") : [t]));
}

const gesetzentwurf = nummer => setze(nummer, [["Gesetzentwurf"], ["der Bundesregierung"], ["Entwurf eines Gesetzes über " + TITEL], ["A. Problem und Ziel"], "Öffentliches Trinkwasser ist ungleich verteilt. " + fuell(5, 14),
  ["B. Lösung"], "Der Bund beteiligt sich an Bau und Betrieb. " + fuell(6, 10), ["C. Alternativen"], ["Keine."], ["D. Haushaltsausgaben ohne Erfüllungsaufwand"],
  "Dem Bund entstehen jährlich Ausgaben von 120 Millionen Euro.", ["E. Erfüllungsaufwand"], "Für die Verwaltung entsteht ein Aufwand von 3,4 Millionen Euro.", ["F. Weitere Kosten"], ["Keine."],
  ["Entwurf eines Gesetzes über " + TITEL], ["Der Bundestag hat das folgende Gesetz beschlossen:"], ["Artikel 1"], ["Brunnengesetz"], ["§ 1"], ["Zweck"], "Dieses Gesetz dient der Versorgung mit Trinkwasser nach Artikel 2 der Richtlinie.",
  ["§ 2"], ["Fördersatz"], "Der Bund trägt 60 Prozent der Baukosten, wenn die Gemeinde den Betrieb für mindestens zehn Jahre zusagt.", ["Artikel 2"], ["Inkrafttreten"], "Dieses Gesetz tritt am 1. Januar 2028 in Kraft.",
  ["Begründung"], ["A. Allgemeiner Teil"], fuell(7, 60), ["B. Besonderer Teil"], ["Zu Artikel 1 (Brunnengesetz)"], ["Zu § 2 (Fördersatz)"],
  "Der Fördersatz von 60 Prozent entspricht dem Bedarf finanzschwacher Gemeinden. " + fuell(8, 5), ["Anlage 2"], ["Stellungnahme des Bundesrates"], "Der Bundesrat hält einen Fördersatz von 90 Prozent für erforderlich."]);

const kleineAnfrage = nummer => setze(nummer, [["Kleine Anfrage"], "der Abgeordneten Max Muster und der Fraktion Beispielpartei", [TITEL], "In den Städten fehlen Brunnen. " + fuell(9, 20), ["Wir fragen die Bundesregierung:"],
  "1. Wie viele Brunnen wurden seit 2020 gebaut?", "2. Welche Mittel sind für den Betrieb bis 2029 eingeplant?", ["Berlin, den 16. Dezember 2026"]]);

const kaputt = nummer => `Deutscher Bundestag Drucksache ${nummer}\n21. Wahlperiode 18.12.2026\n` + "Ant\uFFFDort d\uFFFDr B\uFFFDnd\uFFFDsreg\uFFFDerung 1. W\uFFFDe v\uFFFDele? 7 ".repeat(200);

module.exports = { TITEL, kurzerAntrag, langeAntwort, gesetzentwurf, kleineAnfrage, kaputt, SCHLUESSEL };
