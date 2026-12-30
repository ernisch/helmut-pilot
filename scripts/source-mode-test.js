"use strict";

// Test des Quellenmodus (off/shadow/on) + relationaler Crawl-Plan (source-mode.js).
// REINE LOGIK mit synthetischen Fixtures + echte Scheduler-Integration (Fallback-Pfad).
// Deckt die Auftrags-Pflichtfälle ab:
//   - Default off; on/shadow nur explizit; eingecheckte Flags-Datei setzt KEINEN Quellenmodus
//   - Ein Abrufweg global genau EINMAL (100 gleiche Profile -> identischer Plan)
//   - Ohne aktive Profile laufen NUR always_on-Kernwege
//   - Berlin/Brandenburg VOLLSTÄNDIG ausgeschlossen (auch bei aktivem Paket!)
//   - dev_only/Testquellen nie; pausierte/archivierte (Orphans) nicht reaktiviert
//   - broken (u. a. bot-gesperrt) -> defekt, NICHT ausführbar
//   - DIP bleibt eigener API-Pfad (nicht Teil des Quellen-Crawls)
//   - doppelte URLs laufen genau einmal (auch profilgenerierte vs. Plan)
//   - ON-Modus: Fallback auf alten Katalog bei fehlender DB / leerem Plan

require("./fixtures/quellenrechte-offen")(); // Der Ablauf wird geprüft, nicht die Rechte einzelner Anbieter.
const { sourceMode, buildRelationalCrawlPlan, comparePlans, mergeProfileAndPlanSources, isLandesmodulPath, buildShadowRunReport } = require("../lib/helmut/quellenarchitektur/source-mode");
const { planDedupWrites } = require("../lib/helmut/quellenarchitektur/dedup-global");
const flags = require("../lib/helmut/flags");
const path = require("path");

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed += 1; console.log(`PASS  ${name}`); }
  else { failed += 1; console.log(`FAIL  ${name}${detail ? "  — " + detail : ""}`); }
}

// --- 1) Modus-Guard --------------------------------------------------------------------
check("1a Default off (leeres env)", sourceMode({}) === "off");
check("1b shadow erkannt", sourceMode({ HELMUT_SOURCE_MODE: "shadow" }) === "shadow");
check("1c on erkannt (gebaut, aber nicht aktiviert)", sourceMode({ HELMUT_SOURCE_MODE: "on" }) === "on");
check("1d Unsinn -> off", sourceMode({ HELMUT_SOURCE_MODE: "1" }) === "off" && sourceMode({ HELMUT_SOURCE_MODE: "true" }) === "off");
const checkedIn = flags.loadFileFlags(path.join(__dirname, "..", "helmut-flags.json"));
check("1e eingecheckte Flags-Datei: Quellenmodus 'on' (Gründer-Freigabe 'Go Quellen Cutover' 2026-07-15)",
  checkedIn.HELMUT_SOURCE_MODE === "on");

