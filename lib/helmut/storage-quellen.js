"use strict";

const { protokollFehler } = require("./redact");

// storage.js bindet die gemeinsamen Speicherhelfer einmal. Die Aufrufer
// behalten die bisherigen Signaturen und koennen ihre Testleser weiter uebergeben.
function erzeugeQuellenSpeicher({
  useSupabase, v3StoreReady, supabaseRequest, getLatestCrawlRun,
  StorageReadError, RAW_DOC_SEITE, ladeGeleseneQuelle
}) {
  // --- Quellenarchitektur: relationale Zeilen (read-only) ---------------------
  // Lädt die Katalog- und Paketzeilen für Crawl-Plan/Vergleich/Admin-Report.
  // NUR Supabase-Backend; lokal/ohne Konfiguration -> null (Aufrufer fällt auf den
  // alten Katalog bzw. auf Seeds zurück — ehrlich als "nicht verfügbar" markierbar).
  async function listSourceArchitectureRows({ bestaetigeAbrufwege503 = false } = {}) {
    if (!useSupabase()) return null;
    const abrufe = [
      supabaseRequest("/rest/v1/publishers?select=*&limit=1000"),
      supabaseRequest("/rest/v1/retrieval_paths?select=*&limit=2000"),
      supabaseRequest("/rest/v1/source_packages?select=*&limit=500"),
      supabaseRequest("/rest/v1/package_paths?select=*&limit=5000"),
      // Punkt 18: nur fuer LESBARE Regionsnamen in der Paket-Inventur (geo-land-berlin
      // -> "Berlin"). Rein additiv; faellt der Aufruf aus, bleibt die Region die ID.
      supabaseRequest("/rest/v1/geographies?select=id,level,name,parent_id&limit=2000").catch(() => [])
    ];
    let zeilen;
    if (bestaetigeAbrufwege503) {
      // Nur ein HTTP 503 des obligatorischen Abrufwege-Lesers ist hier
      // fortsetzbar. Widersprechende Antworten paralleler Pflichtleser gehen vor.
      const ergebnisse = await Promise.allSettled(abrufe);
      const http503 = r => r.status === "rejected" && /^Supabase storage failed \(503\):/.test(r.reason?.message);
      const hart = ergebnisse.find(r => (r.status === "rejected" && !http503(r))
        || (r.status === "fulfilled" && !Array.isArray(r.value)));
      if (hart) throw hart.reason || Error("quellenkatalog-leseantwort");
      if (http503(ergebnisse[1])) {
        const { KATALOG_503 } = require("./quellen-planungsrest");
        throw Object.assign(Error(KATALOG_503), { code: KATALOG_503 });
      }
      const fehler = ergebnisse.find(r => r.status === "rejected");
      if (fehler) throw fehler.reason;
      zeilen = ergebnisse.map(r => r.value);
    } else {
      zeilen = await Promise.all(abrufe);
    }
    const [publishers, retrievalPaths, packages, packagePaths, geographies] = zeilen;
    return {
      publishers: Array.isArray(publishers) ? publishers : [],
      retrievalPaths: Array.isArray(retrievalPaths) ? retrievalPaths : [],
      packages: Array.isArray(packages) ? packages : [],
      packagePaths: Array.isArray(packagePaths) ? packagePaths : [],
      geographies: Array.isArray(geographies) ? geographies : []
    };
  }

  // Bereitschafts-Signal "juengster Crawl" fuer /api/release/public.
  //
  // BEFUND (Systemabnahme 2026-12-06): Der bisherige Pfad ueber
  // getLatestCrawlRun() liest `crawlRuns[0]` aus dem main-Blob. Seit der
  // Warteschlangenmotor den Cron ersetzt hat, erreicht kein regulaerer Lauf mehr
  // `saveCrawlRun` (siehe Kommentar an kappeCrawlRuns) — der Ring fror ein
  // (letzter Eintrag 11.11.) und das oeffentliche ready-Signal meldete dauerhaft
  // false, obwohl der Motor nachweislich arbeitete. Ein Fehlalarm im Monitoring.
  //
  // Der Motor quittiert jeden Lauf relational als `warteschlange-crawl`
  // (SLOT_PLAN in motor-health.js). Das ist die ehrliche, aktuelle Quelle. Fehlt
  // sie (relationaler Store aus, Fehler oder leer), faellt die Funktion auf den
  // bewaehrten Blob-Pfad zurueck und liefert notfalls null.
  async function getLatestCrawlActivityAt(deps = {}) {
    const leseMotor = deps.leseMotor || (async () => {
      if (!v3StoreReady()) return null;
      const rows = await supabaseRequest(
        "/rest/v1/process_runs?select=created_at&process=eq.warteschlange-crawl&order=created_at.desc&limit=1",
        { timeoutMs: 3000 }
      );
      return (Array.isArray(rows) && rows[0] && rows[0].created_at) || null;
    });
    const leseBlob = deps.leseBlob || getLatestCrawlRun;
    try {
      const motorAt = await leseMotor();
      if (motorAt) return motorAt;
    } catch (error) {
      console.error("[release] letzter Motorlauf nicht lesbar:", protokollFehler(error));
    }
    const run = await leseBlob().catch(() => null);
    return (run && (run.checkedAt || run.createdAt)) || null;
  }

  // P0-1 (freigabepflichtig, DEFAULT AUS): schreibt die Pro-Quellenabruf-Telemetrie
  // in die NEUE relationale Tabelle source_crawl_telemetry. Nur aufgerufen, wenn der
  // relationale Store konfiguriert ist; ohne angewendete Migration schlaegt der Write
  // fehl und wird vom Aufrufer (source-telemetry.persist) verschluckt -> kein
  // Production-Daten-Write ohne Freigabe. Reine technische Metadaten (kein Volltext).
  async function insertSourceCrawlTelemetry(rows) {
    if (!v3StoreReady()) return { skipped: true, reason: "relational-store-not-ready" };
    await supabaseRequest("/rest/v1/source_crawl_telemetry", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(rows)
    });
    return { inserted: Array.isArray(rows) ? rows.length : 0 };
  }

  // Punkt 16 — LESEPFAD zur Pro-Quellenabruf-Telemetrie. Bis zu diesem Sprint gab
  // es ausschliesslich den Write-Pfad (insertSourceCrawlTelemetry): 13 081 echte
  // Laufzeilen in Production, im Code aber nie gelesen (Befund A-6). Die
  // Stoerungserkennung leitet ihren Zustand ausschliesslich hieraus ab.
  //
  // REIN LESEND, defensiv: fehlt die Tabelle oder der relationale Store, kommt []
  // zurueck -> der Bericht meldet ehrlich "keine Telemetrie" statt falschem Gruen.
  // Es werden NUR die inhaltsfreien Felder geladen, die die Klassifikation braucht
  // (keine Quellennamen, keine URLs) — Datensparsamkeit wie beim Write-Pfad.
  async function listSourceCrawlTelemetry({ days = 14, limit = 20000, deadlineAt = Infinity } = {},
    { lesen = supabaseRequest, now = Date.now, bereit = v3StoreReady } = {}) {
    if (!bereit()) return [];
    const cutoffIso = new Date(now() - Math.max(1, Number(days) || 14) * 24 * 60 * 60 * 1000).toISOString();
    const cols = "id,source_id,status,error_code,duration_ms,found_documents,new_documents,retry_count,created_at,run_id";
    const seite = 1000;
    const max = Math.max(0, Number(limit) || 0);
    const out = [];
    try {
      // Nach Zeitpunkt und eindeutiger ID weiterblättern. Neue Einträge und
      // Batch-Inserts mit gleicher Zeit dürfen keinen Versuch doppelt zählen.
      let grenze = "";
      while (out.length < max) {
        const timeoutMs = Math.floor(deadlineAt - now());
        if (!(timeoutMs > 0)) return [];
        const nehmen = Math.min(seite, max - out.length);
        const rows = await lesen(
          `/rest/v1/source_crawl_telemetry?select=${cols}&created_at=gte.${encodeURIComponent(cutoffIso)}`
          + `&order=created_at.desc,id.desc&limit=${nehmen}${grenze}`, { timeoutMs }
        );
        if (now() >= deadlineAt) return [];
        if (!Array.isArray(rows) || rows.length > nehmen) throw new Error("ungueltige-telemetrieseite");
        out.push(...rows.map(({ id, ...row }) => row));
        if (rows.length < nehmen) break;
        if (out.length < max) {
          const { id, created_at: zeit } = rows.at(-1);
          if (!Number.isSafeInteger(id) || id < 1 || !Number.isFinite(Date.parse(zeit))) throw new Error("ungueltige-telemetriegrenze");
          grenze = "&or=" + encodeURIComponent(`(created_at.lt.${zeit},and(created_at.eq.${zeit},id.lt.${id}))`);
        }
      }
      return out;
    } catch (error) {
      console.error("[v3Store] listSourceCrawlTelemetry fehlgeschlagen:", protokollFehler(error));
      // Teilergebnis verwerfen: ein halbes Fenster wuerde Fehlerserien und
      // "letzte Lieferung" verfaelschen und damit Fehlalarme erzeugen.
      return [];
    }
  }

  // C8: minimierte raw_documents der letzten 30 Tage aus dem V3-Store holen.
  // Liefert die Zeilen, die runPendingUnderstandingShadow als rawDocsOrItems benoetigt.
  // Inert wenn v3StoreReady() false ist (kein Crash, leeres Array).
  // PostgREST liefert serverseitig hoechstens `max-rows` Zeilen je Anfrage (hier
  // 1000). Ein `limit=2000` wurde deshalb bisher STILL auf 1000 gekappt — der
  // Aufrufer sah ein vollstaendiges Ergebnis, hatte aber die Haelfte nicht. Genau
  // diese Art stiller Kappung ist der Kern von Betriebsbefund B4, deshalb wird hier
  // seitenweise gelesen, bis das angeforderte Limit erreicht oder die Menge zu Ende ist.
  async function fetchRawDocumentPages(basePath, limit) {
    const ziel = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.floor(Number(limit)) : RAW_DOC_SEITE;
    const out = [];
    for (let offset = 0; offset < ziel; offset += RAW_DOC_SEITE) {
      const seite = Math.min(RAW_DOC_SEITE, ziel - offset);
      const rows = await supabaseRequest(`${basePath}&limit=${seite}&offset=${offset}`);
      if (!Array.isArray(rows) || !rows.length) break;
      out.push(...rows.map(ladeGeleseneQuelle()));
      if (rows.length < seite) break;
    }
    return out;
  }

  async function listRecentRawDocuments(limit = 500, days = 30) {
    if (!v3StoreReady()) return [];
    try {
      const cutoffIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
      return await fetchRawDocumentPages(
        `/rest/v1/raw_documents?select=id,content_hash,canonical_url,title,summary,quellenauszug_beleg:raw->helmutQuellenkontext,dip_quellfelder:raw->helmutDipQuellfelder,parlamentsdatenHerkunft:raw->parlamentsdatenHerkunft,bundestag_artikelstand:raw->helmutBundestagArtikelstand,bundestag_abgerufen_at:retrieved_at,berlin_artikelstand:raw->helmutBerlinArtikelstand,berlin_abgerufen_at:retrieved_at,brandenburg_artikelstand:raw->helmutBrandenburgLandtagPresseArtikelstand,brandenburg_abgerufen_at:retrieved_at,url,source_name,source_id,document_type,published_at,created_at&created_at=gte.${encodeURIComponent(cutoffIso)}&order=created_at.desc`,
        limit
      );
    } catch (error) {
      // W-1: NICHT mehr [] — ein Lesefehler darf nie wie "keine Dokumente" aussehen.
      console.error("[v3Store] listRecentRawDocuments fehlgeschlagen:", protokollFehler(error));
      throw new StorageReadError("raw_documents", error);
    }
  }

  // Raw-Dokumente der letzten `days` Tage mit vollem Spaltensatz (fuer den
  // Provenienz-Backfill: Clustering + best_source_url-Ableitung). Inert ohne Store.
  async function listRawDocuments({ limit = 800, days = 45 } = {}) {
    if (!v3StoreReady()) return [];
    try {
      const cutoffIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
      // created_at ergaenzt (Betriebsbefund B4): ohne den Einsammel-Zeitpunkt laesst
      // sich der Endzustand eines Rohdokuments nicht gegen eine Karenzzeit pruefen —
      // `published_at` ist der Zeitpunkt der Veroeffentlichung, nicht des Einsammelns,
      // und fehlt bei einem Teil der Zeilen ganz.
      const cols = "id,content_hash,canonical_url,title,summary,quellenauszug_beleg:raw->helmutQuellenkontext,dip_quellfelder:raw->helmutDipQuellfelder,parlamentsdatenHerkunft:raw->parlamentsdatenHerkunft,bundestag_artikelstand:raw->helmutBundestagArtikelstand,bundestag_abgerufen_at:retrieved_at,berlin_artikelstand:raw->helmutBerlinArtikelstand,berlin_abgerufen_at:retrieved_at,brandenburg_artikelstand:raw->helmutBrandenburgLandtagPresseArtikelstand,brandenburg_abgerufen_at:retrieved_at,url,source_name,source_id,source_type,confidence,link_type,published_at,retrieved_at,created_at,document_type,wahlperiode";
      return await fetchRawDocumentPages(
        `/rest/v1/raw_documents?select=${cols}&created_at=gte.${encodeURIComponent(cutoffIso)}&order=created_at.desc`,
        limit
      );
    } catch (error) {
      // W-1: NICHT mehr [] — ein Lesefehler darf nie wie "keine Dokumente" aussehen.
      console.error("[v3Store] listRawDocuments fehlgeschlagen:", protokollFehler(error));
      throw new StorageReadError("raw_documents", error);
    }
  }

  return {
    listSourceArchitectureRows,
    getLatestCrawlActivityAt,
    insertSourceCrawlTelemetry,
    listSourceCrawlTelemetry,
    listRecentRawDocuments,
    listRawDocuments
  };
}

module.exports = { erzeugeQuellenSpeicher };
