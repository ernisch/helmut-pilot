const crypto = require("crypto");
const http = require("http");
const https = require("https");
const { getSources } = require("./storage");
const { classifyPipelineError } = require("./redact");
const { publikationszeit } = require("./quellen-publikationszeit");
const { parlamentsdatenFeed, BUNDESPULS_SOURCE_ID, BMG_SOURCE_ID, PARLAMENTSDATEN_QUELLEN } = require("./quellenarchitektur/seeds/parlamentsdaten-quellen");
const { baueParlamentsdatenHerkunft, artikelKennung, BOT_USER_AGENT } = require("./parlamentsdaten-herkunft");
const { leseMetadatenWp20, pruefeApiAdresse, urlFuerMetadaten } = require("./berlin-pardok-api");
const eurlexTransport = require("./quellen-eurlex-transport");
// Schritt C (VORBEREITET, default AUS): PARDOK-Dispatch fuer amtliche Open-Data-XML (BE/BB).
// Feature-Guard HELMUT_PARDOK_DISPATCH. Liefert konstruktionsbedingt 0 Items in die Pipeline
// (shadow-only) — kein Berlin/Brandenburg-Inhalt erreicht Lage/Radar/Helmut/Buero. Siehe
// lib/helmut/quellenarchitektur/pardok-dispatch.js.
const { pardokDispatch } = require("./quellenarchitektur/pardok-dispatch");
// Google-News-Härtung (Sprint 2026-07): Provider-Trennung, Gate (begrenzte
// Parallelität + Mindestabstand), Retry mit Backoff/Retry-After, Circuit Breaker,
// Cooldown. Ohne übergebenes Gate (Kill-Switch/Alt-Aufrufer) bleibt das Verhalten
// byte-identisch zum bisherigen Pfad.
const {
  CIRCUIT_OPEN_MESSAGE,
  createGoogleNewsGate,
  isGoogleNewsSource,
  parseRetryAfterMs,
  withGoogleRetry
} = require("./google-news-hardening");
// Übersprungene Wege (bewusst NICHT abgerufen) zählen weder als Erfolg noch als
// Fehler. 'skipped-cooldown' = Abstands-/Degradations-Schutz; 'skipped-shared' =
// identischer Abrufweg wurde in diesem Cron-Durchlauf bereits für ein anderes
// Mandat abgerufen (Incident 2026-07-25, siehe google-news-hardening.js).
const SKIPPED_STATUSES = new Set(["skipped-cooldown", "skipped-shared"]);
function isSkippedResult(result) {
  return Boolean(result) && SKIPPED_STATUSES.has(result.status);
}
const fetchTimeoutMs = Number(process.env.CRAWLER_TIMEOUT_MS || 7000);
const crawlConcurrency = Number(process.env.CRAWLER_CONCURRENCY || 20);
const maxCrawlCandidates = Number(process.env.HELMUT_CRAWL_MAX_CANDIDATES || 1000);
const defaultGoogleNewsMaxItems = Number(process.env.HELMUT_GOOGLE_NEWS_MAX_ITEMS || 12);
const defaultRssMaxItems = Number(process.env.HELMUT_DIRECT_RSS_MAX_ITEMS || 16);
// SICHERHEIT: harte Obergrenze fuer akkumulierte Antwort-Bodies gecrawlter Seiten. Ohne
// sie koennte eine boesartige/kompromittierte Quelle (der Crawler folgt aufgeloesten
// Google-News-Links auf beliebige, nicht kontrollierte Publisher-Hosts) den Speicher
// durch eine sehr grosse oder langsam getroffelte Antwort innerhalb des Timeout-Fensters
// unbegrenzt wachsen lassen (Resource-Exhaustion-DoS). Der bisherige Timeout deckt nur
// Inaktivitaet ab, keine Gesamtgroesse.
const maxCrawlResponseBytes = Number(process.env.HELMUT_CRAWL_MAX_RESPONSE_BYTES || 10 * 1024 * 1024);

// ENGE AUSNAHME (2026-12-01): amtliches Drucksachen-PDF aus DIP.
// Am 01.12.2026 belegt: drei zulaessige Drucksachen-PDFs waren 11 MB, 16,5 MB
// und 33,7 MB gross und enthielten 34.001 bzw. 83.013 Zeichen Text. Die
// allgemeine Grenze haette genau diese Dokumente verworfen, obwohl § 5 Abs. 1
// UrhG sie als amtliche Werke erlaubt.
// Die Ausnahme gilt NUR, wenn der Aufrufer sie ausdruecklich anfordert, der
// Host gebunden ist und der Pfad /btd/, /btp/ oder /brd/ lautet. Fehlt eine Bedingung, bleibt es
// unveraendert bei maxCrawlResponseBytes.
// Seit 03.12.2026 gilt dieselbe Grenze zusaetzlich fuer amtliche
// Sitzungsunterlagen unter www.bundestag.de/resource/blob/<id>/<datei>.pdf
// (Tagesordnungen, Beschluss-/Verlaufsprotokolle).
const AMTS_PDF_HOST = "dserver.bundestag.de";
const AMTS_PDF_PROTOKOLL_HOST = "bundestag.de";
const AMTS_PDF_PROTOKOLL_PFAD = /^\/resource\/blob\/\d{1,8}\/[A-Za-z0-9._()+-]+\.pdf$/;
const MAX_AMTS_PDF_BYTES = 40 * 1024 * 1024;
// Ein vom Betreiber gesetzter Wert gilt weiterhin. Ein GESENKTER Wert bleibt
// damit hart (5 MB bleibt 5 MB); ein erhoehter wird auf 40 MB begrenzt, weil
// die Ausnahme nur das Standardbudget anhebt, nicht die Schutzgrenze aufhebt.
const envDeckelGesetzt = Number(process.env.HELMUT_CRAWL_MAX_RESPONSE_BYTES) > 0;

function amtsPdfAntwortdeckel(url, deps) {
  if (deps?.bundestagFakten === true && deps.binary === true) {
    const wp8 = require("./brandenburg-wp8-serienstand");
    if (url === wp8.URL && deps.allowedHost === wp8.HOST)
      return envDeckelGesetzt ? Math.min(maxCrawlResponseBytes, wp8.MAX_XML_BYTES) : wp8.MAX_XML_BYTES;
  }
  if (!deps || deps.amtsPdf !== true || deps.binary !== true) return maxCrawlResponseBytes;
  let ziel;
  try { ziel = new URL(String(url)); } catch { return maxCrawlResponseBytes; }
  const drucksache = deps.allowedHost === AMTS_PDF_HOST
    && (ziel.pathname.startsWith("/btd/") || ziel.pathname.startsWith("/btp/")
      || ziel.pathname.startsWith("/brd/"));
  const protokoll = deps.allowedHost === AMTS_PDF_PROTOKOLL_HOST
    && ziel.hostname.replace(/^www\./, "") === AMTS_PDF_PROTOKOLL_HOST
    && AMTS_PDF_PROTOKOLL_PFAD.test(ziel.pathname) && !ziel.pathname.includes("..");
  if (!drucksache && !protokoll) return maxCrawlResponseBytes;
  return envDeckelGesetzt
    ? Math.min(maxCrawlResponseBytes, MAX_AMTS_PDF_BYTES) : MAX_AMTS_PDF_BYTES;
}

// Interne Diagnose der Google-News-URL-Auflösung (nur Prozessausgabe,
// bewusst NICHT im Nutzer-UI). Pro Crawl zurückgesetzt.
const resolutionStats = { attempted: 0, resolved: 0, unresolved: 0 };

async function crawlAllSources(sources = null, opts = {}) {
  if (!sources) sources = await getSources();
  resolutionStats.attempted = 0;
  resolutionStats.resolved = 0;
  resolutionStats.unresolved = 0;
  const activeSources = sources.filter((source) => source.active);
  const gate = opts.googleGate || null;
  const cooldown = opts.cooldown && opts.cooldown.active ? opts.cooldown : null;
  // Gedächtnis geteilter Abrufwege über Mandate hinweg (null = aus/Alt-Pfad).
  const sharedLedger = opts.sharedLedger || null;

  // Ein Quellenabruf inkl. Zeitmessung + Retry-Zähler (technische Metadaten).
  const crawlOne = async (source, sourceDeps = {}) => {
    const startedAtMs = Date.now();
    let retryCount = 0;
    // Ausschliesslich dieser Quelle zugeordneter Beleg. Eine Vertagung vor EINEM
    // Abruf sagt noch nichts ueber vorherige Feeds, Retries oder Originalstufen.
    const abrufBeobachtung = { gestartet: 0, vertagt: 0, unsicher: false, gespeicherteGoogleLinks: 0 };
    const deps = { ...sourceDeps, abrufBeobachtung, abbruchSignal: opts.abbruchSignal, deadlineMs: opts.deadlineMs, now: opts.now, sleep: opts.sleep, onRetry: () => { retryCount += 1; } };
    if (opts.googleOriginale instanceof Map) deps.googleOriginale = opts.googleOriginale;
    if (typeof opts.leseGoogleArtikelfundstellen === "function") deps.leseGoogleArtikelfundstellen = opts.leseGoogleArtikelfundstellen;
    // Test-Injektion der Anbieter-Engstelle: nur wenn der Aufrufer sie ausdruecklich mitgibt
    // (in Production nie gesetzt). Erlaubt gezielte Offline-Tests ohne echten Netzabruf.
    if (typeof opts.fetchUrl === "function") deps.fetchUrl = opts.fetchUrl;
    if (opts.gdeltBestand) deps.gdeltBestand = opts.gdeltBestand;
    if (typeof opts.cellarExcerpt === "function") deps.cellarExcerpt = opts.cellarExcerpt;
    if (opts.wirtschaftsdienstOriginale) deps.wirtschaftsdienstOriginale = opts.wirtschaftsdienstOriginale;
    if (opts.abrufStand) deps.abrufStand = opts.abrufStand;
    if (typeof opts.leseQuellenbeitraege === "function") deps.leseQuellenbeitraege = opts.leseQuellenbeitraege;
    if (opts.sichereWirtschaftsdienstOriginale) deps.sichereWirtschaftsdienstOriginale = opts.sichereWirtschaftsdienstOriginale;
    try {
      pruefeAbbruch(deps);
      const items = await crawlSource(source, deps);
      pruefeAbbruch(deps);
      const finishedAtMs = Date.now();
      return {
        sourceId: source.id, sourceName: source.name, ok: true, itemCount: items.length, items,
        startedAt: new Date(startedAtMs).toISOString(), finishedAt: new Date(finishedAtMs).toISOString(),
        durationMs: finishedAtMs - startedAtMs, retryCount, status: items.length ? "ok" : "empty",
        ...(abrufBeobachtung.gespeicherteGoogleLinks ? { gespeicherteGoogleLinks: abrufBeobachtung.gespeicherteGoogleLinks } : {}),
        ...(abrufBeobachtung.rssBuendelBestaetigt ? { rssBuendelBestaetigt: true } : {}),
        ...(abrufBeobachtung.abrufRest ? { abrufRest: abrufBeobachtung.abrufRest } : {}),
        ...(abrufBeobachtung.teilausfall ? { teilausfall: true } : {}),
        ...(abrufBeobachtung.wirtschaftsdienstOffen?.length ? {
          wirtschaftsdienstOffen: abrufBeobachtung.wirtschaftsdienstOffen,
          wirtschaftsdienstWarteMs: abrufBeobachtung.wirtschaftsdienstWarteMs } : {})
      };
    } catch (error) {
      const finishedAtMs = Date.now();
      console.error("Quellenabruf fehlgeschlagen", classifyPipelineError(error));
      return {
        sourceId: source.id, sourceName: source.name, ok: false, itemCount: 0, items: [], error: error.message,
        anbieterVertagung: (error && error.anbieterVertagung) || null,
        ...(abrufBeobachtung.gestartet === 0 && abrufBeobachtung.vertagt > 0 && !abrufBeobachtung.unsicher
          ? { quellenAbrufBeleg: { version: 1, gestarteteAbrufe: 0, zentraleVertagungen: abrufBeobachtung.vertagt } } : {}),
        startedAt: new Date(startedAtMs).toISOString(), finishedAt: new Date(finishedAtMs).toISOString(),
        durationMs: finishedAtMs - startedAtMs, retryCount, status: "error"
      };
    }
  };

  let results;
  if (!gate) {
    // Alt-Pfad (Kill-Switch HELMUT_GOOGLE_HARDENING=off oder Aufrufer ohne Gate):
    // ein gemeinsamer Pool, unverändertes Verhalten.
    results = await mapWithConcurrency(activeSources, crawlConcurrency, (source) => crawlOne(source));
  } else {
    // PROVIDER-TRENNUNG: direkte RSS-/HTML-/amtliche Quellen laufen im bisherigen
    // Pool und werden von Google-Problemen NIE gebremst oder blockiert. Google-
    // News-Quellen laufen ausschließlich durch das Gate (begrenzte Parallelität,
    // Mindestabstand, Circuit Breaker) — der GESAMTE Quellenabruf inkl. URL-
    // Auflösung hält den Gate-Slot, damit auch die Auflösungs-Requests unter der
    // Google-Parallelitätsgrenze bleiben.
    results = new Array(activeSources.length);
    const googleIdx = [];
    const directIdx = [];
    activeSources.forEach((source, index) => {
      (isGoogleNewsSource(source) ? googleIdx : directIdx).push(index);
    });
    const directWork = mapWithConcurrency(directIdx, crawlConcurrency, async (index) => {
      const source = activeSources[index];
      // Gleiche Pressesuche mehrerer Mandate: ein Durchlauf genügt, der Korpus ist gemeinsam.
      if (sharedLedger && require("./gdelt-suche").istGdeltQuelle(source)) {
        if (sharedLedger.seenRecently(source)) {
          const at = new Date().toISOString();
          results[index] = { sourceId: source.id, sourceName: source.name, ok: true, itemCount: 0, items: [],
            startedAt: at, finishedAt: at, durationMs: 0, retryCount: 0, status: "skipped-shared" };
          return;
        }
      }
      results[index] = await crawlOne(source);
      // Erst ein gelungener Durchlauf erspart anderen Mandaten den eigenen. Eine Störung bleibt überall sichtbar.
      if (sharedLedger && results[index].ok && require("./gdelt-suche").istGdeltQuelle(source)) sharedLedger.note(source);
    });
    const googleWork = Promise.all(googleIdx.map(async (index) => {
      const source = activeSources[index];
      // ROOT-CAUSE-SCHUTZ (Incident 2026-07-25): identischer Google-Abrufweg wurde
      // in diesem Prozess/Cron-Durchlauf schon für ein anderes Mandat abgerufen.
      // Erneutes Abrufen liefert dieselben Dokumente in denselben GLOBALEN Korpus,
      // provoziert aber die Drosselung pro Egress-IP. Also überspringen — weder
      // Erfolg noch Fehler. Mandantseigene Wege haben eigene URLs und laufen weiter.
      // Reihenfolge: der bestehende Cooldown-Grund behält Vorrang (unveränderte
      // Telemetrie-Semantik), danach greift das Gedächtnis geteilter Wege.
      if (cooldown && cooldown.skipGoogle) {
        // Schutz vor eng aufeinanderfolgenden Vollcrawls: Google-Anteil dieses
        // Laufs bewusst überspringen (kein Fehler — der vorige Lauf ist frisch).
        const at = new Date().toISOString();
        results[index] = {
          sourceId: source.id, sourceName: source.name, ok: true, itemCount: 0, items: [],
          startedAt: at, finishedAt: at, durationMs: 0, retryCount: 0, status: "skipped-cooldown"
        };
        return;
      }
      if (sharedLedger && sharedLedger.seenRecently(source)) {
        const at = new Date().toISOString();
        results[index] = {
          sourceId: source.id, sourceName: source.name, ok: true, itemCount: 0, items: [],
          startedAt: at, finishedAt: at, durationMs: 0, retryCount: 0, status: "skipped-shared"
        };
        return;
      }
      try {
        results[index] = await gate.schedule(async () => {
          // Vor dem Abruf vermerken: der Weg wird JETZT belegt, damit parallel
          // eingeplante identische Wege (und Folge-Mandate) ihn nicht doppelt holen.
          if (sharedLedger) sharedLedger.note(source);
          const result = await crawlOne(source, { gate, cooldown, hardening: opts.hardeningConfig || null });
          // Breaker-Fütterung: ERFOLGE auf Quellen-Ebene melden; Fehlversuche
          // meldet withGoogleRetry bereits je VERSUCH (schnellere Öffnung im
          // Sturm, keine Doppelzählung von Erfolgen).
          if (result.ok) gate.report(null);
          return result;
        });
      } catch (error) {
        // Breaker offen: restliche Google-Quellen enden SOFORT klassifizierbar
        // (fail-fast statt weiterer 7-s-Timeouts gegen einen drosselnden Dienst).
        const at = new Date().toISOString();
        // EHRLICHE KLASSIFIKATION (Incident 2026-07-25): der Breaker ist EIN
        // zentrales Provider-Ereignis, kein Defekt dieser Quelle — der Abruf fand
        // nie statt (0 ms, kein Request). Eigener Status, damit ein zentraler
        // Abbruch nicht als N individuelle Quellenfehler gemeldet wird.
        results[index] = {
          sourceId: source.id, sourceName: source.name, ok: false, itemCount: 0, items: [],
          error: error && error.message ? error.message : CIRCUIT_OPEN_MESSAGE,
          startedAt: at, finishedAt: at, durationMs: 0, retryCount: 0, status: "circuit-open"
        };
      }
    }));
    await Promise.all([directWork, googleWork]);
  }

  // P0-1: pro-Quelle Dedup-/Cap-Verluste EXAKT ueber item.sourceId zuordnen (keine
  // Schaetzung). foundItems -> nach in-Lauf-Dedup -> nach Kandidaten-Cap.
  const allItems = results.flatMap((result) => result.items);
  const dedupedItems = deduplicateRawItems(allItems);
  const rawItems = limitRawCandidates(dedupedItems, maxCrawlCandidates);
  const countBySource = (items) => {
    const map = new Map();
    for (const it of items) { const sid = it && it.sourceId; if (sid == null) continue; map.set(sid, (map.get(sid) || 0) + 1); }
    return map;
  };
  const foundBy = countBySource(allItems);
  const dedupBy = countBySource(dedupedItems);
  const capBy = countBySource(rawItems);
  for (const result of results) {
    const f = foundBy.get(result.sourceId) || 0;
    const d = dedupBy.get(result.sourceId) || 0;
    const c = capBy.get(result.sourceId) || 0;
    result.duplicateItems = Math.max(0, f - d); // in-Lauf-Dubletten verworfen
    result.ignoredItems = Math.max(0, d - c);   // vom Kandidaten-Cap verworfen
  }
  console.log(`[crawler] Google-News URL-Auflösung: ${resolutionStats.resolved}/${resolutionStats.attempted} aufgelöst, ${resolutionStats.unresolved} ungelöst`);
  return {
    checkedSources: activeSources.length,
    googleUrlResolution: { ...resolutionStats },
    // Übersprungene Quellen (Cooldown/geteilter Weg) zählen weder als Erfolg noch
    // als Fehler — sonst wirkte ein bewusst reduzierter Lauf "gesünder" als er ist.
    successfulSources: results.filter((result) => result.ok && !isSkippedResult(result)).length,
    // Vom Circuit Breaker beendete Wege sind KEINE individuellen Quellenfehler:
    // sie wurden nie abgerufen (EIN zentrales Provider-Ereignis). Sie werden
    // separat gezählt, damit "141 Fehler" nicht mehr entsteht, wo genau ein
    // zentraler Abbruch vorliegt (Incident 2026-07-25).
    failedSources: results.filter((result) => !result.ok && result.status !== "circuit-open").length,
    circuitOpenSources: results.filter((result) => result.status === "circuit-open").length,
    skippedSources: results.filter((result) => isSkippedResult(result)).length,
    sharedSkippedSources: results.filter((result) => result.status === "skipped-shared").length,
    retriesTotal: results.reduce((sum, result) => sum + (result.retryCount || 0), 0),
    googleGate: gate ? gate.state() : null,
    newCandidateItems: rawItems.length,
    rawItems,
    results
  };
}

