"use strict";

// Helmut — Vorgangsidentitaet (Ankerbildung, Clusterbildung, Vorgangskennung).
// =============================================================================
// REINE LOGIK: kein Netz, keine KI, keine Datenbank, kein Zufall, keine Uhr
// (jede Zeitangabe kommt als Parameter herein). Damit ist jede Entscheidung
// dieses Moduls reproduzierbar und einzeln testbar.
//
// WARUM ES DIESES MODUL GIBT (Betriebsbefund B4, docs/befund-csd-2026-vorgangsverlust.md):
// Die alte Vorgangsbildung in understanding.js hat drei Aufgaben in drei Zeilen
// vermischt und dabei politisch relevante Ereignisse lautlos verloren:
//
//   V1  anchorTokens() verlangte >= 8 Zeichen. Die Leitvokabeln eines Ereignisses
//       ("CSD", "Berlin", "Angriff", "Merz", "Wegner", "Polizei") sind kuerzer —
//       ein solches Ereignis konnte STRUKTURELL keinen eigenen Vorgang bilden.
//   V2  anchorsMatch() verglich per Teilstring (a.includes(b)). Ueber ein
//       Allerweltswort ("menschen") landeten fachfremde Dokumente im selben
//       Vorgang — dieselbe Konstruktion, die als F-3 den Recovery-Pfad zerstoert hat.
//   V3  deriveVorgangId() reduzierte einen Cluster auf EIN Wort. Diese Kennung war
//       zugleich fachliche Identitaet UND technischer Eindeutigkeitsschluessel.
//       Traf das Wort einen aelteren, fachfremden Vorgang, galt das neue Ereignis
//       als "schon verstanden".
//
// LEITENTSCHEIDUNG DIESES MODULS: fachliche Identitaet und technische
// Eindeutigkeit werden getrennt.
//   - Die KENNUNG (deriveVorgangId) ist ein VORSCHLAG. Sie traegt Themenwurzel,
//     Ereignistag und eine Kurzpruefsumme der Ankermenge und ist damit zwischen
//     verschiedenen Ereignissen praktisch kollisionsfrei.
//   - Ob zwei Dokumentmengen DERSELBE Vorgang sind, entscheidet nicht der
//     Zeichenkettenvergleich der Kennung, sondern der Belegvergleich
//     (sameVorgang): Ankerueberdeckung + Zeitfenster + Jahres-/Datumskonflikt.
//     Das passiert in understanding.js gegen echte Kandidaten aus der Datenbank.
// Eine gleiche Kennung bedeutet deshalb NIE mehr "ignoriere das neue Dokument".
//
// BEWUSSTE GRENZEN (ehrlich, nicht kaschiert):
//   - Zwei verschiedene Ereignisse am selben Ort, im selben Crawl-Stapel, ohne
//     jede Zeitangabe im Text und mit gleichem Vokabular sind hier nicht
//     trennbar. Getrennt werden sie ueber den Ereignistag in der Kennung, sobald
//     sie in verschiedenen Laeufen ankommen — und ueber Jahres-/Datumsangaben im
//     Text, wenn welche vorhanden sind (haeufigster Realfall: historischer
//     Rueckblick vs. aktuelles Ereignis).
//   - Zusammenhangskomponenten koennen ketten (A~B, B~C, aber A!~C). Die
//     Zwei-Anker-Regel macht das selten; gegen Restketten wirkt die Kernanker-
//     Nachpruefung in clusterRawDocuments.

const crypto = require("crypto");
// HOTFIX B4-4: Herausgebernamen duerfen niemals Vorgangsidentitaet erzeugen.
// Begruendung, Messwerte und verworfene Alternativen stehen im Modul selbst.
const { istHerausgeberAnker, titelRumpf, herausgeberWoerter } = require("./herausgeber");

// --- Schwellenwerte (an einer Stelle, damit sie messbar und aenderbar sind) ---

// Mindestlaenge eines normalen Wortankers. 8 (alt) war auf deutsche Komposita
// zugeschnitten und blind fuer Ereignisvokabular; 5 traegt "merz" nicht, aber
// "berlin", "wegner", "polizei", "angriff".
const ANCHOR_MIN_LEN = 5;

// Kurzformen/Abkuerzungen sind starke Identitaetstraeger und fast immer kurz
// ("CSD", "AfD", "EuGH", "BSW"). Sie werden ueber die GROSSSCHREIBUNG im
// Originaltext erkannt, nicht ueber die Laenge.
const ACRONYM_MIN_LEN = 3;
const ACRONYM_MAX_LEN = 6;

// Komposit-Enthalten ("Tariftreuegesetz" in "Bundestariftreuegesetz") bleibt
// erlaubt — aber erst ab einer echten Wortwurzel. Genau diese Untergrenze fehlte:
// mit ihr kann "menschen" (8) nicht mehr in "menschenmenge" hineinmatchen.
const COMPOUND_MIN_LEN = 10;

// Flexion/Ableitung am Wortanfang: berlin ~ berlins ~ berliner, angriff ~ angriffe.
const PREFIX_MAX_DELTA = 3;

// BEWEISGEWICHT statt blosser Ankerzahl. Ein einzelnes gemeinsames
// Allerweltswort reicht nicht mehr (das ist die eigentliche Reparatur von V2) —
// aber ein einzelner sehr spezifischer Beleg genuegt. Bewertung je Ankerpaar:
//   Gewicht 2  ein sehr langer, nicht generischer Anker stimmt exakt ueberein
//              ODER eine Abkuerzung stimmt exakt ueberein ("CSD")
//              ODER ein Wort steckt als Wurzel in einem Kompositum des anderen
//              Textes ("Tariftreue" in "Tariftreuegesetz") — deutsche Komposita
//              sind hochspezifisch, das ist ein starker Beleg
//   Gewicht 1  jeder andere Treffer (gleiches Wort, Flexionsform)
// Zusammengehoerigkeit ab MIN_BEWEISGEWICHT.
//
// HOTFIX B4-3: das Gewicht wird NICHT mehr je Rohtreffer summiert, sondern je
// BEWEISFAMILIE (siehe unten). Sonst zaehlen zwei Flexionsformen desselben Wortes
// als zwei unabhaengige Belege — genau der Production-Fehler vom 2026-07-27.
const MIN_BEWEISGEWICHT = 2;

// Ein Anker mit 3 oder 4 Zeichen kann STRUKTURELL nur eine Abkuerzung sein:
// normale Woerter brauchen ANCHOR_MIN_LEN (5), Jahreszahlen werden vorher
// abgefangen. Abkuerzungen sind die staerksten Identitaetstraeger der politischen
// Berichterstattung ("CSD", "AfD", "EuGH"), tragen aber wegen ihrer Kuerze nie
// die Laengenschwelle STRONG_ANCHOR_LEN. Ohne diese Regel waere "CSD" ein
// schwaecherer Beleg als ein beliebiges zwoelfbuchstabiges Wort.
const ACRONYM_STRONG_MAX_LEN = 4;

// AUSNAHME zur Abkuerzungsregel: Kuerzel, die in praktisch jeder politischen
// Meldung vorkommen (Parteien, Fraktionen, Sender, Agenturen, Staatenbloecke).
// Sie sind spezifisch, beschreiben aber kein EREIGNIS — "beide Meldungen nennen
// die SPD" darf niemals allein eine Vorgangsidentitaet beweisen. Sie behalten
// deshalb Gewicht 1 und bleiben damit ein ZUSATZbeleg.
const HAEUFIGE_ABKUERZUNGEN = new Set([
  "spd", "cdu", "csu", "afd", "fdp", "bsw", "npd", "mdb", "mdl", "mdep",
  "ard", "zdf", "dpa", "afp", "rbb", "mdr", "wdr", "ndr", "swr", "brd", "ddr",
  "eu", "usa", "uno", "nato", "bund", "bmi"
]);

// Ab dieser Laenge gilt ein exakt gleicher, nicht generischer Anker allein als
// Beleg ("vergesellschaftung", "emissionshandel").
const STRONG_ANCHOR_LEN = 12;

// Ein Nachrichtenzyklus. Liegen zwei Meldungen weiter auseinander, ist ein
// gemeinsames Ereignis nicht mehr die naheliegende Erklaerung -> hoehere
// Beweislast. Belegter Grenzfall: zwei Fahrzeugangriffe in Berlin an
// aufeinanderfolgenden Tagen teilen "Berlin" und "Fahrzeug" — das genuegt
// innerhalb eines Zyklus, ueber einen Tag hinaus aber nicht.
// Ein sich entwickelndes Ereignis bleibt trotzdem zusammen: seine Meldungen
// tragen typischerweise drei und mehr gemeinsame Sachanker und haengen ausserdem
// ueber die zeitlich naeher liegenden Zwischenmeldungen aneinander.
const EVENT_WINDOW_HOURS = 24;
const FERN_MIN_BEWEISGEWICHT = 3;

// SICHERHEITSVENTIL gegen Digest-Cluster INNERHALB EINES LAUFS.
// EHRLICHE GRENZE (Production-Befund B4-2, 2026-07-27): dieses Ventil begrenzt
// nur die Clusterbildung eines einzelnen Laufs. Es begrenzt NICHT, wie viele
// Dokumente ein bereits bestehender Vorgang ueber resolveVorgang()/sameVorgang()
// ueber Laufe hinweg einsammelt — dort waechst ein thematisch gemischter Vorgang
// selbstverstaerkend weiter (gemessen: 13 -> 65 Dokumente in einem Lauf).
// Die Korrektur ist ein eigener Sprint: docs/befund-csd-2026-vorgangsverlust.md §12b.
// Zusammenhangskomponenten koennen ueber
// Ketten wachsen (A~B, B~C, aber A!~C). Ein Cluster aus Dutzenden Dokumenten
// ergaebe EIN Knowledge Object aus einem Prompt, der nur die ersten zwoelf
// Dokumente sieht — also genau den Multi-Themen-Digest, der als F-3 schon einmal
// einen Production-Rueckrollfall verursacht hat (CURRENT_STATE.md §5). Ab dieser
// Groesse wird die Komponente deshalb an ihrem staerksten Dokument neu gebunden:
// drin bleibt nur, wer eine DIREKTE Kante dorthin hat, der Rest wird erneut
// geclustert. Deterministisch, reihenfolgeunabhaengig, endlich.
const MAX_CLUSTER_DOKUMENTE = 60;

// Historischer Rueckblick vs. aktuelles Ereignis: erst ab diesem Jahresabstand
// gelten zwei Texte als verschiedene Zeitraeume. 1 Jahr Abstand waere zu streng —
// ein Jahreswechsel zwischen Ereignis und Bericht ist voellig normal.
const JAHRESABSTAND_TRENNT = 2;

// Generische Begriffe: duerfen mitzaehlen, aber nie ALLEIN Identitaet stiften und
// nie Themenwurzel einer Kennung werden. Bewusst kurz gehalten und auf Woerter
// beschraenkt, die in der politischen Berichterstattung praktisch jeden Text
// treffen. KEIN Sachbegriff steht hier ("bundestag", "minister" bleiben gueltig).
const GENERISCHE_ANKER = new Set([
  // Ein Politikfeld verbindet weder Kapitalaufnahme, Ausweis-App noch
  // Gesundheitsamtssoftware zu demselben Ereignis. Konkrete gemeinsame
  // Sachanker bleiben erforderlich; das Feld allein traegt kein Beweisgewicht.
  "digitalisierung",
  "menschen", "personen", "deutschland", "deutsche", "deutschen", "millionen",
  // Geographische Gattung, kein Ereignis: "US-Bundesstaat Texas" ist kein
  // Beleg fuer "Bundesstaatsanwaltschaft" (Production 10.09.). Der volle
  // Justizbegriff bleibt spezifisch; nur die Gattungsformen sind generisch.
  "bundesstaat", "bundesstaaten", "bundesstaates",
  "milliarden", "prozent", "jahren", "jahre", "wochen", "monate", "montag",
  "dienstag", "mittwoch", "donnerstag", "freitag", "samstag", "sonntag",
  "aktuell", "aktuelle", "aktuellen", "wichtig", "wichtige", "wichtigsten",
  "sollen", "sollten", "koennen", "wurden", "worden", "werden", "haben",
  "gegeben", "gegenueber", "weitere", "weiteren", "erneut", "wieder",
  "berichte", "berichtet", "meldung", "meldungen", "nachrichten", "liveblog",
  "interview", "kommentar", "analyse", "ueberblick", "zusammenfassung",
  // Lang, aber inhaltsleer: wuerden sonst allein Identitaet stiften (>= 12 Zeichen).
  "gesellschaft", "entscheidung", "entscheidungen", "diskussion", "diskussionen",
  "bevoelkerung", "oeffentlichkeit", "zusammenarbeit", "unterstuetzung",
  "veranstaltung", "moeglichkeiten", "entwicklung", "entwicklungen",
  "zusammenhang", "hintergrund", "bundesweit", "voraussetzungen",
  // Politische Fuellwoerter: kommen in fast jeder Meldung vor und beschreiben
  // keinen Vorgang. Sie zaehlen weiter als ZUSATZbeleg, koennen aber keine
  // Zusammenfuehrung mehr allein tragen.
  "vorhaben", "vorhabens", "massnahme", "massnahmen", "thema", "themen",
  "bereich", "bereiche", "punkte", "vorschlag", "vorschlaege", "forderung",
  "forderungen", "kritik", "debatte", "reaktion", "reaktionen", "ergebnis",
  "ergebnisse", "beispiel", "ueberblick", "hinweis", "hinweise"
]);

// HOTFIX B4-3 — Funktionswoerter ab 5 Zeichen. Sie passieren die Ankerbildung
// strukturell, beschreiben aber keinen Sachverhalt; im Production-Fehlurteil vom
// 2026-07-27 stand "wegen" als vollwertiger Beleg in der Beweisliste des
// Bestandsvorgangs. Bewusst eine kurze, aufgezaehlte Liste — keine Wortartlogik.
//
// BEWUSST EINE ZWEITE MENGE und keine Erweiterung von GENERISCHE_ANKER: die
// beiden Mengen haben verschiedene Aufgaben. GENERISCHE_ANKER steuert zusaetzlich
// die Dokumentauswahl fuer den KI-Prompt (dort zaehlt Faktenabdeckung, und die
// ist am echten CSD-Stapel gemessen). Diese Menge wirkt AUSSCHLIESSLICH auf die
// Beweiskraft in der Vorgangsidentitaet.
//
// HOTFIX B4-4 — NACHTRAG aus der Production-Analyse: Funktionswoerter unter
// 5 Zeichen kommen ueber die ABKUERZUNGSREGEL doch in die Ankermenge, sobald sie
// in Grossbuchstaben geschrieben sind. Genau das passiert in Zeitungsnamen:
// "DIE ZEIT" erzeugte die Anker "die" und "zeit", und "die" galt als
// dreibuchstabige Abkuerzung sogar als STARKER Beleg (Gewicht 2). Read-only in
// Production nachgewiesen: der Kern von `vg-zeit-20260311-030001` (26 Dokumente)
// bestand aus ["bundesregierung", "die", "zeit"]. Diese Woerter tragen in JEDER
// Schreibweise nichts zur Identitaet bei.
const GENERISCHE_FUNKTIONSWOERTER = new Set([
  "der", "die", "das", "den", "dem", "des", "ein", "und", "oder", "aber",
  "fuer", "für", "mit", "von", "aus", "auf", "ist", "sind", "wir", "ihr", "neu",
  "wegen", "gegen", "unter", "ueber", "über", "durch", "zwischen", "waehrend",
  "während", "nicht", "mehrere", "mehreren", "einen", "einem", "eines", "einer",
  "diese", "dieser", "diesem", "diesen", "seine", "seiner", "seinen", "ihrer",
  "ihren", "sagte", "erklaerte", "erklärte", "teilte", "zufolge", "laufen",
  "laufende", "laufenden",
  // Production 15.09.: "heute" + "reist" verbanden zwei verschiedene
  // Ministerreisen. Zeitliche Naehe ist kein Sachbeleg fuer dasselbe Ereignis.
  // Im Quelltext und in der Promptauswahl bleibt das Zeitwort erhalten.
  "heute"
]);

