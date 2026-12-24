"use strict";
// Regression for distinct legislative subjects sharing official boilerplate.
// Offline only: no database, network, model or private profile data.
const assert = require("node:assert/strict");
const V = require("../lib/helmut/vorgang-identity");
const { resolveVorgang, understandOneCluster } = require("../lib/helmut/understanding");
const DIP = require("../lib/helmut/dip");
const S = require("../lib/helmut/scheduler");
const DESTATIS = require("../lib/helmut/quellen-destatis-rss-stand");
const { toRawDocumentRow } = require("../lib/helmut/dedup");
const doc = (id, title, day, summary = "") => ({ id, title, summary, published_at: `${day}T00:00:00Z` });
const haushalt = doc("haushalt", "Entwurf eines Gesetzes über die Feststellung des Bundeshaushaltsplans für das Haushaltsjahr 2027 (Haushaltsgesetz 2027 - HG 2027) Finanzplan des Bundes 2026 bis 2030", "2026-09-25");
const energie = doc("energie", "Entwurf eines Gesetzes zur Änderung des Energiewirtschaftsgesetzes zur Gewährung eines Zuschusses zu den Übertragungsnetzkosten für die Jahre 2027 bis 2029", "2026-10-02");
const energieWeiter = doc("energie-folge", "Übertragungsnetzkosten: Zuschuss im Energiewirtschaftsgesetz für 2027 bis 2029", "2026-10-05");
const ressort = "Urheber: Bundesregierung. Ressort: Bundesministerium für Wirtschaft und Energie.";
const verkehr = doc("verkehr", "Entwurf eines Gesetzes zur Modernisierung der Eisenbahninfrastruktur 2027", "2026-10-01", ressort);
const bildung = doc("bildung", "Entwurf eines Gesetzes zur Förderung der Erwachsenenbildung 2027", "2026-10-01", ressort);
const protokoll = nr => ({ id: `plenum-${nr}`,
  title: `Protokoll der ${nr}. Sitzung des 21. Deutschen Bundestages (PDF)`,
  url: `https://dserver.bundestag.de/btp/21/21${nr}.pdf` });
const protokoll108 = protokoll(108);
const protokoll114 = protokoll(114);
const arbeit46 = { id: "arbeit-46", source_type: "committee",
  title: "2. Ergänzungsmitteilung der Tagesordnung der 46. Sitzung am 09.12.2026 - Deutscher Bundestag",
  url: "https://www.bundestag.de/resource/blob/1243608/TO-46-Sitzung-Erg2.pdf",
  published_at: "2026-12-08T17:25:00Z" };
const digital39 = { id: "digital-39", source_type: "committee",
  title: "Digitales, Staatsmodernisierung: 39. Sitzung - 3. Ergänzungsmitteilung",
  url: "https://www.bundestag.de/resource/blob/1244072/TO-39-Sitzung-3-Ergaenzungsmitteilung.pdf" };
const wohnen37 = { id: "wohnen-37", source_type: "committee",
  title: "Bauwesen, Bau, Wohnen, Kommunen, Städtebau, Stadtentwicklung: 37. Sitzung am Mittwoch, 9. Dezember 2026, 11:30 Uhr - 2. Ergänzungsmitteilung",
  url: "https://www.bundestag.de/resource/blob/1244094/37-Sitzung-09-12-2026-TO-2-E.pdf" };