// Kennung des speziellen Crawler-Quellentyps fuer den EINEN kuenftigen Berliner
// Landesregierungsweg. Sie MUSS mit source-mode.BERLIN_SENATSQUELLEN.crawlMethod
// uebereinstimmen; die gezielte Bereichspruefung
// scripts/berlin-senat-crawl-dispatch-test.js bindet genau diese Kopplung.
const BERLIN_SENATSQUELLEN_METHOD = "berlin_senatsquellen_kette";

// Der minimierte Stand einer Senatsquelle als Crawl-Rohitem. Er traegt ausschliesslich die
// geschlossenen Stand-Metadaten plus die ECHTE, gebundene Quellenkennung und wird ueber den
// bestehenden toRawDocumentRow-Vertrag projiziert. Kein HTML, kein Volltext, keine erfundene
// Uhrzeit; eine leere oder fremde Rohzeile bricht ab (kein stiller Erfolg).
function senatsquellenRohitem(row, source) {
  const B = require("./berlin-artikelstand");
  const stand = B.pruefeArtikelstand(row && row.raw && row.raw.helmutBerlinArtikelstand);
  if (row.id !== "rd-" + stand.standHash || row.content_hash !== stand.standHash
    || row.published_at !== null || row.publishedAt != null
    || B.leseArtikelstand(row)?.standHash !== stand.standHash) {
    throw new Error("berlin-senatsquellen-kette-rohzeile-abweichend");
  }
  if (!source.id || !source.name || !source.type) {
    throw new Error("berlin-senatsquellen-kette-quelle-ungebunden");
  }
  return {
    ...row,
    sourceId: source.id, sourceName: source.name, sourceType: source.type,
    sourceUrl: source.url, sourcePriority: source.priority || 0,
    linkType: "direct", publishedAt: null, retrievedAt: row.retrieved_at || null,
    originalUrl: "", excerpt: "",
    confidence: confidenceForSource(source), hash: stand.standHash, category: "Crawled Source",
    raw: { helmutBerlinArtikelstand: { ...stand } }
  };
}

// Der EINE inaktive Dispatch. Doppelt gesichert: Quellentyp UND exakte Kennung/Portaladresse
// muessen passen, sonst bricht er ab, ohne irgendetwas abzurufen. Ein Fehler oder ein
// Teilergebnis der Kette wird als Fehler geworfen (sichtbarer Quellenfehler, 0 Items).
async function crawlBerlinSenatsquellen(source, deps = {}) {
  const { BERLIN_SENATSQUELLEN } = require("./quellenarchitektur/source-mode");
  if (!source || source.id !== BERLIN_SENATSQUELLEN.legacySourceId
    || !BERLIN_SENATSQUELLEN.urls.includes(String(source.url || ""))) {
    throw new Error("berlin-senatsquellen-kette-dispatch-ungueltig");
  }
  const kette = await require("./berlin-senatsquellen-kette").ladeSenatsquellenKette(
    { url: source.url }, { fetchUrl: deps.fetchUrl, abruf: deps.abruf });
  if (!kette || kette.ok !== true || !Array.isArray(kette.rows) || kette.rows.length === 0) {
    throw new Error("berlin-senatsquellen-kette-" + String((kette && kette.reason) || "fehlgeschlagen"));
  }
  return kette.rows.map((row) => senatsquellenRohitem(row, source));
}

// Kennung des Feedwegs fuer die Berliner Regierungspresse (Paket B, 30.11.2026). Sie MUSS mit
// source-mode.BERLIN_LPD_FEED.crawlMethod uebereinstimmen.
const BERLIN_LPD_FEED_METHOD = "berlin_lpd_feed";
const BERLIN_LPD_FEED_HOST = "berlin.de"; // ohne www: fetchUrlRoh vergleicht den Host nach Abzug von "www."
const BERLIN_LPD_FEED_SEITEN = Object.freeze([1, 2, 3, 4, 5, 6]);

function berlinLpdFeedFest() {
  return require("./quellenarchitektur/source-mode").BERLIN_LPD_FEED;
}

// Gehoert diese Quelle auf den amtlichen LPD-Gesamtfeed? Erkannt ausschliesslich an der eigenen
// Dispatch-Kennung. Die vollstaendige Identitaet (Typ, Adressfamilie) prueft der Dispatch selbst
// und bricht bei Abweichung VOR jedem Abruf ab.
function istBerlinLpdFeed(source) {
  return !!source && typeof source === "object" && source.crawlMethod === BERLIN_LPD_FEED_METHOD;
}

// Sechs Seiten, je Seite ein Abruf mit Hostbindung und Statuswunsch. Danach laeuft dieselbe
// geschlossene Bindung wie bei der Portalkette: jedes Item wird gegen das Original geprueft;
// reine Titeluebernahme gibt es nicht. Ein Fehler auf EINER Seite bricht den ganzen Lauf ab.
async function crawlBerlinLpdFeed(source, deps = {}) {
  const fest = berlinLpdFeedFest();
  const { pruefeFeedAdresse, ANFRAGE_BASIS } = require("./berlin-lpd-feed");
  if (!source || source.crawlMethod !== fest.crawlMethod
    || source.type !== "government"
    || !pruefeFeedAdresse(String(source.url || ""))) {
    throw new Error("berlin-lpd-feed-dispatch-ungueltig");
  }
  const abruf = deps.fetchUrl || fetchUrl;
  const eingaenge = [];
  for (const seite of BERLIN_LPD_FEED_SEITEN) {
    const url = `${ANFRAGE_BASIS}?page=${seite}`;
    const antwort = await abruf(url, 0, { allowedHost: BERLIN_LPD_FEED_HOST, meldeStatus: true });
    eingaenge.push({ url, finalUrl: (antwort && antwort.finalUrl) || url,
      http: antwort && antwort.status, xml: antwort && antwort.body });
  }
  const kette = await require("./berlin-senatsquellen-kette").ladeSenatsquellenKetteAusFeed(eingaenge,
    { fetchUrl: deps.fetchUrl, abruf: deps.abruf });
  if (!kette || kette.ok !== true || !Array.isArray(kette.rows) || kette.rows.length === 0) {
    throw new Error("berlin-lpd-feed-kette-" + String((kette && kette.reason) || "fehlgeschlagen"));
  }
  return kette.rows.map((row) => senatsquellenRohitem(row, source));
}

// Teil A (30.11.2026): amtliche PARDOK-API des Berliner Abgeordnetenhauses.
// Kennung MUSS mit source-mode.BERLIN_PARDOK_API.crawlMethod uebereinstimmen.
const BERLIN_PARDOK_API_METHOD = "berlin_pardok_api";
const BERLIN_PARDOK_API_HOST = "pardok.parlament-berlin.de";
const BERLIN_PARDOK_SEITEN_MAX = 3;
const BERLIN_PARDOK_LIMIT = 50;
// Ohne ueberlieferten Wasserstand wird bewusst nur ein kurzes Fenster abgefragt statt des
// gesamten Bestands (Empfehlung der Behoerde: nur Neu-/Geaendertes abrufen).
const BERLIN_PARDOK_FENSTER_TAGE = 7;
function berlinPardokFest() {
  return require("./quellenarchitektur/source-mode").BERLIN_PARDOK_API;
}

function istBerlinPardokApi(source) {
  return !!source && typeof source === "object" && source.crawlMethod === BERLIN_PARDOK_API_METHOD;
}

// Fruehester Aktualisierungszeitpunkt als ISO-Datum. Ein ueberlieferter Wasserstand
// (`deps.pardokSeit`) wird streng geprueft; ohne ihn gilt ein kurzes Rueckblickfenster.
function berlinPardokSeit(deps = {}) {
  const ueberliefert = deps.pardokSeit;
  if (ueberliefert != null) {
    const text = String(ueberliefert).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error("berlin-pardok-api-seit-ungueltig");
    const probe = new Date(text + "T00:00:00Z");
    if (!Number.isFinite(probe.getTime())
      || probe.toISOString().slice(0, 10) !== text) throw new Error("berlin-pardok-api-seit-ungueltig");
    return text;
  }
  const jetzt = typeof deps.now === "function" ? new Date(deps.now()) : new Date();
  const ms = jetzt.getTime() - BERLIN_PARDOK_FENSTER_TAGE * 24 * 60 * 60 * 1000;
  return new Date(ms).toISOString().slice(0, 10);
}

// Cursor-Lauf ueber hoechstens drei Seiten. Schluessel ausschliesslich aus der Umgebung;
// fehlt er, bricht der Weg ab (kein anonymer Rueckfall). Jede Seite wird vom strengen Leser
// geprueft; ein Fehler auf einer Seite bricht den ganzen Lauf ab.
async function crawlBerlinPardokApi(source, deps = {}) {
  const fest = berlinPardokFest();
  if (!source || source.crawlMethod !== fest.crawlMethod || source.type !== "parliament"
    || !pruefeApiAdresse(String(source.url || ""))) {
    throw new Error("berlin-pardok-api-dispatch-ungueltig");
  }
  const key = String(process.env.HELMUT_PARDOK_API_KEY || "").trim();
  if (!key) throw new Error("berlin-pardok-api-schluessel-fehlt");

  // API-WP20 und das historische XML-Paket haben noch keine gemeinsame sichere
  // Quellenprojektion. Inzwischen nur den abgeschotteten Faktennachweis zulassen.
  const { fetchUrl: abruf, uebernehmePardokMetadaten } = deps;
  if (process.env.HELMUT_LOKALER_SCHUTZ !== "aktiv" || typeof abruf !== "function"
    || typeof uebernehmePardokMetadaten !== "function") throw new Error("berlin-pardok-api-faktenpfad-fehlt");
  const seit = berlinPardokSeit(deps);
  const eintraege = new Map();
  const cursorBeobachtet = new Set();
  let cursor = "";
  let numFound = 0;

  for (let seite = 0; seite < BERLIN_PARDOK_SEITEN_MAX; seite += 1) {
    const url = urlFuerMetadaten(source.url, { seit, limit: BERLIN_PARDOK_LIMIT, cursor });
    const antwort = await abruf(url, 0, { allowedHost: BERLIN_PARDOK_API_HOST, meldeStatus: true,
      extraHeaders: { "X-API-Key": key } });
    if (antwort?.finalUrl !== url) throw new Error("berlin-pardok-api-antwortadresse-ungueltig");
    let json;
    try { json = JSON.parse(String((antwort && antwort.body) || "")); } catch { json = null; }
    const gelesen = leseMetadatenWp20({ url, http: antwort.status, json });
    if (seite > 0 && numFound !== gelesen.numFound) throw new Error("berlin-pardok-api-treffermenge-geaendert");
    numFound = gelesen.numFound;
    for (const dokument of gelesen.dokumente) {
      const bisher = eintraege.get(dokument.id);
      if (bisher && JSON.stringify(bisher) !== JSON.stringify(dokument)) throw new Error("berlin-pardok-api-fassung-mehrdeutig");
      eintraege.set(dokument.id, dokument);
    }
    cursor = gelesen.cursor;
    if (!cursor || eintraege.size >= BERLIN_PARDOK_LIMIT) break;
    if (cursorBeobachtet.has(cursor)) throw new Error("berlin-pardok-api-cursor-wiederholt");
    cursorBeobachtet.add(cursor);
  }

  const grenze = Math.min(sourceMaxItems(source) || BERLIN_PARDOK_LIMIT, BERLIN_PARDOK_LIMIT);
  const dokumente = [...eintraege.values()].slice(0, grenze);
  await uebernehmePardokMetadaten({ dokumente, vollstaendig: !cursor && dokumente.length === numFound });
  return [];
}

// Kennung des speziellen Crawler-Quellentyps fuer den EINEN kuenftigen amtlichen
// Brandenburg-Landtagspresse-Weg. Sie MUSS mit source-mode.BRANDENBURG_LANDTAG_PRESSE.crawlMethod
// uebereinstimmen; die gezielte Bereichspruefung
// scripts/brandenburg-landtag-crawl-dispatch-test.js bindet genau diese Kopplung.
const BRANDENBURG_LANDTAG_PRESSE_METHOD = "brandenburg_landtag_presse_kette";
// Amtlicher Host der Landtag-Brandenburg-Pressefamilie (www- und Normalform). Die bestehende
// allowedHost-Sperre laesst genau diesen Host zu und bricht vor jedem Hostwechsel ab.
const BRANDENBURG_LANDTAG_PRESSE_HOST = "landtag.brandenburg.de";

// Die EINE feste amtliche Bindung dieses Wegs (Dispatch-Kennung, Identitaet, Anfrageadresse).
// Bewusst lazy aus source-mode bezogen, damit Dispatch-Kennung und Feedadresse NIE auseinanderlaufen
// und diese Datei keine zweite URL-Wahrheit fuehrt.
let brandenburgLandtagspresseBindung = null;
function brandenburgLandtagspresseFest() {
  if (!brandenburgLandtagspresseBindung) {
    brandenburgLandtagspresseBindung =
      require("./quellenarchitektur/source-mode").BRANDENBURG_LANDTAG_PRESSE;
  }
  return brandenburgLandtagspresseBindung;
}

// Gehoert diese Quelle auf den EINEN amtlichen Landtagspresseweg? Erkannt wird er ausschliesslich
// an seiner eigenen Dispatch-Kennung ODER an der EINEN festen amtlichen Feedadresse. In BEIDEN
// Faellen prueft der Dispatch die GESAMTE Identitaet und bricht bei jeder Abweichung VOR jedem
// Abruf ab (kein generischer RSS-Rueckfall). Keine allgemeine URL-Freigabe.
function istBrandenburgLandtagspresse(source) {
  if (!source || typeof source !== "object") return false;
  return source.crawlMethod === BRANDENBURG_LANDTAG_PRESSE_METHOD
    || String(source.url || "") === brandenburgLandtagspresseFest().url;
}

// Der minimierte Stand einer Landtagspressemitteilung als Crawl-Rohitem. Er traegt ausschliesslich
// die geschlossenen Stand-Metadaten plus die ECHTE, gebundene Quellenkennung und wird ueber den
// bestehenden toRawDocumentRow-Vertrag projiziert. Kein HTML, kein Volltext, keine erfundene
// Uhrzeit; eine leere oder fremde Rohzeile bricht ab (kein stiller Erfolg).
function brandenburgLandtagspresseRohitem(row, source) {
  const B = require("./brandenburg-landtag-presseartikelstand");
  const T = require("./brandenburg-landtag-sitzungsstand");
  const stand = B.pruefeArtikelstand(row && row.raw && row.raw[B.ROHFELD]);
  const sitzungen = row.raw[T.ROHFELD] == null ? null : T.leseSitzungsstand(row.raw[T.ROHFELD], row);
  if (row.id !== "rd-" + stand.standHash || row.content_hash !== stand.standHash
    || row.published_at !== null || row.publishedAt != null
    || B.leseArtikelstand(row)?.standHash !== stand.standHash
    || (row.raw[T.ROHFELD] != null && sitzungen?.publikationszeitpunktUtc !== stand.publikationszeitpunktUtc)) {
    throw new Error("brandenburg-landtag-presse-kette-rohzeile-abweichend");
  }
  if (!source.id || !source.name || !source.type) {
    throw new Error("brandenburg-landtag-presse-kette-quelle-ungebunden");
  }
  return {
    ...row,
    sourceId: source.id, sourceName: source.name, sourceType: source.type,
    sourceUrl: source.url, sourcePriority: source.priority || 0,
    linkType: "direct", publishedAt: null, retrievedAt: row.retrieved_at || null,
    originalUrl: "", excerpt: "",
    confidence: confidenceForSource(source), hash: stand.standHash, category: "Crawled Source",
    raw: { [B.ROHFELD]: { ...stand }, ...(sitzungen ? { [T.ROHFELD]: sitzungen } : {}) }
  };
}