// Production 14.11.: parlamentarische Gattungen und das gemeinsame Ressort
// verbanden Pflege, Suchthilfe, Wehrdienst und Transfusion zu einem Vorgang.
// Sie beschreiben weder den Sachgegenstand noch ein einzelnes Ereignis und
// tragen deshalb keinen Anker im Identitaetsvergleich. Geschlossene Formenliste,
// kein Stemmer: Pflegereform/Pflegeneuordnungsgesetz/Transfusionsgesetz und
// vollstaendig qualifizierte Gesetzesnamen bleiben eigene Sachanker.
// Nur identitaetsAnker filtert sie: Originalanker, Kennungsbildung,
// Suchpraefixe und Promptauswahl bleiben unveraendert. Bereits zugeordnete
// Artikel aus einem abgelehnten Bestand sperrt der Resolver vor neuer Kennung.
const VERFAHRENSGATTUNGEN = new Set([
  "fraktion", "fraktionen", "fraktions",
  "antrag", "antrags", "antrages", "anträge", "antraege", "anträgen", "antraegen",
  "beantragt", "beantragen", "beantragte", "beantragten",
  "anfrage", "anfragen", "kleineanfrage", "kleinenanfrage",
  "kleine", "kleinen", "kleiner", "kleines",
  "gesundheit", "verteidigung",
  "reform", "reformen", "reformiert",
  "modernisierung", "modernisierungen", "modernisierungsgesetz",
  "modernisierungsgesetzes", "modernisierungsgesetzs", "modernisierungsgesetze",
  "modernisierungsgesetzen"
]);

// AKTEURE UND BERICHTSVERBEN sind kein Sachgegenstand (Betreiberentscheidung
// 01.12.2026): dieselbe Fraktion/Partei oder das Berichtsverb "fragen nach"
// verbindet keine zwei verschiedenen Vorgaenge. Belegt am 01.12.: drei Kleine
// Anfragen derselben Fraktion (Fregatten, Kreativberufe, Klima) verschmolzen
// allein ueber "Grüne/fragen". Geschlossene Formenliste, kein Stemmer. NUR in
// identitaetsAnker wirksam — nicht in istGenerisch, damit topicRoots und die
// Legacy-Kandidatensuche unveraendert bleiben. Substantive ("Antwort") sind
// bewusst NICHT enthalten: sie koennen ein eigener Sachgegenstand sein.
const AKTEURS_UND_BERICHTSWOERTER = new Set([
  "cdu", "csu", "spd", "fdp", "afd", "bsw",
  "grüne", "grünen", "gruene", "gruenen",
  "linke", "linken",
  "bündnis", "bündnisses", "buendnis", "buendnisses",
  "fragen", "fragt", "fragte", "fragten",
  // Production 04.12.2026: "Koalitions-Optionen" (Spanien-Wahl) und
  // "Koalitionsstreit" (Rentenreform) verbanden zwei verschiedene Vorgaenge.
  // Eine Koalition ist eine Regierungsformation, kein Sachgegenstand. Das
  // spezifische Kompositum "Koalitionsstreit" bleibt ein eigener Sachanker;
  // nur das abgetrennte Formwort "koalitions" traegt keine Identitaet mehr.
  "koalition", "koalitionen", "koalitions"
]);

// --- Beweisfamilien (Hotfix B4-3) -------------------------------------------
// PRODUCTION-FEHLER, den dieser Block schliesst (2026-07-27): der Bestandsvorgang
// `vg-angriffen` bestand aus EINEM Dokument ueber Trumps Drohung an den Iran wegen
// Huthi-Angriffen. Sein Kern enthielt "angriffen", der Kern des Berliner
// CSD-Clusters "angriff" und "angriffe". Beide Formen wurden als ZWEI
// unabhaengige Treffer gezaehlt, MIN_BEWEISGEWICHT=2 war damit allein durch einen
// generischen Wortstamm erfuellt — 19 CSD-Dokumente landeten im Iran-Vorgang.
//
// VERBINDLICHE PRODUKTENTSCHEIDUNG: KEINE allgemeine deutsche Stammwortlogik.
// Ein Stemmer zoege "Wahlkampf", "Wahlrecht" und "Auswahl" zusammen und wuerde
// neue, schwerer auffindbare Fehlzusammenfuehrungen erzeugen. Stattdessen eine
// AUFGEZAEHLTE Normalisierung: jede Zuordnung steht einzeln, ist begruendbar,
// deterministisch und offline pruefbar. Was nicht in der Liste steht, bleibt ein
// eigenstaendiger Anker — im Zweifel also getrennt, nie zusammengezogen.
//
// Die Praefixregel in matchStaerke() faengt bereits "angriff ~ angriffe ~
// angriffen" (Laengendelta <= 3). Diese Tabelle ergaenzt genau die Formen, die
// sie NICHT erreicht ("angegriffen") — und macht die Familienzugehoerigkeit
// ueberhaupt erst benennbar, damit sie in der Entscheidungsspur auftaucht.
const FAMILIEN_DEFINITION = {
  // Eine Personengruppe beschreibt weder Arbeitgeber noch konkreten Konflikt.
  // Der gleiche Belegvertrag gilt fuer alle Unternehmen und Quellen; fachliche
  // Komposita wie Hafenbeschaeftigte bleiben als ganze Begriffe erhalten.
  beschaeftigte: ["beschäftigte", "beschäftigten", "beschäftigter", "beschäftigtem",
    "beschaeftigte", "beschaeftigten", "beschaeftigter", "beschaeftigtem"],
  // --- Die im Hotfix-Auftrag verbindlich geforderten Ereignisfamilien --------
  angriff: ["angriff", "angriffe", "angriffen", "angriffs", "angriffes", "angegriffen"],
  anschlag: ["anschlag", "anschlags", "anschlages", "anschlaege", "anschläge", "anschlaegen", "anschlägen"],
  // "traf" (4 Zeichen, nie ein Anker) und "getroffen" (auch "getroffen werden"
  // im Sinne von treffen/schaedigen) bleiben BEWUSST getrennt: die Normalisierung
  // kann diese Bedeutungen nicht sicher unterscheiden. Beide sind generisch,
  // koennen also ohnehin keine Zusammenfuehrung allein tragen.
  treffen: ["treffen", "treffens"],
  getroffen: ["getroffen"],
  gespraech: ["gespraech", "gespräch", "gespraechs", "gesprächs", "gespraeche", "gespräche", "gespraechen", "gesprächen"],
  debatte: ["debatte", "debatten", "debattiert", "debattieren"],
  streit: ["streit", "streits", "streites", "streitigkeiten", "streiten"],
  kritik: ["kritik", "kritisiert", "kritisierte", "kritisieren", "kritischen"],
  forderung: ["forderung", "forderungen", "fordert", "fordern", "forderte", "forderten", "gefordert"],
  entscheidung: ["entscheidung", "entscheidungen", "entscheidet", "entscheiden", "entschieden"],
  protest: ["protest", "protests", "protestes", "proteste", "protesten", "protestieren", "protestierten"],
  demonstration: ["demonstration", "demonstrationen", "demonstranten", "demonstrieren"],
  wahl: ["wahl", "wahlen", "waehlen", "wählen", "gewaehlt", "gewählt"],
  abstimmung: ["abstimmung", "abstimmungen", "abgestimmt"],
  konflikt: ["konflikt", "konflikts", "konfliktes", "konflikte", "konflikten"],
  krise: ["krise", "krisen"],
  // --- Weitere generische Ereignisfamilien aus dem Bestandsvokabular ---------
  // Bereits einzeln in GENERISCHE_ANKER, hier nur als Familie zusammengefasst,
  // damit ihre Flexionsformen ebenfalls nur EINMAL zaehlen.
  vorwurf: ["vorwurf", "vorwuerfe", "vorwürfe", "vorwuerfen", "vorwürfen", "vorgeworfen"],
  warnung: ["warnung", "warnungen", "warnt", "warnen", "warnte", "gewarnt"]
};

// Umkehrtabelle Form -> Familienschluessel. Einmal gebaut, danach nur gelesen.
const WORTFAMILIEN = new Map();
for (const [schluessel, formen] of Object.entries(FAMILIEN_DEFINITION)) {
  for (const form of formen) WORTFAMILIEN.set(form, schluessel);
}

// Familien, deren Mitglieder GENERISCHE Ereigniswoerter sind. Sie duerfen als
// Zusatzbeleg mitlaufen, aber NIE allein eine Vorgangsidentitaet beweisen —
// "beide Texte sprechen von einem Angriff" ist kein gemeinsames Ereignis.
const GENERISCHE_FAMILIEN = new Set([
  "beschaeftigte",
  "angriff", "anschlag", "treffen", "getroffen", "gespraech", "debatte",
  "streit", "kritik", "forderung", "entscheidung", "protest", "demonstration",
  "wahl", "abstimmung", "konflikt", "krise", "vorwurf", "warnung"
]);

// Familienschluessel eines Ankers. Ohne Eintrag ist der Anker seine eigene
// Familie — die Tabelle kann also nie etwas zusammenziehen, was nicht ausdruecklich
// dort steht.
function beweisfamilie(anchor) {
  const a = String(anchor || "");
  return WORTFAMILIEN.get(a) || a;
}

// Generisch = das Wort selbst ist ein Allerweltswort ODER es gehoert zu einer
// generischen Ereignisfamilie ODER es ist ein Herausgeber-/Medien-/Plattformname.
// Ersetzt alle frueheren direkten Zugriffe auf GENERISCHE_ANKER, damit eine
// Flexionsform nicht spezifisch wirkt, nur weil sie nicht einzeln in der Liste
// steht ("angriffen" war genau so ein Fall).
//
// HOTFIX B4-4: der Herausgeberteil ist der ZWEITE, aufgezaehlte Riegel gegen
// Mediennamen (der erste ist die Suffixkuerzung in docAnchors). Er wirkt auch
// dort, wo kein Suffix im Spiel ist — mitten im Text, in einer KI-formulierten
// Ueberschrift, in der Abkuerzungsschreibweise ("FAZ", "dpa"). Wirkung an genau
// dieser Stelle: nicht-spezifisch heisst 0 Beitrag zum geforderten Beweisgewicht
// (anchorOverlap), keine Themenwurzel einer Kennung (topicRoots), keine
// Bezugsgroesse im Kernvergleich (sameVorgang).
function istGenerisch(anchor) {
  const a = String(anchor || "");
  // Production 25.09.: Die CO2-Preisvorlage traf einen Sammelvorgang allein
  // ueber den gemeinsamen Akteur. Eine Regierung ist kein Sachvorhaben;
  // konkrete gemeinsame Sachanker bleiben fuer dieselbe Sache erforderlich.
  if (["bundesregierung", "bundesregierungen"].includes(a)) return true;
  // Production 09.09.: "Gesetzentwurf" verband Kita und Energienetze;
  // das Ressortlabel "Politik" verband eine Wahl mit Leitungsmanipulationen.
  // Dokumentgattung und Ressort sind keine Ereignisidentitaet.
  if (["politik", "politische", "politischen", "gesetzentwurf", "gesetzentwuerfe", "gesetzentwürfe"].includes(a)) return true;
  if (GENERISCHE_ANKER.has(a) || GENERISCHE_FUNKTIONSWOERTER.has(a)) return true;
  if (istHerausgeberAnker(a)) return true;
  const familie = beweisfamilie(a);
  return GENERISCHE_FAMILIEN.has(familie) || GENERISCHE_ANKER.has(familie);
}

// --- Ankerbildung -----------------------------------------------------------

function stripDiacriticsLower(token) {
  return String(token).toLowerCase();
}

// Abkuerzung im Originaltext? Erkannt an >= 2 Grossbuchstaben bei 3-6 Zeichen.
// Trifft "CSD", "AfD", "EuGH", "BSW", "NATO" — nicht "Berlin", nicht "Der".
function isAcronym(token) {
  const t = String(token || "");
  if (t.length < ACRONYM_MIN_LEN || t.length > ACRONYM_MAX_LEN) return false;
  if (!/^[A-Za-zÄÖÜäöüß]+$/.test(t)) return false;
  const gross = (t.match(/[A-ZÄÖÜ]/g) || []).length;
  return gross >= 2;
}

// Jahreszahlen (1900-2099) sind starke Trennsignale zwischen historischem
// Rueckblick und aktuellem Ereignis. Sie werden als eigener Ankertyp gefuehrt.
function isYear(token) {
  return /^(19|20)\d{2}$/.test(String(token || ""));
}

// Anker eines Textes. Reihenfolgestabil, dublettenfrei.
// Zusammensetzung: normale Woerter ab ANCHOR_MIN_LEN + Abkuerzungen + Jahreszahlen.
function anchorTokens(text) {
  // U+00AD ist eine bedingte Drucktrennung innerhalb eines Wortes. Der
  // Bundestag liefert z.B. Tank\u00adrabatt; daraus darf kein anderer Sachanker
  // werden. Echte Bindestriche/Wortgrenzen und gespeicherter Text bleiben erhalten.
  const roh = String(text || "").replace(/\u00ad/g, "").split(/[^A-Za-z0-9ÄÖÜäöüß]+/).filter(Boolean);
  const out = [];
  const seen = new Set();
  const add = (t) => { if (t && !seen.has(t)) { seen.add(t); out.push(t); } };
  for (const token of roh) {
    if (isYear(token)) { add(token); continue; }
    if (isAcronym(token)) { add(stripDiacriticsLower(token)); continue; }
    const lower = stripDiacriticsLower(token);
    if (!/^[a-z0-9äöüß]+$/.test(lower)) continue;
    if (lower.length >= ANCHOR_MIN_LEN) add(lower);
  }
  return out;
}

// Anker eines Rohdokuments (Titel + Kurzfassung).
//
// HOTFIX B4-4 — ERSTER RIEGEL gegen Herausgeberidentitaet: der Titel wird nur
// bis zu seinem BESTAETIGTEN Herausgebersuffix ausgewertet. Google-News-RSS
// liefert "<Schlagzeile> - <Herausgeber>"; ohne diese Kuerzung wurde
// "tagesspiegel" zu einem 13-Zeichen-Anker und damit zu einem STARKEN Beleg,
// der allein MIN_BEWEISGEWICHT erfuellte. Ein Herausgebername in
// Herausgeberposition beschreibt die Herkunft, nicht das Ereignis — jedes
// Dokument desselben Feeds traegt ihn und er kann deshalb nichts unterscheiden.
//
// "Bestaetigt" ist entscheidend und in herausgeber.js belegt: abgeschnitten wird
// nur, was sich mit den Herausgeberangaben DESSELBEN Dokuments deckt oder
// strukturell als Herausgeberbezeichnung erkennbar ist. Blindes Abschneiden des
// letzten Segments waere gemessen falsch (613 von 1 000 Production-Titeln haben
// eines, viele davon sind der eigentliche Schlagzeilenrumpf hinter einer
// Dachzeile).
// Der Dokumenttext ist die EINE Grundlage fuer Anker UND fuer die Erkennung von
// Redner-Attributionen (siehe unten) — keine zweite Textaufbereitung.
const docText = (doc = {}) => `${titelRumpf(doc)} ${(doc && doc.summary) || ""}`;
function docAnchors(doc = {}) {
  return anchorTokens(docText(doc));
}
// Kurzmeldungen des Bundestags beginnen mit "<Ausschuss>/<Art> ". Diese Zeile nennt
// die Rubrik, nicht den Gegenstand: "Digitales und Staatsmodernisierung" verband
// 2026 jede Anfrage aus demselben Ausschuss. Nur im Identitaetsvergleich entfernt.
const RUBRIKZEILE = /^\p{Lu}[^/.!?:]{2,120}\/\p{Lu}\p{L}+(?=\s|$)/u;
const ohneRubrik = (doc = {}) => /^https:\/\/www\.bundestag\.de\/presse\/hib\//.test(doc.url || doc.canonical_url || "")
  ? { ...doc, summary: String(doc.summary || "").replace(RUBRIKZEILE, "") } : doc;