// --- Fixtures ---------------------------------------------------------------------------
const PACKAGES = [
  { id: "pk-bund", key: "bund-basis", status: "active" },
  { id: "pk-aus", key: "arbeit-und-soziales", status: "active" },
  { id: "pk-be", key: "berlin-basis", status: "active" }, // ABSICHTLICH aktiv: hartes Gate muss trotzdem sperren
  { id: "pk-person", key: "profil-tenant-alpha", status: "active" } // Personenpaket-Konvention "profil-<id>"
];
const PATHS = [
  { id: "rp-bundestag", legacy_source_id: "bundestag", name: "Bundestag", method: "rss", url: "https://www.bundestag.de/rss", status: "healthy", activation_mode: "always_on", priority: 100, is_critical: true },
  { id: "rp-bmas", legacy_source_id: "bmas", name: "BMAS", method: "rss", url: "https://bmas.de/rss.xml", status: "healthy", activation_mode: "auto", priority: 95 },
  { id: "rp-sozial-news", legacy_source_id: "sozial-news", name: "Soziales-Suche", method: "googlenews_search", url: "https://news.google.com/rss/search?q=soziales", status: "needs_review", activation_mode: "auto", priority: 80 },
  { id: "rp-sozial-dup", legacy_source_id: "sozial-dup", name: "Soziales-Suche Kopie", method: "googlenews_search", url: "https://news.google.com/rss/search?q=soziales", status: "needs_review", activation_mode: "auto", priority: 70 },
  { id: "rp-be-plenum", legacy_source_id: "be-plenum", name: "Berlin PARDOK", method: "structured_download", url: "https://parlament-berlin.de/x.xml", status: "needs_review", activation_mode: "manual", priority: 60, is_critical: true },
  { id: "rp-kaputt", legacy_source_id: "kaputt", name: "Bot-gesperrt", method: "rss", url: "https://bot.example/rss", status: "broken", activation_mode: "auto", priority: 75, last_error: "403 bot protection", error_streak: 9 },
  { id: "rp-test", legacy_source_id: "testquelle", name: "Testquelle", method: "rss", url: "https://test.example/rss", status: "healthy", activation_mode: "dev_only", priority: 50 },
  { id: "rp-orphan", legacy_source_id: "orphan", name: "Orphan pausiert", method: "rss", url: "https://orphan.example/rss", status: "paused", activation_mode: "auto", priority: 50 },
  { id: "rp-unref", legacy_source_id: "unref", name: "Ohne Paket", method: "rss", url: "https://unref.example/rss", status: "healthy", activation_mode: "auto", priority: 50 },
  { id: "rp-dip", legacy_source_id: "dip", name: "DIP", method: "api", url: "https://search.dip.bundestag.de/api/v1", status: "healthy", activation_mode: "always_on", priority: 96, is_critical: true }
];
const LINKS = [
  { package_id: "pk-bund", retrieval_path_id: "rp-bundestag" },
  { package_id: "pk-bund", retrieval_path_id: "rp-bmas" },
  { package_id: "pk-bund", retrieval_path_id: "rp-dip" },
  { package_id: "pk-aus", retrieval_path_id: "rp-sozial-news" },
  { package_id: "pk-aus", retrieval_path_id: "rp-sozial-dup" },
  { package_id: "pk-aus", retrieval_path_id: "rp-kaputt" },
  { package_id: "pk-be", retrieval_path_id: "rp-be-plenum" },
  { package_id: "pk-bund", retrieval_path_id: "rp-test" },
  { package_id: "pk-bund", retrieval_path_id: "rp-orphan" }
];
// Aktivierungsberechtigtes KUENSTLICHES Bundestagsprofil mit Sozial-Ausschuss
// (zieht bund-basis + arbeit-und-soziales; kein realer Mandant im Test).
const PROFIL = { id: "tenant-alpha", fullName: "Test Politician One", party: "Testpartei Alpha", parliament: "Bundestag", committees: ["Arbeit und Soziales"], focusTopics: ["Rente"] };
const LEGACY = [
  { id: "bundestag", name: "Bundestag (Legacy)", type: "institution", url: "https://www.bundestag.de", rssUrl: "https://www.bundestag.de/rss", crawlMethod: "rss", priority: 100, active: true },
  { id: "bmas", name: "BMAS", type: "ministry", url: "https://bmas.de", rssUrl: "https://bmas.de/rss.xml", crawlMethod: "rss", priority: 95, active: true },
  { id: "nur-alt", name: "Nur im Altkatalog", type: "media", url: "https://alt.example", rssUrl: "https://alt.example/rss", crawlMethod: "rss", priority: 40, active: true },
  { id: "alt-dup", name: "Alt-Duplikat", type: "media", url: "https://alt.example", rssUrl: "https://alt.example/rss", crawlMethod: "rss", priority: 30, active: true },
  { id: "person-suche", name: "Personensuche", type: "person", url: "", rssUrl: "https://news.google.com/rss/search?q=%22Test%20Politician%20One%22", crawlMethod: "rss", priority: 100, active: true }
];