// Der EINE inaktive Dispatch. Doppelt gesichert: Quellentyp UND exakte Identitaet (Kennung, Name,
// amtlicher Parlamentstyp, feste Feedadresse) muessen zugleich passen, sonst bricht er VOR jedem
// Abruf ab. An die geschlossene Kette geht ausschliesslich der fetchUrl-Adapter (mit Hostbindung
// und Statuswunsch); es gibt KEINEN generischen RSS-Rueckfall, keinen eigenen Netzweg. Ein Fehler
// oder ein Teilergebnis der Kette wird als Fehler geworfen (sichtbarer Quellenfehler, 0 Items).
async function crawlBrandenburgLandtagspresse(source, deps = {}) {
  const fest = brandenburgLandtagspresseFest();
  if (!source || source.id !== fest.legacySourceId
    || source.name !== fest.publisherName
    || source.type !== "parliament"
    || source.crawlMethod !== fest.crawlMethod
    || String(source.url || "") !== fest.url) {
    throw new Error("brandenburg-landtag-presse-kette-dispatch-ungueltig");
  }
  const abruf = deps.fetchUrl || fetchUrl;
  const kette = await require("./brandenburg-landtag-presse-kette").ladeLandtagPresseKette(
    { source_id: source.id, source_name: source.name, source_type: source.type },
    { abrufen: async (url) => {
      // Bestehende Anbieter-Engstelle mit Hostbindung und ausdruecklichem Statuswunsch. Nur die
      // tatsaechlich beobachteten Werte werden in die Vertragsform der Kette ueberfuehrt.
      const antwort = await abruf(url, 0,
        { allowedHost: BRANDENBURG_LANDTAG_PRESSE_HOST, meldeStatus: true });
      return { finalUrl: antwort && antwort.finalUrl, http: antwort && antwort.status,
        body: antwort && antwort.body };
    } });
  if (!kette || kette.ok !== true || !Array.isArray(kette.rows) || kette.rows.length === 0) {
    throw new Error("brandenburg-landtag-presse-kette-"
      + String((kette && kette.reason) || "fehlgeschlagen"));
  }
  return kette.rows.map((row) => brandenburgLandtagspresseRohitem(row, source));
}

// Derselbe amtliche Metadaten-/Originalweg fuer freigegebene native Auftraege
// und den bestehenden RSS-Fehlerfallback. Uhr und Abbruch bleiben gebunden.
async function crawlEurlexCellar(source, deps) {
  pruefeAbbruch(deps);
  const abruf = deps.fetchUrl || fetchUrl;
  let entries = await require("./quellen-eurlex-cellar").crawl({ fetchUrl: abruf,
    now: typeof deps.now === "function" ? new Date(deps.now()) : deps.now,
    maxItems: Math.min(sourceMaxItems(source), 16) });
  pruefeAbbruch(deps);
  if (typeof deps.cellarExcerpt === "function") entries = await deps.cellarExcerpt(entries, source, abruf);
  pruefeAbbruch(deps);
  const normalized = entries.map(entry => normalizeRawItem(entry, source)).filter(Boolean);
  pruefeAbbruch(deps);
  return normalized;
}

// Feeds, deren Lizenz je Beitrag gilt: Erst die Beitragsseite entscheidet, was übernommen wird.
// Verlangt der Host einen Abrufabstand, passen nur wenige Beiträge in einen Lauf. Dann werden gespeicherte Beiträge aus der
// Ablage gelesen statt neu abgerufen, und `abrufRest` meldet dem Quellenauftrag, dass er noch nicht fertig ist.
async function crawlFeedMitLizenzvermerk(source, deps, anbieter) {
  const name = anbieter.KUERZEL;
  if (!anbieter.istFeed(source)) throw Error(`${name}-feedidentitaet`);
  const abstand = require("./quellenrechte").abrufabstand(source.url), jetzt = () => Number((deps.now || Date.now)());
  const passt = ms => !Number.isFinite(deps.deadlineMs) || jetzt() + ms <= deps.deadlineMs;
  // Reicht die Zeit nicht für Feed und einen Beitrag, wird gar nicht erst abgerufen und der Auftrag vertagt.
  if (abstand && !passt(abstand.ms + 2 * fetchTimeoutMs)) {
    if (deps.abrufBeobachtung) deps.abrufBeobachtung.vertagt += 1;
    const error = anbieterFehler({ anbieter: "quelle", modell: abstand.host, klasse: "quellenabruf" }, abstand.ms, "abrufabstand-zeitfenster");
    error.anbieterVertagung.vorAbruf = true;
    throw error;
  }
  const abruf = deps.fetchUrl || fetchUrl, gebunden = { ...deps, allowedHost: anbieter.HOST };
  const eintraege = await parseRssFeed(source.url, anbieter.FEED_MAX, true, { ...gebunden, mitRubriken: true });
  const items = eintraege.filter(anbieter.istBeitrag).slice(0, anbieter.ARTIKEL_MAX);
  if (eintraege.length && !items.length) throw Error(`${name}-artikeladressen-unbekannt`);
  const gespeichert = new Map();
  if (abstand && items.length) {
    const lese = deps.leseQuellenbeitraege || require("./storage").leseQuellenbeitraege;
    for (const row of await lese(source, items.map(item => item.url))) {
      const beitrag = anbieter.ausAblage(row), item = beitrag && normalizeRawItem(beitrag, source);
      // Die neueste Fassung kommt zuerst.
      if (item && !gespeichert.has(beitrag.url)) gespeichert.set(beitrag.url, item);
    }
    pruefeAbbruch(deps);
  }
  // Befund je Adresse, auch aus früheren Läufen desselben Auftrags: Kein Beitrag wird doppelt geholt, keiner übergangen.
  const stand = { ...(abstand && deps.abrufStand) }, neu = [];
  let fehler = null;
  const offen = items.filter(item => !gespeichert.has(item.url) && !stand[item.url]);
  await mapWithConcurrency(abstand ? offen.slice(0, anbieter.JE_LAUF) : offen, abstand ? 1 : 2, async (item, index) => {
    if (abstand && !passt(abstand.ms + fetchTimeoutMs)) return;
    try {
      const antwort = await abruf(item.url, 0, gebunden);
      if (antwort.status && (antwort.status < 200 || antwort.status >= 300) || antwort.finalUrl !== item.url)
        throw Error(`${name}-artikel-nicht-bestaetigt`);
      const beitrag = anbieter.artikel(item, antwort.body);
      neu[index] = beitrag && normalizeRawItem(beitrag, source);
      stand[item.url] = neu[index] ? "uebernommen" : "ausgelassen";
    } catch (error) {
      // Ein fehlender Beitrag steht beim nächsten Auftrag noch im Feed. Er wird nicht ohne Text gespeichert.
      pruefeAbbruch(deps);
      fehler ||= error;
      stand[item.url] = "gescheitert";
    }
  }, deps);
  const fertig = neu.filter(Boolean), mit = befund => items.filter(item => !gespeichert.has(item.url) && stand[item.url] === befund);
  const gescheitert = mit("gescheitert"), ausgelassen = mit("ausgelassen");
  if (gescheitert.length) console.warn(`[${name}] ${gescheitert.length} von ${items.length} Beiträgen nicht abrufbar: ${fehler?.message || "siehe früherer Lauf"}`);
  if (ausgelassen.length) console.warn(`[${name}] ${ausgelassen.length} von ${items.length} Beiträgen ohne bestätigten Lizenzvermerk ausgelassen`);
  const rest = items.filter(item => !gespeichert.has(item.url) && !stand[item.url]);
  if (rest.length) {
    console.warn(`[${name}] ${rest.length} von ${items.length} Beiträgen folgen wegen des Abrufabstands in einem späteren Lauf`);
    if (deps.abrufBeobachtung) deps.abrufBeobachtung.abrufRest = { offen: rest.length, stand };
    return deduplicateRawItems(fertig);
  }
  if (items.length && !gespeichert.size && !mit("uebernommen").length) throw fehler || Error(`${name}-lizenzvermerk-unbestaetigt`);
  // In einem früheren Lauf gelesen, aber nicht unter dieser Quelle gespeichert: Auch das ist eine Lücke, kein Erfolg.
  const unbestaetigt = items.filter(item => !gespeichert.has(item.url) && deps.abrufStand?.[item.url] === "uebernommen");
  if (abstand && unbestaetigt.length) console.warn(`[${name}] ${unbestaetigt.length} von ${items.length} Beiträgen gelesen, aber nicht in der Ablage bestätigt`);
  // Teilausfall: Ein Beitrag aus dem Tagesfenster fehlt. Ältere Lücken stehen nur im Log, sonst käme an ruhigen Tagen jeden Tag
  // dieselbe Meldung zu einem längst bekannten Beitrag.
  const seit = jetzt() - require("./artikel-tagesrelevanz").fensterTage() * 86400000;
  if (deps.abrufBeobachtung && [...gescheitert, ...ausgelassen, ...unbestaetigt].some(item => !(Date.parse(item.publishedAt) < seit)))
    deps.abrufBeobachtung.teilausfall = true;
  return deduplicateRawItems([...fertig, ...gespeichert.values()]);
}

