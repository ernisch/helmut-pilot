"use strict";

// Helmut — KANONISCHE BEREICHSZUORDNUNG für die automatische PR-Regression.
// =============================================================================================
// WOZU: Der Pflichtlauf führt nur die STANDARD-Kernmenge aus (scripts/run-offline-tests.js).
// Damit eine Änderung an einer Fachdomäne nicht ungeprüft bleibt, wählt diese Datei anhand
// der TATSÄCHLICH geänderten Dateien die zusätzlich nötigen Fach-Regressionstests aus.
//
// GRUNDSÄTZE:
//   * Deterministisch und explizit — keine KI, keine stille Heuristik.
//   * Genau EINE kanonische Stelle für die Zuordnung (diese Datei). CI und Runner lesen sie.
//   * Drei Ebenen: STANDARD (immer, im Runner), BEREICH (hier ausgewählt), EXTENDED (alles).
//   * Ein Test wird über seinen DATEINAMEN einem Bereich zugeordnet (siehe `suiten`).
//     Ein neuer Fachtest heißt also z. B. `briefing-…-test.js` und gehört damit automatisch
//     zum Bereich `briefing`; `lage-…-test.js` zu `lage` usw. Bewusst Standard bleibt nur,
//     was im Runner in STANDARD steht; alles andere ohne Bereichstreffer ist extended-only.
//
// FAIL CLOSED: Eine fachlich relevante Datei, die keiner Regel entspricht, wird NICHT still
// übersprungen, sondern als `unbekannt` gemeldet; der Runner fährt dann die konservative
// Sammelmenge (alle Bereiche). Dasselbe gilt für zentrale/geteilte Kerndateien (KERN).
//
// Aufruf (nur zur Ansicht):  node scripts/bereichsauswahl.js --liste

// ── KERN: geteilte Kerndateien. Eine Änderung hier kann fast jeden Bereich betreffen → der
// Runner fährt konservativ ALLE Bereiche (nicht die Extended-Suite). ─────────────────────────
const KERN = [
  /(^|\/)lib\/helmut\/storage\.js$/i,
  /(^|\/)lib\/helmut\/config\.js$/i,
  /(^|\/)lib\/helmut\/flags\.js$/i,
  /(^|\/)lib\/helmut\/llm-budget(-fair)?\.js$/i,
  /(^|\/)lib\/helmut\/production-schreibgate\.js$/i,
  /(^|\/)lib\/helmut\/tenant-context\.js$/i,
  /(^|\/)lib\/helmut\/redact\.js$/i,
  /(^|\/)scripts\/bereichsauswahl\.js$/i,
  /(^|\/)scripts\/run-offline-tests\.js$/i,
  /(^|\/)\.github\/workflows\/ci\.yml$/i
];