// Hilfsverben, Verweise, unbestimmte Eigenschaften und Amtsbezeichnungen
// bestimmen keinen einzelnen Vorgang. Diese Auswahl betrifft ausschliesslich
// die Identitaetspruefung: Quelltext, Promptauswahl und alte Suchwurzeln bleiben
// erhalten. Insbesondere sind Amt + Personenname keine zwei Sachbelege.
const IDENTITAETS_ZUSATZWOERTER = new Set([
  // Amtliche Dokumentformeln und Ressortlabels bezeichnen keine Sache.
  // "Entwurf eines Gesetzes" + derselbe Jahrgang darf zwei verschiedene
  // Vorhaben nicht verbinden. Suchwurzeln und Originaltexte bleiben erhalten;
  // spezifische Gesetzesnamen wie Energiewirtschaftsgesetz bleiben Sachanker.
  "entwurf", "entwurfs", "entwürfe", "entwuerfe", "entwürfen", "entwuerfen",
  "gesetz", "gesetzes", "gesetze", "gesetzen",
  "ministerium", "ministeriums", "ministerien",
  "bundesministerium", "bundesministeriums", "bundesministerien",
  "bundesregierung", "landesregierung",
  "hatte", "hatten", "haette", "haetten", "hätte", "hätten", "wurde", "wurden",
  "zuvor", "zuletzt", "bereits", "inzwischen", "darueber", "darüber", "dabei",
  "dafuer", "dafür", "dazu", "danach", "daher", "deshalb", "damit", "diese",
  "dieser", "diesem", "diesen", "welche", "welcher", "welchen", "seinem",
  "ihrem", "seinen", "seiner", "ihrer", "neuen", "neuer", "neues", "neuem",
  "bekannt", "bekannte", "bekannten", "moeglich", "moegliche", "moeglichen",
  "möglich", "mögliche", "möglichen", "künstliche", "künstlichen", "kuenstliche",
  "kuenstlichen", "praesident", "praesidenten", "präsident", "präsidenten",
  "minister", "ministerin", "kanzler", "bundeskanzler", "vorsitzender",
  "vorsitzende", "vorsitzenden", "krieg", "krieges",
  "beschliesst", "beschließt", "beschliessen", "beschließen", "beschlossen",
  "beraet", "berät", "beraten", "erlaeutern", "erläutern",
  "besucht", "besuchte", "besuchen", "stellt", "stellen", "stellte",
  "verkuendet", "verkündet", "verkuendete", "verkündete", "verkuenden", "verkünden",
  "erlaeutert", "erläutert", "erlaeuterte", "erläuterte", "eroeffnet", "eröffnet",
  "eroeffnete", "eröffnete", "eroeffnen", "eröffnen"
]);
// Geschlossene Zusammensetzungen bekannter Amtsbezeichnungen, kein Stemmer:
// "Bundespraesident" ist ein Amt, "Bundespraesidentenwahl" bleibt ein Sachanker.
const IDENTITAETS_AMT = /^(?:(?:bundes|minister|vize|senats|parlaments)?pr(?:ä|ae)sident(?:en|in|innen)?|(?:ober)?b(?:ü|ue)rgermeister(?:in|innen|n)?)$/;

// Amt und unmittelbar zugeordneter Personenname sind keine zwei Sachbelege.
// Gleiche Rednernamen werden nur entfernt, wenn das zugehoerige Amt in beiden
// Texten selbst als Anker zaehlt. Ein Amt als Sachgegenstand bleibt erhalten.
// Der Titelvergleich verlangt zusaetzliche Sachevidenz, wenn nur der Name
// gemeinsam ist. Andere Namensstellungen erkennt diese enge Heuristik nicht.
const AMTS_KOPF = /(?:minister(?:in|innen|s|n)?|pr(?:ä|ae)sident(?:en|in|innen|s)?|kanzler(?:in|innen|s)?|vorsitzende[rsn]?|b(?:ü|ue)rgermeister(?:in|innen|n)?)$/;
function istAmtsbezeichnung(anchor) {
  return AMTS_KOPF.test(String(anchor || ""));
}
// Redner-Attributionen eines Textes: Amtsbezeichnung + unmittelbar folgender
// Eigenname. Rueckgabe: Amtsanker -> Menge der Namen, die ihm dort folgen.
// Ueber den Rohtext (nicht ueber die Ankerliste): Satzzeichen trennen den
// Zusammenhang ("Bundesaussenminister. Kritik ..." ist keine Nennung), und nur
// ein GROSS geschriebenes Folgewort gilt als Eigenname — ein Verb nach dem Amt
// ("Bundesverkehrsminister verliert sein Amt") ist kein Amtstraeger.
function rednerAttributionen(text) {
  const aemter = new Map();
  const rohtext = String(text || "").replace(/\u00ad/g, "");
  const woerter = [...rohtext.matchAll(/[A-Za-zÄÖÜäöüß][A-Za-z0-9ÄÖÜäöüß-]*/g)]
    .map((m) => ({ wort: m[0], start: m.index, ende: m.index + m[0].length }));
  for (let i = 0; i + 1 < woerter.length; i += 1) {
    const amt = stripDiacriticsLower(woerter[i].wort);
    if (!istAmtsbezeichnung(amt)) continue;
    // Bis zu zwei Namenspartikeln duerfen zwischen Amt und Eigenname stehen.
    // Jeder Abstand bleibt reines Leerzeichen; Satzgrenzen werden nicht ueberlesen.
    let j = i + 1;
    const partikeln = /^(?:von|van|de|del|der|den|zu|zur|zum)$/i;
    while (j < woerter.length && j <= i + 2 && partikeln.test(woerter[j].wort)
      && /^\s+$/.test(rohtext.slice(woerter[j - 1].ende, woerter[j].start))) j += 1;
    if (j >= woerter.length || !/^[A-ZÄÖÜ]/.test(woerter[j].wort)) continue;
    // Nur ein reines Leerzeichen dazwischen: "Amt. Name" ist keine Nennung.
    if (!/^\s+$/.test(rohtext.slice(woerter[j - 1].ende, woerter[j].start))) continue;
    const name = stripDiacriticsLower(woerter[j].wort);
    if (isYear(name) || istAmtsbezeichnung(name)) continue;
    if (IDENTITAETS_ZUSATZWOERTER.has(name) || HAEUFIGE_ABKUERZUNGEN.has(name)) continue;
    if (istGenerisch(name)) continue;
    const amtsAnker = anchorTokens(woerter[i].wort).filter((a) => istAmtsbezeichnung(a));
    for (const amts of (amtsAnker.length ? amtsAnker : [amt])) {
      if (!aemter.has(amts)) aemter.set(amts, new Set());
      aemter.get(amts).add(name);
    }
  }
  return aemter;
}
// Zwei Begriffe meinen dieselbe Sache, wenn einer den anderen als Kompositum
// enthaelt oder beide dieselbe Flexionsform haben (Richtung egal).
const ankerTreffen = (a, b) => anchorsMatch(a, b) || anchorsMatch(b, a);
// Der Name, den BEIDE Texte unmittelbar neben derselben Amtsbezeichnung nennen —
// aber nur, wenn diese Amtsbezeichnung in beiden Texten auch ein Identitaetsanker
// ist. Sonst traegt das Amt ohnehin keine Identitaet und der Name muss bleiben.
function gemeinsameRednernamen(a, b, aAnchors = [], bAnchors = []) {
  const aAemter = rednerAttributionen(docText(a));
  const bAemter = rednerAttributionen(docText(b));
  const namen = new Set();
  for (const [amtA, namenA] of aAemter) {
    if (!aAnchors.some((anker) => ankerTreffen(anker, amtA))) continue;
    for (const [amtB, namenB] of bAemter) {
      if (!ankerTreffen(amtA, amtB)) continue;
      if (!bAnchors.some((anker) => ankerTreffen(anker, amtB))) continue;
      for (const x of namenA) for (const y of namenB) {
        if (!ankerTreffen(x, y)) continue;
        namen.add(x); namen.add(y);
      }
    }
  }
  return namen;
}
function identitaetsAnker(anchors = []) {
  return anchors.filter(a => !IDENTITAETS_ZUSATZWOERTER.has(a) && !VERFAHRENSGATTUNGEN.has(a)
    && !HAEUFIGE_ABKUERZUNGEN.has(a) && !IDENTITAETS_AMT.test(a)
    && !AKTEURS_UND_BERICHTSWOERTER.has(a));
}
function vorgangsAnker(doc = {}) {
  // Der DIP-Adapter setzt bei fehlendem Sachkurztext Urheber/Ressort als
  // summary. Nur ein exakt aus validierten Metadaten rekonstruierter solcher
  // Labeltext bleibt Herkunft statt Ereignisbeleg. Andere Kurztexte bleiben
  // erhalten, ebenso docAnchors/Suchwurzeln und der vollstaendige Modellinput.
  const dip = require("./dip-quellfelder").lese(doc);
  const labels = dip ? [
    (dip.urheber || []).map(u => u.titel || u.bezeichnung).join(", "),
    (dip.ressort || []).map(r => r.titel).join(", ")
  ].filter(Boolean).join(" · ") : null;
  const anchors = labels && doc.summary === labels
    ? anchorTokens(titelRumpf(doc)) : docAnchors(ohneRubrik(doc));
  return identitaetsAnker(anchors);
}
function titelAnker(doc = {}) {
  return identitaetsAnker(anchorTokens(titelRumpf(doc)));
}
// Institutionen duerfen den Sachbeleg verstaerken, aber nicht ersetzen.
// Production 25.09.: Bundestag + Bundesregierung verbanden Fruehstartrente
// und Tankrabatt. Beide Tankrabattberichte bleiben ueber ihren Sachanker
// verbunden; alte Kennungen und Suchwurzeln bleiben unveraendert.
const TITEL_INSTITUTIONEN = new Set([
  "bundestag", "bundestages", "bundesrat", "bundesrates", "bundesregierung",
  "landtag", "landtages", "landesregierung", "parlament", "parlaments",
  "regierung", "regierungen"
]);
function gemeinsameLandesOrtsanker(a, b) {
  // Zwei Quellen aus derselben validierten Berliner Standfamilie belegen mit
  // Berlin/Berliner ihre Ebene, nicht denselben Gegenstand. Production-Paar:
  // Recyclingpapier-Auszeichnung vs Nobelpreis; Originalanker/Suchwurzeln und
  // Prompttexte bleiben erhalten. Keine Kontextregel aus URL oder Rohflag.
  const hatBerlinStand = d => d?.berlin_artikelstand != null || d?.raw?.helmutBerlinArtikelstand != null;
  if (!hatBerlinStand(a) || !hatBerlinStand(b)) return new Set();
  const A = require("./artikelstand");
  const sa = A.leseStand(a), sb = A.leseStand(b); // ungueltige Staende bleiben laut abgewiesen
  return sa?.name === "berlin" && sb?.name === "berlin"
    ? new Set(["berlin", "berlins", "berliner", "berlinern"]) : new Set();
}
function titelBelegt(aTitel, bTitel, overlap, ortsanker = new Set()) {
  // Ein gleicher Jahrgang ist Kontext, kein gemeinsamer Titelgegenstand.
  // Die gesonderten Jahres-/Datumskonflikte bleiben unveraendert erhalten.
  const sachanker = a => !TITEL_INSTITUTIONEN.has(a) && !isYear(a) && !ortsanker.has(a);
  const titel = anchorOverlap(aTitel.filter(sachanker), bTitel.filter(sachanker));
  const ereignisfamilie = titel.familien.some(f => GENERISCHE_FAMILIEN.has(f.schluessel)
    && f.schluessel !== "beschaeftigte");
  const sachfamilien = overlap.familien.filter(f => !f.generisch
    && sachanker(f.schluessel));
  return titel.spezifischeFamilien > 0 || (ereignisfamilie && sachfamilien.length >= 2);
}

// Zwei Anker beschreiben dieselbe Sache?
// 1. identisch
// 2. gemeinsamer Wortstamm am Wortanfang (Flexion/Ableitung), enge Laengengrenze
// 3. Komposit-Enthalten, aber erst ab einer echten Wortwurzel (COMPOUND_MIN_LEN)
// Der freie Teilstring-Vergleich der Altfassung existiert bewusst nicht mehr.
// Beweisgewicht eines Ankerpaars: 0 (kein Treffer), 1 (Treffer), 2 (starker Beleg).
function matchStaerke(a, b) {
  const x = String(a || "");
  const y = String(b || "");
  if (!x || !y) return 0;
  // Jahreszahlen sind exakt oder gar nicht gleich — nie ueber Praefix/Enthalten.
  if (isYear(x) || isYear(y)) return x === y ? 1 : 0;
  if (x === y) {
    if (istGenerisch(x)) return 1;
    if (x.length >= STRONG_ANCHOR_LEN) return 2;
    // Abkuerzung: 3-4 Zeichen koennen strukturell nur eine Abkuerzung sein
    // (normale Woerter brauchen ANCHOR_MIN_LEN). Ausser den Allerweltskuerzeln
    // ist eine exakt gleiche Abkuerzung ein starker Identitaetsbeleg.
    if (x.length <= ACRONYM_STRONG_MAX_LEN && !HAEUFIGE_ABKUERZUNGEN.has(x)) return 2;
    return 1;
  }
  // Ausdruecklich aufgezaehlte Beweisfamilie ("angegriffen" ~ "angriff"): genau
  // die Formen, die die Praefixregel unten nicht erreicht. Schwacher Beleg — und
  // durch die Familienzaehlung in anchorOverlap ohnehin nur EIN Beleg.
  if (WORTFAMILIEN.has(x) && WORTFAMILIEN.has(y) && beweisfamilie(x) === beweisfamilie(y)) return 1;
  const kurz = x.length <= y.length ? x : y;
  const lang = x.length <= y.length ? y : x;
  // Ein ausgeschriebener spezifischer Gesetzesname verliert im Genitiv nicht
  // seine Identitaet: Bundespolizeigesetz / Bundespolizeigesetzes. Nur die
  // beiden Genitivendungen s/es an einem langen *gesetz-Kompositum; keine
  // allgemeine Stammwortlogik, keine Ableitung und kein zweiter Beleg.
  // Jahres-/Ereigniskonflikte und die vorhandenen Beweisschwellen bleiben davor.
  if (kurz.length >= STRONG_ANCHOR_LEN && kurz.endsWith("gesetz") && !istGenerisch(kurz)
    && (lang === kurz + "s" || lang === kurz + "es")) return 2;
  // Flexion/Ableitung am Wortanfang: berlin ~ berlins ~ berliner. Schwacher Beleg.
  if (lang.startsWith(kurz) && kurz.length >= ANCHOR_MIN_LEN && (lang.length - kurz.length) <= PREFIX_MAX_DELTA) return 1;
  // Wortwurzel in einem Kompositum: "Tariftreue" in "Tariftreuegesetz". Deutsche
  // Komposita sind hochspezifisch — das ist ein STARKER Beleg und der Grund,
  // warum zwei sehr verschieden formulierte Meldungen ueber denselben Vorgang
  // zusammenfinden. Erst ab einer echten Wortwurzel (COMPOUND_MIN_LEN); genau
  // diese Untergrenze fehlte der Altfassung, weshalb "menschen" in
  // "menschenmenge" greifen konnte.
  // Ein generisches Teilwort belegt den spezifischen Gesamtbegriff nicht.
  // Gewicht 1 waere hier ebenfalls falsch: anchorOverlap betrachtet die
  // Familie der Ausgangsseite. Rueckwaerts wuerde aus Bundesstaat deshalb
  // ein spezifischer Treffer fuer Bundesstaatsanwaltschaft; zwei solche
  // Teilwoerter koennten wieder einen fremden Vorgang verbinden.
  if (kurz.length >= COMPOUND_MIN_LEN && lang.includes(kurz)) return istGenerisch(kurz) ? 0 : 2;
  return 0;
}

