"use strict";

// Persönliche Aufnahmeprüfung, keine neue globale Artikelanalyse. Die begrenzte
// Fachwortliste beschreibt Zuständigkeitsräume, niemals einzelne Mandate.
// Unbekannte Fachbegriffe brauchen eine spezifische Phrase im Sachverhalt.
const { committeeMatchKey, fachankerAusOriginal } = require("./matching");
const { hash } = require("./briefing-speicher");
const themen = require("./themenprioritaeten");
const { LAENDER } = require("./quellenarchitektur/seeds/geographies");
const VERSION = 3;
const list = value => (Array.isArray(value) ? value : [value]).filter(v => typeof v === "string" && v.trim());
const norm = value => String(value || "").toLowerCase().normalize("NFKC")
  .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
  .replace(/[^a-z0-9]+/g, " ").trim();
const GENERISCH = new Set(("ausschuss fuer zur zum der die das und von im in des den dem ein eine mit auf an "
  + "arbeit soziales politik politisch politische bedeutung entwicklung wirtschaftlich wirtschaftliche "
  + "zusammenarbeit bundestag landtag bundesregierung vorhaben bereich allgemein staat deutschland").split(" "));
// Ausdrückliche Fachanker statt beliebiger gemeinsamer Wörter. Beispielsweise
// private Haushalte sind kein öffentlicher Haushalt, Entwicklung kein EZ-Bezug.
const FAECHER = {
  "arbeit-und-soziales": /\b(?:mindestlohn\w*|buergergeld\w*|renten\w*|rente|tarif(?:bindung|vertrag|vertraeg|lohn|loehn|treue|verhandlung|autonomie|abschluss|runde)\w*|arbeitsmarkt\w*|arbeitszeit\w*|arbeitsplatz\w*|arbeitsplaetz\w*|beschaeftigte(?:n|r)?|beschaeftigung(?:s\w*)?|arbeitslos\w*|arbeitsfoerder\w*|arbeitsvermittl\w*|arbeitsrecht\w*|arbeitsschutz\w*|arbeitsbedingung\w*|kurzarbeit\w*|entlassung\w*|loehne|lohnpolitik\w*|gewerkschaft\w*|betriebsra\w*|sozialstaat\w*|sozialleist\w*|armut(?!szeugnis)\w*|grundsicherung\w*|jobcentern|(?:fuer|der|die|aller|durch) jobcenter|betriebsrente\w*|erwerbsminderung\w*|alterssicherung\w*|(?:gesetzliche[nr]?|landwirtschaftliche[nr]?) unfallversicherung|unfallversicherungs(?:recht|gesetz|traeger|schutz)\w*|betriebsverfassung\w*|ausgleichsabgabe\w*|schwerbehinderten(?:recht|vertret|ausgleich)\w*|(?:fuer|teilhabe) schwerbehinderte[nr]? menschen|behindertengleichstellung\w*)\b/,
  gesundheit: /\b(?:gesundheit\w*|pflege\w*|kranken\w*|arzt\w*|aerzt\w*|medizin\w*|kliniken|klinik|patient\w*|gynaekolog\w*|geburtshilf\w*|(?:organ|gewebe)spend\w*|(?:organ|gewebe|nieren|leber|herz|lungen)transplant\w*|transplantations(?:gesetz|recht|medizin|register|zentrum|zentren)\w*)\b/,
  wirtschaft: /\b(?:industrie\w*|stahl(?:industrie|werk|erzeugung|produktion)\w*|wirtschaftspolitik\w*|konjunktur\w*|mittelstand\w*|energiepreis\w*|strompreis\w*|gaspreis\w*|netzentgelt\w*|energiewende\w*|energieversorgung\w*|unternehmensfoerder\w*)\b/,
  digitales: /\b(?:digital\w*|staatsmodernisierung\w*|datenschutz\w*|breitband\w*|glasfaser\w*|kuenstliche[nr]? intelligenz|verwaltungsmodernisierung\w*|registermodernisierung\w*|rechenzentren\w*|mobilfunk(?:ausbau|netz|versorgung|strategie|frequenz)\w*|telekommunikations(?:gesetz|recht|netz|infrastruktur|ausbau)\w*|onlinezugangsgesetz\w*|buerokratie(?:rueckbau|entlastung|abbaugesetz)\w*|buerokratieabbau(?! in (?!deutschland|der|den|bund|behoerden)))\b/,
  haushalt: /\b(?:bundeshaushalt\w*|landeshaushalt\w*|nachtragshaushalt\w*|haushaltsausschuss\w*|haushaltsentwurf\w*|schuldenbremse\w*|haushaltsgesetz\w*)\b|\b(?:bundestag|landtag|senat|bund|landesregierung)\b.{0,80}\bhaushalt\b/,
  finanzen: /\b(?:(?:einkommen|umsatz|erbschaft|vermoegen|grund|gewerbe|koerperschaft)steuer\w*|steuer(?:recht|reform|politik|einnahm|satz|saetz|senkung|erhoehung|freibetrag|betrug|hinterziehung|entlastung|gesetz)\w*|finanzmarkt\w*|banken\w*|bankenaufsicht\w*|finanzaufsicht\w*|jahressteuer\w*|grundfreibetrag\w*|geldwaesche(?:gesetz|bekaempf|praevention|aufsicht|richtlinie)\w*|(?:bekaempfung|verhinderung) (?:der|von) geldwaesche|(?:gesetz|massnahmen|kampf|regeln) gegen geldwaesche|zollverwaltung\w*)\b|\b(?:hoehere|niedrigere|neue|sinkende|steigende)\s+steuern?\b|\b(?:erhoeht|senkt|erhebt)\s+(?:die\s+)?steuern\b/,
  wohnen: /\b(?:miet\w*|wohnung\w*|wohnungs\w*|wohnraum\w*|wohnungsbau\w*|staedtebau\w*)\b/,
  ernaehrung: /\b(?:landwirtschaft\w*|agrar\w*|landwirt\w*|ernaehrung\w*|acker\w*|tierhaltung\w*|lebensmittel\w*)\b/,
  verkehr: /\b(?:verkehr\w*|bahn\w*|schienen\w*|oepnv|autobahn\w*|bundesstrasse\w*)\b/,
  umwelt: /\b(?:klimaschutz\w*|naturschutz\w*|umweltschutz\w*|emission\w*|artenschutz\w*|hochwasser\w*)\b/,
  familie: /\b(?:familien\w*|kinder\w*|kita\w*|jugend\w*|schule\w*|schulen|bildung\w*)\b/,
  forschung: /\b(?:forschung\w*|raumfahrt\w*|wissenschaft\w*|technologie\w*)\b/,
  inneres: /\b(?:polizei\w*|asyl\w*|migration\w*|verfassungsschutz\w*|katastrophenschutz\w*|innere sicherheit)\b/,
  recht: /\b(?:strafrecht\w*|zivilrecht\w*|justiz(?!krimi)\w*|mietrecht\w*|verbraucherschutz\w*)\b/,
  verteidigung: /\b(?:bundeswehr\w*|ruestung\w*|militaer\w*|verteidigung(?:spolitik|sministerium|sausgaben|shaushalt|setat|sbudget|sausschuss|sfaehigkeit|sbuendnis|sfall)\w*|wehrdienst\w*)\b|\b(?:bundesregierung|bundestag|nato)\b.{0,80}\bverteidigung\b/,
  auswaertiges: /\b(?:aussenpolitik\w*|diplomatie\w*|friedensverhandlung\w*)\b/,
  entwicklung: /\b(?:entwicklungszusammenarbeit\w*|entwicklungshilfe\w*|humanitaere hilfe)\b/,
  menschenrechte: /\b(?:menschenrecht\w*|humanitaere hilfe|folter\w*)\b/,
  petitionen: /\bpetition\w*\b/,
  kommunales: /\b(?:kommunal\w*|kommunen?|landkreis\w*|gemeindefinanz\w*)\b/,
  wissenschaft: /\b(?:wissenschaft(?!lich)\w*|hochschul\w*|universitaet\w*)\b/,
  kultur: /\b(?:kultur\w*|medienpolitik\w*|pressefreiheit\w*|rundfunk\w*|filmfoerder\w*)\b/,
  europa: /\b(?:eu recht|eu verordnung\w*|eu richtlinie\w*|europaeische integration)\b/,
  sport: /\b(?:sportfoerder\w*|sportverein\w*|olympia\w*)\b/,
  tourismus: /\b(?:tourismus\w*|reisebranche\w*)\b/
};
// Zusätzliche Fachwörter. Sie zählen nicht, wenn die Überschrift ein anderes Land, Haustiere, Prominente, einen Hackerangriff oder
// (außer bei Innerem) Fußball meldet. Nennt die Meldung deutsche oder europäische Politik oder ist sie ein Dokument des Bundestages,
// zählen sie immer. Die Fachwörter oben bleiben davon unberührt.
const WEITERE_FACHWOERTER = {
  haushalt: /\b(?:bundesetat\w*|neuverschuldung\w*|nettokreditaufnahme\w*|staatsverschuldung\w*|oeffentliche[nr]? schulden|bundesrechnungshof\w*|sondervermoegen(?! der fonds)|haushalts(?:luecke|politik|beratung|plan(?!ung)|loch)\w*|haushaltsplanung(?= (?:des bundes|der (?:bundesregierung|kommunen)|fuer 20\d\d)))\b/,
  finanzen: /\b(?:mehrwertsteuer(?:satz|senkung|erhoehung)?|kapitalertragsteuer\w*|cum (?:cum|ex)|steuer(?:verwaltung|vereinfachung|flucht|oase|ausfaell)\w*|finanzkontrolle schwarzarbeit)\b/,
  digitales: /\b(?:(?:quell)?offene[nr]? software|open source|europaeische[nr]? brieftasche|deutschland app|cybersicherheit(?!sfirma)\w*|netzpolitik\w*|plattformregulierung\w*)\b/,
  umwelt: /\b(?:klima(?:ziel|politik|anpassung|geld)\w*|kohleausstieg\w*|artenvielfalt|biodiversitaet\w*|kohlenstoffspeicher\w*|co2 preis\w*)\b/,
  gesundheit: /\b(?:hausaerztlich\w*|hausaerzte(?:mangel|n)?|landaerzt\w*|aerztemangel\w*|notfallversorgung\w*|hebammen\w*|apotheken(?:reform|versorgung|gesetz|recht|struktur|honorar|betriebsordnung)\w*|arzneimittel(?:gesetz|recht(?!lich)|versorgung|sicherheit|engpass|engpaess|preis(?:bildung|recht|verordnung)|zulassung|politik)\w*)\b/,
  wirtschaft: /\b(?:gaskraftwerk\w*|kraftwerksstrategie\w*|industriestrom\w*|netzausbau\w*|stromnetz\w*|erneuerbare[nr]? energien|gebaeudeenergiegesetz\w*|wirtschafts(?:wachstum|leistung|standort)\w*|bruttoinlandsprodukt\w*|unternehmensinsolvenz\w*|aussenhandel\w*|(?:im|ex)portpreis\w*|strukturwandel\w*|vergabe(?:recht|gesetz|verordnung|beschleunigung)\w*|aussenwirtschafts(?:recht|gesetz|politik|foerderung)\w*|kartellrecht\w*|wettbewerbsrecht\w*|handwerksordnung\w*)\b/,
  wohnen: /\b(?:baugesetzbuch\w*|baurecht(?!lich)\w*|bauleitplan\w*|bauordnung(?!samt|saemter)\w*|wohngeld(?!betr)\w*|stadtentwicklung\w*)\b/,
  familie: /\b(?:elterngeld(?!betr)\w*|elternzeit\w*|unterhaltsvorschuss(?!betr)\w*|mutterschutz\w*|gleichstellungs(?:gesetz|politik|strategie|bericht)\w*|ganztags(?:betreuung|anspruch|ausbau)\w*)\b/,
  inneres: /\b(?:einbuergerung\w*|abschiebung\w*|grenzkontroll\w*|bundeskriminalamt(?:gesetz|es)\w*|fluechtlings(?:politik|aufnahme|unterbringung)\w*|bundespolizei(?:gesetz|recht)\w*|(?<!gegen )(?<!gegen das )(?:aufenthalts|waffen)(?:recht(?!lich)|gesetz)\w*|staatsangehoerigkeits(?:recht|gesetz)\w*|bevoelkerungsschutz\w*)\b/
};
const ANDERSWO = /\bin (?:(?:den|der|dem|ganz) )?(?:usa|vereinigten staaten|schweiz|oesterreich|italien|frankreich|spanien|portugal|polen|tschechien|ungarn|daenemark|schweden|norwegen|finnland|belgien|luxemburg|niederlanden|griechenland|grossbritannien|england|irland|tuerkei|kanada|argentinien|brasilien|mexiko|australien|indien|china|japan|wien|zuerich|paris|london|rom|madrid|warschau|new york)\b|\b(?:haustier\w*|hunden?|katzen?|kuh|kuehen?|pferden?|influencer\w*|(?:von|durch) hackern?|linux mint)\b/;
// „Staatsverschuldung der USA“, „Japans Notenbank“. Nennt die Überschrift auch Deutschland oder Deutsche, geht es um beide.
const ANDERES_LAND = /^(?!.*\bdeutsch).*\b(?:der (?:usa|vereinigten staaten|schweiz|tuerkei|niederlande|ukraine)|(?:oesterreich|italien|frankreich|spanien|portugal|polen|tschechien|ungarn|daenemark|schweden|norwegen|finnland|belgien|griechenland|grossbritannien|england|irland|kanada|argentinien|brasilien|mexiko|australien|indien|china|japan|russland)s)\b/;
const FUSSBALL = /\b(?:fussball\w*|torwart\w*|torhueter\w*|bundesliga\w*)\b/;
const DEUTSCHE_POLITIK = /\b(?:bundes(?:tag|rat|regierung|kabinett|kanzler|gesetz|laender|\w*minister)\w*|deutschland|kabinett|koalition|landtag\w*|landesregierung|\w*fraktion(?:en)?|gesetzentwurf\w*|eu)\b/;
function ausDemBundestag(url) {
  try { return /(?:^|\.)bundestag\.de$/.test(new URL(url).hostname.toLowerCase()); } catch { return false; }
}
const FACHTHEMEN = {
  rente: /\brenten?\w*\b/, pflege: /\bpflege\w*\b/,
  industriearbeitsplaetze: /\bindustriearbeitsplaetz\w*\b/
};
// Wählbare Schwerpunkte, die kein Ausschussname sind. Ohne diese Wörter träfe „Klima“ nur das einzelne Wort, nie „Klimaschutzgesetz“.
// Es gelten dieselben Sperren wie für die zusätzlichen Fachwörter.
const SCHWERPUNKTWOERTER = {
  klima: /\b(?:klima(?:schutz|politik|ziel|wandel|anpassung|geld|krise|neutral|gesetz|gipfel)\w*|kohleausstieg\w*|kohlenstoffspeicher\w*|co2 preis\w*)\b/,
  energie: /\b(?:energie(?:politik|wende|versorgung|preis|gesetz|effizienz)\w*|strompreis\w*|gaspreis\w*|netzentgelt\w*|stromnetz\w*|gaskraftwerk\w*|kraftwerksstrategie\w*|kohleausstieg\w*|erneuerbare[nr]? energien|windkraft\w*|windenergie\w*|atomkraft\w*|kernkraft\w*)\b/,
  migration: /\b(?:asyl\w*|migrations(?:politik|recht|gesetz)\w*|einbuergerung\w*|abschiebung\w*|zuwanderung\w*|einwanderung\w*|fluechtlings(?:politik|aufnahme|unterbringung)\w*)\b/,
  justiz: /\b(?:justiz(?!krimi)\w*|strafrecht\w*|zivilrecht\w*)\b/,
  arbeit: /\b(?:arbeits(?:markt|zeit|schutz|recht|bedingung|losigkeit|losengeld|foerder|vermittl)\w*|mindestlohn\w*|tarif(?:bindung|vertrag|vertraeg|treue)\w*|kurzarbeit\w*)\b/,
  arbeitsmarkt: /\b(?:arbeits(?:losigkeit|losengeld|foerder|vermittl)\w*|arbeitsmarkt\w+|kurzarbeit\w*|fachkraeftemangel\w*)\b/
};
// Zwei Schwerpunkte heißen anders als ihr Ausschuss, meinen aber dasselbe Fach.
const SCHWERPUNKTFACH = { digitalisierung: "digitales", steuern: "finanzen" };
// Berlin ist auch Regierungssitz. Empfängt der Bund dort Gäste oder eröffnet er eine Ausstellung, betrifft das nicht das Land Berlin.
// Im Zweifel bleibt der Landesbezug: Er fällt nur weg, wenn ein Satz Bundesakteur oder Staatsgast, Termin und „in Berlin“ zusammen nennt
// und die Meldung kein Wort zu Land, Bezirk oder Geld enthält. Weitere Sätze verlieren „in Berlin“ nur, wenn auch sie einen Termin nennen.
const BUND_AKTEUR = /\b(?:bundes(?:kanzler|praesident|regierung|tagspraesident|\w*minister)\w*|kulturstaatsminister\w*|staatspraesident\w*|premierminister\w*|praesident\w* des europaeischen rates|e3)\b/;
const HAUPTSTADTTERMIN = /\b(?:empfaeng(?:t|en)|empfing(?:en)?|empfang(?:en)?|begruess(?:t|te|ten|en)|(?:staats|antritts)?besuch(?:s|es|e|t|te|ten)?|treffen|trafen|gipfel(?:treffen)?|festakt\w*|gedenk(?:feier|stunde|veranstaltung)\w*|ausstellung|\w*konferenz|sitzung)\b|\bbundes(?:kanzler|praesident|\w*minister)(?:in)?(?: \w+){0,2} (?:trifft|traf)\b/;
const LANDESSACHE = /\b(?:senat\w*|bezirk\w*|abgeordnetenhaus\w*|landes\w+|land berlin|berliner\w*|(?:bezirks)?buergermeister\w*|\w*geld(?:er|ern)?|euro|million\w*|milliard\w*|mittel|\w*foerder\w*|finanzier\w*|zuschu\w*|sparpaket\w*|\w*kuerz(?:t|te|ten|en|ung|ungen)|streich\w*|gestrichen)\b/;
const NUR_ORT = /\b(?:in|nach) berlin\b(?! (?:und|mitte)\b)/g;
// „Staatsbibliothek zu Berlin“ und das gemeinsame Statistikamt tragen den Landesnamen nur im eigenen Namen.
const NUR_NAME = /\b(?:staatsbibliothek zu berlin|statistik berlin brandenburg)\b/g;
// Kein Satzende nach Datum („19. November“) und gängigen Abkürzungen.
const SATZENDE = /(?<!\d|\b(?:Dr|Prof|St|Nr|ca|bzw))[.!?]\s+|\n+/u;
function berlinNurAlsOrt(sachangaben, bundestag) {
  const saetze = sachangaben.flatMap(t => String(t).split(SATZENDE)).map(norm);
  // „Berlin-Friedrichshain“ nennt einen Ortsteil, „in Berlin“ nur die Stadt.
  const ortsteil = sachangaben.some(t => /Berlin\s?[-–]\s?(?!Brandenburg)\p{Lu}/u.test(t));
  return !bundestag && !ortsteil && !saetze.some(t => LANDESSACHE.test(t))
    && saetze.some(t => HAUPTSTADTTERMIN.test(t) && t.search(NUR_ORT) >= 0
      // Glückwunschschreiben: „Ich freue mich darauf, Sie bald in Berlin begrüßen zu dürfen.“
      && (BUND_AKTEUR.test(t) || (/\bin berlin (?:begruessen|empfangen) zu (?:duerfen|koennen)\b/.test(t) && saetze.some(s => BUND_AKTEUR.test(s)))));
}
function landtext(feld, nurOrt) {
  const satz = t => nurOrt && HAUPTSTADTTERMIN.test(norm(t)) ? norm(t).replace(NUR_ORT, " ") : norm(t);
  return String(feld).split(SATZENDE).map(satz).join(" ").replace(NUR_NAME, " ");
}
const LANDESNAMEN = new Set(LAENDER.map(l => norm(l.name)));
function kontext(p = {}) {
  return {
    haupt: list(p.committees || p.ausschuesse || p.committee),
    stellvertretung: list(p.deputyCommittees || p.stellvertretende_ausschuesse),
    aufgabe: list(p.reportingTopics || p.berichterstatter_themen),
    thema: themen.activeTopics(p),
    wahlkreis: list(p.constituency || p.wahlkreis),
    region: list(p.state || p.bundesland),
    regionaleThemen: list(p.regionalTopics || p.regionale_themen),
    interessen: [...new Set([...list(p.regionalInterests || p.regionale_interessen), ...list(p.location)])],
    ebene: p.parliamentType || p.politische_ebene || p.politicalLevel || null,
    prioritaeten: themen.activePriorities(p)
  };
}
function hashProfil(p) {
  const qualitaet = require("./lage-textqualitaet");
  return hash({ version: VERSION, kontext: kontext(p),
    modell: qualitaet.modellProfilKontext(p), bindungen: qualitaet.mandatsbezugAuswahl(p) });
}
function spezifisch(wert, text) {
  const phrase = norm(wert);
  const tokens = phrase.split(" ").filter(w => w.length >= 2 && !GENERISCH.has(w));
  if (!tokens.length) return null;
  // Kein künstlicher Bezug über ein einziges gemeinsames Wort einer langen
  // Profilbeschreibung. Zusammengesetzte Wahlkreisnamen dürfen einzeln treffen.
  const stamm = w => w.length >= 7 ? w.replace(/(?:ern|en|er|es|e|s)$/, "") : w;
  const woerter = text.split(/\W+/).map(stamm);
  if (tokens.every(w => woerter.includes(stamm(w)))) return phrase;
  return null;
}
function nenntWoertlich(name, felder) {
  // „Mitte 7. Januar“ ist ein Datum, nicht der Wahlkreis „Mitte 7“.
  const muster = new RegExp(`(?<![\\p{L}\\d])${name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\d])(?!\\.\\s*(?:\\d|${MONATE}))`, "iu");
  return felder.some(t => muster.test(String(t)));
}
// Der Berliner Bezirk Mitte zählt nur mit Ortsangabe. „Berlin Mitte Januar“ bleibt eine Zeitangabe.
const MONATE = "jan|feb|mär|apr|mai|jun|jul|aug|sep|okt|nov|dez";
const BEZIRK_MITTE = new RegExp(`(?<![\\p{L}\\d])(?:Berlin\\s?[-–]\\s?Mitte|Bezirk(?:s|es)?(?:amt(?:s|es)?)?\\s+(?:Berlin[-\\s])?Mitte|Berlin\\s+Mitte(?!\\s+(?:\\d|des|der|dieser|diese[sn]|nächste|kommende|${MONATE})))(?![\\p{L}\\d])`, "iu");
function nenntBerlinMitte(wahlkreis, profile, felder) {
  const name = norm(wahlkreis), berlin = name.startsWith("berlin ") || norm(profile.state || profile.bundesland) === "berlin";
  return berlin && /^(?:berlin )?mitte(?: \d+)?$/.test(name) && felder.some(t => BEZIRK_MITTE.test(String(t)));
}
function direkterAusschuss(wert, felder) {
  // Die gespeicherte Bezeichnung muss als zusammenhaengender Ausschussname
  // im Sachtext stehen. Einzelne Fachwoerter wie Haushalt reichen hier nicht.
  const name = norm(wert);
  if (!name) return null;
  const muster = /ausschuss/.test(name)
    ? name.replace(/ausschuss\b/g, "ausschuss(?:es)?")
    : "ausschuss(?:es)? fuer " + name;
  return felder.map(t => new RegExp("\\b" + muster + "\\b").exec(t)?.[0]).find(Boolean) || null;
}
function breitesAufgabenfeld(wert, p) {
  const name = norm(wert), key = committeeMatchKey(wert);
  if (!FAECHER[key]) return false;
  const bereinigt = v => norm(v).replace(/^ausschuss(?: fuer| zur| zum)?\s+/u, "").replace(/\s*ausschuss$/u, "");
  return !name.split(" ").some(w => w.length >= 2 && !GENERISCH.has(w))
    || name === norm(key) || /ausschuss/u.test(name)
    || [...p.haupt, ...p.stellvertretung].some(v => bereinigt(v) === bereinigt(wert));
}
function sachthema(titel, anker) {
  if (/\bmindestlohn\w*/u.test(anker) && /\bniedriglohn\w*/u.test(norm(titel))) return "Die Entwicklung im Niedriglohnsektor";
  if (/\bgewebespend\w*/u.test(anker)) return "Das Thema Gewebespende";
  if (/\borganspend\w*/u.test(anker)) return /\bregelung\b|\bwiderspruchsregelung\b/u.test(norm(titel))
    ? "Die Regelung zur Organspende" : "Das Thema Organspende";
  if (/\barbeitsfoerder\w*/u.test(anker)) return "Das Thema Arbeitsförderung";
  if (/\barbeitsvermittl\w*/u.test(anker)) return "Das Thema Arbeitsvermittlung";
  if (/\btarifbindung\w*/u.test(anker)
    || (/\bgewerkschaft\w*/u.test(anker) && /\btarifbindung\w*/u.test(norm(titel)))) return "Der Sachstand zur Tarifbindung";
  return "Der Vorgang";
}
function bewerte(ko = {}, profile = {}) {
  const p = kontext(profile);
  // Keine Empfehlungen, allgemeine Wichtigkeit, Partei oder Quellennamen.
  const sachangaben = [ko.headline, ko.was_ist_passiert, ko.wer_ist_betroffen].filter(Boolean);
  const originalfelder = sachangaben.map(norm);
  const sachfelder = originalfelder
    // Mehrdeutige Wörter allein sind keine Fachaufgabe. Dies betrifft auch
    // wörtlich passende Quellen, nicht nur zufällige technische Vektortreffer.
    .map(t => t.replace(/\bpflege\s+(?:(?:der|von|des|einer|eines|den)\s+){0,2}(?:park\w*|garten\w*|gruenanlag\w*|software\w*|daten\w*|landschaft\w*)\b/g, " "))
    .map(t => t.replace(/\bverteidigung\s+(?:(?:der|von|des|einer|eines|den)\s+){0,2}(?:dissertation\w*|doktorarbeit\w*|abschlussarbeit\w*|masterarbeit\w*|thesis)\b/g, " "))
    .map(t => t.replace(/\bbildung\s+(?:der|einer|des|eines)\s+(?:(?:neuen?|kuenftigen?)\s+)?(?:bundesregierung|landesregierung|regierung|koalition|kabinetts|fraktion|ausschusses)\b/g, " "));
  // Explizite mehrteilige Fachaufgaben behalten ihren vollständigen Kontext:
  // etwa eine wissenschaftliche Aufgabe zu Dissertationen statt Militärpolitik.
  // „Die Wirtschaft“ steht in jeder zweiten Meldung. Das Thema Wirtschaft braucht ein Fachwort.
  const direkt = wert => norm(wert) === "wirtschaft" ? null : (norm(wert).split(" ").filter(w => w.length >= 2 && !GENERISCH.has(w)).length > 1
    ? originalfelder : sachfelder).map(t => spezifisch(wert, t)).find(Boolean);
  const sachtext = sachfelder.join(" . ");
  const titel = norm(ko.headline);
  const politik = ausDemBundestag(ko.best_source_url) || DEUTSCHE_POLITIK.test(originalfelder.join(" . "));
  const gesperrt = key => !politik && (ANDERSWO.test(titel) || ANDERES_LAND.test(titel) || (key !== "inneres" && FUSSBALL.test(titel)));
  const fachwort = key => FAECHER[key]?.exec(sachtext)?.[0]
    || (!gesperrt(key) && WEITERE_FACHWOERTER[key]?.exec(sachtext)?.[0]);
  const quellfachanker = (key, wert) => {
    // Der gemeinsame Ausschussschlüssel macht reine Bildung nicht zur Familienzuständigkeit.
    if (key === "familie" && !/\bfamilie(?:npolitik)?\b/u.test(norm(wert))) return null;
    return sachangaben.map(feld => fachankerAusOriginal(key, feld)).find(Boolean);
  };
  const analysen = [...list(ko.policy_field), ...list(ko.tags)].map(norm);
  const belege = [];
  const add = (art, wert, gewicht, anknuepfung) => belege.push({ art, wert, gewicht, anknuepfung,
    sachthema: sachthema(ko.headline, anknuepfung) });
  const pruefe = (art, werte, gewicht, ausschuss = false) => {
    for (const wert of werte) {
      const key = committeeMatchKey(wert);
      const breitesFeld = art === "aufgabe" && breitesAufgabenfeld(wert, p);
      let anker = null;
      if (ausschuss) {
        // Fachanker und ausdruecklicher Ausschussname sind additive Nachweise.
        // Dieselbe Pruefung muss anschliessend auch der Originalquelle gelingen.
        anker = fachwort(key) || quellfachanker(key, wert) || null;
        if (!anker) anker = direkterAusschuss(wert, originalfelder);
        if (!anker && !FAECHER[key]) anker = direkt(wert);
      } else {
        anker = direkt(wert);
        if (!anker) anker = FACHTHEMEN[norm(wert)]?.exec(sachtext)?.[0] || null;
        if (!anker && art === "thema") anker = (!gesperrt() && SCHWERPUNKTWOERTER[norm(wert)]?.exec(sachtext)?.[0])
          || fachwort(SCHWERPUNKTFACH[norm(wert)]) || null;
        // Eine allgemeine Fachzuordnung ist kein Nachweis einer konkreten
        // Berichterstatteraufgabe. Spezialaufgaben brauchen ihren eigenen Anker.
        if (!anker && FAECHER[key] && norm(wert).split(" ").length <= 4 && (art !== "aufgabe" || breitesFeld))
          anker = fachwort(key) || quellfachanker(key, wert) || null;
        if (!anker && art === "thema" && norm(wert) === "bildung und familie")
          anker = quellfachanker("familie", wert) || null;
      }
      // Vorhandene strukturierte Fachanalyse darf eine passende Sachhandlung
      // erschließen, aber keine generische Einordnung allein veröffentlichen.
      if (!anker && sachtext && analysen.some(t => t === norm(wert))
        && !GENERISCH.has(norm(wert))) anker = norm(wert);
      if (anker) add(breitesFeld ? "fachgebiet" : art, wert, breitesFeld ? 40 : gewicht, anker);
    }
  };
  pruefe("aufgabe", p.aufgabe, 100);
  pruefe("haupt", p.haupt, 80, true);
  pruefe("thema", [...p.thema, ...p.regionaleThemen], 75);
  // Konkrete regionale Fachinteressen bleiben von der Hauptzuständigkeit
  // getrennt. Parteien und allgemeine Orts-/Quellenmetadaten stehen hier nie.
  for (const wert of p.interessen) {
    const anker = direkt(wert);
    if (anker) add("interesse", wert, 45, anker);
  }
  pruefe("stellvertretung", p.stellvertretung, 50, true);
  // Region nur aus Sachverhalt/Betroffenen, niemals Verlag oder Sitz der Quelle.
  const nurOrt = berlinNurAlsOrt(sachangaben, ausDemBundestag(ko.best_source_url));
  const landfelder = sachangaben.map(t => landtext(t, nurOrt));
  for (const [art, werte, gewicht] of [["wahlkreis", p.wahlkreis, 70], ["region", p.region, 30]]) {
    for (const wert of werte) {
      const teile = wert.split(/[-–]/).map(v => v.trim()).filter(v => norm(v).length >= 5)
        // „Berlin“ aus „Berlin-Reinickendorf“ nennt nur das Land, „Mitte“ steht auch in „Mitte Januar“.
        // Beides belegt den Wahlkreis erst mit dem vollen Namen.
        .filter(v => art !== "wahlkreis" || !LANDESNAMEN.has(norm(v)) && !/^mitte(?: \d+)?$/.test(norm(v)));
      const anker = (art === "region" ? landfelder : sachfelder).flatMap(t => teile.map(v => spezifisch(v, t))).find(Boolean)
        || (art === "wahlkreis" && (nenntWoertlich(wert, sachangaben) || nenntBerlinMitte(wert, profile, sachangaben)) ? norm(wert) : null);
      if (anker) add(art, wert, gewicht, anker);
    }
  }
  // Indirekte Wirkung braucht BEIDE Enden im selben Sachfeld: Energiekosten
  // UND konkrete industrielle Betroffenheit. Keine freie Assoziationskette.
  const industrie = [...p.thema, ...p.aufgabe, ...p.interessen].find(v => /industriearbeitsplaetz|stahlindustrie|industrie.*beschaeftig/.test(norm(v)));
  if (industrie && sachfelder.some(t => /\b(?:energiepreis\w*|strompreis\w*|gaspreis\w*|energiekosten\w*|netzentgelt\w*)\b/.test(t)
    && /\b(?:industrie\w*|stahlwerk\w*|produktionsbetrieb\w*|produzierende\w*)\b/.test(t)))
    add("indirekt", industrie, 60, "Energiekosten für Industriebetriebe");
  return ergebnis(belege, profile);
}
// Ein konkreter Bezug ist mehr als dasselbe Fachgebiet: Wahlkreis, Land, regionales Interesse, eine benannte Fachaufgabe
// oder ein wörtlich genannter eigener Schwerpunkt. Ein Fachwort wie „Beschäftigte“ allein genügt nicht.
function konkreterBezug(ko, profile) {
  return bewerte(ko, profile).belege.some(b => ["wahlkreis", "region", "interesse", "aufgabe"].includes(b.art)
    || (b.art === "thema" && !FAECHER[committeeMatchKey(b.wert)] && b.anknuepfung === norm(b.wert)));
}
function ergebnis(belege, profile) {
  belege.sort((a,b) => b.gewicht - a.gewicht);
  const erster = belege[0];
  const labels = { haupt: "Ihre Hauptzuständigkeit", stellvertretung: "Ihre Stellvertretung", aufgabe: "Ihre konkrete Fachaufgabe",
    fachgebiet: "Ihr Fachgebiet", thema: "Ihr Fachthema", interesse: "Ihr regionales Fachinteresse", wahlkreis: "Ihr Wahlkreis", region: "Ihr Bundesland", indirekt: "Indirekter Bezug zu Ihrem Schwerpunkt" };
  // Nur sachlich bestaetigte Themenbelege duerfen die Prioritaet verstaerken.
  // Auch bei einem zusaetzlichen Ausschussbeleg bleibt die Themenwahl wirksam.
  const prioritaet = themen.matchedPriority(profile, belege.filter(b => b.art === "thema").map(b => b.wert));
  const ausschuss = erster && (/ausschuss/iu.test(erster.wert) ? erster.wert : `Ausschuss für ${erster.wert}`);
  const fachgebiet = ausschuss && `das Fachgebiet des ${ausschuss.replace(/^\p{L}*ausschuss\b/iu, "$&es")}`;
  const gegenstand = erster?.sachthema || "Der Vorgang";
  const rollen = erster && {
    haupt: `${gegenstand} fällt in ${fachgebiet}.`,
    stellvertretung: `${gegenstand} berührt ${fachgebiet}.`,
    aufgabe: `${gegenstand} betrifft Ihre Fachaufgabe „${erster.wert}“.`,
    fachgebiet: `${gegenstand} betrifft Ihr Fachgebiet „${erster.wert}“.`,
    thema: `${gegenstand} gehört zu Ihrem Schwerpunkt „${erster.wert}“.`,
    interesse: `${gegenstand} betrifft Ihr regionales Interesse „${erster.wert}“.`,
    wahlkreis: `${gegenstand} betrifft Ihren Wahlkreis „${erster.wert}“.`,
    region: `${gegenstand} betrifft Ihr Bundesland „${erster.wert}“.`,
    indirekt: `Die Energiekosten der betroffenen Betriebe berühren Ihren Schwerpunkt „${erster.wert}“.`
  };
  return { passt: Boolean(erster), gewicht: (erster?.gewicht || 0) + (erster ? (prioritaet - 1) * 2.5 : 0), belege,
    erklaerung: erster ? { satz: rollen[erster.art],
      belege: belege.slice(0, 4).map(b => ({ art: b.art, text: `${labels[b.art]}: ${b.wert}` })) } : null };
}
function auswahl(kos, profile) {
  return kos.map((ko, index) => ({ ko, index, bezug: bewerte(ko, profile) })).filter(r => r.bezug.passt)
    .sort((a,b) => b.bezug.gewicht - a.bezug.gewicht || a.index - b.index)
    .map(r => ({ ...r.ko, relevanz_erklaerung: r.bezug.erklaerung }));
}
function mitQuellenbezug(kos, profile, sources) {
  return kos.flatMap(ko => {
    const kriterien = bewerte(ko, profile).belege;
    const quellenBelege = (sources[ko.vorgang_id] || []).map(raw => require("./quellen-auszug").geleseneQuelle(raw))
      .flatMap(d => bewerte({ headline: d.title, best_source_url: d.canonical_url || d.url,
        was_ist_passiert: require("./quellen-auszug").institutionellerMetatext(d.summary) ? "" : d.summary }, profile).belege)
      .filter(b => kriterien.some(k => k.art === b.art && k.wert === b.wert));
    const bezug = ergebnis(quellenBelege, profile);
    return bezug.passt ? [{ ...ko, relevanz_erklaerung: bezug.erklaerung }] : [];
  });
}
// Warum steht eine ältere Vorlage heute in der Lage? Derselbe geprüfte Satz wie im Briefing,
// aus den Quellen der Karte, dem übergebenen Profil und der Uhr des Lesers. Auswahl und Reihenfolge ändert er nicht.
function mitUeberweisung(erklaerung, quellen, profile, jetzt) {
  const satz = require("./dip-quellfelder").eigeneUeberweisungAusQuellen(quellen, profile, jetzt)?.satz;
  return satz ? { belege: [], ...erklaerung, satz: [erklaerung?.satz, satz].filter(Boolean).join(" ") } : erklaerung;
}
module.exports = { VERSION, bewerte, konkreterBezug, auswahl, hashProfil, mitQuellenbezug, mitUeberweisung, ausBelegen: ergebnis };
