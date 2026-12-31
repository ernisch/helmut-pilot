"use strict";

// Production 31.12.2026: Ein einzelnes langes Wort ("Auswirkungen", "thematisiert") verband
// fachfremde Dokumente. Eine neue Kleine Anfrage zur Rentenreform landete so in einem alten
// Finanzvorgang und fehlte im Briefing. Titel und Kurztexte sind amtliche oder oeffentliche
// Originale; Kennungen sind synthetisch. Kein Netz, kein Modell, keine Datenbank.
const assert = require("node:assert/strict");
const V = require("../lib/helmut/vorgang-identity");
const { resolveVorgang } = require("../lib/helmut/understanding");

let nr = 0, bestanden = 0;
const doc = (title, summary = "", tag = null, url = `https://example.org/${nr}`) => ({
  id: `d${String(++nr).padStart(3, "0")}`, title, summary, url,
  published_at: tag && `2026-${tag}T00:00:00.000Z` });
const hib = (title, summary, tag = null) =>
  doc(title, summary, tag, `https://www.bundestag.de/presse/hib/kurzmeldungen-${1240000 + nr}`);
const gleich = (a, b) => V.docsShareEvent(a, b).gleich && V.docsShareEvent(b, a).gleich;
async function test(name, fn) { await fn(); bestanden += 1; console.log("PASS " + name); }

const klima = hib("Auswirkungen von Klimarisiken auf den Finanzsektor",
  "Finanzen/Antwort Mögliche Auswirkungen von Klimarisiken auf den Finanzsektor sind Thema einer Antwort der Bundesregierung auf eine Kleine Anfrage von Bündnis 90/Die Grünen.");
const co2 = hib("Bundesregierung zu Auswirkungen der CO2-Bepreisung",
  "Umwelt, Klimaschutz, Naturschutz und nukleare Sicherheit/Antwort Die Bundesregierung verweist in einer Antwort auf AfD-Anfrage auf eine Evaluierung der nationalen CO2-Bepreisung mit Bezug auf Wettbewerbsfähigkeit.");
const rente = doc("Umsetzung und Auswirkungen der angekündigten Rentenreform", "Fraktion DIE LINKE", "12-30",
  "https://dserver.bundestag.de/btd/21/100/2110074.pdf");
const thematisiert = [
  hib("AfD thematisiert Rücklage im Bundeshaushalt", "Haushalt/KleineAnfrage Die im Bundeshaushalt 2027 veranschlagte Entnahme."),
  hib("Linke thematisiert den Gebäudetyp E", "Recht und Verbraucherschutz/KleineAnfrage Die Fraktion Die Linke thematisiert den Gebäudetyp E."),
  hib("AfD thematisiert Beziehungen zu BRICS-Staaten", "Auswärtiges/KleineAnfrage Nach gemeinsamen Interessen."),
  hib("Deutsch-britische Beziehungen thematisiert", "Auswärtiges/KleineAnfrage Über die deutsch-britischen Beziehungen."),
  hib("Ehen mit Minderjährigen thematisiert", "Recht und Verbraucherschutz/KleineAnfrage Die AfD-Fraktion erkundigt sich."),
  hib("Probleme der ICE-L-Züge der Deutschen Bahn thematisiert", "Verkehr/KleineAnfrage Den Einsatz neuer Gliederzüge.")
];