function anchorsMatch(a, b) {
  return matchStaerke(a, b) > 0;
}

// Gruppiert Treffer zu BEWEISFAMILIEN. Zwei Treffer gehoeren zusammen, wenn sie
// dieselbe aufgezaehlte Familie haben ODER einander direkt matchen (Flexion,
// Kompositum). Zusammenhangskomponenten, deshalb reihenfolgeunabhaengig.
// Familiengewicht = STAERKSTER Beleg der Familie, nicht die Summe: zwei
// Schreibweisen desselben Wortes sind ein Beleg, nicht zwei.
function gruppiereFamilien(treffer = [], staerkeJe = new Map()) {
  const liste = (Array.isArray(treffer) ? treffer : []).filter(Boolean);
  if (!liste.length) return [];
  const parent = liste.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const union = (i, j) => { const a = find(i); const b = find(j); if (a !== b) parent[Math.max(a, b)] = Math.min(a, b); };
  for (let i = 0; i < liste.length; i += 1) {
    for (let j = i + 1; j < liste.length; j += 1) {
      if (beweisfamilie(liste[i]) === beweisfamilie(liste[j]) || matchStaerke(liste[i], liste[j]) > 0) union(i, j);
    }
  }
  const gruppen = new Map();
  for (let i = 0; i < liste.length; i += 1) {
    const w = find(i);
    if (!gruppen.has(w)) gruppen.set(w, []);
    gruppen.get(w).push(liste[i]);
  }
  return [...gruppen.values()]
    .map((mitglieder) => {
      const sortiert = mitglieder.slice().sort((a, b) => (a.length - b.length) || (a < b ? -1 : 1));
      return {
        // Schluessel = kuerzeste Form der Familie bzw. ihr aufgezaehlter Name.
        schluessel: beweisfamilie(sortiert[0]),
        formen: sortiert,
        staerke: Math.max(...sortiert.map((m) => Number(staerkeJe.get(m)) || 0)),
        // Generisch nur, wenn KEIN Mitglied einen eigenen Sachgehalt hat.
        generisch: sortiert.every((m) => istGenerisch(m))
      };
    })
    .sort((a, b) => (a.schluessel < b.schluessel ? -1 : a.schluessel > b.schluessel ? 1 : 0));
}

// Ueberdeckung zweier Ankermengen mit Beweisgewicht. Je Anker aus aList zaehlt
// nur der STAERKSTE Treffer — ein Wort kann nicht dadurch schwerer wiegen, dass
// es im anderen Text mehrfach vorkommt.
//
// HOTFIX B4-3 — die eigentliche Reparatur: das entscheidungsrelevante Gewicht ist
// `gewichtSpezifisch`, die Summe der Familiengewichte NICHT-generischer Familien.
//   - Flexionsformen derselben Familie ("angriff" + "angriffe") zaehlen EINMAL.
//   - Generische Ereignisfamilien tragen 0 zum geforderten Gewicht bei; sie
//     bleiben in der Spur sichtbar, koennen aber keine Zusammenfuehrung tragen.
// `gewicht`/`spezifisch` bleiben erhalten — sie sind ab hier reine Diagnosewerte
// (Rohbegriffe), damit die Entscheidungsspur beide Sichten zeigt.
function anchorOverlap(aList = [], bList = []) {
  const treffer = [];
  const staerkeJe = new Map();
  let gewicht = 0;
  for (const a of aList || []) {
    let beste = 0;
    for (const b of bList || []) {
      const s = matchStaerke(a, b);
      if (s > beste) beste = s;
      if (beste === 2) break;
    }
    if (beste > 0) { treffer.push(a); staerkeJe.set(a, beste); gewicht += beste; }
  }
  const familien = gruppiereFamilien(treffer, staerkeJe);
  const spezifischeFamilien = familien.filter((f) => !f.generisch);
  const generischeFamilien = familien.filter((f) => f.generisch);
  const spezifisch = treffer.filter((a) => !istGenerisch(a));
  return {
    anzahl: treffer.length,
    spezifisch: spezifisch.length,
    gewicht,
    treffer,
    familien,
    familienAnzahl: familien.length,
    spezifischeFamilien: spezifischeFamilien.length,
    generischeFamilien: generischeFamilien.length,
    gewichtFamilien: familien.reduce((n, f) => n + f.staerke, 0),
    gewichtSpezifisch: spezifischeFamilien.reduce((n, f) => n + f.staerke, 0)
  };
}

// EIN GEMEINSAMES LANGES TITELWORT IST NOCH KEIN GEMEINSAMER GEGENSTAND
// (Production 31.12.2026). "Auswirkungen" verband Klimarisiken im Finanzsektor,
// die CO2-Bepreisung und die Rentenreform; "thematisiert" zwoelf Kleine Anfragen.
// Ursache: STRONG_ANCHOR_LEN misst nur die LAENGE. Jedes neue lange Allerweltswort
// trug deshalb allein, bis es einzeln auf einer Liste stand.
//
// Ein Titelwort traegt nur, wenn es selbst der Gegenstand ist. Zwei Formen sind das nicht:
//   1. KOPFWORT MIT ERGAENZUNG: In "Auswirkungen der Grundsteuer", "Umsetzung und
//      Auswirkungen der Rentenreform" oder "Sicherheitslage in Afghanistan" nennt erst die
//      Ergaenzung die Sache. Steht das gemeinsame Wort auf BEIDEN Seiten so da, werden die
//      Ergaenzungen verglichen, unabhaengig von ihrer Laenge.
//   2. VERB ODER ADJEKTIV (im Titel klein geschrieben, "thematisiert"): Verglichen werden
//      die uebrigen Hauptwoerter des Titels.
// Getrennt wird nur, wenn keine Quelle in Titel oder Kurztext nennt, worum es der anderen
// geht. So bleiben Frage und Antwort zusammen. Entscheidend ist der Satzbau; Praepositionen
// und Artikel sind eine geschlossene Wortklasse und keine wachsende Themenliste.
//
// Steht das Wort auf mindestens einer Seite ohne Ergaenzung ("Rechnungshof ruegt
// Sondervermoegen"), ist es dort der Gegenstand; die uebrigen Woerter beschreiben Aspekte.
// VERWORFEN: einen ebenso langen eigenen Begriff je Seite zu verlangen. Das hing wieder an
// der Wortlaenge: "Grundsteuer" und "Zoll" blieben verbunden, waehrend "Milliardenluecke"
// und "Marathonsitzung" denselben Bundeshaushalt trennten.
// Drucksache und Gremium benennen den Weg eines Vorgangs, nicht seinen Gegenstand.
const TITEL_FORMWORT = /^drucksachen?$|aussch(?:uss|usses|üsse|uesse)$/;
// Zeitangaben ("nach", "vor", "seit", "bis") bestimmen keinen Gegenstand und fehlen deshalb.
const ERGAENZUNGSWORT = /^(?:de[rs]|eine[rs]|vo[nm]|für|zu[mr]?|i[nm]|ins|auf|aufs|beim?|a[nm]|ans|mit|durch|gegen|über|unter|aus|zwischen|um)$/;
const TITEL_GENITIV = /^(?:de[rs]|eine[rs]|vo[nm])$/;
const TITEL_REIHUNG = /^(?:und|sowie|oder)$/;
const titelWoerter = (text) => String(text || "").replace(/\u00ad/g, "").split(/[^A-Za-z0-9ÄÖÜäöüß]+/).filter(Boolean);
const istGross = (w) => /^[A-ZÄÖÜ]/.test(w);
// Benennt dieses Titelwort eine Sache? Akteure, Aemter, Wege, Zeiten, Allerweltswoerter und
// das eigene Land ("in Deutschland") unterscheiden keine zwei Vorgaenge.
const istTitelsache = (w) => {
  const k = stripDiacriticsLower(w);
  return istGross(w) && k.length >= 2 && !ERGAENZUNGSWORT.test(k) && !istGenerisch(k) && !TITEL_INSTITUTIONEN.has(k)
    && !istAmtsbezeichnung(k) && !TITEL_FORMWORT.test(k) && identitaetsAnker([k]).length > 0
    && !Object.hasOwn(MONATE, k) && !/^(?:jahr(?:e?s|en?)?|deutsch(?:e[mnrs]?|lands?)?)$/.test(k);
};
// Ergaenzungen eines Titelworts: die Sachwoerter bis zum naechsten Satzzeichen.
const titelTeile = (doc) => String(titelRumpf(doc) || "").split(/[:;,.!?()|–—]|\s-\s/)
  .map(teil => ({ w: titelWoerter(teil), praedikat: /(?:^|\s)[a-zäöüß]\S*\s*$/.test(teil) }));
function titelErgaenzung(teile, wort) {
  const sachen = [];
  for (const { w, praedikat } of teile) {
    for (let i = 0; i < w.length; i += 1) {
      if (stripDiacriticsLower(w[i]) !== wort) continue;
      let j = i + 1;
      while (TITEL_REIHUNG.test(w[j] || "") && istGross(w[j + 1] || "")) j += 2;
      // Folgt der Ergaenzung ein Praedikat ("Heizkostenzuschuss fuer Rentner geplant"), macht der
      // Satz eine Aussage UEBER das Wort. Nur ein Genitiv ("Folgen des Zolls belasten ...") bindet
      // auch dann; er gehoert immer zum Wort davor.
      if (ERGAENZUNGSWORT.test(w[j] || "") && (TITEL_GENITIV.test(w[j]) || !praedikat)) j += 1;
      // "Foerderung erneuerbarer Energien": Genitiv ohne Artikel.
      else if (!(/^[a-zäöüß]{3,}er$/.test(w[j] || "") && istGross(w[j + 1] || ""))) continue;
      sachen.push(...w.slice(j).filter(istTitelsache).map(stripDiacriticsLower));
    }
  }
  return sachen.filter(w => !ankerTreffen(w, wort));
}
// "Rentenreform" und "Fruehrente": Der Anfang des einen ist das Ende des anderen Kompositums.
// Das verhindert nur eine Trennung und begruendet nie selbst eine Zusammengehoerigkeit.
function teiltWortglied(v, w) {
  for (let n = ANCHOR_MIN_LEN; n <= Math.min(v.length, w.length); n += 1)
    if (v.slice(0, n) === w.slice(-n) || w.slice(0, n) === v.slice(-n)) return true;
  return false;
}
// Dasselbe Beiwort vor demselben Hauptwort ("abschlagsfreie Rente") benennt zusammen eine Sache.
function teiltBenennung(a, b, traeger) {
  const paare = (doc) => titelWoerter(titelRumpf(doc)).flatMap((w, i, alle) =>
    traeger.includes(stripDiacriticsLower(w)) && istTitelsache(alle[i + 1] || "")
      ? [stripDiacriticsLower(alle[i + 1])] : []);
  const y = paare(b);
  return paare(a).some(v => y.some(w => v === w || ankerTreffen(v, w)));
}
function verschiedeneTitelgegenstaende(a, b, aTitel, bTitel, overlap) {
  const starkLang = f => !f.generisch && f.staerke === 2
    && f.formen.some(w => w.length >= STRONG_ANCHOR_LEN && !istAmtsbezeichnung(w));
  const gross = (doc) => titelWoerter(titelRumpf(doc)).filter(istGross);
  const sachwoerter = (doc, anchors) => {
    const g = new Set(gross(doc).map(stripDiacriticsLower));
    return anchors.filter(w => g.has(w) && !isYear(w) && !istGenerisch(w)
      && !TITEL_INSTITUTIONEN.has(w) && !istAmtsbezeichnung(w));
  };
  const x = sachwoerter(a, aTitel), y = sachwoerter(b, bTitel);
  let traeger = anchorOverlap(aTitel, bTitel).familien.filter(starkLang).flatMap(f => f.formen);
  const istTraeger = w => traeger.includes(w) && !TITEL_FORMWORT.test(w);
  // Jedes gemeinsame Sachwort muss auf BEIDEN Seiten durch eine Ergaenzung bestimmt sein.
  // Das erste Wort ohne Ergaenzung entscheidet; der Regelfall endet damit frueh.
  const ergaenzungen = (doc, liste) => {
    const teile = titelTeile(doc), alle = [];
    for (const w of liste) {
      const e = titelErgaenzung(teile, w);
      if (!e.length) return [];
      alle.push(...e);
    }
    return alle;
  };
  let ex, ey;
  const vorne = anchorOverlap(x, y).treffer;
  if (vorne.some(istTraeger) && !(ex = ergaenzungen(a, vorne)).length) return false;
  traeger = [...traeger, ...anchorOverlap(bTitel, aTitel).familien.filter(starkLang).flatMap(f => f.formen)];
  if (!traeger.length) return false;
  // Der Text verbindet beide unabhaengig vom Titelwort.
  if (overlap.familien.filter(f => !f.generisch && f.staerke === 2
    && !f.formen.some(w => traeger.some(t => ankerTreffen(w, t)))).length >= 2) return false;
  const hinten = anchorOverlap(y, x).treffer;
  const formen = [...vorne, ...hinten];
  if (formen.some(istTraeger)) {
    // Verglichen wird dasselbe Wort: "Hochwasser in X" und "Hochwassergebiet in Y" sind zwei Koepfe.
    if (!vorne.every(v => hinten.some(h => Math.abs(v.length - h.length) <= PREFIX_MAX_DELTA && ankerTreffen(v, h)))) return false;
    ex = ex || ergaenzungen(a, vorne);
    ey = ergaenzungen(b, hinten);
  } else {
    if (new Set(vorne).size > 1 || teiltBenennung(a, b, traeger)) return false;
    // "Deutsch-britische": Jedes Glied eines gross geschriebenen Kompositums zaehlt.
    const glieder = (doc) => String(titelRumpf(doc) || "").split(/[^A-Za-z0-9ÄÖÜäöüß-]+/).filter(istGross)
      .flatMap(titelWoerter).map(w => w[0].toUpperCase() + w.slice(1));
    const eigene = (doc) => glieder(doc).filter(istTitelsache).map(stripDiacriticsLower)
      .filter(w => !formen.some(f => ankerTreffen(w, f)));
    ex = eigene(a); ey = eigene(b);
  }
  const text = (doc) => titelWoerter(docText(ohneRubrik(doc))).map(stripDiacriticsLower);
  const erwaehnt = (liste, woerter) => liste.some(w => woerter.some(t => t === w
    || (w.length >= ANCHOR_MIN_LEN && t.length >= ANCHOR_MIN_LEN && ankerTreffen(w, t))));
  if (ex.some(v => ey.some(w => teiltWortglied(v, w)))) return false;
  return ex.length > 0 && ey.length > 0 && !erwaehnt(ex, text(b)) && !erwaehnt(ey, text(a));
}

// --- Zeit- und Datumssignale ------------------------------------------------

const MONATE = {
  januar: 1, februar: 2, "märz": 3, maerz: 3, april: 4, mai: 5, juni: 6,
  juli: 7, august: 8, september: 9, oktober: 10, november: 11, dezember: 12
};