// --- 2) Plan mit einem aktiven Profil -----------------------------------------------------
const plan = buildRelationalCrawlPlan({ retrievalPaths: PATHS, packages: PACKAGES, packagePaths: LINKS, profiles: [PROFIL], legacySources: LEGACY });
const aktivIds = plan.aktiv.map((p) => p.id);
{
  const { toCrawlerSource } = require("../lib/helmut/quellenarchitektur/source-mode");
  const katalog = { ...PATHS.find(p => p.id === "rp-sozial-news"), publisher_id: "aggregator-google-news" };
  const alt = "https://news.google.com/rss/search?q=andere-fachdefinition";
  const legacy = { id: katalog.legacy_source_id, crawlMethod: "rss", type: "media", rssUrl: alt, maxItems: 8 };
  const zuordnung = new Map([[legacy.id, legacy]]);
  const quelle = toCrawlerSource(katalog, zuordnung);
  check("Gemeinsame Google-Quelle plant die aktive Katalog-URL mit vorhandenen Abrufgrenzen",
    quelle.url === katalog.url && quelle.rssUrl === katalog.url && quelle.rssUrls.length === 1 && quelle.rssUrls[0] === katalog.url
    && quelle.maxItems === 8 && quelle.crawlMethod === "rss" && quelle.retrievalPathId === katalog.id);
  check("Fremder Host oder Anbieter verändert den bisherigen Abrufweg nicht",
    toCrawlerSource({ ...katalog, url: "https://fremd.invalid/rss/search?q=soziales" }, zuordnung).rssUrl === alt
    && toCrawlerSource({ ...katalog, publisher_id: "fremd" }, zuordnung).rssUrl === alt);
  check("Personensuchen und mehrteilige Abrufwege behalten ihre eigene Definition",
    toCrawlerSource(katalog, new Map([[legacy.id, { ...legacy, type: "person" }]])).rssUrl === alt
    && toCrawlerSource(katalog, new Map([[legacy.id, { ...legacy, rssUrls: [alt, katalog.url] }]])).rssUrl === alt);
}
check("2a Bundestag (always_on) im Plan", aktivIds.includes("rp-bundestag"));
check("2b BMAS (bund-basis referenziert) im Plan", aktivIds.includes("rp-bmas"));
check("2c Sozial-Suche (arbeit-und-soziales via Ausschuss) im Plan", aktivIds.includes("rp-sozial-news"));
check("2d BE/BB HART gesperrt — obwohl Paket berlin-basis 'active' ist",
  !aktivIds.includes("rp-be-plenum") && plan.ausgeschlossen.some((a) => a.id === "rp-be-plenum" && /landesmodul-gesperrt/.test(a.grund)));
check("2e dev_only-Testquelle nie im Plan", !aktivIds.includes("rp-test") && plan.ausgeschlossen.some((a) => a.id === "rp-test" && /dev-only/.test(a.grund)));
check("2f pausierter Orphan NICHT reaktiviert", !aktivIds.includes("rp-orphan") && plan.ausgeschlossen.some((a) => a.id === "rp-orphan" && /nicht-reaktiviert/.test(a.grund)));
check("2g Weg ohne Paketreferenz inaktiv", !aktivIds.includes("rp-unref") && plan.ausgeschlossen.some((a) => a.id === "rp-unref" && /kein-aktives-paket/.test(a.grund)));
check("2h broken/bot-gesperrt -> defekt, nicht ausführbar", !aktivIds.includes("rp-kaputt") && plan.defekt.some((d) => d.id === "rp-kaputt" && /defekt/.test(d.grund)));
check("2i DIP bleibt eigener API-Pfad (nicht im Quellen-Crawl-Plan)", !aktivIds.includes("rp-dip") && plan.ausgeschlossen.some((a) => a.id === "rp-dip" && /dip/i.test(a.grund)));
check("2j doppelte URL läuft genau einmal", aktivIds.includes("rp-sozial-news") && !aktivIds.includes("rp-sozial-dup") && plan.ausgeschlossen.some((a) => a.id === "rp-sozial-dup" && /doppelter-abrufweg/.test(a.grund)));
check("2k Legacy-Quellobjekt wird bevorzugt (Name/Typ aus Altkatalog)",
  plan.aktiv.find((p) => p.id === "rp-bundestag").source.name === "Bundestag (Legacy)" &&
  plan.aktiv.find((p) => p.id === "rp-bundestag").source.type === "institution");
check("2l googlenews_search -> Crawler-Form rss mit rssUrl", (() => { const s = plan.aktiv.find((p) => p.id === "rp-sozial-news").source; return s.crawlMethod === "rss" && s.rssUrl === "https://news.google.com/rss/search?q=soziales"; })());