function destatis(datei, title, content, day) {
  const item = { sourceId: DESTATIS.SOURCE_ID, sourceName: DESTATIS.NAME, sourceType: "official", linkType: "direct",
    url: `https://www.destatis.de/DE/Presse/Pressemitteilungen/2026/${day.slice(5, 7)}/${datei}.html`,
    title, content, publishedAt: `${day}T07:00:00Z` };
  item.parlamentsdatenHerkunft = DESTATIS.build({ id: DESTATIS.SOURCE_ID, url: DESTATIS.FEED_URL }, item);
  assert.ok(item.parlamentsdatenHerkunft);
  return toRawDocumentRow(item);
}
const handelsauszug = "Der Umsatz der Einzelhandelsunternehmen ist im Oktober gegenüber September 2026 kalender- und saisonbereinigt gestiegen. Im Vergleich zum Vorjahresmonat war der Umsatz niedriger.";
const handel = destatis("PD26_415_45212", "Einzelhandelsumsatz im Oktober 2026 real um 0,5 % höher als im Vormonat", handelsauszug, "2026-11-30");
const exporte = destatis("PD26_427_51", "Exporte im Oktober 2026: -2,1 % zum September 2026",
  "Die deutschen Exporte und Importe sind im Oktober 2026 gegenüber September kalender- und saisonbereinigt gesunken. Im Vergleich zum Vorjahresmonat waren beide höher.", "2026-12-09");
const maut = destatis("PD26_428_421", "Lkw-Maut-Fahrleistungsindex im November 2026: -1,1 % zum Vormonat",
  "Die Fahrleistung der mautpflichtigen Lastkraftwagen ist im November gegenüber Oktober 2026 auf Bundesautobahnen kalender- und saisonbereinigt gesunken.", "2026-12-09");
