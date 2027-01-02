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
// `kopf`: Der PDF-Leser liefert den Seitenkopf ab Seite 2 mal am Anfang, mal am Ende der Seite. Beides kommt amtlich vor.
function setze(nummer, absaetze, { zeilenJeSeite = 34, kopf = "anfang" } = {}) {
  const zeilen = absaetze.flatMap(a => Array.isArray(a) ? a : umbrechen(a));
  const seiten = [];
  for (let i = 0; i < zeilen.length; i += zeilenJeSeite) seiten.push(zeilen.slice(i, i + zeilenJeSeite).join("\n"));
  return { seiten: seiten.length, text: seiten.map((s, i) => {
    const zeile = i === 0 ? `Deutscher Bundestag Drucksache ${nummer}\n21. Wahlperiode 18.12.2026`
      : i % 2 ? `Drucksache ${nummer} – ${i + 1} – Deutscher Bundestag – 21. Wahlperiode` : `Deutscher Bundestag – 21. Wahlperiode – ${i + 1} – Drucksache ${nummer}`;
    return i && kopf === "ende" ? `${s}\n${zeile}` : `${zeile}\n${s}`;
  }).join("\n") };
}

const ANFRAGE_NR = "21/8800";
const VORBEMERKUNG = "In vielen Städten fehlen nach Ansicht der Fragesteller öffentliche Brunnen. ";
/** Eigene Füllsätze der Fragesteller. Stünde derselbe Satz auch im Regierungstext, wäre die Zuordnung zu Recht gesperrt. */
const gefragtFuell = n => Array.from({ length: n }, (_, i) => `Aus Sicht der Fragesteller ist der Zustand in Fallgruppe ${i + 1} seit Jahren unbefriedigend und nicht hinreichend untersucht.`).join(" ");
const fragenkopf = "der Abgeordneten Max Muster, Erika Beispiel und der Fraktion Beispielpartei";
const zeilen = t => typeof t === "string" && t.includes("\n") ? t.split("\n") : [t];
const anfrageZu = (vorbemerkung, fragen) => ({ nummer: ANFRAGE_NR, text: setze(ANFRAGE_NR, [["Kleine Anfrage"], fragenkopf, [TITEL], ["Vorbemerkung der Fragesteller"], vorbemerkung,
  ["Wir fragen die Bundesregierung:"], ...fragen.flatMap(zeilen), ["Berlin, den 10. November 2026"], ["Paula Vorsitz, Karl Vorsitz und Fraktion"]], { zeilenJeSeite: 41 }).text });

// Antwort aus einzelnen Blöcken: `{ f: "1. …?" }` ist Fragetext der Anfrage, `{ r: "…" }` Text der Bundesregierung. Die Anfrage
// enthält dieselben Fragen in der Reihenfolge ihrer Nummern. Mit „\n“ gesetzte Zeilen bleiben stehen.
function antwortAus(nummer, bloecke, { kopf = "ende", vorbemerkung = VORBEMERKUNG + gefragtFuell(3) } = {}) {
  const gruppen = [];
  for (const b of bloecke) if (b.f) { if (/^\d/u.test(b.f)) gruppen.push([]); gruppen.at(-1).push(b.f); }
  const teile = [["Antwort"], ["der Bundesregierung"], "auf die Kleine Anfrage " + fragenkopf, [`– Drucksache ${ANFRAGE_NR} –`], [TITEL], ["V o r b e m e r k u n g d e r F r a g e s t e l l e r"], vorbemerkung,
    ["V o r b e m e r k u n g d e r B u n d e s r e g i e r u n g"], "Die Bundesregierung verweist auf die Zuständigkeit der Länder. " + fuell(4, 2), ...bloecke.flatMap(b => zeilen(b.f || b.r))];
  return { ...setze(nummer, teile, { kopf }), anfrage: anfrageZu(vorbemerkung, gruppen.sort((a, b) => parseInt(a[0], 10) - parseInt(b[0], 10)).flat()) };
}

