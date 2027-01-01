const { ZUSAETZLICHE_QUELLEN } = require("./quellenarchitektur/seeds/fach-parteiquellen");
const { LANDESQUELLEN } = require("./quellenarchitektur/seeds/landesmodule-deutschland");
const { PARLAMENTSDATEN_QUELLEN } = require("./quellenarchitektur/seeds/parlamentsdaten-quellen");

// Sozialpolitische Themenbegriffe — AUSSCHLIESSLICH zum Markieren themenspezifischer
// Quellen (theme-gating pro Profil in scheduler.getSourcesForProfile), NIE als
// allgemeiner Standard. Eine so markierte Quelle wird nur genutzt, wenn das
// Mandatsprofil ein passendes Thema/Ausschuss/Ministerium trägt (oder ein Demo-Profil).
// Matching erfolgt in scheduler.themeTermInTopic per WORTGRENZE (ganzes Wort oder
// Wortanfang eines Kompositums), nicht per blindem Substring. Deshalb deckt "pflege"
// bereits "Pflege"/"Pflegeversicherung"/"Pflegereform" (Wortanfang) ab, NICHT aber
// "Denkmalpflege"/"Landschaftspflege" (pflege als Suffix). Sozialpolitische
// Pflege-Komposita mit Suffix (Altenpflege/Krankenpflege) sind daher zusätzlich als
// eigene Begriffe gelistet, damit echte Pflegepolitik weiterhin matcht.
const SOCIAL_THEME_TERMS = [
  "arbeit und soziales", "soziales", "bmas", "bürgergeld", "buergergeld", "mindestlohn",
  "rente", "pflege", "pflegeversicherung", "altenpflege", "krankenpflege",
  "tarifbindung", "tariftreue", "arbeitsmarkt", "sozialstaat",
  "sozialpolitik", "armut", "gewerkschaft", "sozialversicherung", "grundsicherung",
  "sozialrecht", "arbeitsrecht", "arbeitszeit"
];

const directRssDefaultMaxItems = positiveInteger(process.env.HELMUT_DIRECT_RSS_MAX_ITEMS, 16);

function positiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function directSource(source) {
  return {
    rssUrls: source.rssUrl ? [source.rssUrl] : [],
    maxItems: source.crawlMethod === "html" ? 1 : directRssDefaultMaxItems,
    lastCrawledAt: null,
    ...source,
    active: source.rechtePause === true ? false : (source.active ?? true)
  };
}

function uniqueSources(sources) {
  const seen = new Set();
  return sources.filter((source) => {
    if (!source?.id || seen.has(source.id)) return false;
    seen.add(source.id);
    return true;
  });
}

// coreSources sind gemischt: neutrale Institutionen (immer), sozial-thematische
// Direktquellen (nur bei passendem Profil) und Partei-spezifische Quellen (nur
// bei passender Partei). Personenquellen kommen NIE aus dem geteilten Katalog.
function tagCoreSources(sources) {
  const NEUTRAL = new Set(["bundesregierung", "bundestag", "tagesschau-politik", "deutschlandfunk-politik"]);
  const SOCIAL = new Set(["bmas"]);
  const LINKE = new Set(["linksfraktion"]);
  return sources.map((s) => {
    if (NEUTRAL.has(s.id)) return { ...s, neutral: true };
    if (SOCIAL.has(s.id)) return { ...s, neutral: false, themeTerms: SOCIAL_THEME_TERMS };
    if (LINKE.has(s.id)) return { ...s, neutral: false, party: "Die Linke" };
    // Sicherheitsnetz: eine (heute nicht mehr vorhandene) Personenquelle im
    // geteilten Katalog wuerde nie neutral an alle Mandate verteilt.
    if (s.type === "person") return { ...s, neutral: false, demoOnly: true };
    return { ...s, neutral: true };
  });
}