// Explizite Datumsangaben im Text ("25. Juli", "25.07.2026", "25.07."). Rueckgabe
// als Menge "MM-TT" — bewusst ohne Jahr, weil das Jahr separat verglichen wird.
function textDates(text) {
  const s = String(text || "");
  const out = new Set();
  const numerisch = s.match(/\b(\d{1,2})\.\s?(\d{1,2})\.(?:\s?(?:19|20)\d{2})?/g) || [];
  for (const m of numerisch) {
    const teile = m.match(/(\d{1,2})\.\s?(\d{1,2})\./);
    if (!teile) continue;
    const tag = Number(teile[1]);
    const monat = Number(teile[2]);
    if (tag >= 1 && tag <= 31 && monat >= 1 && monat <= 12) out.add(`${String(monat).padStart(2, "0")}-${String(tag).padStart(2, "0")}`);
  }
  const benannt = s.match(/\b(\d{1,2})\.\s?([A-Za-zÄÖÜäöü]+)/g) || [];
  for (const m of benannt) {
    const teile = m.match(/(\d{1,2})\.\s?([A-Za-zÄÖÜäöü]+)/);
    if (!teile) continue;
    const tag = Number(teile[1]);
    const monat = MONATE[teile[2].toLowerCase()];
    if (monat && tag >= 1 && tag <= 31) out.add(`${String(monat).padStart(2, "0")}-${String(tag).padStart(2, "0")}`);
  }
  return [...out];
}

function textYears(text) {
  return [...new Set((String(text || "").match(/\b(19|20)\d{2}\b/g) || []))];
}

function docTime(doc = {}) {
  const t = Date.parse((doc && (doc.published_at || doc.created_at)) || "");
  return Number.isFinite(t) ? t : null;
}

function pardokBeleg(doc = {}) {
  const sourceId = doc.source_id && doc.sourceId && doc.source_id !== doc.sourceId
    ? null : (doc.source_id || doc.sourceId);
  const herkunft = sourceId === "be-plenum" ? "BLN"
    : sourceId === "bb-plenum" ? "BRA" : null;
  const beleg = doc.raw?.helmutPardokBeleg;
  return herkunft && beleg?.herkunft === herkunft ? beleg : null;
}

// --- Gehoeren zwei Dokumente zum selben Ereignis? ---------------------------
// Deterministische Entscheidung mit Begruendung (die Begruendung wandert in die
// Telemetrie, damit eine Trennung/Zusammenfuehrung spaeter nachvollziehbar ist).
// Auf welchen Zeitraum bezieht sich ein Text? Explizite Jahreszahlen im Text;
// fehlen sie, gilt das Veroeffentlichungsjahr. Fuer einen amtlichen PARDOK-Beleg
// ohne bekannte Publikationszeit kann nur dessen gekennzeichnetes Dokumentjahr
// als schwacher Trennanker dienen (kein Ereignis- oder Publikationszeitpunkt).
// Damit ist ein historischer
// Rueckblick ("Zehn Jahre nach dem Anschlag 2016 …") von einer aktuellen Meldung
// ueber dasselbe Thema unterscheidbar, ohne dass beide Texte ein Jahr nennen muessen.
function bezugsJahre(doc = {}) {
  const explizit = textYears(`${doc.title || ""} ${doc.summary || ""}`).map(Number);
  if (explizit.length) return explizit;
  const t = docTime(doc);
  if (t != null) return [new Date(t).getUTCFullYear()];
  const beleg = pardokBeleg(doc);
  const datum = beleg?.dokumentdatum;
  if (["BLN", "BRA"].includes(beleg?.herkunft)
    && /^\d{4}-\d{2}-\d{2}$/.test(String(datum || ""))) {
    return [Number(datum.slice(0, 4))];
  }
  return [];
}

function jahresKonflikt(a, b) {
  const ja = bezugsJahre(a);
  const jb = bezugsJahre(b);
  if (!ja.length || !jb.length) return false;
  let minAbstand = Infinity;
  for (const x of ja) for (const y of jb) minAbstand = Math.min(minAbstand, Math.abs(x - y));
  return minAbstand >= JAHRESABSTAND_TRENNT;
}

// Die amtlichen Pfade und Titel müssen dieselbe Sitzungsnummer tragen. Zwei
// verschiedene Sitzungen können sich thematisch ähneln, bilden aber kein Ereignis.
function bundestagsSitzung(doc) {
  const url = doc.url || doc.canonical_url || "";
  const titel = doc.title || "";
  const plenum = /^https:\/\/dserver\.bundestag\.de\/btp\/([1-9]\d?)\/\1(\d{3})\.pdf$/.exec(url);
  if (plenum) {
    const angabe = /^Protokoll der ([1-9]\d{0,2})\. Sitzung des ([1-9]\d?)\. Deutschen Bundestages\b/i.exec(titel);
    if (angabe && Number(angabe[1]) === Number(plenum[2]) && angabe[2] === plenum[1])
      return { art: "plenum", kennung: `${plenum[1]}/${angabe[1]}` };
  }
  const ausschuss = /^https:\/\/(?:www\.)?bundestag\.de\/resource\/blob\/[1-9]\d{0,7}\/(?:TO-)?([1-9]\d{0,2})-Sitzung(?:-[A-Za-z0-9._()+-]+)?\.pdf$/i.exec(url);
  if (!ausschuss) return null;
  const angaben = [...String(titel).matchAll(/\b([1-9]\d{0,2})\.\s+Sitzung\b/gi)];
  if (angaben.length === 1 && angaben[0][1] === ausschuss[1])
    return { art: "ausschuss", kennung: ausschuss[1] };
  return null;
}

// Die Pressepfad-Suffixe sind keine GENESIS-Nummern. Nur diese drei im
// Original nachgewiesenen Kombinationen aus Pfad und eindeutigem Berichtstitel
// belegen den Gegenstand. Andere Veröffentlichungen bleiben im Sachvergleich.
const DESTATIS_REIHEN = {
  421: { titel: "Lkw-Maut-Fahrleistungsindex", statistik: "42191",
    angabe: /^:\s*[+-]?\d+(?:,\d+)?\s*% zum Vormonat$/ },
  51: { titel: "Exporte", statistik: "51000",
    angabe: /^:\s*[+-]?\d+(?:,\d+)?\s*% zum [A-ZÄÖÜ][a-zäöü]+ 20\d{2}$/ },
  45212: { titel: "Einzelhandelsumsatz", statistik: "45212",
    angabe: /^real um \d+(?:,\d+)?\s*% (?:höher|niedriger) als im Vormonat$/ }
};

// Production 24.12.2026: EU-Rechtsakte und Antworten auf Kleine Anfragen teilen nur ihre Amtsformeln
// ("Europäischen Union", "Drucksache", "PDF"). Darüber sammelte ein einziger Vorgang 58 fremde Quellen.
// Nach einer verworfenen Antwort war er gesperrt, und jeder weitere Rechtsakt scheiterte an ihm.
// Die CELEX-Nummer bzw. die Nummer der beantworteten Anfrage ist die amtliche Kennung. Eine Berichtigung
// (R(01)) gehört zum selben Rechtsakt.
function amtlicheNummer(doc) {
  const url = doc.url || doc.canonical_url || "";
  const akt = /^https:\/\/eur-lex\.europa\.eu\/legal-content\/[A-Z]{2}\/(?:TXT|ALL)\/(?:(?:HTML|PDF)\/)?\?uri=CELEX(?::|%3A)(\d{5}[A-Z]{1,2}\d{4,5})(?:R\(\d{2}\))?$/i.exec(url);
  if (akt) return { art: "eurlex", kennung: akt[1].toUpperCase() };
  // Nutzenbewertungen des G-BA tragen je Wirkstoff und Anwendungsgebiet eine eigene Verfahrensnummer. Ihre
  // Titel und Kurztexte sind Formeln ("Neues Anwendungsgebiet"), darueber sammelte ein Vorgang 15 Verfahren.
  const gba = /^https:\/\/www\.g-ba\.de\/bewertungsverfahren\/nutzenbewertung\/(\d{1,6})\/$/.exec(url);
  if (gba) return { art: "g-ba", kennung: gba[1] };
  const antwort = /^https:\/\/dserver\.bundestag\.de\/btd\/\d{2}\/\d{3}\/\d{7}\.pdf$/.test(url)
    && /^auf die Kleine Anfrage - Drucksache (\d{2}\/\d{1,5}) - \S/.exec(doc.title || "");
  return antwort ? { art: "kleine-anfrage", kennung: antwort[1] } : null;
}

function amtlicherVorgangsbeleg(doc) {
  const sitzung = bundestagsSitzung(doc) || amtlicheNummer(doc);
  if (sitzung) return sitzung;
  const presse = /^https:\/\/(?:www\.)?destatis\.de\/DE\/Presse\/Pressemitteilungen\/20(\d{2})\/(?:0[1-9]|1[0-2])\/PD\1_[1-9]\d{0,3}_(421|51|45212)\.html$/
    .exec(doc.url || doc.canonical_url || "");
  if (!presse) return null;
  const titel = /^(Lkw-Maut-Fahrleistungsindex|Exporte|Einzelhandelsumsatz) im (?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember) 20\d{2}\s*(.+)$/
    .exec(doc.title || "");
  const reihe = DESTATIS_REIHEN[presse[2]];
  if (!titel || reihe.titel !== titel[1] || !reihe.angabe.test(titel[2])) return null;
  try {
    if (require("./quellen-destatis-rss-stand").read(doc))
      return { art: "destatis", kennung: reihe.statistik };
  } catch { /* Ohne nachprüfbare RSS-Provenienz gibt es keinen amtlichen Serienbeleg. */ }
  return null;
}

function amtlicherVorgangskonflikt(a, b) {
  if (!a || !b || a.art !== b.art || a.kennung === b.kennung) return null;
  return { destatis: "destatis-serienkonflikt", eurlex: "eurlex-rechtsaktkonflikt",
    "kleine-anfrage": "kleine-anfrage-konflikt", "g-ba": "g-ba-verfahrenskonflikt" }[a.art] || "bundestags-sitzungskonflikt";
}

function docsShareEvent(a = {}, b = {}, opts = {}) {
  const ortsanker = gemeinsameLandesOrtsanker(a, b);
  // Redner-Attribution zuerst: nennt dieselbe Amtsbezeichnung in beiden Quellen
  // denselben Amtstraeger, ist der Name der gemeinsame Redner und kein eigener
  // Sachbeleg ("Amt + Personenname sind keine zwei Sachbelege"). Das Amt selbst
  // bleibt unveraendert im Belegvergleich (siehe oben).
  const aAnchorsRoh = opts.aAnchors || vorgangsAnker(a);
  const bAnchorsRoh = opts.bAnchors || vorgangsAnker(b);
  const rednernamen = gemeinsameRednernamen(a, b, aAnchorsRoh, bAnchorsRoh);
  const ohneRednernamen = (liste) => liste.filter((anker) => !rednernamen.has(anker));
  const aAnchors = ohneRednernamen(aAnchorsRoh);
  const bAnchors = ohneRednernamen(bAnchorsRoh);
  const overlap = anchorOverlap(aAnchors, bAnchors);

  // Zwei vollstaendig gebundene, disjunkte amtliche Vorgangsbezugsmengen
  // duerfen nicht durch allgemeine Titelwoerter zusammenfinden. Gemeinsame
  // Referenzen sind kein positiver Kurzschluss; alle Sach-/Zeitpruefungen
  // bleiben danach erforderlich. Version1 ohne Bezuge bleibt unveraendert.
  const dipKonflikt = require("./dip-vorgangsbezug").konflikt(a, b);
  if (dipKonflikt) return { ...dipKonflikt, overlap };
  const { aAmtlich = amtlicherVorgangsbeleg(a), bAmtlich = amtlicherVorgangsbeleg(b) } = opts;
  const amtlicherKonflikt = amtlicherVorgangskonflikt(aAmtlich, bAmtlich);
  if (amtlicherKonflikt) return { gleich: false, grund: amtlicherKonflikt, overlap };

  // Harte Trennsignale zuerst: verschiedene Bezugsjahre bzw. verschiedene
  // Ereignistage im Text schliessen ein gemeinsames Ereignis aus — historischer
  // Rueckblick, Jahrestag, zwei Vorfaelle am selben Ort zu verschiedenen Zeiten.
  if (jahresKonflikt(a, b)) return { gleich: false, grund: "jahreskonflikt", overlap };

  const aDaten = textDates(`${a.title || ""} ${a.summary || ""}`);
  const bDaten = textDates(`${b.title || ""} ${b.summary || ""}`);
  if (aDaten.length && bDaten.length && !aDaten.some((d) => bDaten.includes(d))) {
    return { gleich: false, grund: "datumskonflikt", overlap };
  }

  // Zeitliche Naehe bestimmt die Beweislast: weit auseinander liegende Meldungen
  // brauchen mehr Beleg als solche aus demselben Nachrichtenzyklus.
  const ta = docTime(a);
  const tb = docTime(b);
  const fern = ta != null && tb != null && Math.abs(ta - tb) > EVENT_WINDOW_HOURS * 3600 * 1000;
  const noetig = fern ? FERN_MIN_BEWEISGEWICHT : MIN_BEWEISGEWICHT;

  // Generische Anker duerfen nie ALLEIN tragen, und Flexionsformen derselben
  // Familie sind EIN Beleg — deshalb wird `gewichtSpezifisch` gemessen und nicht
  // die Rohsumme (Hotfix B4-3).
  if (overlap.spezifischeFamilien >= 1 && overlap.gewichtSpezifisch >= noetig) {
    // Gemeinsamer Hintergrund in den Kurzfassungen ersetzt kein gemeinsames
    // Hauptthema. Mindestens ein spezifischer Titelbeleg muss auf beiden
    // Seiten vorhanden sein. Fehlende Titel werden nicht aus anderen Feldern
    // erfunden; das Dokument bleibt als eigener Vorgang verfuegbar.
    // Ein Titel, der nur denselben Redner nennt, braucht zusaetzlich einen
    // gemeinsamen Sachbeleg im Text. Die Amtsbezeichnung allein reicht dafuer
    // nicht. Ein Amt als gemeinsamer Titelgegenstand (etwa Amtsverlust) bleibt
    // dagegen ueber den normalen Titelvergleich belegbar.
    const hatSachbeleg = overlap.familien.some(f => !f.generisch
      && !TITEL_INSTITUTIONEN.has(f.schluessel)
      && !ortsanker.has(f.schluessel)
      && !f.formen.every(istAmtsbezeichnung));
    const titelFilter = hatSachbeleg ? (liste) => liste : ohneRednernamen;
    const aTitel = titelFilter(opts.aTitel || titelAnker(a)), bTitel = titelFilter(opts.bTitel || titelAnker(b));
    if (!titelBelegt(aTitel, bTitel, overlap, ortsanker)) {
      return { gleich: false, grund: "kein-gemeinsamer-titelbeleg", overlap };
    }
    // Ein Satz derselben Quelle ist kein Titel und nennt keinen zweiten Vorgang.
    if (!opts.satzDerselbenQuelle && verschiedeneTitelgegenstaende(a, b, aTitel, bTitel, overlap)) {
      return { gleich: false, grund: "verschiedene-titelgegenstaende", overlap };
    }
    return { gleich: true, grund: fern ? "beweisgewicht-fern" : "beweisgewicht", overlap };
  }
  if (!overlap.anzahl) return { gleich: false, grund: "keine-ueberdeckung", overlap };
  if (!overlap.spezifischeFamilien) return { gleich: false, grund: "nur-generische-evidenz", overlap };
  return { gleich: false, grund: "zu-wenig-beweisgewicht", overlap };
}