// Nachgebildet sind nur Aufbau und Nummerierung dreier echter Antworten, an denen die erste Fassung scheiterte. Inhalt erfunden.
const gemeinsam = liste => `Die Fragen ${liste} werden gemeinsam beantwortet.`;
/** „13. Bericht“ steht am Zeilenanfang mitten in Frage 10; die Fragen 5 bis 10 werden gemeinsam beantwortet. */
const berichtImFragetext = (nummer, o) => antwortAus(nummer, [1, 2, 3, 4].flatMap(n => [{ f: `${n}. Welche Erkenntnisse hat die Bundesregierung zum Bauabschnitt ${n} der Brunnen?` }, { r: `Zum Bauabschnitt ${n} sind ${n}00 Brunnen gemeldet. ` + fuell(n, 3) }]).concat(
  [5, 6, 7, 8, 9].map(n => ({ f: `${n}. Wie oft hat der Fachausschuss die Lage ${n} beraten (bitte begründen)?\na) Wenn ja, mit welchem Ergebnis?\nb) Wenn nein, warum nicht?` })),
  { f: "10. Wie ist die Nichtberücksichtigung von Trinkwasserrisiken im\n13. Bericht des Fachausschusses nach Auffassung der Bundesregierung mit den eigenen\nZielen vereinbar?" }, { r: gemeinsam("5 bis 10") }, { r: "Der Fachausschuss berät vertraulich. Es gab 17 Sitzungen. " + fuell(5, 3) },
  [11, 12, 13, 14].flatMap(n => [{ f: `${n}. Welche Mittel stehen für den Bauabschnitt ${n} bereit?` }, { r: `Für den Bauabschnitt ${n} stehen ${n} Millionen Euro bereit.` }])), o);
/** Frage 16 folgt auf Frage 8: „1 bis 8 sowie 16“. Aufzählungen laufen mitten im Fragesatz; in einer Antwort beginnt eine Zeile mit „14.“. */
const vorgezogeneFrage = (nummer, o) => antwortAus(nummer, [1, 2, 3, 4, 5, 6, 7, 8, 16].map(n => ({ f: n === 1 ? "1. Wie haben sich die Fördersätze seit 2020 hinsichtlich\na) der Höhe,\nb) der Dauer und\nc) der Voraussetzungen\nentwickelt, und welche Erwägungen lagen den Änderungen zugrunde?"
  : n === 16 ? "16. Auf welcher Grundlage wird die Förderung fortgeführt, soweit diese Veränderungen bislang nicht in die Bemessung eingeflossen sind?" : `${n}. Auf welchen Daten beruht die Festsetzung ${n} für die Gemeinden?` })).concat(
  { r: "Die Fragen 1 bis 8 sowie 16 werden zusammen beantwortet." }, { r: "Der Fördersatz stieg im Jahr 2024 auf 2 640 Euro je Brunnen. " + fuell(6, 4) },
  [9, 10, 11, 12, 13, 14, 15, 17].flatMap(n => [{ f: `${n}. Welche Unterschiede bestehen beim Betrieb ${n} zwischen Stadt und Land?` },
    { r: n === 15 ? "Ermäßigt wird der Beitrag für Kinder, wenn das Kind das\n14. Lebensjahr noch nicht vollendet hat. Der Betrag liegt bei 924 Euro." : `Beim Betrieb ${n} bestehen ${n} Unterschiede. ` + fuell(n, 2) }])), o);