async function crawlSource(source, deps = {}) {
  const wirtschaftsdienst = require("./quellen-wirtschaftsdienst");
  if (wirtschaftsdienst.beansprucht(source)) {
    if (!wirtschaftsdienst.istFeed(source)) throw Error("wirtschaftsdienst-feedidentitaet");
    const abruf = deps.fetchUrl || fetchUrl;
    const gebunden = { ...deps, allowedHost: wirtschaftsdienst.HOST };
    let artikelAdressen = deps.wirtschaftsdienstOriginale;
    const fortsetzung = artikelAdressen != null;
    if (!fortsetzung) {
      const items = await parseRssFeed(source.url, wirtschaftsdienst.ORIGINAL_MAX, true, gebunden);
      artikelAdressen = [...new Set(items.filter(item => item.content)
        .map(item => item.url).filter(wirtschaftsdienst.artikelUrl))];
      if (items.length && !artikelAdressen.length) throw Error("wirtschaftsdienst-abstracts-unbestaetigt");
      if (artikelAdressen.length && deps.sichereWirtschaftsdienstOriginale)
        await deps.sichereWirtschaftsdienstOriginale(artikelAdressen);
    }
    if (!wirtschaftsdienst.originalListe(artikelAdressen)) throw Error("wirtschaftsdienst-originale-ungueltig");
    const artikel = await mapWithConcurrency(artikelAdressen, 2, async url => {
      try {
        const antwort = await abruf(url, 0, gebunden);
        if (antwort.status && (antwort.status < 200 || antwort.status >= 300)) return { offen: url };
        if (antwort.finalUrl !== url) return null;
        const item = wirtschaftsdienst.original(url, antwort.body);
        return item && normalizeRawItem(item, source);
      } catch (error) {
        pruefeAbbruch(deps);
        return { offen: url, wartenMs: Math.max(Number(error.retryAfterMs) || 0,
          Number(error.anbieterVertagung?.wartenMs) || 0) };
      }
    }, deps);
    const offen = artikel.filter(a => a?.offen);
    if (deps.abrufBeobachtung && offen.length) {
      deps.abrufBeobachtung.wirtschaftsdienstOffen = offen.map(a => a.offen);
      deps.abrufBeobachtung.wirtschaftsdienstWarteMs = Math.max(0, ...offen.map(a => a.wartenMs || 0));
    }
    const zulaessig = artikel.filter(a => a && !a.offen);
    if (!fortsetzung && artikelAdressen.length && !zulaessig.length && !offen.length)
      throw Error("wirtschaftsdienst-abstracts-unbestaetigt");
    return deduplicateRawItems(zulaessig);
  }
  for (const anbieter of [require("./quellen-iab-forum"), require("./quellen-diw-wochenbericht")])
    if (anbieter.beansprucht(source)) return crawlFeedMitLizenzvermerk(source, deps, anbieter);
  const amtlich = require("./quellen-amtlich");
  if (amtlich.beansprucht(source)) {
    const eintraege = await amtlich.rufeAb(source, { now: deps.now, pruefeAbbruch: () => pruefeAbbruch(deps),
      meldeTeilausfall: () => { if (deps.abrufBeobachtung) deps.abrufBeobachtung.teilausfall = true; },
      abruf: (url, bindung) => (deps.fetchUrl || fetchUrl)(url, 0, { ...deps, ...bindung }),
      leseAblage: urls => (deps.leseQuellenbeitraege || require("./storage").leseQuellenbeitraege)(source, urls),
      leseFeed: (url, max, bindung) => parseRssFeed(url, max, true, { ...deps, ...bindung }) });
    const fertig = eintraege.map(eintrag => normalizeRawItem(eintrag, source)).filter(Boolean);
    if (eintraege.length && !fertig.length) throw Error("amtliche-quelle-eintraege-ungueltig");
    return deduplicateRawItems(fertig);
  }
  const auftraege = require("./quellen-oeffentliche-auftraege");
  if (auftraege.beansprucht(source)) {
    // Der Schalter gilt auch für eine schon geplante Quelle: ausgeschaltet wird nichts abgerufen, und das bleibt als Fehler sichtbar.
    if (!auftraege.aktiv(deps.env || process.env)) throw new Error("oeffentliche-auftraege-ausgeschaltet");
    // Ein Prüflauf mit eigenem Abruf bekommt einen eigenen Bestand, damit er keinen echten Stand liest oder füllt.
    const eintraege = await auftraege.rufeAb(source, { now: deps.now, max: sourceMaxItems(source),
      bestand: deps.auftragsbestand || (deps.fetchUrl ? auftraege.erstelleBestand() : undefined),
      abruf: (url, tiefe, bindung) => (deps.fetchUrl || fetchUrl)(url, tiefe, { ...deps, ...bindung }) });
    pruefeAbbruch(deps);
    return deduplicateRawItems(eintraege.map(eintrag => normalizeRawItem(eintrag, source)).filter(Boolean));
  }
  if (!require("./oeffentliche-suchbegriffe").profilSuchwegZulaessig(source)) {
    throw new Error("profil-suchweg-nicht-freigegeben");
  }
  pruefeAbbruch(deps);
  const gdelt = require("./gdelt-suche");
  if (gdelt.beruehrtGdelt(source)) {
    // Eigener Weg ohne Feedleser, Artikelabruf und Bilder: GDELT nennt nur, wer worüber berichtet.
    const eintraege = await gdelt.rufeAb(source, { bestand: deps.gdeltBestand, now: deps.now, max: sourceMaxItems(source), signal: deps.abbruchSignal });
    pruefeAbbruch(deps);
    // Gekürzt wird erst hier: Treffer, Dublettenprüfung und Kennung beruhen weiter auf der ganzen Überschrift.
    return deduplicateRawItems(filterPersonItemsWithoutFetch(
      eintraege.map(eintrag => normalizeRawItem(eintrag, source)).filter(Boolean), source)).map(item => {
      const title = gdelt.kurzeUeberschrift(item.title);
      return title === item.title ? item : { ...item, title, content: title, excerpt: title };
    });
  }
  const landesfakten = require("./landesfakten-abruf");
  const niDrucksachen = require("./quellen-niedersachsen-drucksache");
  if (source.crawlMethod === landesfakten.ABRUFMETHODE || source.id === niDrucksachen.ID || source.url === niDrucksachen.URL)
    return landesfakten.abrufen(source, deps);
  // Die historischen PARDOK-XML-Aliase bleiben nur mit einem injizierten Lesekorpus
  // im Schattenparser prüfbar. Der reguläre Abruf erfolgt über den Quellenauftrag.
  const alterPardokPfad = istBerlinPardokApi(source) || (source.crawlMethod === "structured_download"
    && (landesfakten.pardokKennung(source.id) || landesfakten.wp8Kennung(source.id)) && typeof deps.fetchText === "function");
  if (source.crawlMethod === landesfakten.SERIENMETHODE || (landesfakten.serienKennung(source.id) && !alterPardokPfad))
    throw new Error("landesfakten-serie-nur-quellenauftrag");
  if (String(source.id || "").startsWith("bt-termine-"))
    throw new Error("bundestag-termine-nur-quellenauftrag");
  // Der neue BMG-Weg ist ausschliesslich der amtlich verlinkte RSS. Eine
  // manipulierte Feedidentitaet darf keinen generischen HTML-Fallback oeffnen.
  if (source.id === BMG_SOURCE_ID && (source.crawlMethod !== "rss"
    || source.rssUrls != null && !Array.isArray(source.rssUrls) || !parlamentsdatenFeed(source)))
    throw new Error("bmg-feed-identitaet-nicht-freigegeben");
  // Auch geschlossene Sonderwege reichen teils nur ihren Fetch-Adapter weiter.
  // Deshalb das Quellensignal dort binden und lokale Timeout-Signale erhalten.
  if (deps.abbruchSignal || Number.isFinite(deps.deadlineMs) || deps.abrufBeobachtung) {
    const abruf = deps.fetchUrl || fetchUrl;
    const signal = deps.abbruchSignal;
    deps = { ...deps, fetchUrl: (url, depth = 0, local = {}) => {
      pruefeAbbruch(deps);
      // Ein injizierter Abruf kann intern weitere Aufrufe verbergen. Er ist kein
      // Produktionsnachweis fuer null echte Versuche, auch wenn er so scheitert.
      if (abruf !== fetchUrl && deps.abrufBeobachtung) deps.abrufBeobachtung.unsicher = true;
      return abruf(url, depth, { ...local, abrufBeobachtung: deps.abrufBeobachtung,
        deadlineMs: Number.isFinite(deps.deadlineMs) ? deps.deadlineMs : local.deadlineMs,
        now: deps.now ?? local.now, abbruchSignal: kombiniereAbbruch(signal, local.abbruchSignal) });
    } };
  }
  // Berliner Senatsquellen (Landesversorgung Berlin, inaktiver Code-Dispatch vor dem 500er
  // Starttor): NUR der exakte kuenftige Landesregierungsweg laeuft ueber die geschlossene
  // lokale Kompositionskette lib/helmut/berlin-senatsquellen-kette.js. Diesen Quellentyp
  // erzeugt ausschliesslich lib/helmut/quellenarchitektur/source-mode.js fuer die exakte
  // Pfadidentitaet `rp-be-landesregierung` + feste Portaladresse; heute trifft das KEINEN
  // Production-Weg (method googlenews_search/needs_review/manual). Alle anderen Quellen
  // bleiben unveraendert — keine allgemeine URL-Freigabe, kein Live-Hook.
  if (source.crawlMethod === BERLIN_SENATSQUELLEN_METHOD) {
    return crawlBerlinSenatsquellen(source, deps);
  }
  // Berliner Regierungspresse ueber den amtlichen LPD-Gesamtfeed (Paket B, freigegeben
  // 30.11.2026). Erkannt nur an der eigenen Dispatch-Kennung; der Dispatch prueft Typ und
  // Adressfamilie und bricht sonst VOR jedem Abruf ab. Kein generischer RSS-Rueckfall.
  if (istBerlinLpdFeed(source)) {
    return crawlBerlinLpdFeed(source, deps);
  }
  // Berliner Parlamentsdaten ueber die amtliche PARDOK-API (Teil A, freigegeben 30.11.2026).
  // Erkannt nur an der eigenen Dispatch-Kennung; der Dispatch prueft Typ und Adressfamilie und
  // bricht sonst VOR jedem Abruf ab. Ohne Schluessel in der Umgebung kein Abruf.
  if (istBerlinPardokApi(source)) {
    return crawlBerlinPardokApi(source, deps);
  }
  // Landtag Brandenburg Presse (Landesversorgung Brandenburg, inaktiver Code-Dispatch vor dem
  // 500er Starttor): NUR der exakte kuenftige amtliche Landtagspresseweg laeuft ueber die
  // geschlossene lokale Kompositionskette lib/helmut/brandenburg-landtag-presse-kette.js. Diesen
  // Quellentyp erzeugt ausschliesslich lib/helmut/quellenarchitektur/source-mode.js fuer die
  // exakte Pfadidentitaet `rp-bb-landesparlament` + feste Anfrageadresse; heute trifft das KEINEN
  // Production-Weg (method googlenews_search/needs_review/manual). Erkannt wird der Weg an seiner
  // Dispatch-Kennung ODER an der EINEN festen amtlichen Feedadresse; jede Abweichung der Identitaet
  // bricht VOR jedem Abruf ab. Alle anderen Quellen bleiben unveraendert — keine allgemeine
  // URL-Freigabe, kein Live-Hook.
  if (istBrandenburgLandtagspresse(source)) {
    return crawlBrandenburgLandtagspresse(source, deps);
  }
  // Eigener vorbereiteter Sachsen-Metadatenweg: kein PARDOK-Export und kein RSS.
  // Exakte Kennung/Adresse/Methode werden vor jedem Netzaufruf gebunden. Der
  // bestehende Fetch hält Anbieterbudget, TLS, Hostwechsel- und Abbruchschutz.
  const sachsen = require("./sachsen-medienservice");
  if (sachsen.isSachsenMedienservice(source)) {
    const items = await sachsen.crawlSachsenMedienservice(source, {
      timeoutMs: deps.sachsenTimeoutMs,
      fetchPage: (url, abbruchSignal) => (deps.fetchUrl || fetchUrl)(url, 0, {
        allowedHost: sachsen.HOST, meldeStatus: true, abbruchSignal
      })
    });
    return items.map((item) => {
      const normalized = normalizeRawItem(item, source);
      return normalized ? { ...normalized, sachsenMedienservice: item.sachsenMedienservice } : null;
    }).filter(Boolean);
  }
  // Schritt C (VORBEREITET, Feature-Guard HELMUT_PARDOK_DISPATCH, default AUS): amtliche
  // Open-Data-XML-Quellen (BE/BB) laufen ueber den isolierten PARDOK-Dispatch. Der gibt in
  // JEDEM Modus 0 Items zurueck (off = inert; shadow = parst in isolierte Ablage, aber KEINE
  // Items in die sichtbare Pipeline). Damit ist die bestehende Crawl-Ausgabe fuer alle heutigen
  // Quellen (manual/html/rss) unveraendert und BE/BB kann diesen Weg nicht sichtbar durchlaufen.
  if (source.crawlMethod === "structured_download") {
    // PARDOK nutzt den eigenen, hart begrenzten Streaming-Abruf (64-MiB-Budget +
    // Record-Fruehabbruch) statt des 10-MiB-Standard-fetchText — sonst scheitert
    // jeder echte BE-/BB-Export an "Response too large" (Audit-Fix 2026-07).
    const res = await pardokDispatch(source, {
      fetchText: async (u) => {
        pruefeAbbruch(deps);
        return deps.fetchText ? deps.fetchText(u, deps) : (await fetchPardokText(u, {}, 0, deps)).body;
      },
      maxRecords: defaultPardokMaxRecords
    });
    return res.items; // Invariante: immer []
  }
  const fachpublikationen = require("./quellen-fachpublikationen");
  if (fachpublikationen.beansprucht(source)) {
    const original = await fachpublikationen.leseOriginal(source, (url, depth, optionen) =>
      (deps.fetchUrl || fetchUrl)(url, depth, { ...deps, ...optionen }));
    const item = normalizeRawItem(original, source);
    if (!item) return [];
    return [{ ...item, documentType: "fachpublikation", parlamentsdatenHerkunft: original.parlamentsdatenHerkunft }];
  }
  if (source.crawlMethod === "manual") return [];
  if (source.crawlMethod === "html") {
    const page = await fetchHtmlPage(source.url, deps);
    return page && !isGenericHtmlPage(page, source) ? [normalizeRawItem(page, source)].filter(Boolean) : [];
  }

  // Ein gesunder Titelfeed darf den freigegebenen Originalauszug nicht umgehen.
  // Nur der native Callback und die exakte gepruefte Quellenidentitaet oeffnen
  // diesen Weg. Andere/alte Aufrufer behalten RSS und dessen bisherigen Fallback.
  if (source.id === "eurlex-amtsblatt-l-rss" && source.crawlMethod === "rss"
    && typeof deps.cellarExcerpt === "function") {
    const legal = require("./quellen-eurlex-auszug");
    if (legal.policyActive() && legal.sourceApproved(source)) return crawlEurlexCellar(source, deps);
  }

  const feedUrls = [...(source.rssUrls || []), source.rssUrl].filter(Boolean);
  let candidates = feedUrls.length ? Array.from(new Set(feedUrls)) : [source.url];
  // Cooldown 'nach-degradation': Google-Quellen fahren reduziert — nur der
  // Primär-Feed (kein Archiv-Zweitfeed), keine URL-Auflösung (unten). Direkte
  // Quellen bleiben unberührt (Provider-Trennung).
  const cooldownReduced = Boolean(deps.cooldown && deps.cooldown.active && isGoogleNewsSource(source));
  if (cooldownReduced && candidates.length > 1) candidates = candidates.slice(0, 1);
  // Auflösungs-Requests (news.google.com-Fetch + batchexecute-POST) unterbleiben,
  // sobald der Lauf im Cooldown ist oder der Circuit Breaker offen ist — die
  // Items behalten dann ihren Google-Link (linkType google_proxy) und werden
  // normal weiterverarbeitet.
  const skipResolution = cooldownReduced || Boolean(deps.gate && deps.gate.isOpen());
  const errors = [];
  const collected = [];
  // Unterscheidet echte Abruf-Fehler von legitim leeren Feeds (Review-Fix):
  // ein 0-Treffer-Feed ist KEIN Fehler und darf keinen Degradations-Alarm füttern.
  let hadFetchError = false;
  let htmlUrlUnbestaetigt304 = false;
  let leererFeedGelesen = false;
  let personensucheOhneTreffer = false;
  // Eine STRUKTURIERTE Anbietervertagung (anbieterVertagung) wird optional und
  // additiv weitergereicht; andere Aufrufer sehen unveraendert nur error.message.
  let vertagung = null;

  for (const feedUrl of candidates) {
    pruefeAbbruch(deps);
    try {
      const fetchFeed = () => parseRssFeed(feedUrl, sourceMaxItems(source, feedUrl),
        Boolean(parlamentsdatenFeed(source) || require("./quellen-irights-text-herkunft").istIrights(source) || source.id === "fach-destatis-aktuell-rss"), deps, source);
      // Retry (nur Google-Feeds, nur unter dem Gate): 429/5xx/Verbindungsfehler
      // werden begrenzt wiederholt (Backoff + Jitter, Retry-After beachtet,
      // Lauf-Retry-Budget des Gates). Jeder fehlgeschlagene VERSUCH speist den
      // Circuit Breaker sofort (nicht erst das Quellen-Endergebnis).
      const entries = deps.gate && String(feedUrl).includes("news.google.")
        ? await withGoogleRetry(fetchFeed, {
            retryMax: deps.hardening && deps.hardening.retryMax,
            baseMs: deps.hardening && deps.hardening.retryBaseMs,
            capMs: deps.hardening && deps.hardening.retryCapMs,
            retryAfterCapMs: deps.hardening && deps.hardening.retryAfterCapMs,
            isOpen: () => { pruefeAbbruch(deps); return deps.gate.isOpen(); },
            sleep: deps.sleep,
            canRetry: deps.gate.consumeRetry,
            onAttemptError: deps.gate.report,
            onRetry: deps.onRetry
          })
        : await fetchFeed();
      if (entries.length) {
        // Der BMG-Metadatenweg prueft die gelieferten Links ohne Google-Aufloesung
        // oder Personen-/Bildanreicherung, auch bei manipuliertem Quellentyp.
        const bmgMetadata = source.id === BMG_SOURCE_ID;
        const relevanteEintraege = source.type === "person" && deps.googleOriginale && !bmgMetadata
          ? entries.filter(entry => {
            const item = normalizeRawItem(entry, source);
            return item && passtZurPerson(item, source);
          }) : entries;
        if (!relevanteEintraege.length) personensucheOhneTreffer = true;
        const resolvedEntries = bmgMetadata || skipResolution ? relevanteEintraege : await resolveEntryUrls(relevanteEintraege, source, deps);
        const normalized = resolvedEntries.map((entry) => normalizeRawItem(entry, source)).filter(Boolean);
        if (bmgMetadata && !normalized.length)
          throw new Error("RSS parser: bmg-metadaten-nicht-bestaetigt");
        collected.push(...(bmgMetadata ? normalized : skipResolution
          ? filterPersonItemsWithoutFetch(normalized, source)
          : await enrichPersonArticleImages(normalized, source, deps)));
        continue;
      }
      leererFeedGelesen = true;
      errors.push("empty feed");
    } catch (error) {
      pruefeAbbruch(deps);
      hadFetchError = true;
      if (feedUrl === source.url && error?.statusCode === 304) htmlUrlUnbestaetigt304 = true;
      errors.push(isGoogleNewsSource(source) ? googleAbruffehler(error) : error.message);
      if (error && error.anbieterVertagung && !vertagung) vertagung = error.anbieterVertagung;
    }
  }

  pruefeAbbruch(deps);
  // Gelieferte Artikel eines anderen Feeds belegen keinen vollständigen
  // Bündelabruf. Im reduzierten Abruf gilt dasselbe für übersprungene Feeds.
  if (deps.abrufBeobachtung && source.crawlMethod === "rss" && !hadFetchError && !cooldownReduced && candidates.length > 1)
    deps.abrufBeobachtung.rssBuendelBestaetigt = true;
  if (collected.length) return deduplicateRawItems(collected);
  if (personensucheOhneTreffer && !hadFetchError) return [];
  // Bestätigt leere RSS-Feeds sind abgearbeitet. Ein HTML-Nachabruf kann eine
  // undatierte Startseite als Meldung und vermeintlichen Versorgungsbeleg erzeugen.
  if (source.crawlMethod === "rss" && leererFeedGelesen && !hadFetchError) return [];

  // Eine einzelne HTML-Seite belegt weder den Gesamtfeed der Bundesregierung
  // noch die HIB-Themenliste. Deren Fehler bleiben im regulären RSS-Wiederanlauf.
  const nurAmtlicheListe = source.crawlMethod === "rss" && (source.id === "bundesregierung"
    || source.id === require("./quellen-bundesregierung-govdata").ID
    || source.id === "bt-fach-landwirtschaft-ernaehrung-heimat-rss");
  if (nurAmtlicheListe || parlamentsdatenFeed(source) || require("./quellen-irights-text-herkunft").istIrights(source)
    || source.id === "fach-destatis-aktuell-rss") {
    // Offizieller Maschinenzugang desselben Herausgebers, keine WAF-Umgehung.
    // Nur die exakt gebundene EUR-Lex-Identitaet; Rechte bleiben Metadaten-only.
    // Eine Anbieter-/Budgetvertagung erlaubt keinen weiteren Abrufweg.
    if (hadFetchError && !vertagung && parlamentsdatenFeed(source)?.id === "eurlex-amtsblatt-l-rss") {
      try {
        return await crawlEurlexCellar(source, deps);
      } catch (error) {
        pruefeAbbruch(deps);
        errors.push(`cellar: ${error.message}`);
        if (error?.anbieterVertagung) vertagung = error.anbieterVertagung;
      }
    }
    if (hadFetchError) throw mitVertagung(new Error(errors.join("; ")), vertagung);
    return [];
  }

  // Härtung: für Google-News-Quellen unter dem Gate KEIN HTML-Fallback — der
  // würde bei einer Drosselung einen ZWEITEN Request gegen news.google.com
  // feuern (Traffic-Verdopplung genau im Störfall) und liefert für Suchseiten
  // ohnehin keinen belastbaren Artikel. Nur ECHTE Abruf-Fehler werden geworfen;
  // legitim leere Feeds (ruhiger Nachrichtentag, Personen-Filter ohne Treffer)
  // enden wie bisher als ok/'empty' — sonst würde ein ruhiger Tag fälschlich
  // als Degradation alarmieren (Review-Fix).
  const nurGoogleSuchfeed = candidates.length === 1 && candidates[0] === source.url
    && String(source.url).startsWith("https://news.google.com/rss/search?");
  if (nurGoogleSuchfeed || (deps.gate && isGoogleNewsSource(source))) {
    if (hadFetchError) throw mitVertagung(new Error(errors.join("; ")), vertagung);
    return [];
  }

  // Ein unangefordertes 304 derselben URL liefert auch dem HTML-Leser keinen Inhalt.
  if (htmlUrlUnbestaetigt304) throw mitVertagung(new Error(errors.join("; ")), vertagung);
  let fallbackItems;
  try {
    const page = await fetchHtmlPage(source.url, deps);
    fallbackItems = page && !isGenericHtmlPage(page, source) ? [normalizeRawItem(page, source)].filter(Boolean) : [];
  } catch (error) {
    errors.push(isGoogleNewsSource(source) ? googleAbruffehler(error) : `html: ${error.message}`);
    if (error && error.anbieterVertagung && !vertagung) vertagung = error.anbieterVertagung;
    throw mitVertagung(new Error(errors.join("; ")), vertagung);
  }
  // Eine undatierte Startseite ersetzt keinen fehlgeschlagenen Feed.
  if (hadFetchError && (!fallbackItems.length || fallbackItems.some(item => !item.url || !item.publishedAt)))
    throw mitVertagung(new Error(errors.join("; ")), vertagung);
  return fallbackItems;
}

function googleAbruffehler(error) {
  const status = error.statusCode || /^HTTP ([45]\d\d)\b/.exec(error.message)?.[1];
  return /^[45]\d\d$/.test(String(status)) ? "HTTP " + status : (require("./source-telemetry").classifyCrawlError(error.message) || "unknown");
}

function sourceMaxItems(source, feedUrl = "") {
  const configured = Number(source.maxItems || 0);
  if (Number.isFinite(configured) && configured > 0) return Math.floor(configured);
  return String(feedUrl).includes("news.google.") ? defaultGoogleNewsMaxItems : defaultRssMaxItems;
}

function limitRawCandidates(items, limit) {
  const max = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 1000;
  return [...items]
    .sort((a, b) => rawCandidateScore(b) - rawCandidateScore(a))
    .slice(0, max);
}

function rawCandidateScore(item) {
  const sourcePriority = Number(item?.sourcePriority || item?.priority || 0);
  const confidence = item?.confidence === "high" ? 30 : item?.confidence === "medium" ? 15 : 0;
  const link = item?.linkType === "direct" ? 20 : 0;
  const publishedMs = Date.parse(publikationszeit(item?.publishedAt) || "");
  const ageMs = Date.now() - publishedMs;
  const recency = Number.isFinite(ageMs) && ageMs >= 0
    ? Math.max(0, 14 - Math.floor(ageMs / (24 * 60 * 60 * 1000))) : 0;
  return sourcePriority + confidence + link + recency;
}

async function resolveEntryUrls(entries, source, deps) {
  const gespeicherte = await ladeGoogleOriginaladressen(entries, source, deps);
  return mapWithConcurrency(entries, 4, async (entry) => {
    pruefeAbbruch(deps);
    if (!isGoogleNewsUrl(entry.url)) return entry;
    resolutionStats.attempted += 1;
    const vorhanden = gespeicherte.get(entry);
    const articleUrl = vorhanden || await resolveArticleUrl(entry.url, entry.title, deps);
    if (vorhanden && deps.abrufBeobachtung) deps.abrufBeobachtung.gespeicherteGoogleLinks += 1;
    const resolved = Boolean(articleUrl && articleUrl !== entry.url && !isGoogleNewsUrl(articleUrl));
    if (resolved) resolutionStats.resolved += 1;
    else resolutionStats.unresolved += 1;
    return resolved
      ? { ...entry, url: articleUrl, originalUrl: entry.url }
      : entry;
  }, deps);
}

async function ladeGoogleOriginaladressen(entries, source, deps) {
  const bestaetigt = new Map();
  if (!deps.leseGoogleArtikelfundstellen || source.type === "person") return bestaetigt;
  const kandidaten = entries.filter(entry => entry.publisherUrl && publikationszeit(entry.publishedAt)
    && isGoogleNewsUrl(entry.url));
  if (!kandidaten.length) return bestaetigt;
  pruefeAbbruch(deps);
  const jetztMs = (deps.now || Date.now)();
  const timeoutMs = Math.min(600, deps.deadlineMs - jetztMs - 200);
  if (!(timeoutMs >= 100)) return bestaetigt;
  let rows;
  try { rows = await deps.leseGoogleArtikelfundstellen(source, kandidaten.map(entry => entry.url), { jetztMs, timeoutMs }); }
  catch { /* Eine fehlende Speicherbestätigung erlaubt den bisherigen Abruf. */ }
  pruefeAbbruch(deps);
  if (!Array.isArray(rows)) return bestaetigt;
  for (const entry of kandidaten) {
    const fundstellen = rows.filter(r => r.original_url === entry.url);
    if (!fundstellen.length || new Set(fundstellen.map(r => r.raw_documents?.url)).size !== 1) continue;
    if (fundstellen.some(r => r.source_id !== source.id || r.retrieval_path_id !== source.retrievalPathId
      || r.raw_documents?.link_type !== "direct" || r.raw_documents?.title !== cleanText(entry.title)
      || publikationszeit(r.raw_documents?.published_at) !== publikationszeit(entry.publishedAt)
      || !(Date.parse(r.found_at) <= jetztMs) || Date.parse(r.found_at) < jetztMs - 7 * 86400000)) continue;
    const url = fundstellen[0].raw_documents.url;
    try {
      const original = new URL(url), publisher = new URL(entry.publisherUrl);
      const host = value => value.hostname.replace(/^www\./, "");
      if (original.protocol === "https:" && !original.username && !original.password && !original.port
        && host(original) === host(publisher) && isUsableArticleUrl(url) && !isLikelyPublisherHomepage(url))
        bestaetigt.set(entry, url);
    } catch { /* Adresse ohne sicheren Herausgeberbezug normal auflösen. */ }
  }
  return bestaetigt;
}