// --- 3) Ohne aktive Profile: NUR always_on-Kernwege ---------------------------------------
const leer = buildRelationalCrawlPlan({ retrievalPaths: PATHS, packages: PACKAGES, packagePaths: LINKS, profiles: [], legacySources: LEGACY });
check("3a ohne Profile: nur always_on (rp-bundestag)", leer.aktiv.length === 1 && leer.aktiv[0].id === "rp-bundestag");
check("3b BMAS ohne Profil inaktiv (kein-aktives-paket)", leer.ausgeschlossen.some((a) => a.id === "rp-bmas" && /kein-aktives-paket/.test(a.grund)));

// --- 4) 100 identische Profile: EXAKT derselbe Plan (kein doppelter Crawl) ----------------
const hundert = buildRelationalCrawlPlan({ retrievalPaths: PATHS, packages: PACKAGES, packagePaths: LINKS, profiles: Array.from({ length: 100 }, (_, i) => ({ ...PROFIL, id: `p-${i}` })), legacySources: LEGACY });
check("4a 100 gleiche Profile -> identische aktive Weg-Menge wie 1 Profil",
  JSON.stringify(hundert.aktiv.map((p) => p.id).sort()) === JSON.stringify(plan.aktiv.map((p) => p.id).sort()));
check("4b jeder Weg genau einmal (keine Duplikate im Plan)", new Set(hundert.aktiv.map((p) => p.id)).size === hundert.aktiv.length);

// --- 5) Defektes Profil zählt nicht (keine falsche Aktivierung) ---------------------------
const kaputtProfil = buildRelationalCrawlPlan({ retrievalPaths: PATHS, packages: PACKAGES, packagePaths: LINKS, profiles: [{ id: "x" }], legacySources: LEGACY });
check("5a leeres/unbrauchbares Profil aktiviert nichts (nur always_on)", kaputtProfil.aktiv.length === 1 && kaputtProfil.aktiv[0].id === "rp-bundestag");

// --- 6) Vergleich alter vs. relationaler Plan ----------------------------------------------
const cmp = comparePlans({ legacySources: LEGACY, relationalPlan: plan });
check("6a fehlend im Relationalen erkannt (nur-alt/alt-dup/kaputt)", cmp.fehlendImRelationalen.includes("nur-alt"));
check("6b person-Quelle zählt nicht als fehlend (kein shared-Katalog-Weg)", !cmp.fehlendImRelationalen.includes("person-suche"));
check("6c doppelte URLs im Altkatalog erkannt", cmp.doppelteImLegacy.some((d) => d.id === "alt-dup" && d.wie === "nur-alt"));
check("6d Zahlen konsistent", cmp.quellenzahl.relationalAktiv === plan.aktiv.length && cmp.quellenzahl.alt === LEGACY.filter((s) => s.type !== "person").length);

// --- 7) mergeProfileAndPlanSources: profilgenerierte Personensuche + Plan ohne Doppel-Crawl -
const personSrc = { id: "person-alpha", type: "person", rssUrl: "https://news.google.com/rss/search?q=%22Test%20Politician%20One%22", crawlMethod: "rss" };
const planPersonSrc = { id: "tenant-alpha-news", type: "person", rssUrl: "https://news.google.com/rss/search?q=%22Test+Politician+One%22", crawlMethod: "rss" };
const merged = mergeProfileAndPlanSources([personSrc], [planPersonSrc, { id: "bundestag", rssUrl: "https://www.bundestag.de/rss" }]);
check("7a dieselbe (normalisierte) Such-URL läuft genau einmal — Profilquelle gewinnt",
  merged.filter((s) => /Politician/.test(s.rssUrl || "")).length === 1 && merged[0].id === "person-alpha");
check("7b andere Quellen bleiben erhalten", merged.some((s) => s.id === "bundestag"));

// --- 8) isLandesmodulPath: alle Erkennungswege ---------------------------------------------
check("8a rp-be-Präfix", isLandesmodulPath({ id: "rp-be-x" }, []) === true);
check("8b legacy be-Präfix", isLandesmodulPath({ id: "rp-x", legacy_source_id: "bb-plenum" }, []) === true);
check("8c Paket-Zugehörigkeit", isLandesmodulPath({ id: "rp-x" }, ["berlin-basis"]) === true);
check("8d Bundesweg nicht betroffen", isLandesmodulPath({ id: "rp-bundestag", legacy_source_id: "bundestag" }, ["bund-basis"]) === false);

