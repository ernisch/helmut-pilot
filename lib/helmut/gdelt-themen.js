"use strict";
// Presse-Suchen je Bundestagsausschuss, zugeschnitten auf ÜBERSCHRIFTEN (GDELT liefert keinen Volltext).
// Bewusst enge politische Begriffe: Ein Alltagswort wie „Pflege“ allein brächte Haut- und Gartentipps.
// Amtsinhaber stehen in Anführungszeichen (nur ganzes Wort) und sind bei einem Wechsel hier zu ändern.
// Schlüssel = Kennung des Ausschusses im Quellenkatalog, `*wort` = Wortende.
const PRESSE_THEMEN = Object.freeze({
  "arbeit-soziales": 'Rente Rentenreform Rentenkommission Rentenalter Rentenpaket *rente Mindestlohn Bürgergeld Grundsicherung Arbeitslosigkeit Arbeitslose Arbeitsmarkt Arbeitsagentur "Bundesagentur für Arbeit" Tarifvertrag Tarifstreit Tarifbindung Tariftreue Arbeitszeitgesetz Kurzarbeit Sozialstaat Sozialabgaben Sozialreform Altersarmut Kinderarmut Fachkräftemangel',
  gesundheit: 'Krankenkasse Krankenversicherung Krankenhausreform Kliniken Klinikreform Pflegereform Pflegeversicherung Pflegekräfte Pflegekosten Pflegeheim Hausärzte Facharzttermin Arzttermin Arztpraxen Primärarzt Gesundheitsminister Gesundheitsministerin Gesundheitssystem Zusatzbeitrag Apotheken Arzneimittel Organspende',
  verteidigung: 'Bundeswehr Wehrpflicht Wehrdienst Reservisten Verteidigungsminister "Pistorius" Rüstung Rüstungsexporte Verteidigungsetat Nato Drohnenabwehr',
  auswaertiges: 'Außenminister "Wadephul" "Auswärtiges Amt" Außenpolitik Ukraine-Verhandlungen Friedensverhandlungen Botschafter Sanktionen "Vereinte Nationen" UN-Sicherheitsrat Nahost',
  inneres: 'Innenminister "Dobrindt" Migration Asyl Asylpolitik Abschiebung Abschiebungen Bundespolizei Verfassungsschutz Grenzkontrollen Einbürgerung Familiennachzug Extremismus Bevölkerungsschutz Katastrophenschutz',
  recht: 'Justizministerin Justizminister "Hubig" Bundesverfassungsgericht Bundesgerichtshof Bundesverwaltungsgericht Strafrecht Mietrecht Verbraucherschutz Vorratsdatenspeicherung Gesetzentwurf',
  finanzen: 'Finanzminister "Klingbeil" Steuerreform Einkommensteuer Erbschaftsteuer Vermögensteuer Mehrwertsteuer Steuersenkung Steuererhöhung Steuerzahler Kindergeld Schwarzarbeit Bafin',
  haushalt: 'Bundeshaushalt Haushaltslücke Bundesetat Haushaltsentwurf Haushaltspolitik Schuldenbremse Sondervermögen Neuverschuldung Staatsschulden Staatsverschuldung Bundesrechnungshof',
  "wirtschaft-energie": 'Wirtschaftsministerin "Katherina Reiche" "Ministerin Reiche" Konjunktur Rezession Wirtschaftswachstum Strompreis Strompreise Stromnetz Energiewende Gaskraftwerke Gaspreise Industriestrompreis Insolvenzen Mittelstand Zölle Handelsabkommen',
  "umwelt-klima": 'Klimaschutz Klimaziele Klimapolitik Klimaneutralität Umweltminister Umweltministerium Emissionshandel CO2-Preis Naturschutz Artenschutz Atommüll Endlager Hochwasserschutz',
  verkehr: 'Verkehrsminister "Schnieder" "Deutsche Bahn" Bahnreform Bahnstrecke Deutschlandticket Autobahn Brückensanierung Führerschein Führerscheinreform Verkehrswende Tempolimit Lkw-Maut',
  digitales: 'Digitalminister "Wildberger" Digitalisierung "Künstliche Intelligenz" KI-Verordnung Rechenzentrum Rechenzentren Cybersicherheit Cyberangriff Glasfaser Mobilfunk Datenschutz Staatsmodernisierung Bürokratieabbau',
  "bildung-familie": 'Bildungsministerin "Prien" Familienministerin Elterngeld Kita Kitas Kinderbetreuung Ganztagsbetreuung Bildungspolitik Bafög Lehrermangel Jugendschutz Social-Media-Verbot Gleichstellung Einsamkeit',
  forschung: 'Forschungsministerin "Dorothee Bär" Raumfahrt Forschungsförderung Kernfusion Wissenschaftsfreiheit Hightech-Agenda Quantencomputer',
  landwirtschaft: 'Landwirtschaftsminister "Alois Rainer" Landwirte Bauernverband Agrarpolitik Agrarsubventionen Tierwohl Tierhaltung Lebensmittelpreise Afrikanische-Schweinepest Maul-und-Klauenseuche Vogelgrippe',
  "bau-wohnen": 'Bauministerin "Hubertz" Wohnungsbau Wohnungsnot Wohnungsmangel Sozialwohnungen Mietpreisbremse Mieten Wohngeld Baugesetzbuch Bauturbo Kommunalfinanzen',
  europa: 'EU-Kommission "Europäische Union" EU-Parlament Europaparlament EU-Gipfel EU-Haushalt "von der Leyen" EU-Staaten EU-Beitritt',
  entwicklung: 'Entwicklungsministerin "Alabali Radovan" Entwicklungshilfe Entwicklungszusammenarbeit "Humanitäre Hilfe" Hungersnot',
  menschenrechte: 'Menschenrechte Menschenrechtslage "Amnesty International" "Human Rights Watch" Menschenrechtsbeauftragter Flüchtlingshilfswerk Kriegsverbrechen',
  "kultur-medien": 'Kulturstaatsminister "Wolfram Weimer" Rundfunkbeitrag Rundfunkreform Filmförderung Kulturpolitik Gedenkstätte Gedenkstätten Pressefreiheit',
  sport: 'Sportförderung Sportministerin Schenderlein Olympiabewerbung DOSB Spitzensport Sportstätten Ehrenamt',
  tourismus: 'Tourismuspolitik Reisewarnung Gastgewerbe Dehoga Tourismusbeauftragter Luftverkehrsteuer',
  petitionen: 'Petitionsausschuss Petition Bundestagspetition Bürgerrat',
  bundespolitik: 'Bundeskanzler "Kanzler" "Merz" Koalition Koalitionsstreit Koalitionsausschuss Bundeskabinett Kabinett Bundestag Bundesrat Bundesregierung Bundespräsident'
});
const LANDESPOLITIK = "Landtag OR Landesregierung OR Ministerpräsident OR Ministerpräsidentin OR Staatskanzlei OR Abgeordnetenhaus OR Senat OR Regierender OR Koalition";
const MAX_JE_THEMA = 16;