// Reduzierter Personen-Filter ohne Netz (Cooldown/Breaker-offen): wendet nur die
// Suchbegriffs-Prüfung auf Titel+Inhalt an — keine URL-Auflösung, kein Bild-Fetch.
function filterPersonItemsWithoutFetch(items, source) {
  if (source.type !== "person") return items;
  return items.filter(item => passtZurPerson(item, source));
}

function passtZurPerson(item, source) {
  return hasAnyLooseTerm(`${item.title} ${item.content}`, source.queryTerms || [source.name]);
}

async function enrichPersonArticleImages(items, source, deps = {}) {
  if (source.type !== "person") return items;
  const enriched = [];
  for (const item of items) {
    // Der begrenzte Queue-Lauf hat die Adresse bereits geprüft.
    const articleUrl = deps.googleOriginale ? item.url : await resolveArticleUrl(item.url, item.title, deps);
    const itemWithResolvedUrl = articleUrl && articleUrl !== item.url ? { ...item, url: articleUrl, originalUrl: item.url || item.originalUrl } : item;
    if (!passtZurPerson(itemWithResolvedUrl, source)) {
      continue;
    }
    if (itemWithResolvedUrl.imageUrl || (deps.googleOriginale && !itemWithResolvedUrl.url)) {
      enriched.push(itemWithResolvedUrl);
      continue;
    }
    try {
      require("./quellenrechte").pruefeAbruf(itemWithResolvedUrl.url, { artikelseite: true, ohneVermerkpruefung: true });
      const html = await fetchText(itemWithResolvedUrl.url, deps);
      const imageUrl = normalizeImageUrl(readMeta(html, "og:image") || readMeta(html, "twitter:image"));
      enriched.push(imageUrl ? { ...itemWithResolvedUrl, imageUrl } : itemWithResolvedUrl);
    } catch {
      pruefeAbbruch(deps);
      enriched.push(itemWithResolvedUrl);
    }
  }
  return enriched;
}

async function resolveArticleUrl(url, title = "", deps = {}) {
  pruefeAbbruch(deps);
  if (!isGoogleNewsUrl(url)) return url;
  const cache = deps.googleOriginale;
  if (!cache) return resolveGoogleOriginal(url, title, deps);
  const key = JSON.stringify([url, title]);
  let pending = cache.get(key);
  if (!pending) {
    pending = resolveGoogleOriginal(url, title, deps);
    const voll = cache.size >= 2048;
    if (!voll) cache.set(key, pending);
  }
  try {
    const ergebnis = await pending;
    pruefeAbbruch(deps);
    if (cache.get(key) === pending && (ergebnis === url || !isUsableArticleUrl(ergebnis)
      || isGoogleNewsUrl(ergebnis) || isLikelyPublisherHomepage(ergebnis))) cache.delete(key);
    return ergebnis;
  } catch (error) {
    if (cache.get(key) === pending) cache.delete(key);
    throw error;
  }
}

async function resolveGoogleOriginal(url, title, deps) {
  const decodedFromUrl = decodeGoogleNewsArticleUrl(url, title);
  if (isUsableArticleUrl(decodedFromUrl) && !isLikelyPublisherHomepage(decodedFromUrl)) return decodedFromUrl;
  try {
    const page = await (deps.fetchUrl || fetchUrl)(url, 0, deps);
    pruefeAbbruch(deps);
    if (isBundestagAccessPage(page.finalUrl)) return url;
    if (isUsableArticleUrl(page.finalUrl) && !isLikelyPublisherHomepage(page.finalUrl)) return page.finalUrl;
    const googleDecoded = await decodeGoogleNewsPageUrl(page.body, url, title, deps);
    if (isUsableArticleUrl(googleDecoded) && !isLikelyPublisherHomepage(googleDecoded)) return googleDecoded;
    const decoded = extractPublisherUrl(page.body, title);
    return isUsableArticleUrl(decoded) ? decoded : url;
  } catch {
    pruefeAbbruch(deps);
    return url;
  }
}

async function decodeGoogleNewsPageUrl(html, sourceUrl, title = "", deps = {}) {
  const params = googleNewsDecodingParams(html, sourceUrl);
  if (!params.base64 || !params.timestamp || !params.signature) return "";

  const payload = [
    "Fbv4je",
    `["garturlreq",[["X","X",["X","X"],null,null,1,1,"US:en",null,1,null,null,null,null,null,0,1],"X","X",1,[1,1,1],1,1,null,0,0,null,0],"${params.base64}",${params.timestamp},"${params.signature}"]`
  ];
  const body = `f.req=${encodeURIComponent(JSON.stringify([[payload]]))}`;
  // Zwei Versuche: Google drosselt Rechenzentrums-IPs sporadisch, ein zweiter
  // Anlauf holt einen Teil der transienten Fehlschläge zurück.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    pruefeAbbruch(deps);
    try {
      const response = await (deps.postForm || postForm)("https://news.google.com/_/DotsSplashUi/data/batchexecute", body, deps);
      pruefeAbbruch(deps);
      // Eine erfolgreiche Antwort ohne bestätigte Adresse erhält denselben
      // alternativen Lesepfad. Ein identischer POST holt keine neue Fassung.
      return extractGoogleNewsBatchUrl(response.body, title);
    } catch (error) {
      pruefeAbbruch(deps);
      if (anbieterSteuerung.googleNewsMinutenpauseMs(error?.anbieterVertagung)) return "";
      // nächster Versuch bzw. leeres Ergebnis unten
    }
  }
  return "";
}

function googleNewsDecodingParams(html, sourceUrl) {
  const text = String(html || "");
  const base64FromPage = text.match(/data-n-a-id=["']([^"']+)["']/i)?.[1];
  const timestamp = text.match(/data-n-a-ts=["']([^"']+)["']/i)?.[1];
  const signature = text.match(/data-n-a-sg=["']([^"']+)["']/i)?.[1];
  return {
    base64: base64FromPage || googleNewsToken(sourceUrl),
    timestamp,
    signature
  };
}