// Belegter Quellenkern eines Vorgangs: Eine gespeicherte Dokumentverknuepfung ist
// ein Kandidat, kein Identitaetsbeweis. Anzeige und Zaehlung zeigen nur die
// Quellen, die ueber den bestehenden Vorgangsvertrag mit mindestens einer
// weiteren Quelle desselben Vorgangs verbunden sind. Belegter Production-Fall
// 04.12.2026: ein Spanien-Wahlartikel war ueber das Formwort "Koalition" an einen
// Rentenvorgang verknuepft. Die Ablage bleibt unveraendert; nur die Anzeige folgt
// dem belegten Kern. Bei weniger als drei Quellen, ohne eindeutig groesste Gruppe
// oder ausserhalb der Clustergrenze bleibt der gespeicherte Stand unveraendert.
function quellenkern(docs = []) {
  const liste = (Array.isArray(docs) ? docs : []).filter(Boolean);
  if (liste.length < 3 || liste.length > VORGANG_MAX_DOKUMENTE) return liste;
  const parent = liste.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[Math.max(a, b)] = Math.min(a, b); };
  for (let i = 0; i < liste.length; i += 1) {
    for (let j = i + 1; j < liste.length; j += 1) {
      // Beide Richtungen wie bei der Vorgangsbildung: eine Kante zaehlt nur,
      // wenn sie in beiden Leserichtungen belegt ist. Ein unlesbares Paar ist
      // keine Kante; die uebrigen Quellen bleiben pruefbar.
      let belegt = false;
      try {
        belegt = docsShareEvent(liste[i], liste[j]).gleich
          && docsShareEvent(liste[j], liste[i]).gleich;
      } catch (_) { belegt = false; }
      if (belegt) union(i, j);
    }
  }
  const gruppen = new Map();
  for (let i = 0; i < liste.length; i += 1) {
    const w = find(i);
    if (!gruppen.has(w)) gruppen.set(w, []);
    gruppen.get(w).push(i);
  }
  if (gruppen.size <= 1) return liste;
  const groesse = Math.max(...[...gruppen.values()].map((g) => g.length));
  // Ohne belegte Kante gibt es keinen Kern, gegen den sich etwas abgrenzen
  // liesse. Dann bleibt der gespeicherte Stand vollstaendig erhalten.
  if (groesse < 2) return liste;
  // Nur eine EINDEUTIG groesste Gruppe ist ein belegter Kern. Bei Gleichstand
  // gibt es keinen Vorrang; der gespeicherte Stand bleibt unveraendert, statt
  // zwei gleich grosse Themen willkuerlich zu vereinigen.
  const kerne = [...gruppen.values()].filter((g) => g.length === groesse);
  if (kerne.length !== 1) return liste;
  return kerne[0].slice().sort((a, b) => a - b).map((i) => liste[i]);
}

// --- Clusterbildung ---------------------------------------------------------
// Zusammenhangskomponenten ueber paarweise Kanten. REIHENFOLGEUNABHAENGIG:
// dieselbe Dokumentmenge ergibt immer dieselben Cluster, egal in welcher
// Reihenfolge sie ankommt (die Altfassung war "erster Treffer gewinnt" und damit
// von der Ankunftsreihenfolge abhaengig — belegt in der CSD-Diagnose).
function clusterRawDocuments(rawDocuments = []) {
  const docs = (Array.isArray(rawDocuments) ? rawDocuments : []).filter(Boolean);
  if (!docs.length) return [];
  const anchors = docs.map((d) => vorgangsAnker(d));
  const titel = docs.map((d) => titelAnker(d));

  // Union-Find ueber alle Paare.
  const parent = docs.map((_, i) => i);
  const { leseBezug, bezugskonflikt } = require("./dip-vorgangsbezug");
  const dipBezuge = docs.map(leseBezug);
  const amtlicheBelege = docs.map(amtlicherVorgangsbeleg);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const union = (i, j) => { const a = find(i); const b = find(j); if (a !== b) parent[Math.max(a, b)] = Math.min(a, b); };
  const kantenGewicht = new Map();
  const paar = (i, j) => Math.min(i, j) * docs.length + Math.max(i, j);
  for (let i = 0; i < docs.length; i += 1) {
    for (let j = i + 1; j < docs.length; j += 1) {
      const vor = docsShareEvent(docs[i], docs[j], { aAnchors: anchors[i], bAnchors: anchors[j],
        aTitel: titel[i], bTitel: titel[j], aAmtlich: amtlicheBelege[i], bAmtlich: amtlicheBelege[j] });
      if (!vor.gleich) continue;
      const zurueck = docsShareEvent(docs[j], docs[i], { aAnchors: anchors[j], bAnchors: anchors[i],
        aTitel: titel[j], bTitel: titel[i], aAmtlich: amtlicheBelege[j], bAmtlich: amtlicheBelege[i] });
      if (!zurueck.gleich) continue;
      kantenGewicht.set(paar(i, j), Math.min(vor.overlap.gewichtSpezifisch, zurueck.overlap.gewichtSpezifisch));
      union(i, j);
    }
  }

  const gruppen = new Map();
  for (let i = 0; i < docs.length; i += 1) {
    const w = find(i);
    if (!gruppen.has(w)) gruppen.set(w, []);
    gruppen.get(w).push(i);
  }

  // Kernanker-Nachpruefung gegen Kettenbildung (A~B, B~C, aber A!~C): ab drei
  // Dokumenten muss jedes Mitglied mindestens einen KERNANKER tragen — einen
  // Anker, den mindestens die Haelfte der Gruppe teilt. Wer keinen traegt, wird
  // herausgeloest und bildet einen eigenen Vorgang. Haengt nur von der
  // Gruppenmenge ab, nicht von der Reihenfolge.
  // Kante zwischen zwei Dokumenten (fuer das Sicherheitsventil erneut gebraucht).
  const gewichtVon = (i, j) => kantenGewicht.get(paar(i, j)) || 0;
  const kante = (i, j) => gewichtVon(i, j) > 0;

  // Ein fehlender Kern ist kein bestandener Kernnachweis. Solche Komponenten
  // werden ueber direkte Belege aufgeteilt; jede neue Teilgruppe verlangt eine
  // Kante zwischen JEDEM Mitgliederpaar. Staerkere Belege kommen zuerst, ein
  // stabiler Dokumentvergleich loest Gleichstaende. Kein Dokument geht verloren.
  const ohneKernAufteilen = indizes => {
    const teile = new Map(indizes.map(i => [i, [i]]));
    const zuordnung = new Map(indizes.map(i => [i, i]));
    const schluessel = i => String(docs[i].id || docs[i].title || "");
    const kanten = [];
    for (let a = 0; a < indizes.length; a += 1) for (let b = a + 1; b < indizes.length; b += 1) {
      const i = indizes[a], j = indizes[b], gewicht = gewichtVon(i, j);
      if (gewicht) kanten.push({ i, j, gewicht, key: [schluessel(i), schluessel(j)].sort().join("\u0000") });
    }
    kanten.sort((a, b) => b.gewicht - a.gewicht || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    for (const { i, j, gewicht } of kanten) {
      const a = zuordnung.get(i), b = zuordnung.get(j);
      if (a === b) continue;
      const links = teile.get(a), rechts = teile.get(b);
      // Erst bei der schwächsten gemeinsamen Kante darf die Gruppe wachsen.
      if (!links.every(x => rechts.every(y => gewichtVon(x, y) >= gewicht))) continue;
      links.push(...rechts);
      for (const x of rechts) zuordnung.set(x, a);
      teile.delete(b);
    }
    return [...teile.values()];
  };

  // Sicherheitsventil, dreistufig und jederzeit deterministisch:
  //   1. an das staerkste Dokument neu binden (loest Ketten auf)
  //   2. nach Ereignistag trennen — eine sehr grosse, paarweise zusammenhaengende
  //      Menge ist kein Einzelereignis, sondern ein WIEDERKEHRENDES THEMA; die
  //      sinnvolle Einheit ist dann der Tag, nicht das Thema
  //   3. notfalls nach Zeit in Scheiben schneiden (letzte Reissleine, damit
  //      niemals ein Digest-Cluster entsteht)
  const tagVon = (i) => {
    const t = docTime(docs[i]);
    return t == null ? "0000-00-00" : new Date(t).toISOString().slice(0, 10);
  };
  const entkette = (indizes, tiefe = 0) => {
    if (indizes.length <= MAX_CLUSTER_DOKUMENTE) return [indizes];
    if (tiefe > 12) return scheiben(indizes);

    // Stufe 1: staerkstes Dokument = hoechster Grad, Gleichstand nach Kennung.
    const grad = new Map(indizes.map((i) => [i, 0]));
    for (let x = 0; x < indizes.length; x += 1) {
      for (let y = x + 1; y < indizes.length; y += 1) {
        if (kante(indizes[x], indizes[y])) {
          grad.set(indizes[x], grad.get(indizes[x]) + 1);
          grad.set(indizes[y], grad.get(indizes[y]) + 1);
        }
      }
    }
    const kern = indizes.slice().sort((a, b) =>
      (grad.get(b) - grad.get(a)) || String(docs[a].id || a).localeCompare(String(docs[b].id || b)))[0];
    const drin = indizes.filter((i) => i === kern || kante(kern, i));
    const rest = indizes.filter((i) => !drin.includes(i));
    if (rest.length && drin.length < indizes.length) {
      return [...entkette(drin, tiefe + 1), ...entkette(rest, tiefe + 1)];
    }

    // Stufe 2: nach Ereignistag trennen.
    const jeTag = new Map();
    for (const i of indizes) {
      const t = tagVon(i);
      if (!jeTag.has(t)) jeTag.set(t, []);
      jeTag.get(t).push(i);
    }
    if (jeTag.size > 1) {
      return [...jeTag.keys()].sort().flatMap((t) => entkette(jeTag.get(t), tiefe + 1));
    }

    // Stufe 3: Reissleine.
    return scheiben(indizes);
  };
  const scheiben = (indizes) => {
    const sortiert = indizes.slice().sort((a, b) =>
      ((docTime(docs[a]) ?? 0) - (docTime(docs[b]) ?? 0)) || String(docs[a].id || a).localeCompare(String(docs[b].id || b)));
    const out = [];
    for (let i = 0; i < sortiert.length; i += MAX_CLUSTER_DOKUMENTE) out.push(sortiert.slice(i, i + MAX_CLUSTER_DOKUMENTE));
    return out;
  };

  const cluster = [];
  for (const indizes of gruppen.values()) {
    const bezuge = indizes.map(i => dipBezuge[i]).filter(Boolean);
    const amtlich = indizes.map(i => amtlicheBelege[i]).filter(Boolean);
    // Keine mittelbare Verbindung zwischen amtlich getrennten Gegenständen.
    // Die bestehende deterministische Aufteilung verlangt alle Paarbelege.
    if (bezuge.some((x, i) => bezuge.slice(i + 1).some(y => bezugskonflikt(x, y)))
      || amtlich.some((x, i) => amtlich.slice(i + 1).some(y => amtlicherVorgangskonflikt(x, y)))) {
      for (const teil of ohneKernAufteilen(indizes)) cluster.push(...entkette(teil));
      continue;
    }
    let gruppe = indizes;
    if (gruppe.length >= 3) {
      // Kernanker-Nachpruefung: ab drei Dokumenten muss jedes Mitglied einen
      // Anker tragen, den mindestens die Haelfte der Gruppe teilt. Wer keinen
      // traegt, haengt nur ueber eine Kette daran und bildet einen eigenen Vorgang.
      const kern = coreAnchors(gruppe.map((i) => anchors[i])).filter(a => !istGenerisch(a));
      if (kern.length) {
        const drin = gruppe.filter((i) => anchors[i].some((a) => kern.some((k) => anchorsMatch(a, k))));
        const raus = gruppe.filter((i) => !drin.includes(i));
        for (const i of raus) cluster.push([i]);
        gruppe = drin;
      } else {
        for (const teil of ohneKernAufteilen(gruppe)) cluster.push(...entkette(teil));
        continue;
      }
    }
    if (gruppe.length) cluster.push(...entkette(gruppe));
  }

  return cluster
    .map((indizes) => {
      const sortiert = indizes.slice().sort((x, y) => String(docs[x].id || x).localeCompare(String(docs[y].id || y)));
      return {
        documents: sortiert.map((i) => docs[i]),
        anchors: [...new Set(sortiert.flatMap((i) => anchors[i]))]
      };
    })
    // Cluster deterministisch ordnen: aeltestes Dokument zuerst, dann nach Kennung
    // der ersten Dokument-ID. Ohne diese Ordnung waere die Verarbeitungsreihenfolge
    // wieder von der Eingangsreihenfolge abhaengig.
    .sort((a, b) => {
      const ta = Math.min(...a.documents.map((d) => docTime(d) ?? Number.MAX_SAFE_INTEGER));
      const tb = Math.min(...b.documents.map((d) => docTime(d) ?? Number.MAX_SAFE_INTEGER));
      return (ta - tb) || String(a.documents[0].id || "").localeCompare(String(b.documents[0].id || ""));
    });
}

// Kernanker einer Dokumentmenge: Anker, die mindestens die Haelfte der Dokumente
// tragen. Sie sind das gemeinsame Thema, nicht das Vokabular eines Einzeltextes.
function coreAnchors(perDocAnchors = []) {
  const n = perDocAnchors.length;
  if (!n) return [];
  const schwelle = Math.ceil(n / 2);
  const alle = [...new Set(perDocAnchors.flat())];
  return alle
    .filter((a) => perDocAnchors.filter((liste) => liste.some((x) => anchorsMatch(x, a))).length >= schwelle)
    .sort();
}

// --- Vorgangskennung --------------------------------------------------------

function slug(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9äöüß]+/gi, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}

// Themenwurzel eines Clusters: der Ankerstamm mit der hoechsten Dokumentfrequenz.
// Generische Anker kommen nur zum Zug, wenn es keinen spezifischen gibt.
// Tie-Break: laengere Wurzel, dann alphabetisch -> vollstaendig deterministisch.
function topicRoots(cluster = {}, limit = 3) {
  return rootsAus(cluster, limit, (d) => docAnchors(d), false);
}

// Identitaets-Themenwurzel fuer die Kennung: wie topicRoots, aber nur aus
// Identitaetsankern (vorgangsAnker) und ohne Rueckfall auf generische Woerter.
// Damit kann eine Dokumentenart ("kleineanfrage") oder ein Akteur ("grüne")
// nie Themenwurzel einer Vorgangskennung werden (Betreiberentscheidung 01.12.2026).
function identitaetsRoots(cluster = {}, limit = 3) {
  return rootsAus(cluster, limit, (d) => vorgangsAnker(d), true);
}

function rootsAus(cluster, limit, perDocFn, nurSpezifisch) {
  const docs = (cluster && cluster.documents) || [];
  const perDoc = docs.map((d) => perDocFn(d));
  const alle = [...new Set(perDoc.flat())].filter((a) => !isYear(a));
  if (!alle.length) return [];
  const rootOf = (anchor) => {
    let root = anchor;
    for (const other of alle) if (anchorsMatch(anchor, other) && other.length < root.length) root = other;
    return root;
  };
  const roots = [...new Set(alle.map(rootOf))];
  const docFreq = (root) => perDoc.filter((liste) => liste.some((a) => anchorsMatch(a, root))).length;
  const bewertet = roots.map((root) => ({
    root,
    df: docFreq(root),
    generisch: istGenerisch(root)
  }));
  const spezifisch = bewertet.filter((r) => !r.generisch);
  if (nurSpezifisch && !spezifisch.length) return [];
  const basis = spezifisch.length ? spezifisch : bewertet;
  return basis
    .sort((x, y) => (y.df - x.df) || (y.root.length - x.root.length) || (x.root < y.root ? -1 : 1))
    .slice(0, Math.max(1, limit))
    .map((r) => r.root);
}

// Ereignistag eines Clusters (UTC): der FRUEHESTE Veroeffentlichungszeitpunkt.
// Der frueheste, nicht der neueste — sonst wanderte die Kennung eines laufenden
// Ereignisses mit jeder Folgemeldung weiter.
function eventDay(cluster = {}) {
  const docs = (cluster && cluster.documents) || [];
  const zeiten = docs.map((d) => docTime(d)).filter((t) => t != null);
  if (!zeiten.length) return null;
  return new Date(Math.min(...zeiten)).toISOString().slice(0, 10).replace(/-/g, "");
}