let passed = 0;
function test(name, fn) { fn(); passed++; console.log("PASS " + name); }
test("Bundeshaushalt und Energienetzgesetz bleiben in beiden Richtungen getrennt", () => {
  assert.equal(V.docsShareEvent(haushalt, energie).gleich, false);
  assert.equal(V.docsShareEvent(energie, haushalt).gleich, false);
});
test("Dokumentformel, Jahr und gleiches Ressort bilden keinen Sachbeleg", () => {
  assert.equal(V.docsShareEvent(verkehr, bildung).gleich, false);
  assert.equal(V.docsShareEvent(bildung, verkehr).gleich, false);
});
test("Ereignisformel und zwei gleiche Jahre ersetzen keinen Titelgegenstand", () => {
  const a = doc("jahre-verkehr", "Debatte zur Eisenbahninfrastruktur 2026 und 2027", "2026-10-01");
  const b = doc("jahre-bildung", "Debatte zur Erwachsenenbildung 2026 und 2027", "2026-10-01");
  assert.equal(V.docsShareEvent(a, b).gleich, false);
  assert.equal(V.docsShareEvent(b, a).gleich, false);
});
test("Validierte DIP-Ressortlabels sind Herkunft und kein gemeinsamer Sachbeleg", () => {
  const make = (id, title) => S.dipDocToRawItem(DIP.normalizeDrucksache({
    id, titel: title, datum: "2026-10-01", drucksachetyp: "Antwort",
    urheber: [{ titel: "Bundesregierung" }],
    ressort: [{ titel: "Bundesministerium für Wirtschaft und Energie", federfuehrend: true }]
  }), { primary: true });
  const a = make(990061, "Zuschuss zu Übertragungsnetzkosten"),
    b = make(990062, "Vertrauensschutz und wirtschaftliche Wirkungen der Gebäudeförderung");
  assert.ok(require("../lib/helmut/dip-quellfelder").lese(a));
  assert.equal(V.docsShareEvent(a, b).overlap.treffer.includes("wirtschaft"), false);
  assert.equal(V.docsShareEvent(a, b).gleich, false);
  assert.equal(V.docsShareEvent(b, a).gleich, false);
  assert.ok(V.docAnchors(a).includes("wirtschaft"));
  const news = { ...a, summary: "Wirtschaft und Energie sind der Gegenstand dieser Nachricht." };
  assert.ok(V.docsShareEvent(news, b).overlap.treffer.includes("wirtschaft"));
  const invalid = structuredClone(a); invalid.dipQuellfelder.hash = "invalid";
  assert.ok(V.docsShareEvent(invalid, b).overlap.treffer.includes("wirtschaft"));
  const followup = make(990063, "Förderung der Übertragungsnetzkosten" );
  assert.equal(V.docsShareEvent(a, followup).gleich, true);
});
test("Echte Folgemeldungen zum spezifischen Gesetz bleiben verbunden", () => {
  assert.equal(V.docsShareEvent(energie, energieWeiter).gleich, true);
  assert.equal(V.docsShareEvent(energieWeiter, energie).gleich, true);
});
test("Spezifische Gesetzesnamen und Genitiv werden weiterhin erkannt", () => {
  const a = doc("polizei-1", "Bundestag billigt Bundespolizeigesetz", "2026-09-25");
  const b = doc("polizei-2", "Bundesrat billigt Änderung des Bundespolizeigesetzes", "2026-09-25");
  assert.equal(V.docsShareEvent(a, b).gleich, true);
  assert.equal(V.docsShareEvent(b, a).gleich, true);
});
test("Originalanker und bestehende Suchwurzeln werden nicht umgeschrieben", () => {
  assert.ok(V.docAnchors(energie).includes("entwurf"));
  assert.ok(V.docAnchors(energie).includes("gesetzes"));
  assert.ok(V.topicRoots({ documents: [energie] }, 20).includes("entwurf"));
});
const permutations = xs => xs.length ? xs.flatMap((x,i) => permutations(xs.filter((_,j) => i !== j)).map(p => [x,...p])) : [[]];
test("Alle 24 Reihenfolgen erhalten drei Sachvorgänge ohne Dokumentverlust", () => {
  for (const rows of permutations([haushalt, energie, energieWeiter, bildung])) {
    const groups = V.clusterRawDocuments(rows).map(c => c.documents.map(d => d.id).sort()).sort((a,b) => a.join().localeCompare(b.join()));
    assert.deepEqual(groups, [["bildung"], ["energie", "energie-folge"], ["haushalt"]]);
  }
});
test("Bestandsvergleich hängt das Energiegesetz nicht an den Haushaltsvorgang", () => {
  assert.equal(V.sameVorgang({ documents: [energie] }, { vorgangId: "haushalt", documents: [haushalt] }).gleich, false);
});
test("Amtliche Plenarprotokolle und Ausschusstagesordnungen trennen belegte Sitzungen", () => {
  for (const [a, b] of [[protokoll108, protokoll114], [arbeit46, digital39], [arbeit46, wohnen37]]) {
    for (const [neu, alt] of [[a, b], [b, a]]) {
      assert.equal(V.docsShareEvent(neu, alt).grund, "bundestags-sitzungskonflikt");
      const { source_type: _fundweg, ...bestandsprojektion } = alt;
      assert.equal(V.sameVorgang({ documents: [neu] }, { documents: [bestandsprojektion] }).grund,
        "bundestags-sitzungskonflikt");
      assert.equal(V.clusterRawDocuments([neu, alt]).length, 2);
    }
  }
});
test("Ein allgemeiner Protokolltitel überbrückt zwei getrennte Sitzungen nicht", () => {
  const uebersicht = { id: "uebersicht", title: "Protokoll der Sitzung des Deutschen Bundestages (PDF)" };
  assert.equal(V.docsShareEvent(protokoll108, uebersicht).gleich, true);
  assert.equal(V.docsShareEvent(protokoll114, uebersicht).gleich, true);
  for (const rows of permutations([protokoll108, protokoll114, uebersicht])) {
    const groups = V.clusterRawDocuments(rows);
    assert.equal(groups.length, 2);
    assert.ok(groups.every(g => g.documents.filter(d => d.id.startsWith("plenum-")).length === 1));
  }
  assert.equal(V.sameVorgang({ documents: [protokoll114] }, { documents: [protokoll108, uebersicht] }).grund,
    "bundestags-sitzungskonflikt");
});
test("Fortschreibung derselben belegten Sitzung und übrige Sachprüfung bleiben erhalten", () => {
  const ergaenzung = { ...digital39, id: "digital-39-erg2",
    title: "Digitales, Staatsmodernisierung: 39. Sitzung - 2. Ergänzungsmitteilung",
    url: "https://www.bundestag.de/resource/blob/1243618/TO-39-Sitzung-2-Ergaenzungsmitteilung.pdf" };
  for (const [neu, alt] of [[{ ...protokoll108, id: "plenum-108-folge" }, protokoll108], [digital39, ergaenzung]]) {
    assert.equal(V.docsShareEvent(neu, alt).gleich, true);
    assert.equal(V.sameVorgang({ documents: [neu] }, { documents: [alt] }).gleich, true);
  }
  const verschieden = { ...ergaenzung, title: "39. Sitzung: Landwirtschaft und Weinbau" };
  assert.equal(V.docsShareEvent(digital39, verschieden).gleich, false);
});
test("Unvollständige, fremde oder widersprüchliche Sitzungsangaben bilden keinen Konfliktbeleg", () => {
  for (const variante of [
    { ...protokoll114, url: "https://dserver.bundestag.de.example.invalid/btp/21/21114.pdf" },
    { ...protokoll114, url: "https://dserver.bundestag.de/btp/21/20114.pdf" },
    { ...protokoll114, url: null },
    { ...protokoll114, title: protokoll108.title },
    { ...protokoll114, title: "Plenarprotokoll" }
  ]) {
    assert.notEqual(V.docsShareEvent(variante, protokoll108).grund, "bundestags-sitzungskonflikt");
  }
  for (const variante of [
    { ...digital39, url: "https://bundestag.de.example.invalid/resource/blob/1244072/TO-39-Sitzung.pdf" },
    { ...digital39, title: digital39.title + " und 40. Sitzung" },
    { ...digital39, title: digital39.title.replace("39.", "38.") }
  ]) {
    assert.notEqual(V.docsShareEvent(variante, arbeit46).grund, "bundestags-sitzungskonflikt");
  }
});
test("Amtliche Destatis-Meldungen erklären verschiedene Berichtsgegenstände trotz ähnlicher Statistikformeln", () => {
  for (const [a, b] of [[handel, exporte], [handel, maut], [exporte, maut]]) {
    for (const [neu, alt] of [[a, b], [b, a]]) {
      assert.equal(V.docsShareEvent(neu, alt).grund, "destatis-serienkonflikt");
      const { raw, source_type: _fundweg, ...bestandsprojektion } = alt;
      const bestehendeQuelle = { ...bestandsprojektion, parlamentsdatenHerkunft: raw.parlamentsdatenHerkunft };
      assert.equal(V.sameVorgang({ documents: [neu] }, { documents: [bestehendeQuelle] }).grund, "destatis-serienkonflikt");
    }
  }
  assert.equal(V.clusterRawDocuments([handel, exporte, maut]).length, 3);
});
test("Ein begleitender Wirtschaftsbericht verbindet verschiedene amtliche Reihen nicht mittelbar", () => {
  const bericht = doc("wirtschaft", "Exporte und Einzelhandelsumsatz im Oktober 2026", "2026-12-02",
    handelsauszug + " Die deutschen Exporte sind gegenüber September kalender- und saisonbereinigt gesunken.");
  assert.equal(V.docsShareEvent(handel, bericht).gleich, true);
  assert.equal(V.docsShareEvent(exporte, bericht).gleich, true);
  for (const rows of permutations([handel, exporte, bericht]))
    assert.equal(V.clusterRawDocuments(rows).length, 2);
  assert.equal(V.sameVorgang({ documents: [exporte] }, { documents: [bericht, handel] }).grund, "destatis-serienkonflikt");
});
test("Revision derselben Statistik und nicht eindeutig belegte Pressepfade behalten die Sachprüfung", () => {
  const revision = destatis("PD26_416_45212", "Einzelhandelsumsatz im Oktober 2026 real um 0,6 % höher als im Vormonat",
    "Der Oktoberwert für den Umsatz im Einzelhandel wurde aufgrund nachgemeldeter Umsätze revidiert. Im Oktober 2026 bleibt der kalender- und saisonbereinigte Umsatz höher.", "2026-11-30");
  assert.equal(V.docsShareEvent(handel, revision).gleich, true);
  assert.equal(V.sameVorgang({ documents: [revision] }, { documents: [handel] }).gleich, true);
  const strom = destatis("PD26_406_51", "Elektrischer Strom im Wert von 4,3 Milliarden Euro im 1. bis 3. Quartal 2026 exportiert",
    "Die Außenhandelsstatistik beziffert den Stromexport im Berichtszeitraum anhand ausgewerteter Warenpositionen. Die Handelswerte wurden anhand neu eingegangener Meldungen aktualisiert.", "2026-11-20");
  const sammelmeldung = destatis("PD26_417_51", exporte.title + " und der Einzelhandelsumsatz im Oktober 2026",
    handelsauszug, "2026-12-01");
  for (const variante of [strom, sammelmeldung, { ...exporte, raw: {} },
    { ...exporte, raw: { parlamentsdatenHerkunft: { ...exporte.raw.parlamentsdatenHerkunft, standHash: "0".repeat(64) } } },
    { ...exporte, url: exporte.url.replace("www.destatis.de", "destatis.de.example.invalid") }]) {
    assert.notEqual(V.docsShareEvent(handel, variante).grund, "destatis-serienkonflikt");
  }
});
const rechtsakt = (celex, title, day) => ({ id: celex, title,
  url: `https://eur-lex.europa.eu/legal-content/DE/TXT/?uri=CELEX:${celex}`, published_at: `${day}T00:00:00Z` });