// Schreibweisen, unter denen Parteien in Überschriften stehen. „Linke“ allein träfe auch „linke Szene“.
const PRESSE_PARTEIEN = Object.freeze({
  "SPD": '"SPD" OR Sozialdemokraten', "CDU": '"CDU" OR "Union"', "CSU": '"CSU"', "CDU/CSU": '"CDU" OR "CSU" OR "Union" OR Unionsfraktion',
  "Bündnis 90/Die Grünen": '"Grüne" OR "Grünen"', "Die Linke": '"Die Linke" OR Linkspartei OR Linksfraktion OR "Linken Chef" OR "Linken Chefin"',
  "FDP": '"FDP" OR Liberale', "BSW": '"BSW" OR Wagenknecht'
});

// Ausschuss oder Profilthema -> Presse-Suche. Reihenfolge zählt: „Menschenrechte“ vor „Recht“, „Kommunalhaushalt“ vor „Haushalt“.
const ZUORDNUNG = [
  [/petition/, "petitionen"], [/menschenrecht/, "menschenrechte"], [/tourismus/, "tourismus"], [/zusammenarbeit|entwicklung$/, "entwicklung"],
  [/wohn|miet|bauwesen|^bau$|stadtentwicklung|kommunal|kommunen/, "bau-wohnen"], [/pflege|gesundheit/, "gesundheit"],
  [/verteidigung/, "verteidigung"], [/auswaertig/, "auswaertiges"], [/landwirtschaft|ernaehrung/, "landwirtschaft"],
  [/klima|umwelt/, "umwelt-klima"], [/verkehr|bahn|mobilitaet|infrastruktur/, "verkehr"], [/digital|verwaltung/, "digitales"],
  [/kultur|medien/, "kultur-medien"], [/sport|ehrenamt/, "sport"], [/forschung|technologie/, "forschung"], [/bildung|familie/, "bildung-familie"],
  [/arbeit|sozial|mindestlohn|buergergeld|rente|tarif/, "arbeit-soziales"], [/innen|inneres|migration|integration/, "inneres"],
  [/recht/, "recht"], [/haushalt|hauptausschuss/, "haushalt"], [/finanz|steuer/, "finanzen"], [/wirtschaft|energie/, "wirtschaft-energie"],
  [/europa|europaeisch/, "europa"]
];
function presseThema(name) {
  const n = String(name || "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").trim();
  return ZUORDNUNG.find(([muster]) => muster.test(n))?.[1] || null;
}

function presseSuche(thema) {
  const begriffe = PRESSE_THEMEN[thema]?.match(/"[^"]+"|\S+/g);
  if (!begriffe) throw new Error("gdelt-thema-unbekannt");
  // Zusammensetzungen mit Bindestrich stehen in Überschriften als Wortfolge.
  return `(${begriffe.map(b => !b.startsWith('"') && b.includes("-") ? `"${b}"` : b).join(" OR ")}) when:2d`;
}

module.exports = { PRESSE_THEMEN, LANDESPOLITIK, PRESSE_PARTEIEN, MAX_JE_THEMA, presseThema, presseSuche };