function extractGoogleNewsBatchUrl(body, title = "") {
  const text = String(body || "");
  const parts = text.split("\n\n").filter(Boolean);
  const candidates = [];

  for (const part of parts) {
    try {
      const parsed = JSON.parse(part);
      for (const row of parsed) {
        if (!Array.isArray(row) || row[1] !== "Fbv4je" || typeof row[2] !== "string") continue;
        const inner = JSON.parse(row[2]);
        if (typeof inner?.[1] === "string") candidates.push(inner[1]);
      }
    } catch {
      // Google occasionally changes the wrapper; URL extraction below is the fallback.
    }
  }

  candidates.push(
    ...Array.from(text.matchAll(/https?:\\\/\\\/[^"\\]+/gi)).map((match) => match[0].replace(/\\\//g, "/")),
    ...Array.from(text.matchAll(/https?:\/\/[^\s"'<>\\]+/gi)).map((match) => match[0])
  );

  return bestArticleCandidate(
    candidates
      .map((value) => decodeHtml(value).replace(/\\u003d/g, "=").replace(/\\u0026/g, "&").replace(/[),.;]+$/, ""))
      .filter(isUsableArticleUrl),
    title
  );
}

function decodeGoogleNewsArticleUrl(url, title = "") {
  try {
    const token = googleNewsToken(url);
    if (!token || token.length < 20) return "";
    const padded = token.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(token.length / 4) * 4, "=");
    const decoded = Buffer.from(padded, "base64").toString("utf8");
    const urls = Array.from(decoded.matchAll(/https?:\/\/[^\s"'<>\\\u0000-\u001F]+/gi))
      .map((match) => decodeHtml(match[0]).replace(/[),.;]+$/, ""))
      .filter(isUsableArticleUrl);
    return bestArticleCandidate(urls, title);
  } catch {
    return "";
  }
}

function googleNewsToken(url) {
  try {
    const parsed = new URL(String(url || ""));
    return parsed.pathname
      .split("/")
      .filter(Boolean)
      .pop() || "";
  } catch {
    return "";
  }
}

function extractPublisherUrl(html, title = "") {
  const text = String(html || "");
  const metaRefresh = text.match(/http-equiv=["']refresh["'][^>]+content=["'][^"']*url=([^"']+)["']/i);
  const candidates = [
    metaRefresh?.[1],
    ...Array.from(text.matchAll(/href=["'](https?:\/\/[^"']+)["']/gi)).map((match) => match[1]),
    ...Array.from(text.matchAll(/"(https?:\/\/[^"]+)"/gi)).map((match) => match[1])
  ]
    .filter(Boolean)
    .map((value) => decodeHtml(value).replace(/\\u003d/g, "=").replace(/\\u0026/g, "&"))
    .filter(isUsableArticleUrl);
  return bestArticleCandidate(candidates, title);
}

// Die temporäre Zugangsseite ist kein Original. Weder ihre Adresse
// noch Links aus dem Seiteninhalt dürfen einen Artikel belegen.
function isBundestagAccessPage(value) {
  try {
    const url = new URL(value);
    return (url.hostname === "bundestag.de" || url.hostname === "www.bundestag.de") && url.searchParams.has("enodia");
  } catch {
    return false;
  }
}

function isUsableArticleUrl(candidate) {
  if (!/^https?:\/\//i.test(String(candidate || ""))) return false;
  try {
    const parsed = new URL(candidate);
    const hostname = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.toLowerCase();
    if (isBundestagAccessPage(candidate)) return false;
    if (isGoogleNewsUrl(candidate) || isGoogleSearchUrl(candidate)) return false;
    if (hostname === "google.com" || hostname.endsWith(".google.com") || hostname.includes("google.")) return false;
    if (hostname.includes("googleapis.com") || hostname.includes("googleadservices.com") || hostname.includes("googlesyndication.com")) return false;
    if (hostname === "www.w3.org" || hostname === "w3.org") return false;
    if (hostname.includes("gstatic.com") || hostname.includes("googleusercontent.com")) return false;
    if (hostname.includes("google-analytics.com") || hostname.includes("googletagmanager.com")) return false;
    if (/\.(js|css|png|jpe?g|webp|gif|svg|ico)(\?|$)/i.test(pathname)) return false;
    return true;
  } catch {
    return false;
  }
}

function bestArticleCandidate(candidates, title = "") {
  const unique = Array.from(new Set(candidates || []));
  if (!unique.length) return "";
  const scored = unique
    .map((url) => ({ url, score: articleCandidateScore(url, title) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored[0]?.url || "";
}

function articleCandidateScore(url, title = "") {
  if (!isUsableArticleUrl(url)) return 0;
  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.toLowerCase();
    if (isLikelyPublisherHomepage(url)) return 5;
    let score = 20;
    const segments = pathname.split("/").filter(Boolean);
    score += Math.min(segments.length, 6) * 8;
    if (/\d{4}/.test(pathname)) score += 8;
    if (/article|artikel|news|politik|wirtschaft|presse|meldung|nachricht|deutschland|arbeit|soziales|rente|mindestlohn|tarif/.test(pathname)) score += 10;
    const titleTokens = slugTokens(title);
    const pathText = `${hostname} ${pathname}`.replace(/[-_/]+/g, " ");
    score += titleTokens.filter((token) => pathText.includes(token)).slice(0, 6).length * 8;
    return score;
  } catch {
    return 0;
  }
}

function slugTokens(value) {
  return cleanText(value)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9äöüß]+/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 4 && !["eine", "einer", "einen", "oder", "dass", "nicht", "ueber", "über", "wird", "werden", "the"].includes(token))
    .slice(0, 12);
}

function isLikelyPublisherHomepage(value) {
  try {
    const parsed = new URL(String(value || ""));
    const path = parsed.pathname.replace(/\/+$/, "");
    return !path || path === "/" || path.split("/").filter(Boolean).length === 0;
  } catch {
    return false;
  }
}

function hasAnyLooseTerm(value, terms) {
  const text = String(value || "").toLowerCase();
  return (terms || []).some((term) => {
    const normalized = String(term || "").toLowerCase().trim();
    return normalized && text.includes(normalized);
  });
}

// Reiner Parser (kein Netz): wandelt bereits geladenes RSS/Atom-XML in Items um.
// Aus parseRssFeed extrahiert, damit derselbe Produktionsparser auf einen schon
// abgerufenen Body angewandt und offline gegen Fixtures getestet werden kann.
function normalizeRssPublishedAt(value) {
  const raw = String(value || "").trim();
  // Amtliche hessische Feeds verwenden TT.MM.JJJJ. Date.parse würde z. B.
  // 06.11.2026 als 11. Juni lesen; ISO erhält hier nur das belegte Kalenderdatum.
  const germanDate = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(raw);
  if (!germanDate) return raw;
  const [, day, month, year] = germanDate;
  const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  const date = new Date(iso + "T00:00:00Z");
  // Date normalisiert ungültige Monats-/Schalttage teilweise still. Gegenprüfen.
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

function parseRssItems(xml, maxItems = 20, govdata = false, mitRubriken = false) {
  const text = String(xml || "");
  if (!/<(rss|feed|item|entry)[\s>]/i.test(text)) return [];
  const { sourceExcerpt } = require("./dedup");
  const E = require("./quellen-auszug");
  const { rssBeleg } = require("./quellen-irights-text-herkunft");
  const itemMatches = Array.from(text.matchAll(/<item[\s\S]*?<\/item>/gi)).map((match) => match[0]);
  const entryMatches = Array.from(text.matchAll(/<entry[\s\S]*?<\/entry>/gi)).map((match) => match[0]);
  const blocks = itemMatches.length ? itemMatches : entryMatches;
  const rightsTags = ["copyright", "rights", "dc:rights", "creativeCommons:license", "cc:license"];
  if (govdata) rightsTags.push("license", "licence", "dc:license");
  const readRights = block => rightsTags
    .flatMap(tag => [...block.matchAll(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, "gi"))]
      .map(m => readTag(m[0], tag)))
    .concat(readAttribute(block, "cc:license", "rdf:resource"),
      govdata ? ["license", "licence", "dc:license"].flatMap(tag => ["href", "rdf:resource"]
        .map(attribute => readAttribute(block, tag, attribute))) : []).filter(Boolean);
  // Kanal-/Feedrechte gelten auch dann, wenn einzelne Artikel nichts wiederholen.
  // Itemtexte vorher entfernen, damit kein Nachbar seine Lizenz weitervererbt.
  const channelRights = readRights(text.replace(/<item\b[\s\S]*?<\/item>/gi, "")
    .replace(/<entry\b[\s\S]*?<\/entry>/gi, ""));

  return blocks.slice(0, maxItems).map((block) => {
    const title = readTag(block, "title");
    const publisherName = readTag(block, "source");
    const contents = (govdata ? ["text"] : ["description", "summary", "content", "content:encoded"])
      .map(tag => readTag(block, tag));
    // Eine reine Titelbeschreibung darf vorhandenen Atom-/RSS-Text nicht
    // verdecken. Bestehenden Auszugsvertrag nutzen, den Originaltext behalten.
    let content = contents.find(value => sourceExcerpt({ title, publisherName, content: value }))
      || contents.find(Boolean) || "";
    // Bereits gelieferte Fortsetzungen nicht hinter einer Kurzbeschreibung verlieren.
    // Nur eine eindeutige Kette ganzer Satzpraefixe; keine fremden Felder verbinden.
    const basis = E.plain(content);
    if (basis && E.satzpraefix(basis, basis.length) === basis) {
      const mehr = contents.map(value => ({ value, text: E.plain(value) }))
        .filter(x => x.text.startsWith(basis + " ") && E.satzpraefix(x.text, x.text.length) === x.text
          && sourceExcerpt({ title, publisherName, content: x.value }))
        .sort((a,b) => a.text.length - b.text.length);
      if (mehr.length && mehr.every((x,i) => !i || x.text === mehr[i-1].text || x.text.startsWith(mehr[i-1].text + " ")))
        content = mehr[mehr.length - 1].value;
    }
    const item = {
      title,
      url: readTag(block, "link") || readAttribute(block, "link", "href") || readTag(block, "guid"),
      content,
      publishedAt: normalizeRssPublishedAt(readTag(block, "pubDate") || readTag(block, "published")),
      author: readTag(block, "author") || readTag(block, "dc:creator"),
      publisherName,
      publisherUrl: readAttribute(block, "source", "url"),
      imageUrl: readRssImage(block)
    };
    if (mitRubriken) item.rubriken = (block.match(/<category\b[^>]*>[\s\S]*?<\/category>/gi) || []).map(r => cleanText(readTag(r, "category")));
    // Abweichende Einzelbedingungen einer Destatis-Meldung nicht verlieren.
    // Andere Quellen behalten ohne solche Angaben exakt ihre bisherige Form.
    const rights = [...channelRights, ...readRights(block)];
    if (rights.length) item.rssRights = rights;
    const irightsTextBeleg = rssBeleg(item, readTag(block, "content:encoded"));
    return irightsTextBeleg ? { ...item, content: irightsTextBeleg.excerpt, irightsTextBeleg } : item;
  }).filter((item) => item.title && item.url);
}

async function parseRssFeed(url, maxItems = 20, requireRssEnvelope = false, deps = {}, source) {
  const G = require("./quellen-bundesregierung-govdata");
  if (source?.id === G.ID) {
    if (!G.istQuelle(source) || url !== G.URL_XML) throw Error("govdata-abruf-nicht-gebunden");
    const response = await (deps.fetchUrl || fetchUrl)(url, 0, { ...deps, govdataXml: true });
    pruefeAbbruch(deps);
    const xml = response.body;
    if (response.finalUrl !== url || typeof xml !== "string" || Buffer.byteLength(xml) > 4 * 1024 * 1024
      || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)) throw Error("govdata-antwort-nicht-gebunden");
    const inner = /^\s*(?:<\?xml[^?]*\?>\s*)?<items>([\s\S]*)<\/items>\s*$/u.exec(xml)?.[1];
    const bloecke = inner?.match(/<item>[\s\S]*?<\/item>/gu) || [];
    if (typeof inner !== "string" || inner.replace(/<item>[\s\S]*?<\/item>/gu, "").trim()
      || (inner.match(/<item>/gu) || []).length !== bloecke.length)
      throw Error("govdata-xml-ungueltig");
    const items = parseRssItems(inner, Math.min(maxItems, G.QUELLE.maxItems), true)
      .map(item => ({ ...item, url: absolutizeFeedLink(item.url, url) }))
      .filter(item => G.originalAdresse(item.url));
    // Die Datei ist ein fortlaufendes Archiv seit Mai 2025. Ohne einen einzigen Eintrag ist sie defekt, kein ruhiger Tag.
    if (!items.length) throw Error(inner.trim() ? "govdata-originalziele-fehlen" : "govdata-datei-leer");
    return items;
  }
  const xml = await fetchText(url, deps);
  pruefeAbbruch(deps);
  // Auch normale Feeds muessen eine Feedhuelle liefern. Eine HTML-Challenge
  // mit HTTP 2xx ist kein leerer Nachrichtentag. RSS 1/2 und Atom erhalten.
  const markup = xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>/g, "")
    .replace(/^\s*<!DOCTYPE\s+(?:rss|feed|rdf:RDF)\s*>/i, "").trim();
  const envelope = /^<rss\b[^>]*>\s*<channel\b[^>]*>([\s\S]*)<\/channel>\s*<\/rss>$/i.test(markup)
    || /^<rss\b[^>]*>\s*<channel\b[^>]*\/>\s*<\/rss>$/i.test(markup)
    || /^<feed\b[^>]*>([\s\S]*)<\/feed>$/i.test(markup) || /^<feed\b[^>]*\/>$/i.test(markup)
    || /^<rdf:RDF\b[^>]*>([\s\S]*)<\/rdf:RDF>$/i.test(markup);
  if (!envelope || ["item", "entry"].some(tag =>
    (markup.match(new RegExp(`<${tag}\\b[^>]*>`, "gi")) || []).filter(x => !/\/>$/.test(x)).length
      !== (markup.match(new RegExp(`</${tag}>`, "gi")) || []).length)) {
    throw new Error("Ungültige RSS-Antwort des Metadatenfeeds");
  }
  // Die hier gebundenen Feedzugaenge liefern RSS 2.0. HTML-Challenges und
  // abgeschnittene RSS-Hüllen dürfen nicht als erfolgreicher Leerabruf zählen.
  if (requireRssEnvelope) {
    const channel = /^<rss\b[^>]*>\s*(<channel\b[\s\S]*>)\s*<\/rss>$/i.exec(markup)?.[1];
    if (!channel || !/^<channel\b[^>]*>([\s\S]*)<\/channel>$/i.test(channel)
      || (markup.match(/<item\b[^>]*>/gi) || []).length !== (markup.match(/<\/item>/gi) || []).length) {
      throw new Error("Ungültige RSS-Antwort des Metadatenfeeds");
    }
  }
  const items = parseRssItems(xml, maxItems, false, deps.mitRubriken === true)
    .map(item => ({ ...item, url: absolutizeFeedLink(item.url, url) }));
  if (!items.length && /<(item|entry)\b/i.test(markup)) {
    throw new Error("RSS-Einträge ohne verwertbare Titel und Links");
  }
  return items;
}

async function mapWithConcurrency(items, limit, mapper, deps = {}) {
  const results = [];
  const workers = Array.from({ length: Math.max(1, Math.min(limit || 1, items.length || 1)) }, async (_, workerIndex) => {
    for (let index = workerIndex; index < items.length; index += Math.max(1, limit || 1)) {
      pruefeAbbruch(deps);
      results[index] = await mapper(items[index], index);
    }
  });
  try { await Promise.all(workers); }
  catch (error) {
    // Der Aufrufer darf erst persistieren/freigeben, wenn alle gestarteten
    // Geschwister auch bei Abbruch ihren Fetch und dessen Aufraeumen beendet haben.
    if (deps.abbruchSignal || Number.isFinite(deps.deadlineMs)) await Promise.allSettled(workers);
    throw error;
  }
  return results;
}

async function fetchHtmlPage(url, deps = {}) {
  pruefeAbbruch(deps);
  const { body: html, finalUrl } = await (deps.fetchUrl || fetchUrl)(url, 0, deps);
  pruefeAbbruch(deps);
  if (isBundestagAccessPage(finalUrl)) throw new Error("Bundestags-Original hinter Zugangsprüfung");
  const title = stripHtml(readTag(html, "title")) || url;
  const description =
    readMeta(html, "description") ||
    stripHtml(html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "")).slice(0, 500);

  return {
    title,
    url,
    content: description,
    publishedAt: readMeta(html, "article:published_time") || null,
    author: title,
    imageUrl: readMeta(html, "og:image") || readMeta(html, "twitter:image")
  };
}

function isGenericHtmlPage(page, source) {
  const title = cleanText(page.title).toLowerCase();
  const content = cleanText(page.content).toLowerCase();
  return (
    title === cleanText(source.name).toLowerCase() ||
    title.includes("startseite") ||
    title.includes("homepage") ||
    title.includes("für solidarität und soziale gerechtigkeit") ||
    title.includes("start - fraktion die linke") ||
    title.includes("deutscher gewerkschaftsbund | dgb") ||
    title.includes("ausschuss für arbeit und soziales") ||
    content.includes("hinter diesen worten verbergen sich") ||
    content.includes("stark in arbeit: als deutscher gewerkschaftsbund")
  );
}

function normalizeRawItem(data, source) {
  if (require("./quellen-inhaltstyp").istPaginierteSammlung(data.url, data.title)) return null;
  // Bundespuls verwendet RSS pubDate für DIP.aktualisiert. Vor der gemeinsamen
  // Datumsnormalisierung verwerfen; weder Abrufzeit noch Änderung sind Publikation.
  const bmg = source.id === BMG_SOURCE_ID;
  if (bmg && (source.crawlMethod !== "rss" || source.rssUrls != null && !Array.isArray(source.rssUrls))) return null;
  const knownFeed = parlamentsdatenFeed(source);
  if (bmg && !knownFeed) return null;
  const I = require("./quellen-irights-text-herkunft"), irights = I.istIrights(source);
  const W = require("./quellen-wirtschaftsdienst"), wirtschaftsdienst = W.beansprucht(source);
  if (wirtschaftsdienst && !W.istFeed(source)) return null;
  const B = require("./quellen-iab-forum"), iabForum = B.beansprucht(source);
  if (iabForum && !B.istFeed(source)) return null;
  const DIW = require("./quellen-diw-wochenbericht"), diw = DIW.beansprucht(source);
  if (diw && !DIW.istFeed(source)) return null;
  const V = require("./quellen-oeffentliche-auftraege"), auftrag = V.beansprucht(source);
  if (auftrag && !V.wahlkreisDerQuelle(source)) return null;
  const A = require("./quellen-amtlich"), amtlich = A.beansprucht(source);
  if (amtlich && !A.istQuelle(source)) return null;
  const G = require("./quellen-bundesregierung-govdata"), govdata = source.id === G.ID;
  if (govdata && !G.istQuelle(source)) return null;
  const destatis = source.id === "fach-destatis-aktuell-rss";
  if (destatis) {
    const urls = [source.url, source.rssUrl, ...(Array.isArray(source.rssUrls) ? source.rssUrls : [])].filter(Boolean);
    if (source.rssUrls != null && !Array.isArray(source.rssUrls) || !urls.length
      || urls.some(u => u !== "https://www.destatis.de/SiteGlobals/Functions/RSSFeed/DE/RSSNewsfeed/Aktuell.xml")) return null;
  }
  if (irights && !I.istFeed(source)) return null;
  // Kein gekuerztes Titelfragment als vollstaendige Quellenbehauptung ausgeben.
  // Die bestehenden gebundenen Parlamentsmetadaten behalten ihre eigene Ausnahme.
  if (!knownFeed && cleanText(data.title).length > 300) return null;
  const updateOnly = knownFeed?.id === BUNDESPULS_SOURCE_ID;
  const publishedAt = publikationszeit(updateOnly ? null : data.publishedAt);
  if (bmg && (!publishedAt || !cleanText(data.title) || cleanText(data.title).length > 300
    || !artikelKennung(BMG_SOURCE_ID, data.url))) return null;
  const retrievedAt = new Date().toISOString();
  // SICHERHEIT: Titel deckeln (wie excerpt weiter unten) — echte Schlagzeilen sind immer
  // viel kuerzer; die Grenze faengt nur eine boesartige/kompromittierte Quelle ab, die
  // einen ueberlangen "Titel" sendet (fliesst ungekuerzt in Scoring + KI-Prompts ein).
  const title = cleanText(data.title).slice(0, 300);
  // Für diese Einstiegswege nur Titelmetadaten speichern. Künftige volle
  // Feedbeschreibungen erweitern die zugesagte Übernahme nicht automatisch.
  const legal = knownFeed?.id === "eurlex-amtsblatt-l-rss"
    ? require("./quellen-eurlex-auszug").build(source, data, title) : null;
  let content = knownFeed && !legal ? title : require("./quellen-auszug").plain(data.content || title);
  const publisherName = cleanText(data.publisherName);
  const publisherUrl = normalizeSourceUrl(data.publisherUrl);
  const isNewsSearchSource = String(source.url || source.rssUrl || "").includes("news.google.")
    || require("./gdelt-suche").istGdeltQuelle(source);
  const sourceName = bmg ? knownFeed.name : isNewsSearchSource && publisherName ? publisherName : source.name;
  const sourceUrl = isNewsSearchSource && publisherUrl ? publisherUrl : source.url;
  const normalizedUrl = normalizeSourceUrl(data.url);
  if (isBundestagAccessPage(normalizedUrl) || isBundestagAccessPage(data.originalUrl)) return null;
  const articleUrl = normalizedUrl && isUsableArticleUrl(normalizedUrl) && !isGoogleNewsUrl(normalizedUrl) ? normalizedUrl : "";
  const linkType = classifyLinkType(articleUrl, sourceUrl, normalizedUrl);
  const url = linkType === "direct" ? articleUrl : "";
  if (destatis) {
    const rights = data.rssRights ?? [];
    let standardArticle = false;
    try { const u = new URL(url); standardArticle = u.hostname === "www.destatis.de" && !u.search && !u.hash
      && /^\/DE\/Presse\/Pressemitteilungen\/.+\.html$/.test(u.pathname); } catch {}
    const defaultNotice = text => /^(?:©\s*)?Statistisches Bundesamt \(Destatis\),?\s*20[0-9]{2}\.?$/.test(cleanText(text))
      || cleanText(text) === "Statistisches Bundesamt, Wiesbaden 2019";
    const specialConditions = /(?:CC[- ]BY[- ]NC|nur (?:fuer|für) (?:private|nichtkommerzielle)|nicht.{0,10}kommerziell|keine? (?:Weiterverwendung|Weiterverbreitung)|nur mit (?:schriftlicher )?Genehmigung|all rights reserved|nicht zur Weitergabe|Nutzung.{0,30}untersagt|creativecommons\.org\/licenses\/)/iu;
    if (!standardArticle || !publishedAt || !Array.isArray(rights)
      || rights.some(r => typeof r !== "string" || !defaultNotice(r)) || specialConditions.test(content)) content = title;
    else content = require("./quellen-auszug").satzpraefix(content, Math.min(480, content.length)) || title;
  }
  const irightsHerkunft = irights && I.baue(source, { ...data, title, url, publishedAt, content },
    require("./dedup").sourceExcerpt({ title, content }));
  if (irights && !irightsHerkunft) return null;
  if (irightsHerkunft?.scope === "title_link_metadata") content = title;
  const govdataFund = govdata && G.baue(source, { title, url, publishedAt, content: data.rssRights?.length ? "" : content });
  if (govdata && !govdataFund) return null;
  if (govdataFund) content = govdataFund.text || "";
  // Ohne Textfreigabe des Anbieters bleiben Überschrift, Datum und Link.
  const nurTitel = require("./quellenrechte").nurTitel(source, url);
  if (nurTitel) content = title;
  const excerpt = content.slice(0, 240);
  const destatisStand = destatis && require("./quellen-destatis-rss-stand").build(source,
    { ...data, title, url, publishedAt, content });
  const wirtschaftsBeleg = wirtschaftsdienst && W.beleg(title, url, publishedAt,
    require("./dedup").sourceExcerpt({ title, content }), data.wirtschaftsdienstLizenz);
  if (wirtschaftsdienst && !wirtschaftsBeleg) return null;
  const iabBeleg = iabForum && B.beleg(title, url, publishedAt, require("./dedup").sourceExcerpt({ title, content }), data.iabAutoren);
  if (iabForum && !iabBeleg) return null;
  const diwBeleg = diw && DIW.beleg(title, url, publishedAt, require("./dedup").sourceExcerpt({ title, content }), data.diwAngaben);
  if (diw && !diwBeleg) return null;
  const auftragsBeleg = auftrag && V.beleg(title, url, publishedAt, require("./dedup").sourceExcerpt({ title, content }));
  if (auftrag && !auftragsBeleg) return null;
  const amtsBeleg = amtlich && A.beleg(source, title, url, publishedAt, require("./dedup").sourceExcerpt({ title, content }), data.amtlicheFakten);
  if (amtlich && !amtsBeleg) return null;
  const herkunft = wirtschaftsBeleg || iabBeleg || diwBeleg || auftragsBeleg || amtsBeleg || destatisStand || legal || irightsHerkunft || govdataFund?.beleg || (knownFeed && baueParlamentsdatenHerkunft(source, url, title,
    cleanText(data.title).length > 300, data.cellar, publishedAt));
  if (bmg && !herkunft) return null;
  if (knownFeed && !herkunft) throw new Error("parlamentsdaten-artikelziel-ungueltig");
  const hashDate = publishedAt || "undated";
  const hashUrl = url || normalizedUrl || sourceUrl || source.url;
  const hash = crypto.createHash("sha256").update(`${title}|${hashUrl}|${hashDate}`).digest("hex");

  return {
    id: `raw-${hash.slice(0, 16)}`,
    sourceId: source.id,
    ...(source.retrievalPathId ? { retrievalPathId: source.retrievalPathId } : {}),
    sourceName: govdata ? G.QUELLE.name : destatisStand ? require("./quellen-destatis-rss-stand").NAME : sourceName,
    // Der relationale Adapter kennt ohne Legacy-Objekt nur den generischen
    // Medientyp. Die exakt gebundenen Feedidentitäten behalten ihre Herkunft.
    sourceType: govdata ? G.QUELLE.type : destatisStand ? "official" : knownFeed?.type || source.type,
    ...(herkunft ? { parlamentsdatenHerkunft: herkunft } : {}),
    sourceUrl,
    sourcePriority: source.priority || 0,
    title,
    url,
    originalUrl: bmg ? "" : data.originalUrl || (normalizedUrl && normalizedUrl !== url ? normalizedUrl : ""),
    linkType,
    linkResolutionNote: linkResolutionNote(linkType),
    content,
    publishedAt,
    retrievedAt,
    author: bmg ? knownFeed.name : irights ? (irightsHerkunft.author || "iRights.info") : cleanText((nurTitel && source.crawlMethod === "rss" ? "" : data.author) || source.name),
    imageUrl: nurTitel || bmg || irights || destatis || wirtschaftsdienst || iabForum || diw || auftrag || amtlich || govdata ? null : normalizeImageUrl(data.imageUrl),
    excerpt,
    confidence: confidenceForSource(knownFeed || source),
    hash,
    category: "Crawled Source"
  };
}

function classifyLinkType(articleUrl, sourceUrl, originalUrl) {
  if (articleUrl && !isLikelyPublisherHomepage(articleUrl)) return "direct";
  if (articleUrl) return "publisher";
  if (sourceUrl && !isGoogleNewsUrl(sourceUrl)) return "publisher";
  if (originalUrl && isGoogleNewsUrl(originalUrl)) return "google_proxy";
  return "missing";
}

function linkResolutionNote(linkType) {
  if (linkType === "direct") return "Direkter Artikellink gefunden.";
  if (linkType === "publisher") return "Direkter Artikel nicht sicher auflösbar; Publisher-Quelle hinterlegt.";
  if (linkType === "google_proxy") return "Google-News-Link erkannt, direkter Artikel noch nicht auflösbar.";
  return "Kein belastbarer öffentlicher Link gefunden.";
}

function isGoogleNewsUrl(url) {
  try {
    const parsed = new URL(String(url || ""));
    return parsed.hostname.includes("news.google.") || parsed.hostname === "news.google.com";
  } catch {
    return false;
  }
}

function isGoogleSearchUrl(url) {
  try {
    const parsed = new URL(String(url || ""));
    return parsed.hostname.includes("google.") && parsed.pathname.includes("/search");
  } catch {
    return false;
  }
}

function readRssImage(block) {
  return (
    readAttribute(block, "media:thumbnail", "url") ||
    readAttribute(block, "media:content", "url") ||
    readAttribute(block, "enclosure", "url") ||
    readFirstImage(block)
  );
}

function readFirstImage(block) {
  const match = block.match(/<img[^>]+src=["']([^"']+)["']/i);
  return match ? decodeHtml(match[1]) : "";
}

function normalizeImageUrl(value) {
  const url = String(value || "").trim();
  if (!/^https?:\/\//i.test(url)) return "";
  if (/\.(mp3|mp4|m4a|pdf)(\?|$)/i.test(url)) return "";
  return url;
}

function normalizeSourceUrl(value) {
  const url = String(value || "").trim();
  return /^https?:\/\//i.test(url) ? url : "";
}
// RSS-Links duerfen relativ sein (z. B. "/beschluesse/8082/"). Aufgeloest wird
// ausschliesslich gegen die geladene Feed-Adresse und nur innerhalb derselben
// Herkunft. Fremde Schemata, Backslash-Umgehungen und reine Kennungen (guid/urn)
// bleiben unveraendert und werden nicht als Webadresse gedeutet.
function absolutizeFeedLink(value, base) {
  const raw = String(value || "").trim();
  if (!raw || /^https?:\/\//i.test(raw)) return raw;
  if (!/^(?:\/|\.{1,2}\/)/.test(raw) || raw.includes("\\")) return raw;
  try {
    const basis = new URL(base), url = new URL(raw, basis);
    return /^https?:$/.test(url.protocol) && url.origin === basis.origin ? url.href : raw;
  } catch { return raw; }
}

function deduplicateRawItems(items) {
  const seen = new Set();
  return items.filter((item) => {
    if (seen.has(item.hash)) return false;
    seen.add(item.hash);
    return true;
  });
}

async function fetchText(url, deps = {}) {
  pruefeAbbruch(deps);
  const result = await (deps.fetchUrl || fetchUrl)(url, 0, deps);
  pruefeAbbruch(deps);
  return result.body;
}

// ── PARDOK-/parldok-Abruf (Audit-Fix 2026-07, Berlin-Grundlagen) ─────────────
// Die echten Parlaments-Exporte (Berlin pardok-wp19.xml ~48 MB, Brandenburg
// exportWP8.xml ~12 MB) sprengen das normale 10-MiB-Crawl-Limit — der Dispatch
// endete selbst im Shadow-Modus IMMER mit "Response too large". Dieser eigene,
// weiterhin HART begrenzte Streaming-Abruf gilt NUR fuer structured_download-
// Quellen: groesseres PARDOK-Byte-Budget + fruehes Abbrechen, sobald genug
// Records fuer maxRecords gelesen wurden (sauberer Schnitt hinter dem letzten
// vollstaendigen Record — kein 48-MB-String im Speicher, kein unbegrenzter
// Download). Aendert NICHTS am Bundestagsbetrieb (kein bestehender Pfad nutzt
// diese Funktion ausser dem PARDOK-Dispatch, der ohne BE/BB-Freigabe 0 Quellen
// sieht).
// Grenzwerte fail-closed lesen (Review-Fix): ein GESETZTER, aber ungueltiger
// Env-Wert (Tippfehler "64MB", "0", " ") fiel frueher auf NaN/0 -> Byte-/Record-
// Vergleich immer false -> BEIDE Schutzgrenzen still deaktiviert (unbegrenzter
// Download). Jetzt: nur finite, positive Werte gelten; sonst konservativer
// Default (analog llmDailyCallLimit).
function pardokLimit(raw, fallback) {
  const s = String(raw ?? "").trim();
  if (s === "") return fallback;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}
const maxPardokResponseBytes = pardokLimit(process.env.HELMUT_PARDOK_MAX_RESPONSE_BYTES, 64 * 1024 * 1024);
const defaultPardokMaxRecords = pardokLimit(process.env.HELMUT_PARDOK_MAX_RECORDS, 800);
// Berlin exportiert flache <Dokument>-Elemente, Brandenburg <Vorgang>-Elemente.
const PARDOK_RECORD_CLOSE_TAGS = ["</Dokument>", "</Vorgang>"];

// INKREMENTELLE Zählung (Review-Fix): Der komplette Body wurde früher bei JEDEM
// data-Chunk neu gescannt (O(n²) -> zig GB Zeichendurchlauf bei 12-48 MB, Event-
// Loop-Blockade). Jetzt hält ein Zustandsobjekt einen kurzen `pending`-Puffer:
// nach jedem Chunk werden neue Tags gezählt und ALLES bis zum ENDE des letzten
// gefundenen Tags verworfen (bereits gezählt, nie wieder gescannt). Der Rest —
// höchstens ein angefangener Datensatz + ein evtl. an der Chunk-Grenze
// gespaltenes Tag — bleibt erhalten. Kein Doppelzählen (verworfene Tags sind weg),
// kein Verpassen (Split-Tags bleiben im pending), O(n) gesamt.
const PARDOK_MAX_TAG_LEN = Math.max(...PARDOK_RECORD_CLOSE_TAGS.map((t) => t.length));
function makePardokCounter() {
  const counts = new Map(PARDOK_RECORD_CLOSE_TAGS.map((t) => [t, 0]));
  let pending = "";
  return {
    push(chunk) {
      pending += chunk;
      let lastMatchEnd = -1;
      for (const tag of PARDOK_RECORD_CLOSE_TAGS) {
        let idx = 0;
        while ((idx = pending.indexOf(tag, idx)) !== -1) {
          counts.set(tag, counts.get(tag) + 1);
          idx += tag.length;
          if (idx > lastMatchEnd) lastMatchEnd = idx;
        }
      }
      // Alles bis zum letzten Tag-Ende verwerfen; nur den ungezählten Rest behalten.
      // Ohne Tag: nur den kurzen Suffix behalten, der ein grenzgespaltenes Tag
      // vervollständigen könnte (verhindert unbegrenztes pending-Wachstum bei einem
      // riesigen Datensatz ohne Schließ-Tag).
      pending = lastMatchEnd >= 0
        ? pending.slice(lastMatchEnd)
        : pending.slice(Math.max(0, pending.length - (PARDOK_MAX_TAG_LEN - 1)));
    },
    max() { return Math.max(...counts.values()); }
  };
}

function cutAfterLastPardokRecord(text) {
  let cutAt = -1, tagLen = 0;
  for (const tag of PARDOK_RECORD_CLOSE_TAGS) {
    const idx = text.lastIndexOf(tag);
    if (idx > cutAt) { cutAt = idx; tagLen = tag.length; }
  }
  return cutAt >= 0 ? text.slice(0, cutAt + tagLen) : text;
}

// Pardok ist ein WEITERER Anbieter (parlamentarische Dokumentation) mit eigenem Export.
// Er lief bis zum Korrekturlauf 2026-08-14/3 an der Anbietersteuerung vorbei — deshalb
// dieselbe Umschliessung wie beim Seitenabruf. Weiterleitungen bleiben INNERHALB der
// Reservierung (redirectDepth > 0 geht direkt in die Rohfassung).
async function fetchPardokText(url, opts = {}, redirectDepth = 0, deps = {}) {
  pruefeAbbruch(deps);
  if (redirectDepth > 0) return fetchPardokTextRoh(url, opts, redirectDepth, deps);
  return anbieterUmschlossen({ url, deps }, (signal) =>
    fetchPardokTextRoh(url, opts, redirectDepth, signal ? { ...deps, abbruchSignal: kombiniereAbbruch(signal, deps.abbruchSignal) } : deps));
}

async function fetchPardokTextRoh(url, opts = {}, redirectDepth = 0, deps = {}) {
  // opts-Overrides ebenfalls fail-closed validieren (analog Env oben).
  const maxBytes = pardokLimit(opts.maxBytes, maxPardokResponseBytes);
  const maxRecords = pardokLimit(opts.maxRecords, defaultPardokMaxRecords);
  return new Promise((resolve, reject) => {
    pruefeAbbruch(deps);
    if (redirectDepth > 3) { reject(new Error("Too many redirects")); return; }
    let parsed;
    try { parsed = new URL(url); } catch (error) { reject(new Error("Invalid URL")); return; }
    try { require("./quellenrechte").pruefeAbruf(url, { artikelseite: true }); } catch (error) { reject(error); return; }
    const client = parsed.protocol === "https:" ? https : http;
    pruefeAbbruch(deps);
    const request = client.get({
      hostname: parsed.hostname,
      port: parsed.port || undefined,
      path: `${parsed.pathname}${parsed.search}`,
      headers: { "user-agent": browserUserAgent(), accept: "application/xml,text/xml,*/*" },
      timeout: fetchTimeoutMs
    }, (response) => {
      const verwerfeAntwort = verdrahteAntwortAbbruch(response, reject, deps.abbruchSignal);
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        let nextUrl;
        try { nextUrl = new URL(response.headers.location, url).toString(); }
        catch (error) { verwerfeAntwort(error); return; }
        resolve(fetchPardokTextRoh(nextUrl, opts, redirectDepth + 1, deps));
        verwerfeAntwort();
        return;
      }
      if (response.statusCode < 200 || response.statusCode >= 300) {
        verwerfeAntwort(new Error(`HTTP ${response.statusCode}`));
        return;
      }
      let body = "";
      let receivedBytes = 0;
      let settled = false;
      const counter = makePardokCounter();
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        if (settled) return;
        receivedBytes += Buffer.byteLength(chunk, "utf8");
        if (receivedBytes > maxBytes) {
          settled = true;
          verwerfeAntwort(new Error(`PARDOK response too large (> ${maxBytes} Bytes)`));
          return;
        }
        body += chunk;
        counter.push(chunk);
        // Frueher Abbruch: genug Records fuer maxRecords gelesen -> Rest des
        // Voll-Exports (Wahlperioden-Dump) gar nicht erst herunterladen. Zählung
        // inkrementell (counter.max()), nicht mehr Voll-Body-Rescan pro Chunk.
        if (counter.max() >= maxRecords) {
          settled = true;
          verwerfeAntwort();
          resolve({ body: cutAfterLastPardokRecord(body), truncated: true, receivedBytes });
        }
      });
      response.on("end", () => {
        if (settled) return;
        if (!pruefeAntwortende(response, deps.abbruchSignal, reject)) return;
        settled = true;
        resolve({ body, truncated: false, receivedBytes });
      });
      response.on("error", (error) => { if (!settled) { settled = true; reject(error); } });
    });
    request.on("timeout", () => request.destroy(new Error("Timeout beim Quellenabruf")));
    request.on("error", reject);
    verdrahteAbbruch(request, deps.abbruchSignal);
  });
}

// Die Google-News-Aufloesung ist ein ECHTER Google-News-Aufruf (POST auf batchexecute) —
// derselbe Anbieter, der der belegte Engpass ist. Auch er laeuft jetzt durch die
// Anbietersteuerung; ohne Flag ist die Umschliessung inert.
async function postForm(url, body, deps = {}) {
  return anbieterUmschlossen({ url, deps }, (signal) =>
    postFormRoh(url, body, signal ? { ...deps, abbruchSignal: kombiniereAbbruch(signal, deps.abbruchSignal) } : deps));
}

async function postFormRoh(url, body, deps = {}) {
  require("./quellenrechte").pruefeAbruf(url);
  return new Promise((resolve, reject) => {
    pruefeAbbruch(deps);
    const parsed = new URL(url);
    const client = parsed.protocol === "https:" ? https : http;
    const requestOptions = {
      method: "POST",
      hostname: parsed.hostname,
      path: `${parsed.pathname}${parsed.search}`,
      headers: {
        "content-type": "application/x-www-form-urlencoded;charset=UTF-8",
        "content-length": Buffer.byteLength(body),
        "user-agent": browserUserAgent(),
        accept: "*/*",
        origin: "https://news.google.com",
        referer: "https://news.google.com/",
        "sec-fetch-dest": "empty",
        "sec-fetch-mode": "cors",
        "sec-fetch-site": "same-origin"
      },
      timeout: fetchTimeoutMs
    };
    // TLS-Zertifikatsprüfung bleibt aktiv. Quellen mit defektem/ungültigem
    // Zertifikat schlagen sauber fehl (reject -> per-Source-Fehler im crawlRun
    // protokolliert), statt unsicher (MITM-anfällig) geladen zu werden.

    pruefeAbbruch(deps);
    const request = client.request(requestOptions, (response) => {
      const verwerfeAntwort = verdrahteAntwortAbbruch(response, reject, deps.abbruchSignal);
      if (response.statusCode < 200 || response.statusCode >= 300) {
        verwerfeAntwort(httpError(response));
        return;
      }
      let responseBody = "";
      let receivedBytes = 0;
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        receivedBytes += Buffer.byteLength(chunk, "utf8");
        if (receivedBytes > maxCrawlResponseBytes) {
          verwerfeAntwort(new Error("Response too large"));
          return;
        }
        responseBody += chunk;
      });
      response.on("end", () => {
        if (pruefeAntwortende(response, deps.abbruchSignal, reject)) resolve({ body: responseBody, finalUrl: url });
      });
    });

    request.on("timeout", () => request.destroy(new Error("Timeout beim Quellenabruf")));
    request.on("error", reject);
    verdrahteAbbruch(request, deps.abbruchSignal);
    request.write(body);
    request.end();
  });
}

// ── ANBIETERSTEUERUNG AM ECHTEN ABRUF (Korrekturlauf 2026-08-14/3, Luecke 4) ──────────────────
// DIESE DATEI HAT GENAU DREI NETZSTELLEN, und alle drei laufen durch dieselbe Umschliessung
// `anbieterUmschlossen`:
//   1. `fetchUrlRoh`        — RSS-Feeds, HTML-Seiten, Google News, Google-Suche
//                             (`fetchText` und `fetchHtmlPage` rufen ausschliesslich `fetchUrl`),
//   2. `fetchPardokTextRoh` — amtlicher PARDOK-Export (weiterer Anbieter),
//   3. `postFormRoh`        — Google-News-Aufloesung (batchexecute), derselbe Engpass-Anbieter.
// Es entsteht KEINE zweite Fetch-Implementierung: die Umschliessung steht einmal, die
// Rohfassungen bleiben unveraendert.
//
// ABLAUF je Abruf, wenn `HELMUT_ANBIETER_STEUERUNG=on`:
//   1. atomar reservieren (Rate je Anbieter/Host, Schutzschaltung),
//   2. bei ausgeschoepfter Grenze: NICHT abrufen, sondern einen sprechenden Fehler werfen,
//      den der Fachhandler in eine Zurueckstellung bis zum fruehesten Zeitpunkt uebersetzt
//      (keine Warteschleife in der Function),
//   3. Klassen-Lease halten und waehrend des Abrufs erneuern; geht sie verloren, bricht das
//      ECHTE Abbruchsignal den laufenden Abruf ab,
//   4. danach Erfolg oder ECHTEN Anbieterfehler melden (Timeout/429/5xx — nie ein fachlich
//      leeres Ergebnis).
// OHNE Flag ist der gesamte Block eine inerte Verzweigung: `reserviere` gibt sofort
// `{ erlaubt: true, geprueft: false }` zurueck und nichts weiter passiert.
const anbieterSteuerung = require("./anbieter-steuerung");

function anbieterFehler(bereich, wartenMs, grund) {
  const fehler = new Error(`anbietergrenze: ${grund}`);
  fehler.anbieterVertagung = { bereich, wartenMs, grund };
  return fehler;
}

// Reicht eine STRUKTURIERTE Anbietervertagung optional an einen NEUEN Fehler weiter.
// Ohne Vertagung ist das Ergebnis byte-identisch mit `new Error(...)` — der normale
// Pfad und alle bestehenden Aufrufer bleiben unveraendert.
function mitVertagung(fehler, vertagung) {
  if (vertagung) fehler.anbieterVertagung = vertagung;
  return fehler;
}

// Quellensignal und lokale Anbieter-/Adapterfristen gelten gleichzeitig.
function kombiniereAbbruch(signal, anderer) {
  return signal && anderer ? AbortSignal.any([signal, anderer]) : signal || anderer;
}

function pruefeAbbruch(deps = {}) {
  const signal = deps.abbruchSignal;
  if (signal?.aborted) {
    if (signal.reason instanceof Error) throw signal.reason;
    const error = new Error("Quellenabruf abgebrochen");
    error.name = "AbortError";
    throw error;
  }
  // Synchrone Parserarbeit kann die Timerzustellung verzoegern. Vor jedem
  // Folgeabruf deshalb auch die absolute, vom Aufrufer gesetzte Frist pruefen.
  if (Number.isFinite(deps.deadlineMs) && (deps.now || Date.now)() >= deps.deadlineMs) {
    const error = new Error("quellenabruf-zeitbudget");
    error.code = "HELMUT_SOURCE_DEADLINE";
    throw error;
  }
}

function pruefeAntwortende(response, signal, reject) {
  if (signal?.aborted || response.complete === false) {
    reject(signal?.aborted && signal.reason instanceof Error ? signal.reason : new Error("Quellenantwort abgebrochen"));
    return false;
  }
  return true;
}

function verdrahteAntwortAbbruch(response, reject, signal, abbruchMeldung = "Quellenantwort abgebrochen") {
  let entsorgt = false;
  const fehler = error => {
    if (!entsorgt) reject(signal?.aborted && signal.reason instanceof Error ? signal.reason : error);
  };
  response.on("error", fehler);
  response.on("aborted", () => fehler(new Error(abbruchMeldung)));
  response.on("close", () => {
    if (response.complete === false) fehler(new Error("Quellenantwort unvollstaendig"));
  });
  // Auch HTTP-Fehler und Redirects duerfen keinen unbegrenzt laufenden Body
  // hinterlassen. destroy kann synchron aborted ausloesen: zuerst den eigenen
  // Abschluss markieren, damit dessen Fehler/Erfolg erhalten bleibt.
  return error => {
    entsorgt = true;
    response.destroy();
    if (error) reject(error);
  };
}

// Laufende Anfrage samt Antwortstream wirklich abraeumen, nicht nur den Merker setzen.
function verdrahteAbbruch(request, signal) {
  if (!signal || !request) return;
  const abbrechen = () => request.destroy(signal.reason instanceof Error
    ? signal.reason : new Error("Abgebrochen (Klassen-Lease verloren)"));
  if (signal.aborted) { abbrechen(); return; }
  signal.addEventListener("abort", abbrechen, { once: true });
  request.on("close", () => {
    try { signal.removeEventListener("abort", abbrechen); } catch (_) { /* egal */ }
  });
}

// ── DIE EINE UMSCHLIESSUNG FUER JEDEN EXTERNEN AUFRUF ────────────────────────────────────────
// Reservieren -> Lease halten und erneuern -> aufrufen -> Ausgang ehrlich melden -> Lease
// IMMER freigeben. Sie steht genau EINMAL hier und wird von allen drei Netzwegen benutzt
// (Seitenabruf, Pardok-Export, Google-News-Aufloesung). Ohne Flag ist sie inert.
async function anbieterUmschlossen({ url, deps = {}, klasse = "quellenabruf" }, aufruf) {
  pruefeAbbruch(deps);
  const env = deps.env || process.env;
  const starteAbruf = (signal) => {
    if (deps.abrufBeobachtung) deps.abrufBeobachtung.gestartet += 1;
    return aufruf(signal);
  };
  if (!anbieterSteuerung.steuerungAktiv(env)) return starteAbruf(undefined);

  const bereich = { ...anbieterSteuerung.anbieterAusUrl(url), klasse };
  const res = await anbieterSteuerung.reserviere({ ...bereich, env, deps });
  pruefeAbbruch(deps);
  if (!res.erlaubt) {
    if (deps.abrufBeobachtung) deps.abrufBeobachtung.vertagt += 1;
    const error = anbieterFehler(bereich, res.wartenMs, res.grund);
    error.anbieterVertagung.vorAbruf = true;
    throw error;
  }

  // Klassen-Lease + echtes Abbruchsignal (nur wenn ein Adapter gereicht wurde; der
  // Fachhandler haelt seinen quellenabruf-Slot ohnehin bereits).
  const wache = anbieterSteuerung.starteLeaseWache({
    klassen: deps.klassen || null, klasse, slot: deps.klassenSlot || null,
    ttlMs: Number(env.HELMUT_ABRUF_LEASE_MS) || 60000, deps
  });
  try {
    const ergebnis = await starteAbruf(wache.signal);
    // Ein HTTP-Status zaehlt nur dann als Anbieterfehler, wenn er es wirklich ist (429/5xx).
    const status = ergebnis && ergebnis.statusCode;
    const schlecht = status ? anbieterSteuerung.istAnbieterFehler(Number(status)) : false;
    await anbieterSteuerung.melde({ ...bereich, ok: !schlecht, grund: schlecht ? `http-${status}` : null, env, deps })
      .catch(() => ({}));                  // eine kaputte Meldung zerstoert kein Ergebnis
    return ergebnis;
  } catch (fehler) {
    if (wache.verloren()) {
      // Der Slot wurde weggeraeumt — der Abruf lief ausserhalb seiner Grenze und wurde
      // abgebrochen. Das ist KEIN Anbieterfehler, sondern ein eigener Befund.
      throw anbieterFehler(bereich, 5000, "klassen-lease-verloren");
    }
    await anbieterSteuerung.melde({
      ...bereich, ok: !anbieterSteuerung.istAnbieterFehler(fehler),
      grund: String((fehler && fehler.message) || "").slice(0, 120), env, deps
    }).catch(() => ({}));
    throw fehler;
  } finally {
    wache.beenden();                       // Lease IMMER freigeben/Wache immer stoppen
  }
}

// Abrufabstand je Host (quellenrechte.ABRUFABSTAND_MS), prozessweit und unabhängig vom Aufrufer: nie zwei Abrufe zugleich,
// und der nächste beginnt erst nach dem vollen Abstand. Über Prozesse hinweg hält ihn der eine Auftrag je Quelle mit seiner Lease.
const hostGates = new Map();
function mitAbrufabstand({ host, ms }, deps, abruf) {
  if (!hostGates.has(host)) hostGates.set(host, createGoogleNewsGate(
    { concurrency: 1, minSpacingMs: ms, spacingAfterEnd: true }, { now: () => Number((deps.now || Date.now)()) }));
  const sleep = deps.sleep || (warteMs => require("node:timers/promises").setTimeout(warteMs, undefined, { signal: deps.abbruchSignal }));
  return hostGates.get(host).schedule(abruf, { sleep });
}

async function fetchUrl(url, redirectDepth = 0, deps = {}) {
  const abstand = redirectDepth === 0 && require("./quellenrechte").abrufabstand(url);
  return abstand ? mitAbrufabstand(abstand, deps, () => fetchUrlSofort(url, 0, deps)) : fetchUrlSofort(url, redirectDepth, deps);
}

async function fetchUrlSofort(url, redirectDepth = 0, deps = {}) {
  pruefeAbbruch(deps);
  if (deps.artikelkontext === true) {
    const schutz = require("./artikelkontext-abrufschutz");
    const host = schutz.artikelHost(url);
    if (redirectDepth !== 0 || deps.allowedHost !== host.replace(/^www\./, "")) throw new Error("artikelkontext-abrufziel-ungueltig");
    if (!anbieterSteuerung.steuerungAktiv(deps.env || process.env)) throw new Error("artikelkontext-anbietersteuerung-nicht-aktiv");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), schutz.MAX_ABRUF_MS);
    const abbruchSignal = deps.abbruchSignal ? AbortSignal.any([controller.signal, deps.abbruchSignal]) : controller.signal;
    try {
      return await anbieterUmschlossen({ url, deps }, signal => fetchUrlRoh(url, 0,
        { ...deps, abbruchSignal: signal ? AbortSignal.any([signal, abbruchSignal]) : abbruchSignal }));
    } finally { clearTimeout(timer); }
  }
  // Weiterleitungen laufen INNERHALB desselben reservierten Aufrufs: sonst wuerde eine
  // Kette aus 6 Umleitungen 6 Kontingente verbrauchen.
  if (redirectDepth > 0) return fetchUrlRoh(url, redirectDepth, deps);
  return anbieterUmschlossen({ url, deps }, (signal) =>
    fetchUrlRoh(url, redirectDepth, signal ? { ...deps,
      abbruchSignal: deps.abbruchSignal ? AbortSignal.any([signal, deps.abbruchSignal]) : signal } : deps));
}