const lebensmittel = rechtsakt("32026R2715", "Durchführungsverordnung (EU) 2026/2715 der Kommission vom 14. Dezember 2026 zur Genehmigung des Inverkehrbringens einer Nonapeptid-Pentapeptid-Mischung als neuartiges Lebensmittel und zur Änderung der Durchführungsverordnung (EU) 2017/2470", "2026-12-15");
const impfstoff = rechtsakt("32026R2721", "Durchführungsverordnung (EU) 2026/2721 der Kommission vom 14. Dezember 2026 zur Änderung der Durchführungsverordnung (EU) 2021/17 hinsichtlich der Aufnahme einer Änderung an der Stammdokumentation zur Impfstoff-Plattformtechnologie in die Liste der Änderungen, die keine Bewertung erfordern", "2026-12-15");
const abkommen = rechtsakt("22026A02586", "ÜBERSETZUNG Abkommen über eine umfassende Wirtschaftspartnerschaft zwischen der Europäischen Union und der Republik Indonesien", "2026-12-23");
const investition = rechtsakt("32026D2587", "Beschluss (EU) 2026/2587 des Rates vom 18. November 2026 über die Unterzeichnung und vorläufige Anwendung des Investitionsschutzabkommens zwischen der Europäischen Union und der Republik Indonesien", "2026-12-23");
const antwort = (anfrage, datei, gegenstand) => ({ id: datei, title: `auf die Kleine Anfrage - Drucksache ${anfrage} - ${gegenstand} (PDF)`,
  url: `https://dserver.bundestag.de/btd/21/${datei.slice(2, 5)}/${datei}.pdf` });