// --- 8b) Adversarial: pausiertes Paket + deaktiviertes Profil ------------------------------
{
  // Paket pausiert -> seine Wege verlieren die Referenz (nur always_on bleibt).
  const pausiert = PACKAGES.map((p) => p.key === "arbeit-und-soziales" ? { ...p, status: "paused" } : p);
  const plan = buildRelationalCrawlPlan({ retrievalPaths: PATHS, packages: pausiert, packagePaths: LINKS, profiles: [PROFIL], legacySources: LEGACY });
  check("8e pausiertes Paket: Fachwege fallen aus dem Plan", !plan.aktiv.some((p) => p.id === "rp-sozial-news"));
  check("8f always_on-Kern bleibt trotz pausiertem Paket", plan.aktiv.some((p) => p.id === "rp-bundestag"));
  // Deaktiviertes Profil (profileActive=false) aktiviert nichts.
  const deaktiviert = buildRelationalCrawlPlan({ retrievalPaths: PATHS, packages: PACKAGES, packagePaths: LINKS, profiles: [{ ...PROFIL, profileActive: false }], legacySources: LEGACY });
  check("8g deaktiviertes Profil zählt nicht (nur always_on)", deaktiviert.aktiv.length === 1 && deaktiviert.aktiv[0].id === "rp-bundestag");
}

// --- 8c) Shadow-Messbericht (buildShadowRunReport): echter Lauf, keine Extra-Fetches --------
{
  const selected = [
    { id: "bundestag", active: true }, { id: "bmas", active: true },
    { id: "nur-alt", active: true }, { id: "person-x", active: true }
  ];
  const crawlResults = [
    { sourceId: "bundestag", ok: true, itemCount: 2, items: [
      { id: "i1", sourceId: "bundestag", url: "https://z.de/a", originalUrl: "https://z.de/a", title: "Bundestag beschliesst Rentenreform jetzt", publishedAt: "2026-07-14", linkType: "direct" },
      { id: "i2", sourceId: "bundestag", url: "https://z.de/b", originalUrl: "https://z.de/b", title: "Voellig anderes Thema heute im Plenum", publishedAt: "2026-07-14", linkType: "direct" }
    ] },
    { sourceId: "bmas", ok: true, itemCount: 1, items: [
      { id: "i3", sourceId: "bmas", url: "https://z.de/a", originalUrl: "https://news.google.com/x", title: "Bundestag beschliesst Rentenreform jetzt", publishedAt: "2026-07-14", linkType: "publisher" }
    ] },
    { sourceId: "nur-alt", ok: false, itemCount: 0, items: [], error: "timeout" },
    { sourceId: "person-x", ok: true, itemCount: 1, items: [{ id: "i4", sourceId: "person-x", url: "https://p.de/1", title: "Persoenliche Meldung ueber den Abgeordneten", publishedAt: "2026-07-14" }] }
  ];
  const miniPlan = {
    aktiv: [
      { id: "rp-bundestag", source: { id: "bundestag" } },
      { id: "rp-bmas", source: { id: "bmas" } }
    ],
    defekt: [], ausgeschlossen: [], stats: { aktiv: 2 }, aktivierung: { aktiveProfile: 1, aktivePakete: 2 }
  };
  const rep = buildShadowRunReport({ selectedSources: selected, crawlResults, plan: miniPlan, dedupPlanner: (items) => planDedupWrites(items, []) });
  check("8h Shadow-Bericht: alter Plan real gemessen (4 Wege, 1 Fehler, 4 Docs)",
    rep.alt.wege === 4 && rep.alt.fehler === 1 && rep.alt.dokumente === 4);
  check("8i relationaler Plan aus demselben Lauf (2 Wege, 3 Docs, 0 Fehler)",
    rep.relational.wege === 2 && rep.relational.dokumente === 3 && rep.relational.fehler === 0);
  check("8j nurAlt/nurRelational korrekt", rep.vergleich.nurAlt.includes("nur-alt") && rep.vergleich.nurRelational.length === 0);
  check("8k Dedup-Dry-Run: 1 Artikel ueber 2 Wege -> 2 eindeutige Dokumente aus 3 Kandidaten + 3 Fundstellen",
    rep.dedupDryRun.kandidaten === 3 && rep.dedupDryRun.eindeutigeDokumente === 2 && rep.dedupDryRun.duplikate === 1 && rep.dedupDryRun.fundstellen === 3);
  check("8l Shadow kostet nichts zusaetzlich", rep.kostenZusatz === 0);
}