async function fetchUrlRoh(url, redirectDepth = 0, deps = {}) {
  // Gilt für jeden Quellenabruf und jede Weiterleitung. Artikelseiten brauchen eine freie Lizenz.
  // Der Faktenweg des Bundestags gilt nur mit seinem Transport: rohe Bytes, keine Weiterleitung, Prüfung auf Nutzungsvorbehalt.
  require("./quellenrechte").pruefeAbruf(url, { artikelseite: deps.artikelkontext === true || Boolean(deps.allowedHost),
    ohneVermerkpruefung: deps.artikelkontext === true,
    faktenweg: deps.bundestagFakten === true && deps.binary === true && deps.allowedHost === "bundestag.de" ? deps.faktenweg : null });
  return new Promise((resolve, reject) => {
    pruefeAbbruch(deps);
    let cellar;
    try { cellar = eurlexTransport.config(url, deps.cellar); }
    catch (error) { reject(error); return; }
    const schutz = deps.artikelkontext === true ? require("./artikelkontext-abrufschutz") : null;
    if ((schutz || cellar) && deps.abbruchSignal?.aborted) { reject(new Error(schutz ? "artikelkontext-abruf-abgebrochen" : "eurlex-original-abruf-abgebrochen")); return; }
    // Der begrenzte Quellenkontextnachtrag darf nur beim bestaetigten
    // Herausgeber bleiben. Pruefung auch VOR jedem Redirect, nicht erst danach.
    if (deps.allowedHost) {
      let target;
      try { target = new URL(url); } catch { reject(new Error("quellenkontext-url-ungueltig")); return; }
      if (target.protocol !== "https:" || target.username || target.password || target.port
        || target.hostname.replace(/^www\./, "") !== deps.allowedHost) {
        reject(new Error("quellenkontext-hostwechsel")); return;
      }
    }
    if (redirectDepth > 6) {
      reject(new Error("Too many redirects"));
      return;
    }
    const client = url.startsWith("https:") ? https : http;
    const requestOptions = {
      headers: {
        "user-agent": cellar || PARLAMENTSDATEN_QUELLEN.some(source => source.url === url)
          ? BOT_USER_AGENT : (isGoogleNewsUrl(url) ? browserUserAgent() : "HelmutBot/1.0 political-briefing"),
        accept: cellar?.accept || "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "accept-language": "de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7"
      },
      timeout: fetchTimeoutMs
    };
    // Einziger zulaessiger Zusatzheader ist der API-Schluessel (PARDOK). Alles andere bricht ab —
    // kein allgemeiner Header-Durchgriff aus Quellenangaben.
    if (deps.extraHeaders != null) {
      if (!pruefeApiAdresse(url)) throw new Error("zusatzheader-quelle-nicht-erlaubt");
      if (typeof deps.extraHeaders !== "object" || Array.isArray(deps.extraHeaders)) {
        throw new Error("zusatzheader-ungueltig");
      }
      for (const [name, wert] of Object.entries(deps.extraHeaders)) {
        if (String(name).toLowerCase() !== "x-api-key") throw new Error("zusatzheader-nicht-erlaubt");
        if (typeof wert !== "string" || !/^[\x21-\x7e]{1,512}$/.test(wert)) throw new Error("zusatzheader-wert-ungueltig");
        requestOptions.headers["x-api-key"] = wert;
      }
      requestOptions.headers.accept = "application/json";
    }
    if (schutz) {
      requestOptions.lookup = schutz.artikelLookup(schutz.artikelHost(url));
      requestOptions.agent = false;
      requestOptions.family = 4;
      requestOptions.autoSelectFamily = false;
      requestOptions.signal = deps.abbruchSignal;
      requestOptions.headers["accept-encoding"] = "identity";
    }
    // TLS-Zertifikatsprüfung bleibt aktiv (siehe postForm). Kein unsicherer Fetch.
    pruefeAbbruch(deps);
    const request = client.get(
      url,
      requestOptions,
      (response) => {
        const verwerfeAntwort = verdrahteAntwortAbbruch(response, reject, deps.abbruchSignal,
          schutz ? "artikelkontext-antwort-abgebrochen" : cellar ? "eurlex-original-antwort-abgebrochen" : undefined);
        if (schutz) {
          try {
            if (response.statusCode !== 200) throw httpError(response);
            schutz.pruefeAntwort(response);
          }
          catch (error) { verwerfeAntwort(error); return; }
        }
        if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
          if (deps.fachpublikation === true) {
            verwerfeAntwort(new Error("fachpublikation-original-nicht-bestaetigt"));
            return;
          }
          if (deps.govdataXml === true) {
            verwerfeAntwort(new Error("govdata-antwort-nicht-gebunden"));
            return;
          }
          if (deps.bundestagFakten === true || deps.extraHeaders != null) {
            verwerfeAntwort(new Error("bundestag-termine-weiterleitung"));
            return;
          }
          let nextUrl;
          try { nextUrl = new URL(response.headers.location, url).toString(); }
          catch (error) { verwerfeAntwort(error); return; }
          // Eine Weiterleitung wäre ein zweiter Abruf ohne den verlangten Abstand.
          const { abrufabstand } = require("./quellenrechte");
          if (abrufabstand(url) || abrufabstand(nextUrl)) { verwerfeAntwort(new Error("abrufabstand-weiterleitung")); return; }
          if (cellar) {
            try { nextUrl = eurlexTransport.redirect(nextUrl, deps.cellar); }
            catch (error) { verwerfeAntwort(error); return; }
          }
          // Sofort an das Kind binden: spaete Fehler des alten Redirect-Streams
          // duerfen den Aufrufer nicht vor dem noch laufenden Kind freigeben.
          resolve(fetchUrlRoh(nextUrl, redirectDepth + 1, deps));
          verwerfeAntwort();
          return;
        }
        if ((deps.bundestagFakten === true || deps.govdataXml === true) && (
          response.headers["tdm-reservation"] !== undefined && response.headers["tdm-reservation"] !== "0"
          || /\b(?:noai|notdm)\b/i.test(response.headers["x-robots-tag"] || "")
        )) {
          verwerfeAntwort(new Error(deps.govdataXml ? "govdata-nutzungsvorbehalt" : "bundestag-termine-nutzungsvorbehalt"));
          return;
        }
        if (response.statusCode < 200 || response.statusCode >= 300) {
          const error = httpError(response);
          if (deps.bundestagFakten === true && response.headers["retry-after"] !== undefined) error.retryAfterVorhanden = true;
          verwerfeAntwort(error);
          return;
        }
        if (cellar && (response.statusCode !== 200 || !cellar.mime.test(String(response.headers["content-type"] || "")))) {
          verwerfeAntwort(new Error("eurlex-original-antworttyp")); return;
        }
        let body = "";
        const chunks = [];
        let receivedBytes = 0;
        const binaer = deps.binary === true;
        const deckel = amtsPdfAntwortdeckel(url, deps);
        const antwortLimit = binaer && Number.isSafeInteger(deps.maxBytes) && deps.maxBytes > 0
          ? Math.min(deckel, deps.maxBytes) : deckel;
        if (!schutz && !cellar && !binaer) response.setEncoding("utf8");
        response.on("data", (chunk) => {
          receivedBytes += Buffer.byteLength(chunk, "utf8");
          if (receivedBytes > (cellar ? Math.min(maxCrawlResponseBytes, cellar.maxBytes) : schutz ? schutz.MAX_ANTWORT_BYTES : antwortLimit)) {
            verwerfeAntwort(new Error(schutz ? "artikelkontext-antwort-zu-gross" : "Response too large"));
            return;
          }
          if (schutz || cellar || binaer) chunks.push(Buffer.from(chunk));
          else body += chunk;
        });
        response.on("end", () => {
          if (!pruefeAntwortende(response, deps.abbruchSignal, reject)) return;
          if (binaer && !cellar && !schutz) {
            if (response.complete !== true) { reject(new Error("quellen-binaer-antwort-abgebrochen")); return; }
            resolve({ bytes: Buffer.concat(chunks), finalUrl: url, status: response.statusCode });
            return;
          }
          if (cellar) {
            if (response.complete !== true) { reject(new Error("eurlex-original-antwort-abgebrochen")); return; }
            const bytes = Buffer.concat(chunks);
            if (cellar.binary) { resolve({ bytes, finalUrl: url, status: response.statusCode }); return; }
            try { body = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
            catch { reject(new Error("eurlex-original-antwort-kodierung")); return; }
          }
          if (schutz) {
            if (response.complete !== true) { reject(new Error("artikelkontext-antwort-abgebrochen")); return; }
            // BOM erhalten: der spaetere Antwort Hash muss dieselben UTF8 Bytes tragen.
            try { body = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks)); }
            catch { reject(new Error("artikelkontext-antwort-kodierung")); return; }
          }
          // OPT-IN (deaktiviert per Default): nur ein Aufrufer, der den beobachteten
          // HTTP-Status ausdruecklich braucht (Berliner Presseartikel-Abrufadapter),
          // setzt `deps.meldeStatus === true`. Dann kommt genau EIN zusaetzliches Feld
          // `status` (der tatsaechlich beobachtete response.statusCode) hinzu; ohne das
          // Flag bleibt die Antwortform byte-identisch `{ body, finalUrl }`.
          resolve(deps.meldeStatus === true
            ? { body, finalUrl: url, status: response.statusCode }
            : { body, finalUrl: url });
        });
      }
    );
    request.on("timeout", () => request.destroy(new Error("Timeout beim Quellenabruf")));
    request.on("error", reject);
    verdrahteAbbruch(request, deps.abbruchSignal);
  });
}