const uboote = antwort("21/9401", "2109951", "Genehmigung und Einzelfallprüfung der Ausfuhr von U-Booten nach Israel");
const fregatte = antwort("21/9220", "2109818", "Aufklärung Beschaffungsprozess Fregatte F126");
const juristen = antwort("21/9557", "2109970", "Juristen in den Bundesministerien und Beauftragung Externer (Nachfrage zu der Antwort der Bundesregierung auf die Kleine Anfrage auf Bundestagsdrucksache 20/11197)");
test("Verschiedene EU-Rechtsakte und Antworten auf verschiedene Kleine Anfragen bleiben getrennt", () => {
  for (const [liste, grund] of [[[lebensmittel, impfstoff, abkommen, investition], "eurlex-rechtsaktkonflikt"], [[uboote, fregatte, juristen], "kleine-anfrage-konflikt"]]) {
    assert.equal(V.clusterRawDocuments(liste).length, liste.length);
    for (const neu of liste) for (const alt of liste) if (neu !== alt) {
      assert.equal(V.docsShareEvent(neu, alt).grund, grund);
      assert.equal(V.sameVorgang({ documents: [neu] }, { documents: [alt] }).grund, grund);
    }
  }
});
test("Berichtigung, zweite Fassung und unklare Adressen lösen keinen amtlichen Konflikt aus", () => {
  const konflikt = (a, b) => /rechtsaktkonflikt|anfrage-konflikt/.test(V.docsShareEvent(a, b).grund);
  assert.equal(konflikt({ ...lebensmittel, id: "berichtigung", url: lebensmittel.url + "R(01)" }, lebensmittel), false);
  assert.equal(konflikt({ ...uboote, id: "neufassung", url: "https://dserver.bundestag.de/btd/21/099/2109952.pdf" }, uboote), false);
  for (const url of ["https://eur-lex.europa.eu/DE/display-feed.rss?rssId=222", "https://example.org/?uri=CELEX:32026R2721", undefined])
    assert.equal(konflikt({ ...impfstoff, url }, lebensmittel), false);
  // Ein Bericht über den Rechtsakt trägt keine amtliche Nummer und wird weiter nach dem Inhalt beurteilt.
  assert.equal(konflikt({ ...fregatte, title: "Fregatte F126: Regierung antwortet" }, uboote), false);
});

