"use strict";
// Geprüft wird hier den Fachbezug der Lageauswahl, nicht das Nutzungsrecht: Die Beispieladressen sind inzwischen gesperrt.
// Die Anzeigesperre selbst prüft quellenrechte-anzeige-test.js.
require("./fixtures/quellenrechte-offen")();

// Fachliche Sollfälle vor dem Lauf; echter Lagepfad, nur die Speichergrenze
// ersetzt. Kein Netz, kein Modell, keine Profilanlage und keine Schreibrechte.
const A = require("node:assert/strict");
const P = require("../lib/helmut/lage-profilbezug");
const L = require("../lib/helmut/lage");
const M = require("../lib/helmut/matching");
const storage = require("../lib/helmut/storage");
const ai = require("../lib/helmut/ai");
const F = (() => {

// Ausschliesslich lokale Szenarien, keine Bestandsprofile oder echten Artikel.
const profile = {
  id: "lokal-industrie", fullName: "Lokale Fachperson", party: "Testpartei Alpha",
  parliamentType: "Bundestag", politicalLevel: "Bund",
  committees: ["Ausschuss für Arbeit und Soziales"],
  deputyCommittees: ["Ausschuss für Digitales und Staatsmodernisierung"],
  focusTopics: ["Industriearbeitsplätze"], reportingTopics: ["Betriebsratswahlen"],
  constituency: "Testkreis Nord", state: "Niedersachsen"
};
function ko(id, headline, extra = {}) {
  return { id: "ko-" + id, vorgang_id: "vg-" + id, status: "neu",
    understanding_status: "complete", decision_level: "bund", headline,
    was_ist_passiert: headline, best_source_url: "https://example.org/" + id,
    updated_at: "2026-11-07T08:00:00Z", ...extra };
}
const positive = [
  ko("arbeit", "Bundestag berät das Tariftreuegesetz zur Stärkung der Tarifbindung"),
  ko("industrie", "Industriebetrieb kündigt Abbau von Arbeitsplätzen an"),
  ko("indirekt", "Hohe Energiepreise belasten Industriebetriebe und gefährden Arbeitsplätze"),
  ko("digital", "Digitale Verwaltung: Gesetzentwurf zur Staatsmodernisierung vorgestellt"),
  ko("region", "Im Testkreis Nord wird eine Bahnverbindung eingestellt"),
  ko("aufgabe", "Neue Regeln zu Betriebsratswahlen vorgeschlagen")
];
const negative = [
  ko("partei", "Testpartei Alpha wählt eine neue Parteispitze", { parteien: ["Testpartei Alpha"] }),
  ko("allgemein", "Regierung kündigt politisch wichtiges Reformpaket an"),
  ko("wort", "Wissenschaftler veröffentlichen ihre Arbeit über die Entstehung von Galaxien"),
  ko("oel", "Ölpreis erhöht private Heizkosten"),
  ko("kunst", "Museum präsentiert neue Ausstellung zur Barockmalerei"),
  ko("falschergrund", "Sternwarte eröffnet Ausstellung über Jupiter und Saturn", {
    warum_wichtig: "Wichtig für Industriearbeitsplätze und den Ausschuss für Arbeit und Soziales.",
    why_relevant: "Betrifft die Betriebsratswahlen im Testkreis Nord.",
    handlungsempfehlung: "Tarifbindung und Arbeitsplätze vorbereiten." })
];
const profiles = [
  { id: "lokal-pflege", parliamentType: "Bundestag", politicalLevel: "Bund",
    committees: ["Ausschuss für Gesundheit"], focusTopics: ["Pflegeversicherung"] },
  { id: "lokal-wohnen", parliamentType: "Abgeordnetenhaus", politicalLevel: "Land", state: "Berlin",
    committees: ["Ausschuss für Stadtentwicklung, Bauen und Wohnen"], focusTopics: ["Mietrecht"] },
  { id: "lokal-landwirtschaft", parliamentType: "Landtag", politicalLevel: "Land", state: "Brandenburg",
    committees: ["Ausschuss für Landwirtschaft"], focusTopics: ["Landwirtschaft"] }
];
const different = [
  ko("pflege", "Pflegeversicherung: Beratung zur Finanzierung der Pflegeversicherung"),
  ko("wohnen", "Neue Regeln zum Mietrecht bei der Wohnungsvermietung vorgestellt", { decision_level: "land" }),
  ko("landwirtschaft", "Landwirtschaft: Agrarbetriebe beraten die Förderung der Landwirtschaft", { decision_level: "land" })
];
return { profile, ko, positive, negative, profiles, different };
})();
const metadata = require("./fixtures/lage-quellenmetadaten");
const wind = require("./fixtures/lage-windenergie-original-20261107.json");
const original = JSON.stringify(F);
let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log("PASS " + name); }
const id = k => k.id;

const names = ["v3StoreReady", "listKnowledgeObjects", "listKnowledgeObjectsByIds", "listMatchingResults",
  "listAktuelleLageQuellen", "getSourcesForVorgang", "getRenderedBriefingV3", "acquirePipelineLock",
  "releasePipelineLock", "canSpendLlmForTenant", "saveRenderedBriefingV3", "insertRenderedBriefingV3"];
const saved = Object.fromEntries(names.map(n => [n, storage[n]]));
const originalAi = ai.generateLageBriefing;
let forbidden = 0;
const deny = () => { forbidden++; throw new Error("Modell oder Schreiben unzulaessig"); };
const fresh = new Date(Date.now() - 3600000).toISOString();
function doc(ko, suffix = "", title = ko.headline) {
  return { id: "d-" + ko.id + suffix, title,
    summary: title + ". Der benannte Vorschlag wird beraten.",
    url: ko.best_source_url + suffix, published_at: fresh, source_name: "Lokale Testquelle" };
}
function setup(profile, pool, { matches = null, docs = null } = {}) {
  forbidden = 0;
  const sourceMap = docs || Object.fromEntries(pool.map(k => [k.vorgang_id, [doc(k)]]));
  storage.v3StoreReady = () => true;
  storage.listKnowledgeObjects = async () => pool;
  storage.listKnowledgeObjectsByIds = async ids => pool.filter(k => ids.includes(k.id));
  storage.listMatchingResults = async args => {
    A.equal(args.userId, profile.id, "Lesung bleibt an angefragtes Profil gebunden");
    return matches || pool.slice(0, 12).map(k => ({ knowledge_object_id: k.id }));
  };
  storage.getSourcesForVorgang = async vg => sourceMap[vg] || [];
  storage.listAktuelleLageQuellen = metadata(pool, vg => sourceMap[vg] || []);
  storage.getRenderedBriefingV3 = async userId => { A.equal(userId, profile.id); return null; };
  for (const name of names.slice(7)) storage[name] = deny;
  ai.generateLageBriefing = deny;
  return sourceMap;
}