// PARDOK-DokDat ist kein Veroeffentlichungs- oder Ereignistag. Falls ein
// bereits gebildeter Cluster ausschliesslich Dokumente mit demselben amtlichen
// Vorgangsbezug enthaelt, trennt dieser Bezug nur die technische Kennung von
// anderen, inhaltlich aehnlichen Landesvorgaengen. Er clustert nichts selbst.
function pardokKennungszusatz(docs = []) {
  if (!docs.length) return null;
  const keys = docs.map((d) => {
    const beleg = pardokBeleg(d);
    if (!beleg
      || !/^V-\d+$/.test(String(beleg.vorgangsnummer || ""))
      || !/^\d{1,2}$/.test(String(beleg.wahlperiode || ""))) return null;
    return `${beleg.herkunft}|${beleg.wahlperiode}|${beleg.vorgangsnummer}`;
  });
  if (keys.some((key) => !key) || new Set(keys).size !== 1) return null;
  return `p${crypto.createHash("sha256").update(keys[0]).digest("hex").slice(0, 10)}`;
}

// Kurzpruefsumme der Kernanker: trennt zwei Ereignisse, die zufaellig dieselbe
// Themenwurzel am selben Tag haben. Bewusst aus den KERNANKERN (nicht aus
// Dokument-IDs): dieselbe Meldungslage ergibt dieselbe Pruefsumme, auch wenn ein
// Dokument mehr oder weniger dabei ist.
function anchorSignature(cluster = {}) {
  const docs = (cluster && cluster.documents) || [];
  const kern = coreAnchors(docs.map((d) => docAnchors(d)));
  const basis = (kern.length ? kern : [...new Set(docs.flatMap((d) => docAnchors(d)))].sort()).join("|");
  return crypto.createHash("sha1").update(basis || "leer").digest("hex").slice(0, 6);
}

// Vorschlag fuer die Vorgangskennung: vg-<themenwurzel>-<ereignistag>-<pruefsumme>.
// Drei unabhaengige Bestandteile -> eine technische Kollision zwischen zwei
// verschiedenen Ereignissen setzt gleiche Themenwurzel UND gleichen Tag UND
// gleiche Ankerpruefsumme voraus. Sie ist damit praktisch ausgeschlossen und wird
// im Konfliktfall zusaetzlich sicher erkannt (understanding.js).
//
// WICHTIG: Diese Kennung ist ein VORSCHLAG. Ob ein Cluster zu einem bereits
// bestehenden Vorgang gehoert, entscheidet sameVorgang() gegen echte Kandidaten.
function deriveVorgangId(cluster = {}) {
  const docs = (cluster && cluster.documents) || [];
  const roots = identitaetsRoots(cluster, 1);
  if (!roots.length) {
    const first = docs[0] || {};
    // Keine spezifische Themenwurzel: die Adresse ist die stabilste Identitaet
    // (ueberdauert Titel-/Textaenderungen derselben Quelle; content_hash aendert
    // sich dagegen mit jeder Version).
    const key = first.canonical_url || first.url || first.content_hash || first.id || first.title || "unbekannt";
    return `vg-${slug(String(key)).slice(0, 24)}`;
  }
  const teile = [`vg-${slug(roots[0]).slice(0, 24)}`];
  const tag = eventDay(cluster);
  if (tag) teile.push(tag);
  else {
    const pardok = pardokKennungszusatz(docs);
    if (pardok) teile.push(pardok);
  }
  teile.push(anchorSignature(cluster));
  return teile.join("-");
}

// Praefix, unter dem Kandidaten fuer denselben Vorgang gesucht werden.
// Die LEGACY-Kennung `vg-<wurzel>` faellt exakt auf dieses Praefix — Altvorgaenge
// bleiben damit auffindbar und werden weiter fortgeschrieben statt dupliziert.
function vorgangPrefix(root) {
  return `vg-${slug(root).slice(0, 24)}`;
}

function candidatePrefixes(cluster = {}, limit = 3, opts = {}) {
  const prefixes = topicRoots(cluster, limit).map(vorgangPrefix);
  if (opts.personengruppenAltbestand === true) {
    // Nur Suchhinweise fuer alte Kennungen, nie neue Identitaetsbelege.
    // Vor der Korrektur konnte diese lange Personengruppenbezeichnung die
    // Kennung eines sachlich richtigen Vorgangs tragen. Hoechstens zwei
    // zusaetzliche Praefixe (Umlaut/ASCII), ausschliesslich aus den Quellen.
    for (const anchor of (cluster.documents || []).flatMap(docAnchors)) {
      // Historische Kennungen bleiben Suchkandidaten; der Akteur liefert
      // dabei niemals einen Identitaetsbeleg fuer die Zusammenfuehrung.
      if (anchor === "bundesregierung" || anchor === "bundesregierungen")
        prefixes.push(vorgangPrefix(anchor));
      if (beweisfamilie(anchor) !== "beschaeftigte") continue;
      prefixes.push(vorgangPrefix(anchor.startsWith("beschä") ? "beschäftigte" : "beschaeftigte"));
    }
  }
  return [...new Set(prefixes)];
}

// --- Ist ein Cluster derselbe Vorgang wie ein bestehender? ------------------
// `bestand` beschreibt einen bereits existierenden Vorgang aus Sicht der Belege:
//   { vorgangId, documents: [...], headline, createdAt }
// documents sind die bereits verknuepften Rohdokumente (aus ko_document_links).
// Fehlen sie, wird ersatzweise die Ueberschrift des Vorgangs herangezogen — das
// ist schwaecher und wird in der Begruendung kenntlich gemacht.
// ============================================================================
// WARUM DIESE FUNKTION NEU GESCHRIEBEN WURDE (Betriebsbefund B4-2, 2026-07-27)
// ============================================================================
// Die Altfassung fragte: "gibt es IRGENDEIN Dokumentpaar, das dasselbe Ereignis
// beschreibt?" — ein Existenzquantor. Damit waechst die Trefferwahrscheinlichkeit
// LINEAR mit der Groesse des Bestands: ein Vorgang mit 13 thematisch gemischten
// Dokumenten passt zu fast jedem neuen Cluster, und jede Aufnahme macht ihn
// anziehender. Production-Beleg: `vg-zeitung-20260428-f362cc` wuchs in einem
// einzigen Lauf von 13 auf 65 Dokumente und enthielt am Ende den Anschlag auf den
// Berliner CSD, einen Armutsbericht, die Pflegereform, den Ruecktritt des
// Verkehrsministers und eine vietnamesische Gewerkschaftswahl.
//
// GEMESSENE UNTERSCHEIDUNG (36 Production-Vorgaenge, §12c des Befunds):
//   gesunde Vorgaenge:  Kohaerenz 0,67-1,00 · KERNANKER 2-8
//   Magnet-Vorgaenge:   Kohaerenz 0,07-0,55 · KERNANKER 0-2, ueberwiegend 0
//
// LEITENTSCHEIDUNG: verglichen wird KERN gegen KERN, nicht Dokument gegen
// Dokument. Ein Vorgang, dessen Dokumente nichts gemeinsam haben, HAT keinen Kern
// — und kann deshalb strukturell nichts mehr anziehen. Der Magnet wird durch seine
// eigene Heterogenitaet unschaedlich. Das ist die kleinste Aenderung, die die
// Fehlerklasse dauerhaft schliesst: kein neues Modell, keine neue Tabelle, keine
// Schwelle, die geraten werden muesste.
//
// VERWORFENE ALTERNATIVEN (kurz, damit sie nicht erneut probiert werden):
//   - Mehrheitsentscheidung ueber Dokumentpaare ("mehr als die Haelfte der
//     Bestandsdokumente muss passen"): waere bei einem laufenden Ereignis zu
//     streng — die spaeten Reaktionen passen sprachlich nicht zu den fruehen
//     Tatmeldungen. Der Kern loest genau das, weil er nur den STABILEN Teil nimmt.
//   - Reine Groessenobergrenze: begrenzt den Schaden, behebt die Ursache nicht;
//     ein Magnet mit 59 Dokumenten bleibt ein Magnet. Sie ist deshalb nur noch
//     zweiter Riegel (VORGANG_MAX_DOKUMENTE), nicht die Loesung.
//   - Semantische Aehnlichkeit (Embeddings): teuer, nicht deterministisch, nicht
//     offline testbar — und fuer diesen Fehler nicht noetig.
//
// RUECKGABE: eine vollstaendige, reproduzierbare Entscheidungsspur. Jede
// Entscheidung nennt erfuellte und fehlende Kriterien, die verglichenen
// Dokumentmengen, die Kerne und das Beweisgewicht.

// Harte Obergrenze: ein Vorgang, der so viele Dokumente traegt, nimmt nichts mehr
// auf. Zweiter, unabhaengiger Riegel gegen unbegrenztes Wachstum — gleicher Wert
// wie das Cluster-Ventil, damit beide Wege dieselbe Grenze haben.
const VORGANG_MAX_DOKUMENTE = MAX_CLUSTER_DOKUMENTE;

// Ein Vorgang kann fortgeschrieben werden, solange er "lebt". Traefe ein Cluster
// auf einen Vorgang, dessen letztes Dokument Wochen alt ist, waere das keine
// Fortschreibung mehr, sondern ein neues Ereignis zum gleichen Thema.
const VORGANG_FORTSCHREIBUNG_TAGE = 14;

// SCHWACHER BESTAND (Hotfix B4-3, Production-Befund vom 2026-07-27).
// Ein Vorgang mit nur EINEM Dokument ist strukturell leichter zu treffen als ein
// etablierter: coreAnchors() nimmt bei einem Dokument alles auf, was in ihm
// vorkommt (die Haelfte-Schwelle ist bei n=1 immer erfuellt). Sein "Kern" ist
// damit nicht das gemeinsame Thema mehrerer Meldungen, sondern das komplette
// Vokabular eines einzelnen Textes — inklusive Fuellwoertern. Genau daran ist
// `vg-angriffen` (1 Dokument ueber Trump/Iran/Huthi) zum Sammelbecken fuer
// 19 Berliner CSD-Dokumente geworden.
// Bei so einem Bestand gilt deshalb FAIL CLOSED: es genuegt nicht, das geforderte
// Gewicht zu erreichen — es braucht ZWEI unabhaengige spezifische Beweisfamilien,
// und die Evidenz darf nicht ueberwiegend generisch sein.
const SCHWACHER_BESTAND_DOKUMENTE = 1;
const EINZELVORGANG_MIN_FAMILIEN = 2;