// ── SAMMELDATEIEN: große Dateien, die viele Fachdomänen bedienen. Sie dürfen NICHT die
// gesamte Regression auslösen, sondern nur die für SIE belegten Fachbereiche. Die Zuordnung
// ist deshalb EXPLIZIT PRO DATEI (nicht eine gemeinsame Liste) und am aktuellen Code belegt
// (client.js-Views, server.js-Routen, api/index.js -> server, lambda -> Warteschlange,
// sw.js/styles.css/index.html -> UI). ──
const SAMMEL_DATEI_BEREICHE = [
  // Verwaltungs-HTML und CSS bedienen sowohl das Admin-Modell als auch die UI.
  // Vorrang vor den allgemeinen index.html/styles.css-Regeln weiter unten.
  { muster: [/(^|\/)verwaltung\/(?:index\.html|styles\.css)$/i], bereiche: ["admin", "ui"] },
  // client.js: die echten App-Ansichten (renderView-Dispatch: renderRadarView, renderLageView,
  // renderHelmutView/renderBriefingView, renderAdminView, renderProfileSettingsView,
  // renderOnboarding/Mandatswahl, renderLogin/renderPilotAccess).
  { muster: [/(^|\/)client\.js$/i],
    bereiche: ["ui", "briefing", "lage", "radar", "admin", "profil", "auth"] },
  // server.js: die HTTP-Oberflaeche des Produkts. Belegte Routen je Bereich: /api/admin/*,
  // /api/auth/* + /api/pilot/*, /api/briefing/* + /api/cron/morning-briefing,
  // /api/lage/* + /api/cron/lage-*, /api/crawl/run + /api/cron/crawl,
  // /api/cron/understanding*, /api/cron/pipeline + /api/pipeline/* + /api/ops/jobqueue,
  // /api/radar/archive, /api/profile/* + /api/daily-inputs, /api/cron/b055-einzelabschluss,
  // /api/cron/testnachweis-status.
  { muster: [/(^|\/)server\.js$/i],
    bereiche: ["admin", "auth", "briefing", "lage", "quellen", "verstehen",
      "warteschlange-pipeline", "radar", "profil", "b055", "500-nachweis"] },
  // api/index.js: `module.exports = require("../server")` -> identisch zu server.js.
  { muster: [/(^|\/)api\/index\.js$/i],
    bereiche: ["admin", "auth", "briefing", "lage", "quellen", "verstehen",
      "warteschlange-pipeline", "radar", "profil", "b055", "500-nachweis"] },
  // lambda/index.js + lambda/relay.js: SQS-Auftragsverbraucher und Outbox-Relay.
  { muster: [/(^|\/)lambda\//i], bereiche: ["warteschlange-pipeline"] },
  // Service Worker: PWA/Offline-Ansicht.
  { muster: [/(^|\/)sw\.js$/i], bereiche: ["ui"] },
  // Stylesheet und App-Shell: reine UI.
  { muster: [/(^|\/)styles\.css$/i], bereiche: ["ui"] },
  { muster: [/(^|\/)index\.html$/i], bereiche: ["ui"] }
];

// ── Die Bereiche. `quelle` = Auslöser (geänderte Quelldatei), `suiten` = zugehörige Tests. ──
const BEREICHE = {
  briefing: {
    quelle: [/(^|\/)lib\/helmut\/briefing/i, /(^|\/)lib\/helmut\/anzeigetitel\.js$/i,
      /(^|\/)lib\/helmut\/(?:originaltexte|drucksachen-karte|quellentext-karte)\.js$/i,
      /(^|\/)lib\/helmut\/morgenversorgung\.js$/i,
      /(^|\/)lib\/helmut\/empfehlungs-text\.js$/i],
    suiten: [/^briefing/i, /^morgen/i, /^ereignisbindung-heute/i, /^contract-adapter/i,
      /^ergebnisstand-vertrag/i, /^decisions/i, /^profilhash-integration-test\.js$/]
  },
  lage: {
    quelle: [/(^|\/)lib\/helmut\/lage/i],
    suiten: [/^lage/i]
  },
  radar: {
    quelle: [/(^|\/)lib\/helmut\/radar/i, /(^|\/)lib\/helmut\/gdelt-hinweise\.js$/i],
    suiten: [/^radar/i]
  },
  quellen: {
    quelle: [/(^|\/)lib\/helmut\/quellenarchitektur\//i, /(^|\/)lib\/helmut\/scheduler\.js$/i,
      /(^|\/)lib\/helmut\/dedup\.js$/i, /(^|\/)lib\/helmut\/crawler\.js$/i, /(^|\/)lib\/helmut\/landesfakten-abruf\.js$/i,
      /(^|\/)lib\/helmut\/sachsen-medienservice\.js$/i,
      /(^|\/)lib\/helmut\/google-news-hardening/i, /(^|\/)lib\/helmut\/sources\.js$/i,
      /(^|\/)lib\/helmut\/source-/i, /(^|\/)lib\/helmut\/sourceSafety/i,
      /(^|\/)lib\/helmut\/artikelkontext/i, /(^|\/)lib\/helmut\/herausgeber/i,
      /(^|\/)lib\/helmut\/(?:originaltexte|drucksachen-karte|quellentext-karte)\.js$/i,
      /(^|\/)lib\/helmut\/bundestag-artikelstand\.js$/i,
      /(^|\/)lib\/helmut\/berlin-artikelstand\.js$/i,
      /(^|\/)lib\/helmut\/artikelstand\.js$/i,
      /(^|\/)lib\/helmut\/quellen-/i, /(^|\/)lib\/helmut\/(?:quellenrechte|gdelt-suche|gdelt-themen|gdelt-hinweise)\.js$/i, /(^|\/)scripts\/wahlkreis-orte-bauen\.js$/i, /(^|\/)lib\/helmut\/dip/i,
      /(^|\/)lib\/helmut\/blob-relational/i, /(^|\/)lib\/helmut\/crawl-run-state/i,
      /(^|\/)lib\/helmut\/retention/i],
    suiten: [/^quellen/i, /^gdelt-/i, /^source/i, /^dedup/i, /^crawler/i, /^google-news/i, /^herausgeber/i,
      /^retention/i,
      /^artikel-abseits/i, /^artikelfehler-dreitage-test\.js$/i,
      /^artikelkontext/i, /^originaltexte-test\.js$/i, /^bundestag-artikelstand/i, /^berlin-artikelstand/i, /^dip-/i,
      /^quellentitel/i, /^incident-crawl/i, /^globalabruf/i,
      /^globalphase/i, /^shadow-/i, /^vorgang/i, /^seed-drift/i, /^seed-restore/i,
      /^anbieterausfall/i,
      /^abdeckungspruefung/i, /^betriebsabdeckung/i, /^cron-abdeckung/i, /^fach-parteiquellen/i, /^landesmodule-deutschland/i,
      /^sachsen-medienservice/i, /^parlamentsdaten-quellen/i, /^parlamentsbelege-produkt-test\.js$/i,
      /^berlin-(?:pardok|bezirksbeschluss)-/i, /^brandenburg-landtag-beschlussstand-test\.js$/i,
      /^brandenburg-landtag-vorgangsfrist-test\.js$/i, /^landesfakten-abruf-test\.js$/i, /^datenquellen-aktivierungsplan/i,
      /^neutrale-quellenzuordnung-plan/i, /^regionaler-profilbezug-test\.js$/i]
  },
  verstehen: {
    quelle: [/(^|\/)lib\/helmut\/understanding/i, /(^|\/)lib\/helmut\/verstehen/i,
      /(^|\/)lib\/helmut\/lazyUnderstanding/i, /(^|\/)lib\/helmut\/ko-/i,
      /(^|\/)lib\/helmut\/embedding/i],
    suiten: [/^understanding/i, /^verstehen/i, /^gate-/i, /^nachklassifikation/i, /^ko-/i,
      /^embedding/i]
  },
  profil: {
    quelle: [/(^|\/)lib\/helmut\/profil/i, /(^|\/)lib\/helmut\/profile-/i,
      /(^|\/)lib\/helmut\/accounts\.js$/i, /(^|\/)lib\/helmut\/provisioning/i,
      /(^|\/)lib\/helmut\/mandatsklasse/i, /(^|\/)lib\/helmut\/office\.js$/i],
    suiten: [/^profil/i, /^profile-/i, /^onboarding/i, /^provision/i, /^drei-profile/i,
      /^session-profil/i, /^mandatsklasse/i]
  },
  auth: {
    quelle: [/(^|\/)lib\/helmut\/auth/i, /(^|\/)lib\/helmut\/invite-mail/i,
      /(^|\/)lib\/helmut\/reset-timing/i, /(^|\/)lib\/helmut\/op03-/i],
    suiten: [/^auth/i, /^login/i, /^invite/i, /^reset-/i, /^passwort/i, /^tenant-/i, /^jwt-/i,
      /^op03-(?:buero-beleg|hosted-transport|kontowechsel)-test\.js$/i]
  },
  admin: {
    // Separate Verwaltung inkl. Paket und Adapter: vorhandene Admin-Vertragstests.
    // original-verwaltung-test.js ist ein historischer, an einen isolierten Branch
    // gebundener Integrationsversuch (bereits auf main rot). Er bleibt fuer manuelle
    // Diagnose und --extended erhalten, gehoert aber nicht ins verpflichtende CI.
    // Unbekannter Code bleibt fail closed und loest weiterhin die Vollpruefung aus.
    quelle: [/(^|\/)lib\/helmut\/admin/i, /(^|\/)lib\/helmut\/monitoring-webhook/i,
      /(^|\/)verwaltung\//i, /(^|\/)scripts\/original-verwaltung-/i,
      /(^|\/)scripts\/verwaltung-vorschau\.js$/i],
    suiten: [/^admin/i]
  },
  "matching-scoring": {
    quelle: [/(^|\/)lib\/helmut\/matching/i, /(^|\/)lib\/helmut\/scoring/i,
      /(^|\/)lib\/helmut\/relevanzordnung/i],
    suiten: [/^matching/i, /^scoring/i, /^relevanzordnung/i]
  },
  ui: {
    quelle: [/(^|\/)client\.js$/i, /(^|\/)styles\.css$/i, /(^|\/)index\.html$/i,
      /(^|\/)sw\.js$/i, /(^|\/)assets\//i, /(^|\/)lib\/helmut\/templates\//i,
      /(^|\/)lib\/helmut\/kalender\//i, /(^|\/)lib\/helmut\/push\.js$/i],
    suiten: [/-ui-test\.js$/i, /^helmut-tab-ui/i, /^splash-boot/i, /^orientation-lock/i,
      /^pwa-icon/i, /^kalender-ics/i, /^backend-refresh/i]
  },
  "landesmodule-pardok": {
    quelle: [/(^|\/)lib\/helmut\/landes/i, /(^|\/)landesparser/i, /(^|\/)pardok/i,
      /(^|\/)lib\/helmut\/berlin/i, /(^|\/)lib\/helmut\/brandenburg/i,
      /(^|\/)lib\/helmut\/bb-quellen-cutover/i],
    suiten: [/^landes/i, /^pardok/i, /^berlin/i, /^brandenburg/i, /^parlamentszusammensetzung/i,
      /^profilpaket-berlin/i, /^bb-quellen-cutover/i]
  },
  "warteschlange-pipeline": {
    quelle: [/(^|\/)lib\/helmut\/job-dispatch/i, /(^|\/)lib\/helmut\/jobqueue/i,
      /(^|\/)lib\/helmut\/queue-verbraucher/i, /(^|\/)lib\/helmut\/scalable-pipeline/i,
      /(^|\/)lib\/helmut\/worker-betrieb/i, /(^|\/)lib\/helmut\/source-demand/i,
      /(^|\/)lib\/helmut\/cron-/i, /(^|\/)lib\/helmut\/minimal-cron/i,
      /(^|\/)lib\/helmut\/outbox-relay/i, /(^|\/)lib\/helmut\/watchdog-state/i,
      /(^|\/)lib\/helmut\/pipeline-status/i, /(^|\/)lib\/helmut\/motor-health/i,
      /(^|\/)lib\/helmut\/rolling-health/i, /(^|\/)lib\/helmut\/health-axes/i,
      /(^|\/)lib\/helmut\/lauf-bilanz/i, /(^|\/)lib\/helmut\/pending-terminal/i],
    suiten: [/^jobqueue/i, /^jobdispatch/i, /^queue-/i, /^warteschlange/i, /^outbox-/i,
      /^pipeline-/i, /^cron-/i, /^worker-/i, /^scalable-pipeline/i, /^source-demand/i,
      /^selbstweck/i, /^minimal-cron/i, /^durchsatz-/i, /^motor-health/i, /^rolling-health/i,
      /^health-/i, /^lauf-bilanz/i, /^pending-terminal/i, /^verteilte-grenzen/i]
  },
  "datenbank-migration": {
    quelle: [/(^|\/)supabase\/migrations\//i],
    suiten: [/-datenbank-test\.js$/i, /^migrations-/i, /^op30-migrationskette/i, /^sprint6-/i]
  },
  prosa: {
    quelle: [/(^|\/)lib\/helmut\/prosa/i],
    suiten: [/^prosa/i]
  },
  b055: {
    quelle: [/(^|\/)lib\/helmut\/b055/i],
    suiten: [/^b055/i, /^github-b055/i]
  },
  "500-nachweis": {
    quelle: [/(^|\/)scripts\/500-themenplan(?:-test)?\.js$/, /(^|\/)lib\/helmut\/bereichsabnahme-500\.js$/,
      /(^|\/)(?:lib\/helmut|scripts)\/end500-/i,
      /(^|\/)(?:lib\/helmut|scripts)\/synthetik-500-eu-daybook-init(?:-test)?\.js$/i,
      /(^|\/)(?:lib\/helmut|scripts)\/synthetik-500-(?:kosten-(?:intents|admission|plan|zeit)|executor|provider-routen|review-receipt|ab-review-v2)(?:-test)?\.js$/,
      /(^|\/)(?:lib\/helmut|scripts)\/(?:knowledge-object-version|synthetik-500-(?:w-inventar|ko60-plan3))(?:-test)?\.js$/,
      /(^|\/)(?:lib\/helmut|scripts)\/realkohorte-500-/i,
      /(^|\/)lib\/helmut\/testkohorte/i, /(^|\/)lib\/helmut\/testfenster/i,
      /(^|\/)lib\/helmut\/testkosten/i, /(^|\/)lib\/helmut\/testnachweis/i,
      /(^|\/)lib\/helmut\/funktionstest/i, /(^|\/)lib\/helmut\/kapazitaet-500/i,
      /(^|\/)lib\/helmut\/verstehen-/i],
    suiten: [/^500-themenplan-test\.js$/, /^bereichsabnahme-500-test\.js$/,
      /^end500-/i,
      /^synthetik-500-eu-daybook-init-test\.js$/i,
      /^synthetik-500-(?:kosten-(?:intents|admission|plan|zeit)|executor|provider-routen|review-receipt|ab-review-v2)-test\.js$/,
      /^synthetik-500-ko60-plan3-test\.js$/,
      /^realkohorte-500-/i,
      /^testkohorte/i, /^test-kohorte/i, /^testfenster/i, /^testkosten/i, /^testnachweis/i,
      /^funktionstest/i, /^kapazitaet-500/i, /^verstehen-/i, /^github-.*500/i,
      /^github-null500/i, /^github-testfenster/i, /^github-briefingnachweis/i,
      /^github-privater-inhaltsnachweis/i, /^github-quellenkontext/i, /^github-direkt500/i]
  }
};

// ── „Fachlich relevant" (fail-closed). Dokumentation/Konfiguration ist NICHT relevant. ──────
const NICHT_RELEVANT = [
  /\.md$/i, /(^|\/)docs\//i, /(^|\/)audit\//i, /(^|\/)belege\//i, /(^|\/)archive\//i,
  /(^|\/)AGENTS\.md$/i, /(^|\/)CLAUDE\.md$/i, /(^|\/)README/i, /(^|\/)LICENSE/i,
  /(^|\/)\.git/i, /(^|\/)\.github\//i, /(^|\/)\.devcontainer\//i, /(^|\/)\.gitignore$/i,
  /(^|\/)package(-lock)?\.json$/i, /^[^/]+\.json$/i, /^lib\/helmut\/zeitplan\.json$/i, /(^|\/)\.env/i, /(^|\/)\.vscode\//i
];
const RELEVANT = [
  /(^|\/)lib\//i, /(^|\/)scripts\//i, /(^|\/)api\//i, /(^|\/)lambda\//i, /(^|\/)supabase\//i,
  /(^|\/)assets\//i, /(^|\/)verwaltung\//i, /(^|\/)server\.js$/i, /(^|\/)client\.js$/i, /(^|\/)sw\.js$/i,
  /(^|\/)styles\.css$/i, /(^|\/)index\.html$/i
];

function passt(datei, muster) {
  return muster.some((r) => r.test(datei));
}

// Dieser Prüfläufer hat seinen eigenen synthetischen CI-Schritt.
const NATIVE_AUTOMATION_TEST_RUNNER = "scripts/hetzner-native-automation-tests.py";

function istRelevant(datei) {
  if (datei === NATIVE_AUTOMATION_TEST_RUNNER || passt(datei, NICHT_RELEVANT)) return false;
  return passt(datei, RELEVANT);
}

// Wertet die geänderten Dateien aus. Liefert die betroffenen Bereiche, ob eine geteilte
// Kerndatei (querschnitt) geändert wurde, und die fachlich relevanten, aber nicht zuordenbaren
// Dateien (unbekannt — fail closed).
function analysiere(dateien) {
  const bereiche = new Set();
  let querschnitt = false;
  const unbekannt = [];

  for (const roh of dateien) {
    const datei = String(roh || "").trim();
    if (!datei) continue;
    if (passt(datei, KERN)) { querschnitt = true; continue; }
    const sammel = SAMMEL_DATEI_BEREICHE.find((s) => passt(datei, s.muster));
    if (sammel) { for (const b of sammel.bereiche) bereiche.add(b); continue; }
    let getroffen = false;
    for (const [name, def] of Object.entries(BEREICHE)) {
      if (passt(datei, def.quelle)) { bereiche.add(name); getroffen = true; }
    }
    // Geaenderte TESTdateien gehoeren ueber ihren Namen zu ihrem Bereich (z. B.
    // briefing-…-test.js -> Bereich briefing), damit eine Testaenderung nicht die
    // konservative Sammelmenge ausloest. Ein Test ohne Bereichstreffer bleibt unbekannt.
    if (!getroffen && /(-test\.js|gesamttest\.js)$/i.test(datei)) {
      const basis = datei.split("/").pop();
      for (const [name, def] of Object.entries(BEREICHE)) {
        if (passt(basis, def.suiten)) { bereiche.add(name); getroffen = true; }
      }
    }
    if (getroffen) continue;
    if (istRelevant(datei)) unbekannt.push(datei);
  }

  return { bereiche: [...bereiche].sort(), querschnitt, unbekannt: unbekannt.sort() };
}

// Die Suiten eines Bereichs (Dateinamen aus der gesammelten Liste).
function suitenFuerBereiche(alleSuiten, bereiche) {
  const muster = [];
  for (const b of bereiche) {
    const def = BEREICHE[b];
    if (!def) throw new Error(`Unbekannter Bereich: ${b}`);
    muster.push(...def.suiten);
  }
  return alleSuiten.filter((f) => passt(f, muster)).sort();
}

// Gesamtergebnis für geänderte Dateien: Bereiche, Konservativ-Flag, unbekannte Dateien und die
// auszuführenden Bereichs-Suiten OHNE die Standardmenge (keine Doppelläufe).
function bereichsSuiten(dateien, alleSuiten, standardSet) {
  const info = analysiere(dateien);
  let ziele = info.bereiche;
  let konservativ = false;
  if (info.querschnitt || info.unbekannt.length) {
    ziele = Object.keys(BEREICHE).sort();
    konservativ = true;
  }
  const alle = suitenFuerBereiche(alleSuiten, ziele);
  const suiten = alle.filter((f) => !standardSet.has(f));
  return { bereiche: info.bereiche, zielBereiche: ziele, konservativ,
    unbekannt: info.unbekannt, querschnitt: info.querschnitt, suiten };
}

// ── Ansicht (nur zur Kontrolle) ─────────────────────────────────────────────────────────────
if (require.main === module) {
  const fs = require("fs");
  const path = require("path");
  const ROOT = path.join(__dirname, "..");
  const alle = fs.readdirSync(path.join(ROOT, "scripts"))
    .filter((f) => f.endsWith("-test.js") || f.endsWith("gesamttest.js") || f === "p1-security-check.js")
    .sort();
  for (const name of Object.keys(BEREICHE).sort()) {
    const suiten = suitenFuerBereiche(alle, [name]);
    console.log(`${name.padEnd(24)} ${String(suiten.length).padStart(3)} Suiten`);
  }
}

module.exports = {
  BEREICHE, KERN, SAMMEL_DATEI_BEREICHE, NICHT_RELEVANT, RELEVANT, NATIVE_AUTOMATION_TEST_RUNNER,
  istRelevant, analysiere, suitenFuerBereiche, bereichsSuiten
};