/** Umgestellte Fragen („7 und 9“, dann 8; „10 und 17“), Teilantworten (4, 4a, 4b; 16 und 16a, 16b), „24. a)“ ohne eigenen Anfang. */
const umgestellteFragen = (nummer, o) => antwortAus(nummer, [1, 2, 3].flatMap(n => [{ f: `${n}. Welche Daten liegen der Bundesregierung zu Brunnen der Gruppe ${n} vor?\na) Falls keine Daten vorliegen, welche Schritte plant sie?\nb) Falls sie keine Schritte plant, warum nicht?` }, { r: gemeinsam(`${n} bis ${n}b`) }, { r: `Zur Gruppe ${n} liegen ${n}1 Meldungen vor.` }]).concat(
  { f: "4. Welche Voraussetzungen fehlen für eine jährliche Erhebung?" }, { r: "Es fehlen Angaben aus 44 Gemeinden. " + fuell(4, 2) }, { f: "a) Inwieweit plant die Bundesregierung, bestehende Erhebungen zu verknüpfen?" }, { r: "Eine Verknüpfung ist derzeit nicht geplant." },
  { f: "b) Welche Forschungsvorhaben (z. B. im Rahmen des § 16 Abs. 2) wurden vergeben?" }, { r: "Vergeben wurden 3 Vorhaben." },
  { f: "5. Welche Schlüsse zieht die Bundesregierung daraus?" }, { r: "Die Bundesregierung prüft 5 Maßnahmen." }, { f: "6. Welche Berechnungen liegen vor?" }, { r: "Es liegen 6 Berechnungen vor." },
  { f: "7. Plant die Bundesregierung eine Abgabe auf Flaschenwasser?\na) Wenn ja, mit welchem Zeitplan?\nb) Wenn nein, warum nicht?" }, { f: "9. Plant die Bundesregierung ein Verbot privater Brunnen?\na) Wenn ja, mit welchem Zeitplan?\nb) Wenn nein, warum nicht?" },
  { r: gemeinsam("7 bis 7b und 9 bis 9b") }, { r: "Den Ergebnissen der laufenden Prüfung kann nicht vorgegriffen werden." }, { f: "8. Plant die Bundesregierung eine Meldepflicht?\na) Wenn ja, mit welchem Zeitplan?\nb) Wenn nein, warum nicht?" },
  { r: gemeinsam("8 bis 8b") }, { r: "Eine Meldepflicht ist für 2028 vorgesehen." }, { f: "10. Unterstützt die Bundesregierung eine höhere Gebühr für Großverbraucher?" }, { f: "17. Welche Mehreinnahmen ergäben sich daraus?" },
  { r: gemeinsam("10 und 17") }, { r: "Die Mehreinnahmen lägen bei 71 Millionen Euro." }, [11, 12, 13, 14, 15].flatMap(n => [{ f: `${n}. Wie hoch sind die Kosten der Anlage ${n}?` }, { r: `Die Anlage ${n} kostet ${n}0 Tausend Euro.` }]),
  { f: "16. Welche Erkenntnisse hat die Bundesregierung über Umgehungen?\na) In wie vielen Fällen wurden Verstöße festgestellt?" }, { r: gemeinsam("16 und 16a") }, { r: "Festgestellt wurden 160 Verstöße." }, { f: "b) Welche Maßnahmen sind auf europäischer Ebene geplant?" }, { r: "Deutschland beteiligt sich am Netzwerk der 27 Staaten." },
  [18, 19, 20, 21, 22, 23].flatMap(n => [{ f: `${n}. Wie hoch ist der Anteil im Bereich ${n}?` }, { r: `Der Anteil im Bereich ${n} liegt bei ${n} Prozent.` }]),
  { f: "24. a) Welche Erkenntnisse liegen zu den Schäden durch Trockenheit vor?" }, { r: "Die Schäden betrugen 240 Millionen Euro." }, { f: "b) Welche Unterschiede bestehen zwischen den Ländern?" }, { r: "Der Norden ist weniger betroffen." }), o);

const kurzerAntrag = nummer => setze(nummer, [["Antrag"], "der Abgeordneten Max Muster, Erika Beispiel und der Fraktion Beispielpartei", [TITEL], ["Der Bundestag wolle beschließen:"],
  "I. Der Deutsche Bundestag stellt fest: In den Städten fehlen nach Angaben der Kommunen 4 200 öffentliche Trinkwasserbrunnen. " + fuell(1, 20),
  ["II. Der Deutsche Bundestag fordert die Bundesregierung auf,"],
  "1. bis zum 30. Juni 2027 ein Förderprogramm über 120 Millionen Euro vorzulegen;", "2. den Ländern dafür einen Anteil von 75 Prozent zu erstatten und Satz 2 Nummer",
  "3. der bisherigen Richtlinie zu streichen;", "3. jährlich über die Zahl der neu gebauten Brunnen zu berichten.", ["Berlin, den 16. Dezember 2026"], ["Paula Vorsitz, Karl Vorsitz und Fraktion"], ["Begründung"],
  "Im Sommer 2026 mussten 310 Kommunen die Wasserentnahme einschränken. " + fuell(2, 4)]);