// HTTP-Fehler mit technischen Metadaten anreichern (Statuscode + Retry-After in
// ms), damit die Google-News-Härtung Drosselung erkennen und Retry-After
// respektieren kann. Die Meldung enthält ausschließlich den HTTP-Status.
function httpError(response) {
  const error = new Error(`HTTP ${response.statusCode}`);
  error.statusCode = response.statusCode;
  const retryAfterMs = parseRetryAfterMs(response.headers && response.headers["retry-after"]);
  if (retryAfterMs != null) error.retryAfterMs = retryAfterMs;
  return error;
}

function browserUserAgent() {
  return "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36";
}

function readTag(block, tagName) {
  const pattern = new RegExp(`<${tagName}(?=[\\s>])[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "i");
  const match = block.match(pattern);
  return match ? cleanText(stripCdata(match[1])) : "";
}

function readAttribute(block, tagName, attr) {
  const pattern = new RegExp(`<${tagName}[^>]*${attr}=["']([^"']+)["'][^>]*>`, "i");
  const match = block.match(pattern);
  return match ? decodeHtml(match[1]) : "";
}

function readMeta(html, name) {
  const pattern = new RegExp(`<meta[^>]*(?:name|property)=["']${name}["'][^>]*content=["']([^"']+)["'][^>]*>`, "i");
  const match = html.match(pattern);
  return match ? cleanText(match[1]) : "";
}

function stripCdata(value) {
  return value.replace(/<!\[CDATA\[/g, "").replace(/\]\]>/g, "");
}

function stripHtml(value) {
  return decodeHtml(String(value || "").replace(/<[^>]+>/g, " "));
}

function decodeHtml(value) {
  return String(value || "")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    // Deutsche benannte Entitaeten (z. B. AGH-Meldungsfeed: "f&uuml;r"); vorher blieben sie im Titel stehen.
    .replace(/&(auml|ouml|uuml|Auml|Ouml|Uuml|szlig|ndash|mdash|bdquo|ldquo|rdquo|sect|euro);/g, (_, n) => NAMED_DE[n]);
}
const NAMED_DE = Object.freeze({ auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß",
  ndash: "–", mdash: "—", bdquo: "„", ldquo: "“", rdquo: "”", sect: "§", euro: "€" });

function cleanText(value) {
  return decodeHtml(String(value || "")).replace(/\s+/g, " ").trim();
}

function confidenceForSource(source) {
  if (["ministry", "bundestag", "committee", "party"].includes(source.type)) return "high";
  if (["association", "media", "local"].includes(source.type)) return "medium";
  return "low";
}

module.exports = {
  crawlAllSources,
  crawlSource,
  parseRssFeed,
  parseRssItems,
  absolutizeFeedLink,
  fetchHtmlPage,
  normalizeRawItem,
  deduplicateRawItems,
  // Kandidaten-Cap: exportiert, damit die geteilte Lage-Erfassung (lage-erfassung.js) je
  // Mandat EXAKT dieselbe Deckelung anwendet wie ein Einzelabruf. Keine zweite Wahrheit.
  limitRawCandidates,
  maxCrawlCandidates,
  fetchText,
  // Die Anbieter-Engstelle selbst — exportiert, damit sie geprueft werden kann
  // (scripts/anbietersteuerung-fachpfad-test.js). Fachcode ruft weiter fetchText/fetchHtmlPage.
  fetchUrl,
  postForm,
  fetchPardokText,
  resolveArticleUrl
};
