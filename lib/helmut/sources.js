const { ZUSAETZLICHE_QUELLEN } = require("./quellenarchitektur/seeds/fach-parteiquellen");
const { LANDESQUELLEN } = require("./quellenarchitektur/seeds/landesmodule-deutschland");
const { PARLAMENTSDATEN_QUELLEN } = require("./quellenarchitektur/seeds/parlamentsdaten-quellen");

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

// Quellen ohne Erlaubnis stehen nicht mehr im Katalog (Abbauplan Schritt E). Ein Wiedereinbau braucht zuerst
// einen Eintrag in quellenrechte.js. Die dortigen Sperren bleiben.
// Personenbezogene Suchen stehen NICHT im geteilten Katalog: die Personenquelle
// eines Mandats wird zur Laufzeit aus seinem Profil erzeugt
// (scheduler.personNewsSource, id "<mandats-id>-news") — kein Nutzer ist hier
// hartkodiert.
const coreSources = [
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
  })
];

// Google-News-Suchen stehen seit dem 01.01.2027 nicht mehr im Katalog (Abbauplan Schritt B,
// docs/betrieb/quellenabbau-plan-20261231.md). Presse sucht GDELT, Personen-, Partei- und
// Wahlkreissuchen entstehen je Mandat zur Laufzeit. Gespeicherte Dokumente und ausgeschaltete
// Datenbankzeilen tragen die alten Kennungen weiter; ihre Frist führt quellen-medienfrist.js.
// Neutrale Institution: wird keinem Thema und keiner Partei zugeordnet.
const bestandsQuellen = coreSources.map((s) => ({ ...s, neutral: true }));

// Vorbereitete Ergänzungen sind Katalogeinträge, keine zusätzlichen Crawl-Aufträge.
const v1Sources = uniqueSources([...bestandsQuellen, ...ZUSAETZLICHE_QUELLEN, ...LANDESQUELLEN, ...PARLAMENTSDATEN_QUELLEN,
  ...require("./quellen-fachpublikationen").KATALOGQUELLEN]).map(rechteAnwenden);

// Die Rechteliste entscheidet, nicht der einzelne Eintrag: Wer dort gesperrt ist, bleibt im Katalog
// sichtbar, wird aber weder geplant noch aus alten Aufträgen abgerufen.
function rechteAnwenden(source) {
  const wege = [...new Set([source.rssUrl, ...(source.rssUrls || [])].filter(Boolean))];
  const { recht } = require("./quellenrechte");
  if (source.rechtePause === true || !(wege.length ? wege : [source.url]).some(weg => recht(weg).nutzung === "nein")) return source;
  return { ...source, active: false, rechtePause: true, rechtePauseSeit: "2026-12-30T00:00:00.000Z" };
}

module.exports = { v1Sources };