async function main() {
  const existing = { id: "ko-haushalt", vorgang_id: "vg-haushalt", headline: haushalt.title, updated_at: "2026-10-01" };
  const resolution = await resolveVorgang({ documents: [energie] }, {
    findVorgangCandidates: async () => [existing], getExistingStreng: async () => null,
    listVorgangDocuments: async () => [haushalt]
  });
  assert.equal(resolution.resolution, "neu");
  assert.equal(resolution.spuren.length, 1);
  assert.equal(resolution.spuren[0].gleich, false);
  passed++; console.log("PASS Resolver dokumentiert die sachliche Ablehnung des Bestands");
  const gesperrt = () => assert.fail("Historische Fehlzuordnung darf keinen Modell- oder Schreibpfad öffnen");
  for (const [neu, alt, grund] of [[protokoll114, protokoll108, "bundestags-sitzungskonflikt"],
    [exporte, handel, "destatis-serienkonflikt"], [impfstoff, lebensmittel, "eurlex-rechtsaktkonflikt"],
    [uboote, fregatte, "kleine-anfrage-konflikt"]]) {
    const altVorgang = { id: "ko-alt", vorgang_id: "vg-alt", headline: alt.title, understanding_status: "complete" };
    const deps = { findVorgangCandidates: async () => [altVorgang], getExistingStreng: async () => null,
      listVorgangDocuments: async () => [alt] };
    const aufloesung = await resolveVorgang({ documents: [neu] }, deps);
    assert.equal(aufloesung.resolution, "neu");
    assert.equal(aufloesung.spuren[0].grund, grund);
    const historischGemischt = await understandOneCluster({ documents: [neu] }, {
      ...deps, listVorgangDocuments: async () => [alt, neu],
      verstehenVertrag: gesperrt, requestUnderstanding: gesperrt, save: gesperrt
    });
    assert.equal(historischGemischt.status, "skipped-bestandslesefehler");
    assert.equal(historischGemischt.begruendung, grund);
    assert.equal(historischGemischt.bestandStatus, "complete");
  }
  passed++; console.log("PASS Resolver trennt amtliche Gegenstände und lässt historische Bindung gesperrt");
  console.log(`${passed}/${passed} Gruppen erfolgreich; offline, keine Production-Aktion.`);
}
main().catch(e => { console.error(e); process.exitCode = 1; });