function sameVorgang(cluster = {}, bestand = {}) {
  const neueDocs = ((cluster && cluster.documents) || []).filter(Boolean);
  const altDocs = ((bestand && bestand.documents) || []).filter(Boolean);
  const spur = {
    vorgangId: (bestand && bestand.vorgangId) || null,
    neueDokumente: neueDocs.length,
    bestandsDokumente: altDocs.length,
    verglicheneDokumente: {
      neu: neueDocs.slice(0, 12).map((d) => d.id).filter(Boolean),
      bestand: altDocs.slice(0, 12).map((d) => d.id).filter(Boolean)
    },
    kernNeu: [], kernBestand: [], ueberdeckung: null,
    erfuellt: [], fehlend: []
  };
  const nein = (grund, beleg) => ({ gleich: false, grund, beleg, spur: { ...spur, fehlend: [...spur.fehlend, grund] } });
  const ja = (grund, beleg) => ({ gleich: true, grund, beleg, overlap: spur.ueberdeckung, spur: { ...spur, erfuellt: [...spur.erfuellt, grund] } });

  if (!neueDocs.length) return nein("kein-neues-dokument", "keiner");

  // --- Riegel 1: Groesse ---------------------------------------------------
  const bestandsIds = new Set(altDocs.map(d => d.id).filter(Boolean));
  const zusaetzlich = new Set(neueDocs.filter(d => !bestandsIds.has(d.id)).map(d => d.id || d));
  if (altDocs.length >= VORGANG_MAX_DOKUMENTE || altDocs.length + zusaetzlich.size > VORGANG_MAX_DOKUMENTE)
    return nein("vorgang-voll", "dokumente");
  spur.erfuellt.push("groesse-im-rahmen");

  // Thematisch passende Begleitquellen können keinen amtlichen Widerspruch auflösen.
  const { leseBezug, bezugskonflikt } = require("./dip-vorgangsbezug");
  const neueBezuge = neueDocs.map(leseBezug).filter(Boolean);
  if (neueBezuge.length && altDocs.map(leseBezug).filter(Boolean)
    .some(alt => neueBezuge.some(neu => bezugskonflikt(neu, alt))))
    return nein("dip-vorgangsbezug-konflikt", "dokumente");
  const amtlichNeu = neueDocs.map(amtlicherVorgangsbeleg).filter(Boolean);
  if (amtlichNeu.length) {
    for (const alt of altDocs.map(amtlicherVorgangsbeleg).filter(Boolean)) {
      for (const neu of amtlichNeu) {
        const grund = amtlicherVorgangskonflikt(neu, alt);
        if (grund) return nein(grund, "dokumente");
      }
    }
  }

  // --- Kern des Bestands ---------------------------------------------------
  // Ohne verknuepfte Dokumente bleibt nur die (KI-formulierte) Ueberschrift als
  // schwaecherer Ersatzbeleg — unveraendert gegenueber der Altfassung.
  const beleg = altDocs.length ? "dokumente" : "ueberschrift";
  const kernBestand = altDocs.length
    ? coreAnchors(altDocs.map((d) => vorgangsAnker(d)))
    : identitaetsAnker(anchorTokens(`${bestand.headline || ""} ${bestand.display_title || ""}`));
  spur.kernBestand = kernBestand.slice(0, 12);
  if (!kernBestand.length) {
    // GENAU HIER stirbt der Magnet: seine Dokumente teilen keinen Anker, also hat
    // er keinen Kern, also kann nichts mehr zu ihm gehoeren.
    return nein(altDocs.length ? "bestand-ohne-kern" : "kein-beleg-am-bestand", beleg);
  }
  spur.erfuellt.push("bestand-hat-kern");
  // Ein schon vermischter Bestand darf keine neue Quelle anziehen. Sonst
  // erweitert ein passender Teil den gesamten Digest im naechsten Modellprompt.
  // Derselbe Ereignisvertrag schuetzt bereits die Erstgruppierung und Anzeige.
  if (altDocs.length > 1 && clusterRawDocuments(altDocs).length !== 1) {
    return nein("bestand-mehrere-ereignisse", beleg);
  }

  // --- Kern des neuen Clusters --------------------------------------------
  const kernNeu = coreAnchors(neueDocs.map((d) => vorgangsAnker(d)));
  spur.kernNeu = kernNeu.slice(0, 12);
  if (!kernNeu.length) return nein("cluster-ohne-kern", beleg);
  spur.erfuellt.push("cluster-hat-kern");

  // --- Riegel 2: Zeit ------------------------------------------------------
  // Jahreskonflikt und Fortschreibungsfenster werden gegen das NEUESTE
  // Bestandsdokument geprueft (der Vorgang lebt bis dorthin).
  if (altDocs.length) {
    const zeiten = altDocs.map((d) => docTime(d)).filter((t) => t != null);
    const neuesteAlt = zeiten.length ? Math.max(...zeiten) : null;
    const aeltesteNeu = Math.min(...neueDocs.map((d) => docTime(d) ?? Infinity));
    if (neuesteAlt != null && Number.isFinite(aeltesteNeu)) {
      const tage = (aeltesteNeu - neuesteAlt) / 86400000;
      spur.abstandTage = Math.round(tage * 10) / 10;
      if (tage > VORGANG_FORTSCHREIBUNG_TAGE) return nein("vorgang-zu-alt", beleg);
      spur.erfuellt.push("im-fortschreibungsfenster");
    }
    const jungsteAlt = altDocs.slice().sort((a, b) => (docTime(b) ?? 0) - (docTime(a) ?? 0))[0];
    const aeltesteNeuDoc = neueDocs.slice().sort((a, b) => (docTime(a) ?? 0) - (docTime(b) ?? 0))[0];
    if (jungsteAlt && aeltesteNeuDoc && jahresKonflikt(jungsteAlt, aeltesteNeuDoc)) return nein("jahreskonflikt", beleg);
    spur.erfuellt.push("kein-jahreskonflikt");
  }

  // --- Kernvergleich -------------------------------------------------------
  // Gemessen werden spezifische Beweisfamilien, nicht die Anzahl der Woerter.
  // Ein kleiner Kern benoetigt zusaetzlich direkte Ereignisbelege.
  // Die Bezugsgroesse ist der SPEZIFISCHE Kern: ein Bestand, dessen Kern nur aus
  // generischen Woertern besteht, beschreibt kein unterscheidbares Ereignis und
  // darf strukturell nichts mehr anziehen (Hotfix B4-3).
  const spezifischerKern = kernBestand.filter((a) => !istGenerisch(a));
  spur.kernBestandSpezifisch = spezifischerKern.length;
  if (!spezifischerKern.length) return nein("bestand-nur-generisch", beleg);

  const o = anchorOverlap(kernNeu, kernBestand);
  const noetig = Math.max(1, Math.min(MIN_BEWEISGEWICHT, Math.ceil(spezifischerKern.length / 2)));
  spur.ueberdeckung = {
    // Rohbegriffe (Diagnose) …
    anzahl: o.anzahl, spezifisch: o.spezifisch, gewicht: o.gewicht,
    treffer: o.treffer.slice(0, 8),
    // … und die tatsaechlich GEZAEHLTEN Beweisfamilien (Entscheidungsgrundlage).
    familien: o.familienAnzahl,
    spezifischeFamilien: o.spezifischeFamilien,
    generischeFamilien: o.generischeFamilien,
    gewichtSpezifisch: o.gewichtSpezifisch,
    familienBeleg: o.familien.slice(0, 8).map((f) => ({
      familie: f.schluessel, formen: f.formen, staerke: f.staerke, generisch: f.generisch
    })),
    noetig, kernGroesse: kernBestand.length, kernSpezifisch: spezifischerKern.length
  };
  // Gemessen wird das FAMILIENGEWICHT der spezifischen Treffer, nicht die blosse
  // Trefferzahl und nicht die Rohsumme: ein sehr spezifischer Kernanker
  // ("verkehrsminister") wiegt zwei gewoehnliche auf, waehrend zwei Schreibweisen
  // desselben Wortes ("angriff"/"angriffe") zusammen genau EINEN Beleg ergeben.
  if (o.spezifischeFamilien < 1) return nein("kein-spezifischer-kerntreffer", beleg);
  if (o.gewichtSpezifisch < noetig) return nein("kernueberdeckung-zu-schwach", beleg);
  // Auch bei starken Kerntreffern muss JEDES neue Dokument dieselbe
  // Ereignispruefung gegen einen Originalbeleg bestehen wie bei der
  // Erstgruppierung. Trump/Trumps allein genuegt nicht. Eine echte Fortsetzung
  // zum Rentenpaket bleibt dagegen ueber Rentenpaket + Kabinett gebunden,
  // auch wenn Kabinett nicht im Mehrheitskern des ganzen Vorgangs steht.
  // Production 26.09.: "Sicherheitsrat" umging als langer Anker den
  // zeitabhaengigen Paarvergleich; die Vereinigung zweier alter Frankreich-
  // Quellen lieh sich Belege aus verschiedenen Ereignissen. Kein Kerngewicht
  // darf den direkten, beidseitigen Originalbeleg ersetzen.
  if ((altDocs.length || o.gewichtSpezifisch < MIN_BEWEISGEWICHT)
    && !neueDocs.every(neu => altDocs.some(alt =>
      docsShareEvent(neu, alt).gleich && docsShareEvent(alt, neu).gleich))) {
    return nein(o.gewichtSpezifisch < MIN_BEWEISGEWICHT
      ? "schwacher-kern-ohne-ereignisbeleg" : "kern-ohne-ereignisbeleg", beleg);
  }
  spur.erfuellt.push("spezifische-kernueberdeckung");

  // Der Bestandsweg darf den Titelvertrag der ersten Gruppierung nicht umgehen.
  // JEDES neue Dokument braucht einen passenden Titel im Bestand. Eine einzige
  // passende Quelle darf keine fachfremden Begleiter in den Vorgang mitnehmen.
  const titelBestand = altDocs.length ? altDocs : [{ title: `${bestand.headline || ""} ${bestand.display_title || ""}` }];
  if (!neueDocs.every(neu => titelBestand.some(alt => titelBelegt(titelAnker(neu), titelAnker(alt),
    anchorOverlap(vorgangsAnker(neu), vorgangsAnker(alt)))))) return nein("titelbeleg-fehlt", beleg);
  spur.erfuellt.push("titelbeleg-vorhanden");

  // --- Riegel 3: schwacher Bestand (Ein-Dokument-Vorgaenge) -----------------
  if (altDocs.length <= SCHWACHER_BESTAND_DOKUMENTE) {
    spur.schwacherBestand = true;
    if (o.spezifischeFamilien < EINZELVORGANG_MIN_FAMILIEN) return nein("einzelvorgang-zu-wenig-familien", beleg);
    // "nicht hauptsaechlich generisch": mindestens so viele spezifische wie
    // generische Familien. Eine Zuordnung, die ueberwiegend aus Ereignisfloskeln
    // besteht, ist bei einem Ein-Dokument-Vorgang kein Beleg.
    if (o.spezifischeFamilien < o.generischeFamilien) return nein("einzelvorgang-evidenz-generisch", beleg);
    // Harte Themenkollision: nennen beide Seiten ausdrueckliche Daten und
    // ueberschneiden sie sich nicht, sind es zwei verschiedene Ereignisse.
    if (altDocs.length === 1) {
      const altText = `${altDocs[0].title || ""} ${altDocs[0].summary || ""}`;
      const neuText = neueDocs.map((d) => `${d.title || ""} ${d.summary || ""}`).join(" ");
      const altDaten = textDates(altText);
      const neuDaten = textDates(neuText);
      if (altDaten.length && neuDaten.length && !altDaten.some((x) => neuDaten.includes(x))) {
        return nein("datumskonflikt", beleg);
      }
    }
    spur.erfuellt.push("einzelvorgang-belegt");
  }
  return ja("kernueberdeckung", beleg);
}

// --- Dokumentauswahl fuer den KI-Prompt -------------------------------------
// PROBLEM (gefunden beim Production-Nachweis zu B4): der Prompt fasst hoechstens
// zwoelf Dokumente. Welche zwoelf, entschied bisher die Reihenfolge im Cluster —
// und die ist nach Dokumentkennung sortiert, also nach einem Inhalts-Hash. Bei
// einem Grossereignis mit 16 Meldungen fielen dadurch ausgerechnet
// "Dobrindt spricht von islamistischem Terroranschlag" und "ein Toter und
// mehrere Verletzte" heraus. Das Knowledge Object waere ohne die Terror-
// Einordnung und ohne Opferzahl entstanden.
//
// WARUM NICHT EINFACH "NEUESTE ZUERST" (die naheliegende Loesung):
// Die neuesten Meldungen eines laufenden Ereignisses sind ueberwiegend
// Reaktionen und Einordnungen ("Trauer in der Community", "Partei fordert").
// Der Tathergang, die Opferzahl und der Ort stehen in den FRUEHEN Meldungen.
// Reines "neueste zuerst" verliert also den Ereigniskern — und reines "aelteste
// zuerst" verliert jede Entwicklung, was genau der alte Fehler in neuer Form waere.
//
// GEWAEHLTE LOESUNG — maximale Faktenabdeckung mit festen Endpunkten:
//   1. Das ALTESTE Dokument ist gesetzt (der Ereigniskern).
//   2. Das NEUESTE Dokument ist gesetzt (der aktuelle Stand).
//   3. Der Rest wird gierig nach NEUEN FAKTEN gewaehlt: das Dokument, das die
//      meisten noch nicht abgedeckten, nicht generischen Anker UND die meisten
//      noch nicht genannten Zahlen beitraegt. Gleichstand: das neuere zuerst,
//      dann die Kennung.
//   4. Ausgegeben wird chronologisch, damit die KI die Entwicklung in der
//      richtigen Reihenfolge liest.
//
// Der Neuigkeitsgewinn nutzt dieselbe "neue Fakten"-Regel, mit der auch ueber
// Aktualisierung vs. Duplikat entschieden wird — es kommt kein zweites
// Relevanzmodell dazu. Nebenwirkung, die genau richtig ist: reine
// Wiederveroeffentlichungen tragen keine neuen Fakten und belegen keinen Platz.
//
// VERWORFENE ALTERNATIVE (gemessen, nicht vermutet): zusaetzlich eine ZEITLICHE
// STREUUNG ueber gleich breite Abschnitte zu erzwingen, damit sich Reaktionen
// nicht in einer Stunde ballen. Am echten CSD-Stapel (16 Meldungen) war das
// SCHLECHTER: die Streuung erzwang Dokumente aus duennen Fruehabschnitten und
// verdraengte dafuer aus der dichten Nachmittagsstunde ausgerechnet die
// Terror-Einordnung — 5 von 6 Schluesselfakten statt 6 von 6. Die einfachere
// Regel gewinnt hier nachweisbar.
function selectPromptDocuments(documents = [], limit = 12) {
  const docs = (Array.isArray(documents) ? documents : []).filter(Boolean);
  const max = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.floor(Number(limit)) : 12;
  const chronologisch = (liste) => liste.slice().sort((a, b) =>
    ((docTime(a) ?? 0) - (docTime(b) ?? 0)) || String(a.id || "").localeCompare(String(b.id || "")));
  if (docs.length <= max) return chronologisch(docs);

  const sortiert = chronologisch(docs);
  const anker = new Map(sortiert.map((d) => [d, docAnchors(d)]));
  // ZAHLEN als eigenes Faktenmerkmal — NUR fuer diese Auswahl, nicht fuer die
  // Identitaet. Grund: die politisch wichtigste Fortschreibung eines Ereignisses
  // ist oft eine geaenderte Zahl ("eine Tote und 16 Verletzte" nach "mehrere
  // Verletzte"). Sprachlich ist die neue Meldung fast deckungsgleich mit der
  // alten — ohne dieses Merkmal faellt ausgerechnet die korrigierte Opferzahl aus
  // dem Prompt. In der Ankerbildung haben Zahlen bewusst NICHTS verloren: dort
  // wuerden sie fachfremde Dokumente ueber Prozentwerte und Betraege verbinden.
  const zahlen = new Map(sortiert.map((d) => [d,
    [...new Set(String(`${d.title || ""} ${d.summary || ""}`).match(/\b\d{1,6}(?:[.,]\d{1,3})?\b/g) || [])]]));
  const gewaehlt = [];
  const abgedeckt = [];
  const abgedeckteZahlen = new Set();
  const nimm = (d) => {
    if (!d || gewaehlt.includes(d)) return;
    gewaehlt.push(d);
    for (const a of anker.get(d) || []) if (!abgedeckt.some((b) => anchorsMatch(a, b))) abgedeckt.push(a);
    for (const z of zahlen.get(d) || []) abgedeckteZahlen.add(z);
  };

  // BEWUSST `GENERISCHE_ANKER` und NICHT `istGenerisch` (Hotfix B4-3):
  // Die beiden Begriffe von "generisch" haben verschiedene Aufgaben.
  //   Identitaet:  "Angriff" darf keine Zusammenfuehrung BEWEISEN.
  //   Prompt:      "Angriff" ist fuer die KI sehr wohl ein Fakt und gehoert in
  //                die Auswahl — hier zaehlt Faktenabdeckung, nicht Beweiskraft.
  // Wuerde hier `istGenerisch` greifen, saenke die gemessene Faktenabdeckung am
  // echten CSD-Stapel wieder (gepruefte Gegenprobe, vorgangsidentitaet-test.js
  // Abschnitt 10). Die Auswahl bleibt deshalb unveraendert.
  const gewinnVon = (d) => (anker.get(d) || [])
    .filter((a) => !GENERISCHE_ANKER.has(a) && !abgedeckt.some((b) => anchorsMatch(a, b))).length
    + (zahlen.get(d) || []).filter((z) => !abgedeckteZahlen.has(z)).length;

  // Bestes Dokument einer Menge: hoechster Neuigkeitsgewinn, bei Gleichstand das
  // NEUERE, dann die Kennung — vollstaendig deterministisch.
  const bestesAus = (menge) => {
    let bester = null;
    let besterGewinn = -1;
    for (let i = menge.length - 1; i >= 0; i -= 1) {
      const d = menge[i];
      if (gewaehlt.includes(d)) continue;
      const g = gewinnVon(d);
      if (g > besterGewinn) { bester = d; besterGewinn = g; }
    }
    return bester;
  };

  // Feste Endpunkte: Ereigniskern und aktueller Stand.
  nimm(sortiert[0]);
  nimm(sortiert[sortiert.length - 1]);

  // Restplaetze: gierige Maximalabdeckung.
  while (gewaehlt.length < max) {
    const bester = bestesAus(sortiert);
    if (!bester) break;
    nimm(bester);
  }

  return chronologisch(gewaehlt);
}

// Bringt das neue Dokumentmaterial fachlich Neues gegenueber dem Bestand?
// Grundlage fuer die Unterscheidung "echtes Duplikat" (kein KI-Lauf noetig) vs.
// "Aktualisierung" (neue Fakten -> Vorgang muss neu verstanden werden).
// Kriterium: mindestens ein KERNANKER, den der Bestand nicht kennt.
function neueErkenntnisse(neueDocs = [], altDocs = []) {
  const neu = coreAnchors((neueDocs || []).map((d) => docAnchors(d)));
  const alt = [...new Set((altDocs || []).flatMap((d) => docAnchors(d)))];
  const unbekannt = neu.filter((a) => !istGenerisch(a) && !alt.some((b) => anchorsMatch(a, b)));
  return { neu: unbekannt.length > 0, anker: unbekannt.slice(0, 8) };
}

module.exports = {
  ANCHOR_MIN_LEN, ACRONYM_MIN_LEN, ACRONYM_MAX_LEN, COMPOUND_MIN_LEN,
  PREFIX_MAX_DELTA, MIN_BEWEISGEWICHT, STRONG_ANCHOR_LEN, EVENT_WINDOW_HOURS,
  FERN_MIN_BEWEISGEWICHT, JAHRESABSTAND_TRENNT, MAX_CLUSTER_DOKUMENTE, GENERISCHE_ANKER,
  VORGANG_MAX_DOKUMENTE, VORGANG_FORTSCHREIBUNG_TAGE,
  quellenkern,
  ACRONYM_STRONG_MAX_LEN, HAEUFIGE_ABKUERZUNGEN,
  FAMILIEN_DEFINITION, WORTFAMILIEN, GENERISCHE_FAMILIEN, GENERISCHE_FUNKTIONSWOERTER,
  SCHWACHER_BESTAND_DOKUMENTE, EINZELVORGANG_MIN_FAMILIEN,
  beweisfamilie, istGenerisch, gruppiereFamilien,
  // Herausgebererkennung (B4-4) — durchgereicht, damit Werkzeuge und Tests nur
  // EIN Modul einbinden muessen und keine zweite Wahrheit entsteht.
  istHerausgeberAnker, titelRumpf, herausgeberWoerter,
  // Akteursnennung (Amt + Name) — nur fuer Diagnose und Vertragstests.
  istAmtsbezeichnung, rednerAttributionen, gemeinsameRednernamen,
  anchorTokens, docAnchors, anchorsMatch, matchStaerke, anchorOverlap, coreAnchors,
  isAcronym, isYear, textDates, textYears, bezugsJahre, jahresKonflikt,
  docsShareEvent, clusterRawDocuments,
  slug, topicRoots, eventDay, anchorSignature, deriveVorgangId, selectPromptDocuments,
  vorgangPrefix, candidatePrefixes, sameVorgang, neueErkenntnisse
};