// Personenbezogene Suchen stehen NICHT im geteilten Katalog: die Personenquelle
// eines Mandats wird zur Laufzeit aus seinem Profil erzeugt
// (scheduler.personNewsSource, id "<mandats-id>-news") — kein Nutzer ist hier
// hartkodiert.
const coreSources = [
  directSource({
    id: "bmas",
    name: "BMAS",
    type: "ministry",
    url: "https://www.bmas.de",
    rssUrl: "https://www.bmas.de/SiteGlobals/Functions/RSSFeed/DE/RSSNewsfeed/RSSNewsfeed.xml",
    crawlMethod: "rss",
    priority: 95
  }),
  directSource({
    id: "bundesregierung",
    name: "Bundesregierung",
    type: "ministry",
    url: "https://www.bundesregierung.de",
    //26.09.2026: amtlich verlinkter Gesamtfeed, HTTP200 und echte Parserprobe.
    //Direkte Artikeladressen und Original-Publikationszeiten statt Suchaggregation.
    rssUrl: "https://www.bundesregierung.de/service/rss/breg-de/1151242/feed.xml",
    crawlMethod: "rss",
    priority: 95
  }),
  directSource({
    id: "bundestag",
    name: "Bundestag",
    type: "bundestag",
    url: "https://www.bundestag.de",
    // 26.09.2026: amtlich verlinkter hib-Feed, HTTP200 mit15 Meldungen.
    // Der bisherige hib-Kurzpfad ist404. Pressemitteilungen bleiben Zweitfeed.
    rssUrl: "https://www.bundestag.de/static/appdata/includes/rss/hib.rss",
    rssUrls: [
      "https://www.bundestag.de/static/appdata/includes/rss/hib.rss",
      "https://www.bundestag.de/static/appdata/includes/rss/pressemitteilungen.rss",
      // 22.12.2026: Plenarergebnisse mit Datum und Text. Ohne diesen Feed fehlten 14 von 15.
      "https://www.bundestag.de/static/appdata/includes/rss/aktuellethemen.rss"
    ],
    crawlMethod: "rss",
    priority: 100
  }),
  directSource({
    id: "linksfraktion",
    name: "Die Linke im Bundestag",
    type: "party",
    url: "https://www.dielinkebt.de",
    // P1-5: verifizierte Reparatur uebernommen (Sprint 9B, real HTTP 200, 15 Items, 0 Tage alt).
    // Alte historische Domain linksfraktion.de ist veraltet -> NICHT mehr referenziert.
    rssUrl: "https://www.dielinkebt.de/presse/pressemitteilungen/feed.rss",
    crawlMethod: "rss",
    priority: 90
  }),
  directSource({
    id: "tagesschau-politik",
    name: "Tagesschau Politik",
    type: "media",
    rechtePause: true,
    rechtePauseSeit: "2026-12-21T15:19:59.629Z",
    url: "https://www.tagesschau.de/inland/",
    rssUrl: "https://www.tagesschau.de/infoservices/alle-meldungen-100~rss2.xml",
    rssUrls: [
      "https://www.tagesschau.de/infoservices/alle-meldungen-100~rss2.xml",
      "https://www.tagesschau.de/xml/rss2"
    ],
    crawlMethod: "rss",
    priority: 70
  }),
  directSource({
    id: "deutschlandfunk-politik",
    name: "Deutschlandfunk Politik",
    type: "media",
    rechtePause: true,
    rechtePauseSeit: "2026-12-21T15:19:59.629Z",
    url: "https://www.deutschlandfunk.de/politik-100.html",
    rssUrl: "https://www.deutschlandfunk.de/nachrichten-100.rss",
    crawlMethod: "rss",
    priority: 70
  })
];

// Google-News-Suchen stehen seit dem 01.01.2027 nicht mehr im Katalog (Abbauplan Schritt B,
// docs/betrieb/quellenabbau-plan-20261231.md). Presse sucht GDELT, Personen-, Partei- und
// Wahlkreissuchen entstehen je Mandat zur Laufzeit. Gespeicherte Dokumente und ausgeschaltete
// Datenbankzeilen tragen die alten Kennungen weiter; ihre Frist führt quellen-medienfrist.js.
const bestandsQuellen = tagCoreSources(coreSources);

// Vorbereitete Ergänzungen sind Katalogeinträge, keine zusätzlichen Crawl-Aufträge.
const v1Sources = uniqueSources([...bestandsQuellen, ...ZUSAETZLICHE_QUELLEN, ...LANDESQUELLEN, ...PARLAMENTSDATEN_QUELLEN,
  ...require("./quellen-fachpublikationen").QUELLEN]).map(rechteAnwenden);

// Die Rechteliste entscheidet, nicht der einzelne Eintrag: Wer dort gesperrt ist, bleibt im Katalog
// sichtbar, wird aber weder geplant noch aus alten Aufträgen abgerufen.
function rechteAnwenden(source) {
  const wege = [...new Set([source.rssUrl, ...(source.rssUrls || [])].filter(Boolean))];
  const { recht } = require("./quellenrechte");
  if (source.rechtePause === true || !(wege.length ? wege : [source.url]).some(weg => recht(weg).nutzung === "nein")) return source;
  return { ...source, active: false, rechtePause: true, rechtePauseSeit: "2026-12-30T00:00:00.000Z" };
}

module.exports = { v1Sources };