// --- 9) Scheduler-Integration: off byte-identisch, on ohne DB -> Fallback ------------------
(async () => {
  process.env.HELMUT_STORAGE_BACKEND = "local"; // keine Supabase-Konfiguration -> Loader liefert null
  const prevMode = process.env.HELMUT_SOURCE_MODE;
  const S = require("../lib/helmut/storage"), originalLeser = S.listSourceArchitectureRows;
  let relation;
  S.listSourceArchitectureRows = () => relation ? relation() : originalLeser();
  const { getSourcesForProfile } = require("../lib/helmut/scheduler");
  // Volles KUENSTLICHES Fixture-Profil (kein Code-Seed-Profil mehr in config).
  const { testPoliticianOne } = require("./fixtures/test-profiles");
  try {
    process.env.HELMUT_SOURCE_MODE = "off";
    const offSources = await getSourcesForProfile(testPoliticianOne);
    process.env.HELMUT_SOURCE_MODE = "on";
    const onSources = await getSourcesForProfile(testPoliticianOne);
    check("9a off: alter Katalog liefert Quellen", Array.isArray(offSources) && offSources.length > 0);
    check("9b on OHNE erreichbare relationale DB: Fallback = byte-identisch zum alten Katalog",
      JSON.stringify(onSources.map((s) => s.id)) === JSON.stringify(offSources.map((s) => s.id)));
    const medien = ["tagesschau-politik", "deutschlandfunk-politik"];
    const govdata = require("../lib/helmut/quellen-bundesregierung-govdata").ID;
    const { v1Sources } = require("../lib/helmut/sources");
    const katalog = require("../lib/helmut/quellenarchitektur/catalog").buildCatalog();
    const ladeProfilquellen = retrievalPaths => getSourcesForProfile(testPoliticianOne, { planCache: {
      plan: buildRelationalCrawlPlan({ ...katalog, retrievalPaths, profiles: [testPoliticianOne], legacySources: v1Sources })
    } });
    const dbQuellen = await ladeProfilquellen(katalog.retrievalPaths);
    check("9c Regulärer Katalog und Fallback beachten die Rechtepause, GovData bleibt inaktiv",
      [offSources, onSources, dbQuellen].every(quellen => medien.every(id => quellen.every(q => q.id !== id || !q.active))
        && quellen.every(q => q.id !== govdata || !q.active)));
    check("9d Der relationale Plan hält die registrierten pausierten Direktfeeds zurück",
      dbQuellen.length > 0 && dbQuellen.every(q => !medien.includes(q.id)));
    // Der Hetzner-Queuepfad kompiliert und speichert das Manifest aus genau
    // dieser Profilwahl. Nur der relationale Leser und die Schreibziele sind
    // ersetzt. Die Katalogquelle selbst stammt aus dem vorhandenen Altpfad.
    const aktivesProfil = { id: "synthetisch-quellenplan", parliamentType: "Bundestag", profileActive: true };
    const env = { ...process.env, HELMUT_CRAWL_EXECUTOR: "hetzner", HELMUT_SCALABLE_PIPELINE: "on",
      HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_JOB_DISPATCH_MODE: "off", HELMUT_DIP_PRIMARY: "off" };
    const alterExecutor = process.env.HELMUT_CRAWL_EXECUTOR;
    process.env.HELMUT_CRAWL_EXECUTOR = env.HELMUT_CRAWL_EXECUTOR;
    const P = require("../lib/helmut/scalable-pipeline");
    const pfad = katalog.retrievalPaths.find(p => p.legacy_source_id === "bundestag");
    const planeHetzner = async ({ profil = aktivesProfil, vorhanden = null } = {}) => {
      let manifest = 0, eingereiht = [];
      const plan = await P.setzePlanungFort({
        jetztMs: Date.parse("2026-12-28T00:15:00Z"), darfNeuPlanen: true, ganztags: true, env,
        deps: { listFullProfiles: async () => [profil], planungsrest: {
          lesen: async () => vorhanden, offene: async () => ({ plaene: [], weitereVorhanden: false }),
          sichereManifest: async (tag, daten) => {
            manifest++;
            return { ...daten, tag, cursor: 0, zustand: "offen" };
          },
          bewegeCursor: async (tag, vor, cursor) => ({ ...vor, cursor,
            zustand: cursor === vor.auftraege.length ? "fertig" : "offen" })
        }, enqueue: async job => { eingereiht.push(job.payload?.quelle?.id); return { verfuegbar: true, neu: true }; } }
      });
      return { plan, manifest, eingereiht };
    };
    try {
      for (const [name, lese] of [
        ["leere Tabelle", async () => ({ ...katalog, retrievalPaths: [] })],
        ["PostgREST-Lesefehler", async () => { throw Error("synthetische HTTP 503"); }],
        ["nur pausiert/manuell", async () => ({ ...katalog, retrievalPaths: [
          { ...pfad, status: "paused" }, { ...pfad, id: "rp-manuell", activation_mode: "manual", status: "healthy" }
        ] })]
      ]) {
        relation = lese;
        const { plan, manifest, eingereiht } = await planeHetzner({ profil: testPoliticianOne });
        check(`9f Hetzner: ${name} stoppt vor Manifest und Queue`,
          plan.ok === false && plan.grund === "quellenplan-relational-nicht-bestaetigt" && plan.geplant === undefined
          && manifest === 0 && eingereiht.length === 0,
          JSON.stringify({ ok: plan.ok, manifest, eingereiht: eingereiht.length, bundestag: eingereiht.includes("bundestag") }));
      }
      relation = async () => ({ ...katalog, retrievalPaths: [
        { ...pfad, status: "paused" },
        katalog.retrievalPaths.find(p => p.legacy_source_id === "bundesregierung")
      ] });
      const wieder = await planeHetzner();
      check("9g Hetzner: nächster bestätigter Plan schafft nur zulässige Quellenaufträge",
        wieder.plan.ok === true && wieder.manifest === 1 && wieder.eingereiht.includes("bundesregierung")
        && !wieder.eingereiht.includes("bundestag"));
      let katalogLesungen = 0;
      relation = async () => { katalogLesungen++; throw Error("synthetische HTTP 503"); };
      const bestehend = await planeHetzner({ vorhanden: { tag: "2026-12-28", zustand: "fertig", cursor: 1,
        auftraege: [{ idempotencyKey: "bestaetigter-auftrag" }] } });
      check("9h Hetzner: fertig gespeichertes Manifest bleibt ohne Neuplanung verwendbar",
        bestehend.plan.ok === true && !bestehend.plan.neuGeplant && bestehend.plan.planungsrest.cursor === 1
        && bestehend.manifest === 0 && bestehend.eingereiht.length === 0 && katalogLesungen === 0);
      const fremdeQuellen = await getSourcesForProfile(aktivesProfil, { planCache: { plan: { aktiv: [{
        id: "rp-be-nur-land", landesmodule: ["berlin"], source: { id: "be-nur-land" }
      }] } } });
      check("9i Hetzner: gültiger Plan ohne für das Profil zugelassene Quelle bleibt leer",
        fremdeQuellen.length === 0);
    } finally {
      relation = null;
      if (alterExecutor === undefined) delete process.env.HELMUT_CRAWL_EXECUTOR;
      else process.env.HELMUT_CRAWL_EXECUTOR = alterExecutor;
    }
    process.env.HELMUT_SOURCE_MODE = "shadow";
    const shadowSources = await getSourcesForProfile(testPoliticianOne);
    check("9e shadow: Quellenliste byte-identisch zum alten Katalog (der Messblock verändert Quellen/Ergebnisse nie)",
      JSON.stringify(shadowSources.map((s) => s.id)) === JSON.stringify(offSources.map((s) => s.id)));
  } finally {
    S.listSourceArchitectureRows = originalLeser;
    if (prevMode === undefined) delete process.env.HELMUT_SOURCE_MODE; else process.env.HELMUT_SOURCE_MODE = prevMode;
  }

  console.log(`\n${failed === 0 ? "ALLE GRÜN" : failed + " FEHLGESCHLAGEN"} — ${passed}/${passed + failed} Quellenmodus-Assertions`);
  process.exit(failed > 0 ? 1 : 0);
})().catch((e) => { console.error("Testlauf-Fehler:", e); process.exit(1); });