async function main() {
  await test("die drei echten Titel mit dem gemeinsamen Wort Auswirkungen bleiben drei Vorgänge", () => {
    for (const [a, b] of [[klima, co2], [klima, rente], [co2, rente]]) assert.equal(gleich(a, b), false, `${a.title} <> ${b.title}`);
    assert.equal(V.docsShareEvent(co2, rente).grund, "verschiedene-titelgegenstaende");
    assert.equal(V.clusterRawDocuments([klima, co2, rente]).length, 3);
  });
  await test("ein Verb verbindet keine Kleinen Anfragen", () => {
    assert.equal(V.clusterRawDocuments(thematisiert).length, thematisiert.length);
  });
  await test("ein Kopfwort mit verschiedener Ergänzung verbindet nicht, auch bei kurzen Wörtern", () => {
    const paare = [
      ["Auswirkungen der Grundsteuer auf Mieter", "Auswirkungen des Zolls auf Stahl"],
      ["Auswirkungen des Zolls auf Stahl", "Umsetzung und Auswirkungen der angekündigten Rentenreform"],
      ["Umsetzung und Auswirkungen der Aktivrente", "Auswirkungen und Umsetzung der Maut"],
      ["Unterstützung für pflegende Angehörige", "Unterstützung der Ukraine mit Luftverteidigung"],
      ["Sicherheitslage in Afghanistan", "Sicherheitslage an deutschen Bahnhöfen"],
      ["Lieferschwierigkeiten bei Munition", "Lieferschwierigkeiten bei Antibiotika"],
      ["Mögliche Interessenkonflikte im Wirtschaftsministerium", "Mögliche Interessenkonflikte bei der Bahn"],
      ["Inbetriebnahme des Kraftwerks Datteln", "Inbetriebnahme neuer Gefängnisse in Hessen"],
      ["Grüne thematisieren Pestizideinsatz", "Grüne thematisieren Rüstungsexporte"],
      ["Deutsch-britische Beziehungen thematisiert", "AfD thematisiert Beziehungen zu BRICS-Staaten"]
    ];
    for (const [x, y] of paare) {
      const a = hib(x), b = hib(y);
      assert.equal(gleich(a, b), false, `${x} <> ${y}`);
      assert.equal(V.docsShareEvent(a, b).gleich, V.docsShareEvent(b, a).gleich);
      assert.equal(V.clusterRawDocuments([a, b]).length, 2);
    }
    // Nennt der Kurztext einer Seite die Ergänzung der anderen, bleibt es ein Vorgang.
    assert.equal(gleich(hib("Lieferschwierigkeiten bei Antibiotika"),
      hib("Lieferschwierigkeiten bei Kinderarzneien", "Gesundheit/Antwort Betroffen sind vor allem Antibiotika.")), true);
  });
  await test("die Ausschussrubrik einer Kurzmeldung ist kein Sachbeleg", () => {
    const paare = [
      [hib("Keine zentralen Daten zu privilegierten Zugängen", "Digitales und Staatsmodernisierung/Antwort Die Regierung verfolgt den Ansatz dezentral."),
        hib("Keine Angaben zu Reaktionszeiten bei Cyberangriffen", "Digitales und Staatsmodernisierung/Antwort Die Bundesregierung verweist auf den Schutz.")],
      [hib("Grüne fragen nach Umsetzung der EU-Düngehilfe", "Landwirtschaft, Ernährung und Heimat/KleineAnfrage Es geht um Düngemittel."),
        hib("AfD fragt nach Umsetzung von Tierschutzvorhaben", "Landwirtschaft, Ernährung und Heimat/KleineAnfrage Es geht um Tiere.")]
    ];
    for (const [a, b] of paare) assert.equal(gleich(a, b), false, `${a.title} <> ${b.title}`);
    // Ausserhalb der Kurzmeldungen bleibt ein Schraegstrich im Text unveraendert Inhalt.
    const fremd = doc("Bericht", "Landwirtschaft/Umwelt im Wandel");
    assert.ok(V.docAnchors(fremd).includes("landwirtschaft"));
  });

  await test("Nutzenbewertungen mit verschiedener Verfahrensnummer sind verschiedene Vorgänge", () => {
    const text = "Das Verfahren zur Nutzenbewertung nach § 35a SGB V wurde begonnen.";
    const gba = (n, titel, zusatz = "") => doc(titel, text, "12-15", `https://www.g-ba.de/bewertungsverfahren/nutzenbewertung/${n}/${zusatz}`);
    const a = gba(1427, "Filgotinib (Neues Anwendungsgebiet: Ankylosierende Spondylitis)");
    const b = gba(1438, "Somapacitan (Neues Anwendungsgebiet: idiopathischer Kleinwuchs; Kinder und Jugendliche)");
    const c = gba(1391, "Trastuzumab deruxtecan (Neues Anwendungsgebiet: Solide Tumore, HER2+, vorbehandelt)");
    assert.equal(V.docsShareEvent(a, b).grund, "g-ba-verfahrenskonflikt");
    assert.equal(V.clusterRawDocuments([a, b, c]).length, 3);
    // Dasselbe Verfahren bleibt mit seinem späteren Stand zusammen.
    const spaeter = { ...a, id: "d-spaeter", summary: "Das Verfahren zur Nutzenbewertung nach § 35a SGB V ist abgeschlossen." };
    assert.equal(gleich(a, spaeter), true);
  });

  await test("echte Fortschreibungen mit nur einem starken Sachwort bleiben zusammen", () => {
    const paare = [
      // benanntes Vorhaben: die übrigen Titelwörter sind Aspekte derselben Sache
      ["Pflegeneuordnungsgesetz gefährdet laut bpa 5.000 Arbeitsplätze in Hessen", "Bundesrat warnt beim Pflegeneuordnungsgesetz vor Schwächung der Alltagsunterstützung"],
      ["Koalitionseinigung: Wer vom Spritpreisdeckel profitiert", "Energieministerium verteidigt Spritpreisdeckel gegen Mineralölkonzerne"],
      ["Gewerkschaften kritisieren Rentenreform", "Arbeitgeberverbände loben Rentenreform"],
      ["Verhandlungen dauern an: Weltklimakonferenz geht in die Verlängerung", "Umweltverbände fordern von der Weltklimakonferenz mehr Klimagerechtigkeit"],
      // gleiche Wortgruppe
      ["Rentenkommission verteidigt abschlagsfreie Rente", "Arbeitsministerium: Abschlagsfreie Rente soll erhalten bleiben"],
      ["Bundesagentur: Zahl der Arbeitslosen sinkt im November", "Wirtschaftsforscher: Zahl der Arbeitslosen sinkt leicht"],
      // schwächere Titelwörter widerlegen das gemeinsame Sachwort nicht
      ["Bewegung nach langem Stillstand: Koalition kommt im Rentenstreit einem Kompromiss näher", "Bundesregierung mit Durchbruch im Rentenstreit"],
      // Dachzeile: das Wort ist selbst das Thema des Titels
      ["Emissionshandel: Industrieverbände warnen vor Belastungen", "Emissionshandel: EU-Kommission legt Reformvorschlag vor"],
      // der Satz macht eine Aussage über das Wort, die Präposition bestimmt es nicht
      ["Heizkostenzuschuss für Rentner geplant", "Heizkostenzuschuss im Winter: Sozialverband drängt zur Eile"],
      // die Ergänzungen teilen selbst ein Wortglied
      ["Koalitionsstreit über die Rentenreform", "Koalitionsstreit über Frührente"],
      // Förderung und Zuschuss sind kein zweiter Gegenstand
      ["Förderung der Übertragungsnetzkosten", "Zuschuss zu Übertragungsnetzkosten"],
      // eine Seite nennt nichts Eigenes
      ["Frauen in Führungspositionen", "Frauenanteil in Führungspositionen des Gesundheitswesens"],
      ["Gepunktete Laternenträgerzikade in Europa", "Keine Funde der Laternenträgerzikade in Deutschland"],
      // Drucksache und Ausschuss sind der Weg, nicht der Gegenstand
      ["zu dem Gesetzentwurf der Bundesregierung - Drucksache 21/8408 - Entwurf eines Gesetzes für Bürokratierückbau", "Agrarausschuss stimmt für \"Bürokratierückbau\"-Gesetz"]
    ];
    for (const [x, y] of paare) {
      const a = doc(x, "", "12-10"), b = doc(y, "", "12-10");
      assert.equal(gleich(a, b), true, `${x} <> ${y}: ${V.docsShareEvent(a, b).grund}`);
      assert.equal(V.clusterRawDocuments([a, b]).length, 1);
    }
  });
  await test("Reaktionen auf dieselbe Sache bleiben zusammen, unabhängig vom Sachwort", () => {
    const woerter = ["Rentenreform", "Industriestrompreis", "Deutschlandticket", "Kindergrundsicherung", "Sondervermögen",
      "Vorratsdatenspeicherung", "Bundeshaushalt", "Pflegeversicherung", "Verbrennerverbot", "Solidaritätszuschlag",
      "Arbeitszeiterfassung", "Grenzkontrollen", "Familiennachzug", "Cannabislegalisierung", "Krankenhausfinanzierung"];
    const muster = [
      w => [`Gewerkschaften kritisieren ${w}`, `Arbeitgeberverbände loben ${w}`],
      w => [`Rechnungshof rügt Zweckentfremdung beim ${w}`, `Finanzministerium verteidigt ${w} gegen Kritik`],
      w => [`Finanzminister meldet Milliardenlücke: ${w} 2027`, `Haushaltsausschuss beschließt ${w} 2027 nach Marathonsitzung`],
      w => [`${w} droht Milliardendefizit`, `Kassen warnen vor Zahlungsunfähigkeit der ${w}`],
      w => [`Sachverständigenrat bemängelt ${w} im Jahresgutachten`, `Ministerpräsidentenkonferenz streitet über ${w}`]
    ];
    for (const w of woerter) for (const m of muster) {
      const [x, y] = m(w);
      assert.equal(gleich(doc(x, "", "12-10"), doc(y, "", "12-10")), true, `${x} <> ${y}`);
    }
  });
  await test("Frage und Antwort bleiben zusammen, wenn der Text den Gegenstand der anderen Seite nennt", () => {
    const frage = hib("AfD fragt nach Details zum Erfüllungsaufwand der Verwaltung",
      "Digitales und Staatsmodernisierung/KleineAnfrage Nach dem Erfüllungsaufwand der Verwaltung durch Regelungsvorhaben des Bundes je Ressort seit Juli 2011 erkundigt sich die AfD-Fraktion in einer Kleinen Anfrage.");
    const antwort = hib("Jährlicher Erfüllungsaufwand durch Regelungsvorhaben",
      "Digitales und Staatsmodernisierung/Antwort Die Bundesregierung erfasst den zusätzlichen jährlichen Erfüllungsaufwand durch Regelungsvorhaben des Bundes seit 2011 mit insgesamt rund 3,1 Milliarden Euro.", "12-04");
    assert.equal(gleich(frage, antwort), true);
  });

  await test("ein bestehender Sammelvorgang zieht nichts mehr an, das neue Dokument bekommt eine eigene Kennung", async () => {
    const alt = { id: "ko-alt", vorgang_id: "vg-auswirkungen-20261218-94ef0d", headline: klima.title,
      updated_at: "2026-12-29T00:00:00Z", understanding_status: "complete" };
    const loese = (neu, bestand) => resolveVorgang({ documents: [neu] }, {
      findVorgangCandidates: async () => [alt], getExistingStreng: async () => null, listVorgangDocuments: async () => bestand });
    const r = await loese(rente, [klima, co2]);
    assert.equal(r.resolution, "neu");
    assert.equal(r.spuren[0].grund, "bestand-mehrere-ereignisse");
    assert.notEqual(r.vorgangId, alt.vorgang_id);
    assert.equal((await loese(rente, [klima])).resolution, "neu");
    const folge = doc("Rentenreform: Antwort auf Kleine Anfrage zu Auswirkungen", "", "12-31");
    assert.equal((await loese(folge, [klima, co2, rente])).resolution, "neu");
    // Kurze Gegenstände schützen genauso; einzeln verträgliche Altquellen helfen nicht.
    const kurz = [hib("Auswirkungen der Grundsteuer auf Mieter"), hib("Auswirkungen des Zolls auf Stahl")];
    assert.equal((await loese(rente, kurz)).resolution, "neu");
    assert.equal((await loese(rente, kurz.slice(0, 1))).resolution, "neu");
    // Schon gebundene Dokumente werden nicht still umgehaengt; das braucht eine Datenkorrektur.
    const gebunden = await loese(rente, [klima, co2, rente]);
    assert.equal(gebunden.resolution, "bestand-lesefehler");
    assert.equal(gebunden.begruendung, "artikel-bestandszuordnung-konflikt");
  });
  console.log(`${bestanden}/${bestanden} Gruppen erfolgreich`);
}
main().catch(e => { console.error(e); process.exitCode = 1; });