const SCHLUESSEL = 41;
function langeAntwort(nummer, { fragen = 60, saetze = 11 } = {}) {
  const vorbemerkung = VORBEMERKUNG + gefragtFuell(10);
  const teile = [["Antwort"], ["der Bundesregierung"], "auf die Kleine Anfrage " + fragenkopf, [`– Drucksache ${ANFRAGE_NR} –`], [TITEL],
    ["Vorbemerkung der Fragesteller"], vorbemerkung,
    ["Vorbemerkung der Bundesregierung"], "Die Bundesregierung verweist auf die Zuständigkeit der Länder und Kommunen. " + fuell(4, 10)];
  for (let n = 1; n <= fragen; n++) {
    if (n === 12) {
      teile.push("12. Wie viele Brunnen wurden in Brandenburg gefördert?", "13. Wie viele Brunnen wurden in Berlin gefördert (bitte nach Bezirken aufschlüsseln)?",
        "Die Fragen 12 und 13 werden aufgrund ihres Sachzusammenhangs gemeinsam beantwortet.", "In Brandenburg wurden 86 Brunnen gefördert, in Berlin 142 Brunnen. " + fuell(n, 4));
      n = 13; continue;
    }
    if (n === SCHLUESSEL) {
      teile.push("41. Wie viele der geförderten Trinkwasserbrunnen sind nach Kenntnis der Bundesregierung außer Betrieb, und wenn ja, aus welchen Gründen?",
        "Nach Kenntnis der Bundesregierung waren zum 30. September 2026 insgesamt 1 874 geförderte Brunnen außer Betrieb.", "Häufigster Grund sind fehlende Mittel für die Wartung. " + fuell(n, 3));
      continue;
    }
    if (n === 20) {
      teile.push("20. Welche Mittel wurden je Land abgerufen?", "Die Mittel je Land zeigt die folgende Übersicht.", ["Tabelle 1: Abgerufene Mittel in Tausend Euro", "Land 2024 2025 2026",
        "Bayern 1 310 1 450 1 620", "Berlin 905 977 1 033", "Hessen 411 502 618"], "Die Angaben beruhen auf Meldungen der Länder. " + fuell(n, 4));
      continue;
    }
    if (n === 33) {
      teile.push("33. Welche Erkenntnisse hat die Bundesregierung", "a) zu Schließungen von Brunnen?", "Hierzu liegen der Bundesregierung keine Erkenntnisse vor.",
        "b) zu den jährlichen Betriebskosten je Brunnen?", "Die Betriebskosten liegen im Mittel bei 2 350 Euro je Brunnen und Jahr, wie die Kommunen dem Bund im Herbst gemeldet haben.", fuell(n, 3));
      continue;
    }
    teile.push(`${n}. Welche Schritte plant die Bundesregierung im Bereich ${THEMEN[n % 10]} für öffentliche Brunnen (Stand ${n}), und bis wann sollen sie abgeschlossen sein?`,
      `Im Bereich ${THEMEN[n % 10]} prüft die Bundesregierung derzeit mehrere Maßnahmen. ` + fuell(n, saetze)
      + (n === 30 ? " Dazu gehören:\n1. Beratung\n31. Ausbau der Anlaufstellen" : ""));
  }
  const gefragt = teile.filter(t => typeof t === "string" && /^(?:\d{1,3}\. |[a-z]\) )/u.test(t));
  return { ...setze(nummer, teile.flatMap(zeilen)), anfrage: anfrageZu(vorbemerkung, gefragt) };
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

module.exports = { TITEL, ANFRAGE_NR, antwortAus, berichtImFragetext, vorgezogeneFrage, umgestellteFragen, kurzerAntrag, langeAntwort, gesetzentwurf, kleineAnfrage, kaputt, SCHLUESSEL };