(async () => {
  try {
    await test("Arbeitsbedingungen sind quellen- und absatzgebunden, Lieferketten allein kein Sozialbezug", () => {
      const profile = { id: "lokal-arbeitsbedingungen", committees: ["Ausschuss für Arbeit und Soziales"] };
      const text = "Das BMAS kündigt an, dass unter seiner Begleitung Lebensmittelhändler und Unternehmen der Ernährungsindustrie ab 2027 Maßnahmen für faire Arbeitsbedingungen in ihren Lieferketten umsetzen werden, berichtet das BMAS.";
      const ko = F.ko("arbeitsbedingungen", text), source = { ...doc(ko, "", "Gemeinsam faire Lieferketten gestalten"), summary: text };
      const before = JSON.stringify({ profile, ko, source });
      const rows = P.mitQuellenbezug([ko], profile, { [ko.vorgang_id]: [source] });
      A.equal(rows.length, 1); A.equal(rows[0].relevanz_erklaerung.belege[0].art, "haupt");
      const absatz = P.bewerte({ was_ist_passiert: text }, profile);
      A.equal(absatz.passt, true); A.equal(absatz.belege[0].art, "haupt");
      A.equal(absatz.belege[0].anknuepfung, "arbeitsbedingungen");
      A(!rows[0].relevanz_erklaerung.satz.includes(text), "Kein neues Originalauszugszitat");
      const fremd = F.ko("lieferkette", "Lebensmittelhändler gestalten Lieferketten der Ernährungsindustrie neu");
      A.equal(P.bewerte(fremd, profile).passt, false);
      A.equal(P.bewerte(ko, { id: "lokal-anderes-mandat", committees: ["Finanzausschuss"] }).passt, false);
      A.equal(P.mitQuellenbezug([ko], profile, { [ko.vorgang_id]: [doc(fremd)] }).length, 0);
      A.equal(JSON.stringify({ profile, ko, source }), before);
    });
    await test("Originale Windenergieanhoerung behaelt den quellenbelegten Stellvertretungsbezug", async () => {
      const profile = { ...wind.profile, id: "lokal-original-wind", parliamentType: "Bundestag" };
      const ko = wind.knowledgeObject;
      A.equal(P.bewerte(ko, profile).passt, true);
      const linked = { [ko.vorgang_id]: wind.sources };
      const confirmed = P.mitQuellenbezug([ko], profile, linked);
      A.equal(confirmed.length, 1);
      A.deepEqual(confirmed[0].relevanz_erklaerung.belege.map(b => b.art), ["stellvertretung"]);
      // Nur die fehlende Quellenzeit wird fuer die isolierte Aktualitaetspruefung
      // lokal gesetzt. Sachverhalt, Originalauszug und Quellenkante bleiben original.
      const docs = { [ko.vorgang_id]: wind.sources.map(d => ({ ...d, published_at: fresh })) };
      setup(profile, [ko], { docs });
      const out = await L.buildLageBriefing(profile, { cacheOnly: true });
      A.deepEqual(out.vorgaenge.map(k => k.vorgangId), [ko.vorgang_id]);
      A.equal(forbidden, 0);
    });
    await test("Direkter Ausschussbezug traegt weitere Energiethemen und andere gespeicherte Ausschuesse", async () => {
      const name = wind.expected.profilGrundWert;
      const profile = { id: "lokal-energie", deputyCommittees: [name], parliamentType: "Bundestag" };
      const pool = ["Windenergie auf See", "Photovoltaik auf Daechern", "Batteriespeicher"]
        .map((thema, i) => F.ko("energie-ausschuss-" + i, "Anhörung im Ausschuss für Wirtschaft und Energie zu " + thema));
      // Keine dieser Sachhandlungen braucht eine Erweiterung der Fachwortliste.
      for (const ko of pool) {
        const deputy = P.bewerte(ko, profile), primary = P.bewerte(ko, { committees: [name] });
        A.equal(deputy.gewicht, 50); A.equal(primary.gewicht, 80);
      }
      setup(profile, pool);
      A.deepEqual(new Set((await L.buildLageBriefing(profile, { cacheOnly: true })).vorgaenge.map(c => c.vorgangId)),
        new Set(pool.map(k => k.vorgang_id)));
      for (const [committee, text] of [
        ["Wirtschaft und Energie", "Anhörung des Ausschusses für Wirtschaft und Energie zu Windkraft"],
        ["Finanzausschuss", "Der Finanzausschuss berät den Jahresbericht"],
        ["Ausschuss für Gesundheit", "Der Ausschuss für Gesundheit berät den Jahresbericht"],
        ["Ausschuss für Meeresfragen", "Der Ausschuss für Meeresfragen berät den Jahresbericht"]
      ]) A.equal(P.bewerte(F.ko("ausschuss-allgemein", text), { committees: [committee] }).passt, true, committee);
      A.equal(forbidden, 0);
    });
    await test("Ausschussnachweis bleibt sachlich und quellengebunden; gemeinsame Woerter genuegen nicht", async () => {
      const profile = { id: "lokal-energie-negativ", ...wind.profile, parliamentType: "Bundestag" };
      for (const text of ["Ein Verein diskutiert über Wirtschaft und Energie", "Im Ausschuss für Kultur geht es um Windenergie",
        "Ausschuss für Wirtschaft und Energiekunde berät den Jahresbericht", "Beim Sportfest weht Wind auf der Tribüne"]) {
        A.equal(P.bewerte(F.ko("ohne-ausschuss", text), profile).passt, false, text);
      }
      for (const committee of ["Haushalt", "Haushaltsausschuss", "Ausschuss für Haushalt"]) {
        A.equal(P.bewerte(F.ko("privathaushalt", "Private Haushalte kaufen neue Möbel"), { committees: [committee] }).passt, false);
      }
      const ko = wind.knowledgeObject;
      const wrong = { [ko.vorgang_id]: [doc(ko, "", "Ein Verein diskutiert über Wirtschaft und Energie")] };
      A.deepEqual(P.mitQuellenbezug([ko], profile, wrong), []);
      setup(profile, [ko], { docs: wrong });
      A.deepEqual((await L.buildLageBriefing(profile, { cacheOnly: true })).vorgaenge, []);
      const proseOnly = F.ko("ausschuss-nur-prosa", "Anhörung zur Windenergie auf See", {
        warum_wichtig: ko.was_ist_passiert, why_relevant: ko.was_ist_passiert, policy_field: ["Wirtschaft"] });
      A.equal(P.bewerte(proseOnly, profile).passt, false);
      A.equal(P.bewerte(ko, { committees: ["Verteidigungsausschuss"] }).passt, false,
        "Historischer Verteidigungsteil wird nicht unter dem korrigierten Windenergieauszug wiederbelebt");
      A.equal(forbidden, 0);
    });
    await test("Hauptfach, konkrete Aufgabe, Stellvertretung, Region und indirekte Industriewirkung bleiben erhalten", () => {
      for (const ko of F.positive) {
        const result = P.bewerte(ko, F.profile);
        A.equal(result.passt, true, ko.headline);
        A(result.gewicht > 0 && result.belege.length > 0, ko.id);
        A(result.erklaerung.satz.trim().length > 0, "Aufnahme hat nachvollziehbaren Grund");
      }
    });
    await test("Partei, allgemeine Wichtigkeit, zufaellige Woerter und alte Relevanzprosa tragen keine Aufnahme", () => {
      for (const ko of F.negative) A.equal(P.bewerte(ko, F.profile).passt, false, ko.headline);
      A.equal(P.bewerte(F.positive[0], {}).passt, false);
    });
    await test("Hauptzustaendigkeit zaehlt mehr als dieselbe Stellvertretung und bleibt getrennt erklaert", () => {
      const ko = F.positive.find(k => k.id === "ko-digital");
      const primary = { committees: F.profile.deputyCommittees };
      const deputy = { deputyCommittees: F.profile.deputyCommittees };
      const a = P.bewerte(ko, primary), b = P.bewerte(ko, deputy);
      A(a.passt && b.passt); A(a.gewicht > b.gewicht);
      A.notDeepEqual(a.belege, b.belege, "Stellvertretung ist keine ordentliche Mitgliedschaft");
    });
    await test("Der Landesname oder „Mitte“ allein belegt keinen Wahlkreis", () => {
      const arten = (headline, constituency, state = "Berlin") => P.bewerte({ headline }, { constituency, state }).belege.map(b => b.art);
      for (const [text, wahlkreis, land] of [
        ["Kontrollen auf Baustellen in Berlin", "Berlin-Reinickendorf"],
        ["Zahlen für Berlin und Brandenburg", "Berlin-Charlottenburg-Wilmersdorf"],
        ["Neue Zahlen aus Hamburg", "Hamburg-Altona", "Hamburg"]
      ]) A.deepEqual(arten(text, wahlkreis, land), ["region"], text);
      A.equal(P.bewerte({ headline: "Kontrollen auf Baustellen in Berlin" }, { constituency: "Berlin-Reinickendorf", state: "Berlin" })
        .erklaerung.satz, "Der Vorgang betrifft Ihr Bundesland „Berlin“.");
      for (const wahlkreis of ["Berlin-Mitte", "Mitte 1", "Mitte 7"]) {
        for (const text of ["Die Förderung endet Mitte Januar", "Die Förderung endet Mitte 7. Januar", "Die Stadt baut in ihrer Mitte"]) A.deepEqual(arten(text, wahlkreis), [], `${wahlkreis}: ${text}`);
        for (const text of ["Die Messe beginnt in Berlin Mitte Januar", "Frist für Berlin Mitte des Jahres", "Treffen in Berlin Mitte 2027"]) A.deepEqual(arten(text, wahlkreis), ["region"], `${wahlkreis}: ${text}`);
        for (const text of ["Neue Wohnungen in Berlin-Mitte", "Neue Wohnungen in Berlin Mitte", "Der Bezirk Mitte baut Schulen", "Das Bezirksamt Mitte schließt zwei Ämter",
          "Streit im Bezirk Berlin-Mitte", "Die Pläne des Bezirksamts Mitte"]) A.equal(arten(text, wahlkreis)[0], "wahlkreis", `${wahlkreis}: ${text}`);
      }
      for (const text of ["Neue Wohnungen in Berlin-Mitte", "Der Bezirk Mitte baut Schulen"]) {
        A(!arten(text, "Berlin-Reinickendorf").includes("wahlkreis"), text);
        A(!arten(text, "Hamburg-Mitte", "Hamburg").includes("wahlkreis"), text);
      }
      A.equal(arten("Anfrage aus dem Wahlkreis Mitte 7.", "Mitte 7")[0], "wahlkreis");
      for (const [text, wahlkreis, land] of [
        ["Wartezeiten in Reinickendorf", "Berlin-Reinickendorf"],
        ["Wartezeiten in Berlin-Mitte und Neukölln", "Berlin-Mitte"],
        ["Wohnungen in Wilmersdorf", "Berlin-Charlottenburg-Wilmersdorf"],
        ["Brücke in Brandenburg an der Havel gesperrt", "Brandenburg an der Havel – Potsdam-Mittelmark I", "Brandenburg"],
        ["Werk in Lüneburg", "Lüchow-Dannenberg – Lüneburg", "Niedersachsen"]
      ]) A.equal(arten(text, wahlkreis, land)[0], "wahlkreis", text);
    });
    await test("Konkrete Aufgabe ist staerker als allgemeines Fachthema, enger Wahlkreis staerker als Bundesland", () => {
      const topic = F.positive.find(k => k.id === "ko-aufgabe");
      A(P.bewerte(topic, { reportingTopics: ["Betriebsratswahlen"] }).gewicht
        > P.bewerte(topic, { focusTopics: ["Betriebsratswahlen"] }).gewicht);
      const regional = F.ko("regional", "Eine Bahnverbindung in Niedersachsen entfällt");
      A(P.bewerte(F.positive.find(k => k.id === "ko-region"), { constituency: "Testkreis Nord" }).gewicht
        > P.bewerte(regional, { state: "Niedersachsen" }).gewicht);
    });
    await test("Vorlagen aus dem Kern des eigenen Ausschusses haben einen Fachbezug, fremde nicht", () => {
      const faelle = {
        "Arbeit und Soziales": ["Wartezeiten in den Jobcentern", "Mehr Personal für Jobcenter", "Gesetz zur Stärkung der Betriebsrenten", "Erwerbsminderung und Zurechnungszeit",
          "Alterssicherung der Selbstständigen", "Modernisierung der gesetzlichen Unfallversicherung", "Änderung des Betriebsverfassungsgesetzes",
          "Ausgleichsabgabe für schwerbehinderte Menschen", "Änderung des Behindertengleichstellungsgesetzes"],
        "Digitales und Staatsmodernisierung": ["Bericht zum Stand der Registermodernisierung", "Rechenzentren in kommunaler Hand", "Mobilfunkausbau auf dem Land",
          "Änderung des Telekommunikationsgesetzes", "Änderung des Onlinezugangsgesetzes", "Viertes Bürokratieentlastungsgesetz", "Bürokratieabbau im Handwerk", "Bürokratieabbau in der Verwaltung",
          "Einsatz von Künstlicher Intelligenz in Behörden", "Marktüberwachung von Systemen der Künstlichen Intelligenz"],
        "Finanzausschuss": ["Entwurf eines Jahressteuergesetzes 2027", "Anhebung des Grundfreibetrags", "Bekämpfung der Geldwäsche", "Personal der Zollverwaltung"]
      };
      for (const [ausschuss, titel] of Object.entries(faelle)) for (const headline of titel) {
        A.equal(P.bewerte({ headline }, { committees: [ausschuss] }).belege[0]?.art, "haupt", headline);
        for (const fremd of Object.keys(faelle)) if (fremd !== ausschuss)
          A.equal(P.bewerte({ headline }, { committees: [fremd] }).passt, false, `${fremd}: ${headline}`);
      }
      for (const [ausschuss, headline] of [["Arbeit und Soziales", "Behinderung der Justiz bei Ermittlungen"],
        ["Finanzausschuss", "Neue Zölle auf Stahl aus Drittstaaten"], ["Digitales und Staatsmodernisierung", "Handelsregister in Kiel geschlossen"],
        // Polizei-, Gerichts- und Firmenmeldungen nennen dieselben Wörter ohne politischen Gegenstand.
        ["Finanzausschuss", "Zollfahndung findet Kokain im Hafen"], ["Finanzausschuss", "Geldwäsche-Prozess gegen Juwelier"],
        ["Arbeit und Soziales", "Schwerbehinderter Mann in Köln vermisst"], ["Digitales und Staatsmodernisierung", "Deutsche Telekommunikation AG legt Quartalszahlen vor"],
        ["Digitales und Staatsmodernisierung", "Brand in Rechenzentrum in Frankfurt"], ["Digitales und Staatsmodernisierung", "Mobilfunkvertrag am Telefon untergeschoben"],
        ["Arbeit und Soziales", "Brand im Jobcenter"], ["Arbeit und Soziales", "Unfallversicherung für Hunde"], ["Finanzausschuss", "Zolldienststelle findet Kokain"],
        ["Digitales und Staatsmodernisierung", "Telekommunikationsmarkt: Aktie steigt"], ["Digitales und Staatsmodernisierung", "Bürokratieabbau in Argentinien"]])
        A.equal(P.bewerte({ headline }, { committees: [ausschuss] }).passt, false, headline);
    });
    await test("Fünf weitere Ausschüsse erkennen ihre Kernvorlagen, jedes neue Wort hat ein Gegenbeispiel", () => {
      const faelle = {
        "Gesundheit": [["Apothekenreform beschlossen", "Einbruch in Apotheke"], ["Entwurf eines Arzneimittelgesetzes", "Arzneimittel im Park gefunden"],
          ["Lieferengpässe und Arzneimittelversorgung", "Arzneimittelpreise steigen: Aktie gewinnt"], ["Modernes Arzneimittelrecht", "Arzneimittelrechtliche Zulassung entzogen"]],
        "Familie, Senioren, Frauen und Jugend": [["Reform des Elterngelds", "Elterngeldbetrug: Haftstrafe für Paar"], ["Mehr Partnermonate bei der Elternzeit", "Elternabend fällt aus"],
          ["Ausbau des Unterhaltsvorschusses", "Unterhaltung am Abend"], ["Anpassung des Mutterschutzes", "Mutter schützt Kind vor Hund"],
          ["Bericht zur Gleichstellungspolitik", "Uhren richtig stellen"], ["Anspruch auf Ganztagsbetreuung", "Freibad ganztags geöffnet"]],
        "Inneres": [["Novelle des Bundespolizeigesetzes", "Bundespolizei nimmt Taschendieb fest"], ["Änderung des Aufenthaltsgesetzes", "Verstoß gegen das Aufenthaltsgesetz: Fahrer festgenommen"],
          ["Reform des Staatsangehörigkeitsrechts", "Staatsangehörigkeit des Täters unklar"], ["Verschärfung des Waffenrechts", "Mann verstößt gegen Waffengesetz"],
          ["Mittel für den Bevölkerungsschutz", "Bevölkerung wächst"]],
        "Wohnen, Stadtentwicklung, Bauwesen und Kommunen": [["Novelle des Baugesetzbuchs", "Gesetzbuch als Geschenk"], ["Vereinfachtes Baurecht", "Baurechtliche Nutzungsuntersagung für Imbiss"],
          ["Beschleunigung der Bauleitplanung", "Baustelle auf der Autobahn"], ["Neue Musterbestimmungen zur Bauordnung", "Baum stürzt auf Auto"],
          ["Erhöhung des Wohngelds", "Wohngeldbetrug vor Gericht"], ["Bericht zur Stadtentwicklung", "Stadtfest am Wochenende"]],
        "Wirtschaft und Energie": [["Reform des Vergaberechts", "Vergabe der Startplätze beim Marathon"], ["Änderung des Außenwirtschaftsgesetzes", "Gastwirtschaft schließt"],
          ["Novelle des Kartellrechts", "Drogenkartell zerschlagen"], ["Änderungen im Wettbewerbsrecht", "Wettbewerb um den schönsten Garten"],
          ["Änderung der Handwerksordnung", "Handwerker stürzt vom Dach"]]
      };
      for (const [ausschuss, paare] of Object.entries(faelle)) for (const [treffer, gegen] of paare) {
        A.equal(P.bewerte({ headline: treffer }, { committees: [ausschuss] }).belege[0]?.art, "haupt", treffer);
        A.equal(P.bewerte({ headline: gegen }, { committees: [ausschuss] }).passt, false, gegen);
        for (const fremd of Object.keys(faelle)) if (fremd !== ausschuss)
          A.equal(P.bewerte({ headline: treffer }, { committees: [fremd] }).passt, false, `${fremd}: ${treffer}`);
      }
    });
    await test("Haushalt, Finanzen, Digitales, Umwelt, Inneres, Wirtschaft und Gesundheit finden Kernvorlagen, jedes neue Wort hat ein Gegenbeispiel", () => {
      const faelle = {
        "Haushaltsausschuss": [["Eckwerte zum Bundesetat beschlossen", "Etat des Karnevalsvereins geprüft"], ["Streit über die Neuverschuldung", "Schuldner wartet auf Urteil"],
          ["Öffentliche Schulden im dritten Quartal höher", "Private Schulden: Beratung ausgebucht"], ["Empfehlungen des Bundesrechnungshofes umsetzen", "Gerichtshof verhandelt über Nachbarstreit"],
          ["Sondervermögen Infrastruktur ausweisen", "Vermögen vererbt: Streit unter Geschwistern"], ["Kritik an der Haushaltslücke", "Haushaltsgeräte im Test"], ["Streit im Haushaltsplan", "Haushaltsplanung für Familien"]],
        "Finanzausschuss": [["Mehrwertsteuer auf Schulessen senken", "Mehrweg im Restaurant"], ["Cum-Cum-Geschäfte aufklären", "Abschluss cum laude gefeiert"],
          ["Erstattung der Kapitalertragsteuer prüfen", "Ertrag der Apfelernte sinkt"], ["Vereinfachung der Steuerverwaltung", "Steuerrad gestohlen"]],
        "Digitales und Staatsmodernisierung": [["Offene Software in Behörden bevorzugen", "Offene Türen im Museum"], ["Europäische Brieftasche für Ausweise", "Brieftasche im Zug gefunden"],
          ["Deutschland-App startet im Testbetrieb", "Dating-App im Vergleich"], ["Strategie zur Cybersicherheit", "Cybersicherheitsfirma zieht um"], ["Open Source in der Verwaltung", "Linux Mint: Open Source für alte Rechner"]],
        "Umwelt": [["Klimaziele verfehlt", "Klimaanlage im Zug defekt"], ["Kohleausstieg vorziehen", "Holzkohle zum Grillen"], ["Strategie zur Biodiversität", "Bio-Markt eröffnet"]],
        "Inneres": [["Einbürgerungen schneller abschließen", "Bürgerfest lockt Tausende"], ["Abschiebungen neu regeln", "Schiebetür klemmt"], ["Ende der Grenzkontrollen gefordert", "Grenzstein versetzt"]],
        "Wirtschaft und Energie": [["Gaskraftwerke zügig ausschreiben", "Gasgrill explodiert"], ["Importpreise gestiegen", "Parkplatzpreise am Zoo"], ["Ausbau der erneuerbaren Energien stockt", "Neue Energie nach dem Urlaub"],
          ["Bruttoinlandsprodukt schrumpft", "Inlandsreisen beliebt"], ["Strukturwandel in der Lausitz", "Wandel der Mode"]],
        "Gesundheit": [["Hausärztliche Versorgung auf dem Land", "Hausarzt wegen Betrugs verurteilt"], ["Reform der Notfallversorgung", "Notfall im Zoo"], ["Mehr Geld für Hebammen", "Hebebühne stürzt um"]]
      };
      for (const [ausschuss, paare] of Object.entries(faelle)) for (const [treffer, gegen] of paare) {
        A.equal(P.bewerte({ headline: treffer }, { committees: [ausschuss] }).belege[0]?.art, "haupt", treffer);
        A.equal(P.bewerte({ headline: gegen }, { committees: [ausschuss] }).passt, false, gegen);
        for (const fremd of Object.keys(faelle)) if (fremd !== ausschuss)
          A.equal(P.bewerte({ headline: treffer }, { committees: [fremd] }).passt, false, `${fremd}: ${treffer}`);
      }
      A.equal(P.bewerte({ headline: "Abschiebungen in den USA" }, { committees: ["Inneres"] }).passt, false);
      for (const fremd of ["Staatsverschuldung der USA steigt", "Japans Staatsverschuldung steigt"])
        A.equal(P.bewerte({ headline: fremd }, { committees: ["Haushaltsausschuss"] }).passt, false, fremd);
      for (const eigen of ["Neuverschuldung: Deutsche Pläne beunruhigen Frankreichs Regierung", "Haushaltsplanung des Bundes stockt"])
        A.equal(P.bewerte({ headline: eigen }, { committees: ["Haushaltsausschuss"] }).passt, true, eigen);
      A.equal(P.bewerte({ headline: "Neuer Justizkrimi im Ersten" }, { committees: ["Recht und Verbraucherschutz"], focusTopics: ["Justiz"] }).passt, false);
    });
    await test("Jeder wählbare Schwerpunkt findet eine typische Überschrift, das bloße Wort „Wirtschaft“ trägt keinen", () => {
      const faelle = { Klima: ["Neues Klimaschutzgesetz beschlossen", "Klimaanlage im Zug defekt"], Energie: ["Energieversorgung wird umgebaut", "Energieriegel zurückgerufen"],
        Digitalisierung: ["Digitale Verwaltung kommt", "Uhr geht falsch"], Migration: ["Asylverfahren beschleunigen", "Migräne behandeln"], Justiz: ["Strafrecht reformiert", "Strafraum im Nebel"],
        Arbeit: ["Mindestlohn steigt", "Bauarbeiten am Bahnhof"], Steuern: ["Steuerreform kommt", "Steuermann verletzt"], Arbeitsmarkt: ["Arbeitslosigkeit steigt", "Wochenmarkt öffnet"],
        Wirtschaft: ["Konjunktur erholt sich", "Treibhausgase aus Wirtschaft und Verkehr sinken"] };
      for (const [schwerpunkt, [treffer, gegen]] of Object.entries(faelle)) {
        A.equal(P.bewerte({ headline: treffer }, { focusTopics: [schwerpunkt] }).belege[0]?.art, "thema", treffer);
        A.equal(P.bewerte({ headline: gegen }, { focusTopics: [schwerpunkt] }).passt, false, gegen);
      }
      A.equal(P.bewerte({ headline: "Abschiebungen in den USA" }, { focusTopics: ["Migration"] }).passt, false);
    });
    await test("Berlin als Regierungssitz ist kein Bezug zum Land Berlin", () => {
      const berlin = { state: "Berlin", constituency: "Berlin-Pankow" }, B = "https://dserver.bundestag.de/btd/21/081/2108123.pdf";
      const arten = (headline, was_ist_passiert = "", best_source_url = "") => P.bewerte({ headline, was_ist_passiert, best_source_url }, berlin).belege.map(b => b.art);
      for (const [titel, text] of [["Bundeskanzler empfängt Ministerpräsidenten in Berlin"], ["Ausstellung in Berlin eröffnet", "Der Kulturstaatsminister hat in Berlin eine Ausstellung eröffnet."],
        ["Bundeskanzler gratuliert dem Premierminister", "Er freue sich, ihn bald in Berlin begrüßen zu dürfen."], ["Tagung in der Staatsbibliothek zu Berlin"],
        ["Viehbestand in Brandenburg gesunken", "Dies teilt das Amt für Statistik Berlin-Brandenburg mit."],
        ["Besuch des Staatspräsidenten von Beispielland in Berlin"], ["E3-Treffen in Berlin"], ["Bundeskanzler lädt zu Treffen am 19. November in Berlin ein"],
        ["Neues Webportal vorgestellt", "Die Konferenz des Bundesministeriums für Gesundheit findet vom 25. bis 26. Februar in Berlin statt."]]) A.deepEqual(arten(titel, text), [], titel);
      for (const [titel, text, url] of [["Bund fördert Wohnungsbau in Berlin", "Die Bundesregierung gibt 50 Millionen Euro."], ["Berliner Senat empfängt Bundesminister"],
        ["Ausstellung in Berlin eröffnet"], ["Bundesminister trifft Senat: Mehr Geld für Berlin"], ["Zahlen für Berlin und Brandenburg"],
        // Echte Landesthemen bleiben, auch wenn der Bund vorkommt. Im Zweifel lieber ein Treffer zu viel.
        ["Sparpaket der Bundesregierung trifft Kitas in Berlin"], ["Bezirke in Berlin schlagen Alarm", "Kürzungen der Bundesregierung treffen die Jugendhilfe."],
        ["Abgeordnetenhaus stimmt über Verkehrsprojekt in Berlin ab", "Der Bundesminister kam zum Besuch."], ["Wohnungslose in Berlin", "Der Senat stockt auf. Die Bundesministerin besuchte eine Unterkunft."],
        ["Wohnungslose in Berlin", "Die Bundesministerin besuchte in Berlin eine Unterkunft."], ["Humboldt-Universität zu Berlin streicht Studienplätze"], ["Bundesminister besucht Pflegeheim", "Beim Besuch in Berlin-Friedrichshain traf der Bundesminister Pflegekräfte."],
        ["Mehr Besucher im Zoo in Berlin", "Die Bundesregierung begleitet den Umbau."], ["Bundesregierung kürzt Gedenkstätten in Berlin die Mittel"], ["Denkmalschutz in Berlin", "Die Bundesregierung wird aufgefordert.", B]])
        A.deepEqual(arten(titel, text, url), ["region"], titel);
      A.equal(arten("Bundeskanzler besucht Schule in Berlin-Pankow")[0], "wahlkreis");
      A.deepEqual(P.bewerte({ headline: "Viehbestand in Brandenburg gesunken", was_ist_passiert: "Dies teilt das Amt für Statistik Berlin-Brandenburg mit." }, { state: "Brandenburg" }).belege.map(b => b.art), ["region"]);
    });
    await test("Zusätzliche Fachwörter zählen nicht bei Ausland, Haustieren, Fußball und Influencern, bei deutscher Politik und Bundestagsdokumenten schon", () => {
      const B = "https://dserver.bundestag.de/btd/21/081/2108123.pdf", passt = (ausschuss, headline, mehr = {}) => P.bewerte({ headline, ...mehr }, { committees: [ausschuss] }).passt;
      for (const [ausschuss, titel] of [
        ["Gesundheit", "Arzneimittelversorgung für Haustiere stockt"], ["Familie, Senioren, Frauen und Jugend", "Mutterschutz für Kühe auf dem Bauernhof"],
        ["Familie, Senioren, Frauen und Jugend", "Elternzeit: Torwart fehlt dem Verein drei Wochen"], ["Inneres", "Waffenrecht in den USA verschärft"],
        ["Inneres", "Bevölkerungsschutz in der Schweiz"], ["Bauen und Wohnen", "Stadtentwicklung in Wien"], ["Wirtschaft und Energie", "Wettbewerbsrecht: Influencer abgemahnt"]]) {
        A.equal(passt(ausschuss, titel), false, titel);
        A.equal(passt(ausschuss, titel, { best_source_url: B }), true, "Bundestagsdokument: " + titel);
        A.equal(passt(ausschuss, titel, { was_ist_passiert: "Die Bundesregierung antwortet darauf." }), true, "Mit deutscher Politik: " + titel);
        const [doc] = P.mitQuellenbezug([{ vorgang_id: "v", headline: titel, best_source_url: B }], { committees: [ausschuss] }, { v: [{ title: titel, url: B }] });
        A(doc, "Quelle im Bundestag: " + titel);
      }
      A.equal(passt("Bauen und Wohnen", "Bauordnungsamt sperrt Diskothek"), false);
      for (const [ausschuss, titel] of [["Finanzausschuss", "Steuerabkommen mit der Schweiz: Steuerrecht wird angepasst"], ["Landwirtschaft", "Tierhaltung: Mehr Platz für Kühe"],
        ["Digitales und Staatsmodernisierung", "Bundesaußenministerin wirbt in New York für Regeln zur Künstlichen Intelligenz"], ["Inneres", "Polizeikosten bei Fußballspielen"], ["Gesundheit", "Pflegekräfte aus Indien anwerben"], ["Arbeit und Soziales", "Hunderttausende warten auf die Rente"]])
        A.equal(passt(ausschuss, titel), true, titel);
    });
    await test("Die Sperre trifft nur zusätzliche Fachwörter: Was schon vorher ein Treffer war, bleibt einer", () => {
      for (const [ausschuss, headline, policy_field] of [
        ["Gesundheit", "Krankenhäuser von Hackern angegriffen"], ["Digitales", "Landratsamt von Hackern lahmgelegt", "Digitales"],
        ["Inneres", "Asylzentren in Italien vor Gericht"], ["Inneres", "Migrationspolitik: Dobrindt in Polen"],
        ["Umwelt", "Klimagipfel in Brasilien: Schneider wirbt für Klimaschutz"], ["Wirtschaft und Energie", "Industriestrompreis: Reiche wirbt in Paris"],
        ["Verbraucherschutz", "Strengere Regeln für Influencer geplant", "Verbraucherschutz"], ["Jugend", "Influencer werben für Nikotinbeutel", "Jugend"],
        ["Arbeit und Soziales", "Mindestlohn: Ausnahme für Fußballvereine"], ["Arbeit und Soziales", "Betriebsrente für Fußballprofis"],
        ["Digitales", "Rechenzentren von Hackern angegriffen"], ["Finanzausschuss", "Bekämpfung der Geldwäsche im Fußball"]])
        A.equal(P.bewerte({ headline, policy_field }, { committees: [ausschuss] }).passt, true, headline);
      // Gegenprobe über alle Testtitel: Als Bundestagsdokument gilt die Sperre nicht. Nur ein zusätzliches Fachwort darf den Unterschied machen.
      const zusaetzlich = /^(?:bundesetat|neuverschuldung|nettokreditaufnahme|staatsverschuldung|oeffentliche|bundesrechnungshof|sondervermoegen|haushalts|mehrwertsteuer|kapitalertragsteuer|cum |steuer|finanzkontrolle|offene|quelloffene|open source|europaeische|deutschland app|cybersicherheit|netzpolitik|plattformregulierung|klima|kohleausstieg|artenvielfalt|biodiversitaet|kohlenstoffspeicher|co2|einbuergerung|abschiebung|grenzkontroll|bundeskriminalamt|fluechtlings|gaskraftwerk|kraftwerksstrategie|industriestrom|netzausbau|stromnetz|erneuerbare|gebaeudeenergie|wirtschafts|bruttoinlandsprodukt|unternehmensinsolvenz|aussenhandel|importpreis|exportpreis|strukturwandel|hausaerzt|landaerzt|aerztemangel|notfallversorgung|hebammen|apotheken|arzneimittel|elterngeld|elternzeit|unterhaltsvorschuss|mutterschutz|gleichstellungs|ganztags|bundespolizei|aufenthalts|waffen|staatsangehoerigkeits|bevoelkerungsschutz|baugesetzbuch|baurecht|bauleitplan|bauordnung|wohngeld|stadtentwicklung|vergabe|aussenwirtschafts|kartellrecht|wettbewerbsrecht|handwerksordnung)/;
      const fs = require("fs"), titel = new Set();
      for (const datei of fs.readdirSync(__dirname).filter(d => /-test\.js$/.test(d)))
        for (const [, t] of fs.readFileSync(require("path").join(__dirname, datei), "utf8").matchAll(/"([^"\n]{20,200})"/g)) titel.add(t);
      A(titel.size > 1000, "Testtitel gefunden");
      let gesperrt = 0;
      for (const headline of titel) for (const ausschuss of ["Gesundheit", "Familie, Senioren, Frauen und Jugend", "Inneres", "Bauen und Wohnen", "Wirtschaft und Energie",
        "Arbeit und Soziales", "Digitales", "Finanzausschuss", "Haushaltsausschuss", "Verkehr", "Landwirtschaft", "Umwelt", "Recht und Verbraucherschutz", "Sport"]) {
        const ohneSperre = P.bewerte({ headline, best_source_url: "https://dserver.bundestag.de/btd/21/081/2108123.pdf" }, { committees: [ausschuss] });
        if (!ohneSperre.passt || P.bewerte({ headline }, { committees: [ausschuss] }).passt) continue;
        gesperrt++;
        A(ohneSperre.belege.every(b => zusaetzlich.test(b.anknuepfung)), `${ausschuss}: ${headline}`);
      }
      A(gesperrt >= 7, "Die Sperre wirkt");
    });
    await test("Industrieenergie wird als indirekter Bezug erhalten, private Heizkosten bleiben ohne Fachbezug", () => {
      const p = { focusTopics: ["Industriearbeitsplätze"] };
      const indirect = P.bewerte(F.positive.find(k => k.id === "ko-indirekt"), p);
      A.equal(indirect.passt, true); A.equal(indirect.gewicht, 60);
      A.equal(P.bewerte(F.negative.find(k => k.id === "ko-oel"), p).passt, false);
    });
    await test("Drei verschiedene lokale Profile erhalten jeweils ihren fachlichen Solltreffer", () => {
      F.profiles.forEach((profile, i) => {
        const rows = P.auswahl(F.different, profile);
        A(rows.some(k => k.id === F.different[i].id), profile.id);
        A(!rows.some(k => k.id === F.different[(i + 1) % 3].id), "kein fremdes Fachfeld: " + profile.id);
      });
    });
    await test("Fachthemen ohne Hauptausschuss erhalten Singular, Rentenpaket und regionale Brancheninteressen", () => {
      for (const [profil, titel] of [
        [{ focusTopics: ["Rente"] }, "Bundestag beschließt Rentenpaket"],
        [{ focusTopics: ["Gewerkschaften"] }, "Gewerkschaft fordert höhere Löhne"],
        [{ regionalInterests: ["VW-Beschäftigte"] }, "VW Beschäftigte fordern eine Standortgarantie"]
      ]) A.equal(P.bewerte(F.ko("fachthema", titel), profil).passt, true, titel);
    });
    await test("Beschaeftigt sich, Handytarife und Pflege von Gruenflaechen sind keine Fachzustaendigkeit", async () => {
      const profile = { ...F.profile, committees: ["Arbeit und Soziales", "Gesundheit"], focusTopics: ["Pflege"] };
      const pool = ["Bundestag beschäftigt sich mit einem Astronomieprojekt", "Neue Tarife für Handytarife",
        "Pflege der Parkanlagen wird künftig neu organisiert", "Die Pflege von Software wird verbessert"]
        .map((titel, i) => F.ko("mehrdeutig-" + i, titel));
      for (const ko of pool) A.equal(P.bewerte(ko, profile).passt, false, ko.headline);
      setup(profile, pool);
      A.deepEqual((await L.buildLageBriefing(profile, { cacheOnly: true })).vorgaenge, []);
      A.equal(forbidden, 0);
    });
    await test("Allgemeines Berichterstatterfeld wird nicht zur konkreten Aufgabe und verdraengt keinen Ausschuss", () => {
      const broad = { reportingTopics: ["Soziales"] }, own = { ...broad, committees: ["Arbeit und Soziales"] };
      const ko = F.ko("gewerkschaften", "Gewerkschaften beraten die Zukunft der Tarifbindung");
      const feld = P.bewerte(ko, broad), haupt = P.bewerte(ko, own), deputy = P.bewerte(ko, { ...broad, deputyCommittees: ["Arbeit und Soziales"] });
      A.equal(feld.belege[0].art, "fachgebiet"); A.equal(feld.gewicht, 40);
      A(!feld.erklaerung.satz.includes("Fachaufgabe")); A(feld.erklaerung.satz.includes("Fachgebiet"));
      A.equal(haupt.belege[0].art, "haupt"); A.equal(haupt.gewicht, 80);
      A.equal(deputy.belege[0].art, "stellvertretung"); A(deputy.gewicht > feld.gewicht);
      const specific = P.bewerte(F.positive.find(k => k.id === "ko-aufgabe"), { reportingTopics: ["Betriebsratswahlen"] });
      A.equal(specific.belege[0].art, "aufgabe"); A.equal(specific.gewicht, 100);
      A.equal(P.bewerte(F.ko("strafrecht", "Bundestag berät eine Reform im Strafrecht"), { reportingTopics: ["Arbeitsrecht"] }).passt, false);
      A.equal(P.bewerte(F.ko("arbeitsrecht", "Neue Regeln im Arbeitsrecht werden beraten"), { reportingTopics: ["Arbeitsrecht"] }).gewicht, 100);
    });
    await test("Armutszeugnis ist kein Armutsbeleg, echte Armut und Armutsrisiken bleiben erhalten", async () => {
      const profile = { ...F.profile, reportingTopics: ["Soziales"], focusTopics: [] };
      const wrong = F.ko("armutszeugnis", "Frühe Bildung: Kritik an den Startchancen für Kinder", {
        was_ist_passiert: "Die Bildungspolitikerin nennt den Vorschlag ein Armutszeugnis und verweist auf die Schulen." });
      A.equal(P.bewerte(wrong, profile).passt, false);
      for (const word of ["Armut", "Armutsrisiko", "Armutsbekämpfung"]) {
        const ko = F.ko("echte-armut", `${word}: Neue Daten zur sozialen Absicherung vorgelegt`);
        A.equal(P.bewerte(ko, profile).passt, true, word);
      }
      setup(profile, [wrong]);
      A.deepEqual((await L.buildLageBriefing(profile, { cacheOnly: true })).vorgaenge, []);
      A.equal(forbidden, 0);
    });
    await test("Persoenliche Erklaerung verbindet belegte Rolle mit konkretem Originalkontext in Sie-Form", () => {
      const profile = { committees: ["Ausschuss für Arbeit und Soziales"], reportingTopics: ["Soziales"] };
      const ko = F.ko("erklaerung", "Gewerkschaften beraten eine Reform");
      const originalTitle = "Gewerkschaften legen einen Vorschlag für mehr Tarifbindung vor";
      const rows = P.mitQuellenbezug([ko], profile, { [ko.vorgang_id]: [doc(ko, "", originalTitle)] });
      A.equal(rows.length, 1);
      A.match(rows[0].relevanz_erklaerung.satz, /Sachstand zur Tarifbindung.*Ausschusses für Arbeit und Soziales/u);
      A(!rows[0].relevanz_erklaerung.satz.includes(originalTitle));
      A(!rows[0].relevanz_erklaerung.satz.includes("konkrete Fachaufgabe"));
      const proof = P.bewerte({ headline: originalTitle }, profile).belege;
      const before = JSON.stringify(profile);
      A.deepEqual(P.ausBelegen(proof, profile).erklaerung, rows[0].relevanz_erklaerung);
      const firstPerson = "Wir fordern eine staerkere Tarifbindung";
      const quoted = P.mitQuellenbezug([ko], profile, { [ko.vorgang_id]: [doc(ko, "", firstPerson)] });
      A(quoted[0].relevanz_erklaerung.satz.includes("Sachstand zur Tarifbindung"));
      A(!quoted[0].relevanz_erklaerung.satz.includes(firstPerson), "Keine zugeschriebene politische Position des Mandats");
      const excerptOnly = P.bewerte({ headline: "Eine aktuelle Meldung", was_ist_passiert: "Gewerkschaften nennen EXKLUSIVER-AUSZUG-MARKER." }, profile);
      A(excerptOnly.passt); A(excerptOnly.erklaerung.satz.includes("Ausschusses für Arbeit und Soziales"));
      A(!JSON.stringify(excerptOnly.erklaerung).includes("EXKLUSIVER-AUSZUG-MARKER"), "Keine neue Auszugskopie ohne artikelbezogene Attribution");
      const noHeadline = P.bewerte({ was_ist_passiert: "Gewerkschaften nennen EXKLUSIVER-AUSZUG-MARKER." }, profile);
      A(!JSON.stringify(noHeadline.erklaerung).includes("EXKLUSIVER-AUSZUG-MARKER"), "Fehlende Headline macht den Auszug nicht zum Titel");
      A.equal(JSON.stringify(profile), before);
      A.equal(P.VERSION, 3, "Historische Profil- und Cachehashversion bleibt erhalten");
    });
    await test("Finanz- und Verteidigungsprofile unterscheiden Fachaufgaben von technischen und akademischen Worttreffern", async () => {
      for (const [profile, fremd, passend] of [
        [{ id: "lokal-finanzen", committees: ["Finanzausschuss"] },
          "Ein Institut entwickelt die Steuerung einer Fertigungsanlage", "Bundestag berät eine Einkommensteuerreform und höhere Steuern"],
        [{ id: "lokal-verteidigung", committees: ["Verteidigungsausschuss"], focusTopics: ["Verteidigung"] },
          "Eine Universität regelt die Verteidigung einer Dissertation", "Bundeswehr: Neue Regeln zum Wehrdienst vorgelegt"]
      ]) {
        const pool = [F.ko("wortfremd", fremd), F.ko("fachlich", passend)]; setup(profile, pool);
        A.equal(P.bewerte(pool[0], profile).passt, false, fremd);
        const weiteres = profile.id === "lokal-finanzen" ? "Bundesregierung erhöht die Steuern"
          : "Die Bundesregierung stärkt die Verteidigung";
        A.equal(P.bewerte(F.ko("weiterer-solltreffer", weiteres), profile).passt, true, weiteres);
        const out = await L.buildLageBriefing(profile, { cacheOnly: true });
        A.deepEqual(out.vorgaenge.map(k => k.vorgangId), [pool[1].vorgang_id]);
        A.equal(forbidden, 0);
      }
      for (const [thema, titel] of [["Verteidigung von Dissertationen", "Eine Universität regelt die Verteidigung einer Dissertation"],
        ["Pflege von Parkanlagen", "Pflege der Parkanlagen wird künftig neu organisiert"]]) {
        const profile = { id: "lokal-konkrete-fachaufgabe", reportingTopics: [thema] }, ko = F.ko("konkrete-aufgabe", titel);
        setup(profile, [ko]);
        A.equal((await L.buildLageBriefing(profile, { cacheOnly: true })).vorgaenge.length, 1, thema);
      }
    });
    await test("Profilhash bindet Hauptfach, Stellvertretung, Fachthema, Aufgabe und Region", () => {
      const hash = P.hashProfil(F.profile);
      for (const key of ["committees", "deputyCommittees", "focusTopics", "reportingTopics", "constituency", "state"]) {
        const changed = structuredClone(F.profile); changed[key] = Array.isArray(changed[key]) ? ["Anderer Fachwert"] : "Andere Region";
        A.notEqual(P.hashProfil(changed), hash, key);
      }
      const ko = F.positive[0];
      A.notEqual(L.hashKoSet([{ ...ko, ko_version: 1 }]), L.hashKoSet([{ ...ko, ko_version: 2 }]));
    });
    await test("Auswahl erstellt neue Profilzuordnungen ohne globale Wissensobjekte zu veraendern", () => {
      const pool = [...F.negative, ...F.positive]; const before = JSON.stringify(pool);
      const rows = P.auswahl(pool, F.profile);
      A.deepEqual(new Set(rows.map(id)), new Set(F.positive.map(id)));
      A(rows.every(k => !pool.includes(k) && k.relevanz_erklaerung?.satz));
      A.equal(JSON.stringify(pool), before); A.equal(JSON.stringify(F), original);
    });
    await test("Passender Kandidat nach zwoelf Fehlkandidaten erreicht die reale Auswahl vor dem Limit", async () => {
      const wrong = Array.from({ length: 12 }, (_, n) => F.ko("fremd-" + n, "Museum eröffnet Ausstellung zur Barockmalerei"));
      const wanted = F.positive[0], pool = [...wrong, wanted]; setup(F.profile, pool);
      const rows = await L.loadRankedVorgaenge(storage, M.matchProfileToKnowledgeObjects, F.profile, F.profile.id);
      A.deepEqual(rows.map(id), [wanted.id]);
      A.equal(forbidden, 0);
    });
    await test("Teilweise Vektortreffer duerfen fachlich zugelassene indirekte Treffer nicht entfernen", async () => {
      const pool = [F.positive[0], F.positive[2]]; setup(F.profile, pool);
      const rows = await L.loadRankedVorgaenge(storage, () => [{ knowledge_object_id: pool[0].id }], F.profile, F.profile.id);
      A.deepEqual(new Set(rows.map(id)), new Set(pool.map(id)));
    });
    await test("Veraltete gespeicherte Profilerklaerung erfindet keinen aktuellen Bezug", async () => {
      const wrong = { ...F.negative.find(k => k.id === "ko-falschergrund"), ko_version: 2 };
      setup(F.profile, [wrong], { matches: [{ knowledge_object_id: wrong.id, user_id: F.profile.id,
        profil_hash: "veralteter-profilhash", ko_version: 1,
        matched_features: ["ausschuss:Arbeit und Soziales"], signale: { ausschuss: ["Arbeit und Soziales"] },
        begruendung: "Alter Ausschussbezug",
        relevanz_erklaerung: { satz: "Angeblich aktueller Schwerpunkt", belege: [{ art: "ausschuss", text: "Arbeit und Soziales" }] } }] });
      A.deepEqual(await L.loadRankedVorgaenge(storage, M.matchProfileToKnowledgeObjects, F.profile, F.profile.id), []);
    });
    await test("Fremde gespeicherte Matchzeile liefert weder Karte noch fremde Erklaerung", async () => {
      const wrong = F.negative[0];
      setup(F.profile, [wrong], { matches: [{ user_id: "anderes-lokales-profil", knowledge_object_id: wrong.id,
        relevanz_erklaerung: { satz: "FREMDER INHALT", belege: [] } }] });
      const out = await L.buildLageBriefing(F.profile, { cacheOnly: true });
      A.deepEqual(out.vorgaenge, []); A(!JSON.stringify(out).includes("FREMDER INHALT")); A.equal(forbidden, 0);
    });
    await test("Echte cacheOnly- und countOnly-Ausgabe behalten wichtige Treffer ohne fachfremde Auffuellung", async () => {
      const pool = [...F.negative, ...F.positive], before = JSON.stringify(pool);
      for (const opts of [{ cacheOnly: true }, { countOnly: true }]) {
        setup(F.profile, pool);
        const out = await L.buildLageBriefing(F.profile, opts);
        A.equal(out.available, true);
        A.deepEqual(new Set(out.vorgaenge.map(c => c.vorgangId)), new Set(F.positive.map(k => k.vorgang_id)));
        A.equal(out.vorgaenge.length, F.positive.length);
        A(out.vorgaenge.every(c => c.sources.length > 0)); A.equal(forbidden, 0);
      }
      A.equal(JSON.stringify(pool), before);
      console.log("Wichtige vorab definierte Solltreffer: " + F.positive.length + "; erhalten: " + F.positive.length + "; verloren: 0.");
    });
    await test("Fehlender Profilbezug ergibt im realen Ausgabepfad einen ehrlichen Leerzustand", async () => {
      const profile = { id: "lokal-ohne-fachkontext" }; setup(profile, [...F.positive, ...F.negative]);
      const out = await L.buildLageBriefing(profile, { cacheOnly: true });
      A.equal(out.available, false); A.deepEqual(out.vorgaenge, []); A.equal(forbidden, 0);
    });
    await test("Einzelne fachfremde Quelle und bloße Metadaten bestaetigen keine persoenliche Behauptung", async () => {
      const ko = F.positive[0];
      setup(F.profile, [ko], { docs: { [ko.vorgang_id]: [doc(ko, "/museum", "Museum eröffnet eine Ausstellung zur Barockmalerei")] } });
      const out = await L.buildLageBriefing(F.profile, { cacheOnly: true });
      A.deepEqual(out.vorgaenge, []); A.equal(forbidden, 0);
      const metadataOnly = { ...F.negative[4], policy_field: ["Pflegeversicherung"] };
      const pflege = F.profiles[0]; setup(pflege, [metadataOnly]);
      A.deepEqual((await L.buildLageBriefing(pflege, { cacheOnly: true })).vorgaenge, []);
    });
    await test("Nur quellenbestaetigte Gruende erscheinen, auch wenn das KO einen staerkeren Grund behauptet", () => {
      const ko = F.ko("doppelbezug", "Tariftreuegesetz und digitale Verwaltung");
      const rows = P.mitQuellenbezug([ko], F.profile, { [ko.vorgang_id]: [doc(ko, "", "Digitale Verwaltung modernisieren")] });
      A.equal(rows.length, 1);
      const { satz, belege } = rows[0].relevanz_erklaerung;
      A.match(satz, /berührt das Fachgebiet des Ausschusses/u);
      A(belege.some(b => b.art === "stellvertretung"));
      A(!belege.some(b => b.art === "haupt"));
      A.doesNotMatch(satz, /Stellvertretung|Mitglied|hat.*beraten/u);
    });
    await test("Ein fremder Landesvorgang belegt Fachnähe, aber keine Zuständigkeit der Stellvertretung", async () => {
      const profile = { id: "lokal-brandenburg-stellvertretung", parliamentType: "Landtag", state: "Brandenburg",
        deputyCommittees: ["Ausschuss für Inneres und Kommunales"] };
      const titel = "Berliner Abgeordnetenhaus berät über den Einsatz der Polizei bei Pyrotechnik";
      const text = "Im Land Berlin berät der Ausschuss für Inneres, Sicherheit und Ordnung über einen verstärkten Polizeieinsatz. Es geht um die Regeln für Pyrotechnik.";
      const ko = F.ko("berlin-polizei-pyrotechnik", titel, { was_ist_passiert: text, decision_level: "land",
        affected_geographies: ["geo-land-berlin"] });
      const quelle = { ...doc(ko), title: titel, summary: text, link_type: "direct", source_type: "media",
        source_name: "Deutschlandfunk", url: "https://www.deutschlandfunk.de/synthetische-berlinmeldung-100.html" };
      setup(profile, [ko], { docs: { [ko.vorgang_id]: [quelle] } });
      const { vorgaenge } = await L.buildLageBriefing(profile, { cacheOnly: true });
      const bezug = vorgaenge.find(karte => karte.vorgangId === ko.vorgang_id)?.relevanz;
      A(bezug?.belege.some(beleg => beleg.art === "stellvertretung"));
      A.match(bezug.satz, /berührt das Fachgebiet des Ausschusses für Inneres und Kommunales/u);
      A.doesNotMatch(bezug.satz, /Aufgabenbereich|Stellvertretung|Mitgliedschaft/u);
    });
    await test("Jeder bisher ausgelassene wählbare Ausschuss findet seine Vorlagen", () => {
      for (const [ausschuss, headline] of [["Petitionen", "Sammelübersicht zu Petitionen"], ["Landwirtschaft", "Änderung des Agrarrechts und der Tierhaltung"],
        ["Forschung", "Bericht zur Raumfahrt"], ["Kultur", "Kulturförderung des Bundes"], ["Entwicklungszusammenarbeit", "Haushaltsmittel der Entwicklungszusammenarbeit"],
        ["Bauen und Wohnen", "Beschleunigung des Wohnungsbaus"], ["Kommunales", "Entlastung der Kommunen bei Altschulden"],
        ["Wissenschaft", "Bau und Sanierung von Hochschulen"], ["Digitales und Staatsmodernisierung", "Digitale Verwaltung umsetzen"]])
        A.equal(P.bewerte({ headline }, { committees: [ausschuss] }).belege[0]?.art, "haupt", ausschuss);
      A.equal(P.bewerte({ headline: "Wissenschaftliche Begleitung einer Umfrage" }, { committees: ["Wissenschaft"] }).passt, false);
    });
    await test("Gleiche Vorgangsmenge verwendet Cache nur beim selben fachlichen Profilstand", async () => {
      const pool = [F.positive[0]], docs = setup(F.profile, pool);
      const Q = require("../lib/helmut/lage-quellenbeleg"), B = require("../lib/helmut/briefing-speicher");
      const input = Q.baueEingabe(pool, docs);
      const payload = { koSetHash: B.hash({ kos: L.hashKoSet(pool), profil: P.hashProfil(F.profile) }).slice(0, 32),
        quellenHash: Q.hashEingabe(input), quellenVersion: Q.VERSION,
        qualitaet: { version: require("../lib/helmut/lage-textqualitaet").VERSION },
        paragraphs: [{ text: pool[0].headline, vorgang_ids: [pool[0].vorgang_id],
          quellen_ids: [input[0].quellenbelege[0].quelle_id] }] };
      storage.getRenderedBriefingV3 = async () => ({ payload });
      A.equal((await L.buildLageBriefing(F.profile, { cacheOnly: true })).fromCache, true);
      for (const change of [{ reportingTopics: ["Arbeitszeit"] }, { party: "Szenariopartei B" },
        { faction: "Szenariofraktion B" }, { governmentRole: "regierung" }, { location: "Szenario-Ort" },
        { regionalInterests: ["Szenario-Region"] }]) {
        const out = await L.buildLageBriefing({ ...F.profile, ...change }, { cacheOnly: true });
        A.equal(out.vorgaenge.length, 1); A.equal(out.fromCache, false, Object.keys(change)[0]); A.deepEqual(out.paragraphs, []);
      }
      A.equal(forbidden, 0);
    });
    await test("Fachlich passender KO mit vermischten Quellen bleibt vor Karten und Text gesperrt", async () => {
      const profile = F.profiles[0], good = F.different[0], mixed = { ...good, id: "ko-mix", vorgang_id: "vg-mix" };
      const clean = [doc(good)], bad = [doc(good), doc(mixed, "/astronomie", "Sternwarte eröffnet Ausstellung über Jupiter und Saturn")];
      setup(profile, [mixed, good], { docs: { [good.vorgang_id]: clean, [mixed.vorgang_id]: bad } });
      const out = await L.buildLageBriefing(profile, { cacheOnly: true });
      A.deepEqual(out.vorgaenge.map(c => c.vorgangId), [good.vorgang_id]); A.equal(forbidden, 0);
    });
    await test("Originalbelege tragen Mandatsbezug ohne generische Worttreffer", () => {
      const profile = { committees: ["Ausschuss für Arbeit und Soziales"], focusTopics: ["Wirtschaft", "Bildung und Familie", "Gesundheit"] };
      const positives = [
        "Viele Großeltern beteiligen sich an der Betreuung ihrer Enkelkinder",
        "Umsatz im Dienstleistungsbereich im September 2026 um 0,9% höher als im Vormonat",
        "Die Verkaufspreise im Großhandel waren im November 2026 um 8,0 % höher als im November 2025.",
        "Rechtsanspruch auf Berufsausbildung in außerbetrieblicher Einrichtung",
        "Im Vergleich zum Vorjahr sank der unbereinigte Gender Pay Gap damit um 1 Prozentpunkt"
      ];
      for (const headline of positives) A.equal(P.bewerte({ headline }, profile).passt, true, headline);
      A.deepEqual(P.bewerte({ headline: positives[0] }, profile).belege.map(({ art, wert }) => [art, wert]),
        [["thema", "Bildung und Familie"]]);
      A.equal(P.bewerte({ headline: positives[0] }, { focusTopics: ["Bildung"] }).passt, false);
      A.ok(require("../lib/helmut/lage-textqualitaet").externerMandatskontext(profile).schwerpunkte.includes("Bildung und Familie"));
      for (const headline of ["30 % der Großeltern im Alter bis 74 Jahre",
        "Rund 12 Kilogramm weniger Haushaltsabfälle pro Kopf im Jahr 2025",
        "25 Jahre Euro-Bargeld: Einführung führte nicht zu deutlichen Preissteigerungen"]) {
        A.equal(P.bewerte({ headline }, profile).passt, false, headline);
      }
      const analyse = { vorgang_id: "vg-enkelbetreuung", headline: "Destatis: 30 % der Großeltern betreuen regelmäßig Enkel" };
      const original = { title: "30 % der Großeltern betreuen regelmäßig ihre Enkelkinder",
        url: "https://www.destatis.de/DE/Presse/Pressemitteilungen/Zahl-der-Woche/2026/PD26_51_p002.html" };
      A.equal(P.mitQuellenbezug([analyse], profile, { [analyse.vorgang_id]: [original] }).length, 1);
      A.deepEqual(P.mitQuellenbezug([analyse], { focusTopics: ["Bildung"] }, { [analyse.vorgang_id]: [original] }), []);
      const mitWirtschaftsworten = { vorgang_id: "vg-quellbeleg", headline: positives[1] };
      const unpassendeQuelle = { title: "Rund 12 Kilogramm weniger Haushaltsabfälle pro Kopf im Jahr 2025",
        url: "https://www.destatis.de/DE/Presse/Pressemitteilungen/2026/12/PD26_440_321.html" };
      A.deepEqual(P.mitQuellenbezug([mitWirtschaftsworten], profile, { "vg-quellbeleg": [unpassendeQuelle] }), []);
    });
    A.equal(JSON.stringify(F), original);
    console.log(passed + "/" + passed + " Gruppen bestanden. Reale Modelle/Schreibversuche: " + forbidden + ".");
  } finally { Object.assign(storage, saved); ai.generateLageBriefing = originalAi; }
})().catch(error => { console.error(error); process.exitCode = 1; });
