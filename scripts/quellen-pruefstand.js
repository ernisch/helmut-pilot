"use strict";

const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const { createHash, randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { chmodSync, existsSync, mkdtempSync, renameSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { once } = require("node:events");
const http = require("node:http");
const { performance } = require("node:perf_hooks");
const { Worker } = require("node:worker_threads");
const schutz = require("./lokaler-netzschutz");
// Der Prüfstand prüft Abruf, Warteschlange und Ausgabe mit erfundenen Antworten, nicht die Nutzungsrechte.
// Vor dem ersten Katalogzugriff, sonst wären die gesperrten Wege schon pausiert.
// Nur `live-plan` und `live-woche` bilden den heutigen Abrufplan ab und lassen die Rechteliste unverändert aktiv.
const livePlan = ["live-plan", "live-woche"].includes(process.argv[2]) && require("./fixtures/" + process.argv[2]);
if (!livePlan) require("./fixtures/quellenrechte-offen")({ simuliertesNetz: true });
// GDELT behält geladene Dateien im Temp-Ordner. Ein eigener Ordner je Lauf verhindert, dass ein früherer Lauf antwortet.
const eigenesTemp = livePlan ? mkdtempSync(join(tmpdir(), `helmut-${process.argv[2]}-`)) : null;
if (eigenesTemp) {
  process.env.TMPDIR = eigenesTemp;
  // Gelöscht wird nur der selbst angelegte Ordner, nie der Ordner, auf den TMPDIR gerade zeigt. Das gilt auch nach einem frühen Abbruch.
  process.once("exit", () => rmSync(eigenesTemp, { recursive: true, force: true }));
}
const stoerungen = require("./lokal-umgebung/stoerungen");
const { erstelleBericht, formatiereBericht, formatiereSiebentage } = require("./quellen-pruefstand-bericht");
const tagesbetrieb = require("../lib/helmut/quellen-tagesbetrieb");

const TAG = 86400000;
const terminkonfig = require("../lib/helmut/zeitplan.json");
const { FENSTER_SEKUNDEN } = require("../lib/helmut/quellen-arbeitsfenster");
const pruefzeiten = ["2026-11-19", "2026-11-20"];
const auftragsAbbruch = process.argv[2] === "worker-auftragsabbruch";
const prozessWiederanlauf = process.argv[2] === "worker-prozess-wiederanlauf" || auftragsAbbruch;
const artikelLuecke = process.argv[2] === "morgen-artikelluecke" || prozessWiederanlauf;
const pilotMorgenAusfall = process.argv[2] === "pilot-morgen-15dez-ausfall";
const pilotMorgenTeilfeed = process.argv[2] === "pilot-morgen-15dez-teilfeed";
const pilotMorgen15 = process.argv[2] === "pilot-morgen-15dez" || pilotMorgenAusfall || pilotMorgenTeilfeed;
const pilotMorgen = process.argv[2] === "pilot-morgen" || pilotMorgen15;
const zweiMandateTeilmorgen = process.argv[2] === "zwei-mandate-teilmorgen";
const zweiMandate = process.argv[2] === "zwei-mandate-morgen" || zweiMandateTeilmorgen;
const betriebstag = process.argv[2] === "pilot-betriebstag" && require("./fixtures/pilot-betriebstag");
const siebentage = process.argv[2] === "pilot-siebentage" && require("./fixtures/pilot-siebentage");
const paketerholung = (process.argv[2] === "pilot-paketerholung" || siebentage) && require("./fixtures/pilot-paketerholung");
const pflichtquellen = process.argv[2] === "pilot-pflichtquellen";
const dreitage = (process.argv[2] === "pilot-dreitage" || betriebstag || paketerholung || pflichtquellen) && require("./fixtures/pilot-dreitage");
// 35 amtliche Feeds, fünf Terminwege und DIP. Die drei Feeds mit eigenem Format prüft ihr eigener Test (fixtures/quellen-pruefstand.js).
const PILOT_PFLICHTWEGE = 42;
const pilotfolge = process.argv[2] === "pilottage" || Boolean(dreitage);
const pilottag = process.argv[2] === "pilottag" || pilotfolge;
const saubererMorgen = process.argv[2] === "sauberer-morgen" || artikelLuecke || pilottag || pilotMorgen || zweiMandate || Boolean(livePlan);
const abnahmeAbgeschlossen = pilottag ? "Tagesabnahme abgeschlossen" : "Morgenabnahme abgeschlossen";
const ki503 = process.env.HELMUT_LOKAL_KI_ERWARTUNG;
const monat = process.argv[2] === "monat-mit-altbestand";
const monatsbestand = monat && require("./fixtures/quellen-monatsbestand");
const wiederanlauf = monat || process.argv[2] === "wiederanlauf";
const kapazitaetsprobe = !saubererMorgen && !wiederanlauf;
// Läufe mit eigenem Katalog bekommen die erlaubten Wege ihrer Pflichtbereiche. Die übrigen bringen sie selbst mit.
const mitPflichtwegen = (saubererMorgen || (wiederanlauf && !monat)) && !livePlan && !dreitage && !pilotMorgen15 && !zweiMandateTeilmorgen;
const { PFLICHTBEREICHE, PFLICHTWEGE, pflichtabrufe } = require("./fixtures/pflichtabrufe");
const szenarioTage = livePlan ? [...livePlan.tage] : dreitage ? dreitage.tage : monat ? monatsbestand.tage : wiederanlauf ? ["2026-11-23", "2026-11-24", "2026-11-25"]
  : pilotMorgen ? [pilotMorgen15 ? "2026-12-15" : "2026-12-11"] : (pilotfolge || zweiMandate) ? ["2026-11-23", "2026-11-24"] : saubererMorgen ? pruefzeiten.slice(0, 1) : pruefzeiten;
const kiModi = require("./lokal-umgebung/ki-modi");
const azure = kiModi.azureVermittlung();
assert(!azure || process.argv[2] === "sauberer-morgen", "Echte KI nur für den frischen synthetischen Morgen");
const tageslimit = azure ? azure.budgetMicroUsd / 1e6 : kiModi.parseTageslimit(process.env.HELMUT_LOKAL_KI_TAGESLIMIT_USD) ?? (betriebstag ? 2 : 1);
// Die isolierte Produktbuchung reserviert den kompletten Modellkontext.
// Echte Testausgaben begrenzt ausschließlich der separate Azure-Vermittler.
const lokalesBuchLimit = azure ? Math.max(tageslimit, 0.25) : tageslimit;

async function sichereVorabendbelege(db, pfade, tag) {
  const { toCrawlerSource } = require("../lib/helmut/quellenarchitektur/source-mode");
  const { speicher } = require("../lib/helmut/quellen-faelligkeit");
  const { erzeugePlanungsrest } = require("../lib/helmut/quellen-planungsrest");
  const vorabend = require("../lib/helmut/briefing-frische").berlinTagVerschieben(tag, -1);
  const faellig = vorabend + "T20:00:00.000Z";
  const gelesen = Date.parse(faellig) + 60000;
  const request = db.storage.supabaseRequest;
  const storeId = "main";
  const belegSpeicher = speicher({ request, storeId });
  const journal = erzeugePlanungsrest({ request, storeId });
  const plan = pfade.map(pfad => ({
    jobType: "source_fetch", priority: 100, tenantId: null, maxAttempts: 3,
    dueAt: faellig, freshnessWindow: vorabend + "T00Z",
    idempotencyKey: `source_fetch|fixture-15dez|${pfad.id}|${vorabend}`,
    payload: { art: "geteilt", quelle: toCrawlerSource(pfad) }
  }));
  let manifest = await journal.sichereManifest(vorabend, { auftraege: plan });
  assert.equal(manifest.auftraege.length, plan.length);
  const jobs = plan.map(auftrag => ({
    id: randomUUID(), job_type: auftrag.jobType, status: "erledigt", freshness_window: auftrag.freshnessWindow,
    idempotency_key: auftrag.idempotencyKey, priority: auftrag.priority, tenant_id: null,
    due_at: auftrag.dueAt, first_due_at: auftrag.dueAt, finished_at: new Date(gelesen + 1000).toISOString(),
    payload: auftrag.payload
  }));
  await request("/rest/v1/helmut_jobs", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(jobs) });
  for (const job of jobs) {
    await belegSpeicher.sichern({ id: job.id, tenantId: null, firstDueAt: faellig, payload: job.payload },
      { art: "keine-funde", rohIds: [], analyse: [] }, gelesen);
    manifest = await journal.bewegeCursor(vorabend, manifest, manifest.cursor + 1);
  }
  assert.equal(manifest.zustand, "fertig");
  note("Synthetische Vorabendbelege im bestätigten Quellenplan", "simulation",
    `${jobs.length} ergänzende Quellenquittungen als Vorbedingung für die Kundenausgabe`);
}

function setzeTerminaleArtikelLuecke(db, tag) {
  // Nur im frisch angelegten Fixture-Speicher. Den echten DIP-Beleg und seine
  // erfolgreiche Analyse erhalten und einen zweiten terminalen Auftrag binden.
  const { hash } = require("../lib/helmut/briefing-speicher");
  const { einzelArtikelAuftrag } = require("../lib/helmut/scalable-pipeline");
  const zeilen = JSON.parse(db.psql(`select coalesce(json_agg(row_to_json(beleg)), '[]') from (
    select s.id, s.data from public.helmut_store s
    join public.helmut_jobs j on s.id = 'main-quellenfaelligkeit-' || j.id
    where j.job_type = 'source_fetch' and j.priority between 35 and 50
      and j.payload->'quelle'->>'id' = 'dip'
      and j.first_due_at >= to_timestamp(${tagesbeginn(tag) / 1000})
      and j.first_due_at < to_timestamp(${tagesende(tag) / 1000})
      and s.data->'ergebnis'->>'art' in ('rohfassungen', 'teilweise')
      and jsonb_array_length(s.data->'ergebnis'->'analyse') = 1 limit 2) beleg`));
  assert.equal(zeilen.length, 1, "Genau ein bestätigter Pflichtabruf mit erfolgreicher Analyse erwartet");
  const [{ id, data: { belegHash, ...basis } }] = zeilen;
  const { ergebnis } = basis;
  const rohId = `rd-${hash("fixture-pflichtartikel-fehlgeschlagen")}`;
  const stand = hash("fixture-pflichtartikel-stand");
  const jobId = randomUUID();
  const auftrag = einzelArtikelAuftrag({ id: rohId, stand, fenster: basis.bestaetigtAm.slice(0, 10) + "T00Z" });
  ergebnis.rohIds.push(rohId);
  ergebnis.analyse.push({ rohId, stand, jobId });
  const literal = wert => `'${wert.replaceAll("'", "''")}'`;
  const geaendert = db.psql(`with fehler as (
    insert into public.helmut_jobs
      (id, job_type, idempotency_key, freshness_window, status, attempts, max_attempts, last_error, finished_at, payload)
    values ('${jobId}', 'document_understanding', ${literal(auftrag.idempotencyKey)}, ${literal(auftrag.freshnessWindow)},
      'fehlgeschlagen', 3, 3, 'artikel-pruefung-fehlgeschlagen: skipped-failed', now(), ${literal(JSON.stringify(auftrag.payload))})
    returning id)
    update public.helmut_store set data = ${literal(JSON.stringify({ ...basis, belegHash: hash(basis) }))}
    where id = ${literal(id)} and data->>'belegHash' = ${literal(belegHash)} and exists (select 1 from fehler) returning id`);
  assert.equal(geaendert, id, "Terminaler Pflichtartikel muss an den ursprünglichen Beleg gebunden sein");
}
const stoertag = monat ? monatsbestand.stoertage : paketerholung ? szenarioTage[0]
  : wiederanlauf ? szenarioTage[1] : dreitage && !betriebstag && !pflichtquellen ? szenarioTage[2] : null;
const optionalerStoertag = monat ? "2026-11-26" : null;
const betriebstagFuer = tag => tagesbetrieb.betriebstag(Date.parse(`${tag}T12:00:00Z`));
const tagesbeginn = tag => betriebstagFuer(tag).startMs;
const tagesende = tag => betriebstagFuer(tag).endeMs;
const utcFensterTag = tag => new Date(tagesbeginn(tag)).toISOString().slice(0, 10);
const START = tagesbeginn(szenarioTage[0]);
const konfiguration = {
  node: process.version, mandatsprofile: zweiMandate ? 2 : 1,
  fenster: tagesbetrieb.MAX_FENSTER, fensterSekunden: FENSTER_SEKUNDEN, originalReservierungen: 16,
  googleReservierungenJeMinute: 30, modellTageslimitUsd: lokalesBuchLimit, modellGesamtlimitUsd: azure ? lokalesBuchLimit : betriebstag ? 60 : 30,
  ...(azure ? { externesTestlimitUsd: tageslimit } : {}),
  arbeitstage: szenarioTage, historischWartendZuBeginn: dreitage ? 1 : monat ? 685 : kapazitaetsprobe ? 754 : 0,
  transportMillisekunden: { google: 2000, modell: azure ? null : 2000, sonstige: 1000 },
  externeQuellenabrufe: 0, externeAbrufe: azure ? null : 0, bezahlteModellaufrufe: azure ? null : 0,
  modellantworten: azure ? "testressource (Zaehler im separaten Budgetbeleg)" : "simuliert"
};
const abweichungen = [
  ...(kapazitaetsprobe ? ["Bereinigter Mengen- und Protokollmix. Die 754 gemessenen wartenden Aufträge dienen als synthetischer Startbestand. In Production war dies ein nachgelagerter Snapshot."] : []),
  "Diese Simulation misst keine Produktivwerte für Dienststarts, Ressourcenlimits, Timerzustellung, DNS, TLS oder Netzlatenz.",
  "Die verwaltete Datenbank und ihr Pooler werden durch isoliertes PostgreSQL/PostgREST mit ausgewählten Vertragsmigrationen angenähert.",
  azure ? "Modellantworten kommen über die getrennte Azure-Testressource. Mandat, Quellen und Datenbankinhalt sind synthetisch."
    : "Modellantworten und Tokenverbrauch kommen aus einem lokalen Fixture. Der DIP-Abruf erhält eine an seinen Titel gebundene Modelltestantwort. Semantik, reale Tokenkosten und Modelllatenz bleiben offen.",
  "Nicht belegte Mandats-, Modell-, Abruf- und Dispatch-Overrides werden durch den getesteten Code-Standard oder ausgewiesene Fixture-Flags ersetzt."
];
const pruefungen = [];
const tage = [];
let vergleich;
const note = (name, status, beleg, art = "produktionscode") => pruefungen.push({ name, status, beleg, art });

function uhrStart(pfad) {
  assert(pfad && existsSync(pfad), "Kontrollierte Datenbankuhr fehlt");
  let millis = START;
  const Echtzeit = globalThis.Date;
  const ersatz = new Proxy(Echtzeit, {
    get(target, property, receiver) { return property === "now" ? () => millis : Reflect.get(target, property, receiver); },
    construct(target, args, targetClass) { return Reflect.construct(target, args.length ? args : [millis], targetClass); },
    apply() { return new Echtzeit(millis).toString(); }
  });
  globalThis.Date = ersatz;
  function setze(zeit) {
    const sekunde = Math.floor(millis / 1000);
    millis = zeit;
    if (Math.floor(zeit / 1000) !== sekunde || zeit === START) {
      writeFileSync(pfad + ".tmp", new Echtzeit(zeit).toISOString().slice(0, 19).replace("T", " ") + "\n", { mode: 0o644 });
      chmodSync(pfad + ".tmp", 0o644);
      renameSync(pfad + ".tmp", pfad);
    }
  }
  setze(START);
  return { now: () => millis, setze, stoppe: () => { globalThis.Date = Echtzeit; } };
}

function sekunde(iso) { return Math.floor(Date.parse(iso) / 1000); }

function setzeVertrag(fixture) {
  const route = { provider: "azure", responsesUrl: fixture.AZURE + "/openai/v1/responses", model: azure?.model || "gpt-5-mini" };
  Object.assign(process.env, {
    HELMUT_SOURCE_MODE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_SCALABLE_PIPELINE: "on",
    HELMUT_CRAWL_EXECUTOR: "hetzner", HELMUT_EXEC_LOCATION: "hetzner-de", HELMUT_SOURCE_TELEMETRY: "on",
    HELMUT_QUELLEN_FENSTER_TAG: "8", HELMUT_QUELLEN_SEKUNDEN_TAG: "2400", HELMUT_ORIGINALABRUFE_TAG: "16",
    HELMUT_ANBIETER_STEUERUNG: "on",
    HELMUT_KLASSEN_GRENZEN: "on", HELMUT_JOB_DISPATCH_MODE: "off", HELMUT_TESTKOHORTE_QUELLEN: "aktiv",
    ...(monat || azure || betriebstag ? { HELMUT_MAX_LLM_CALLS_PER_DAY: azure || betriebstag ? "300" : "100" } : {}),
    HELMUT_V3_STORE: "1", HELMUT_BRIEFING_FRISCHE: "on", HELMUT_VERSTEHEN_CAS: "on",
    ...(!kapazitaetsprobe ? { HELMUT_V3_MATCHING: "on" } : {}),
    HELMUT_BETRIEBSKOSTENVERTRAG_JSON: JSON.stringify({
      version: 1, profileId: fixture.mandat.id, startsAt: "2026-11-01T00:00:00.000Z",
      // Lokale Pruefung "ausgeschoepftes Kostenlimit": der ECHTE Kostenvertrag entscheidet mit kleinerer Tagesgrenze.
      dailyLimitUsd: lokalesBuchLimit, totalLimitUsd: azure ? lokalesBuchLimit : betriebstag ? 60 : 30, route
    }),
    AZURE_OPENAI_ENDPOINT: fixture.AZURE, AZURE_OPENAI_KEY: randomUUID(), AZURE_OPENAI_DEPLOYMENT: route.model,
    DIP_API_KEY: randomUUID(), CRON_SECRET: randomUUID(),
    ...(livePlan ? livePlan.UMGEBUNG : {})
  });
  konfiguration.flags = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    key.startsWith("HELMUT_") && /(ARBEITSFENSTER|SCALABLE_PIPELINE|CRAWL_EXECUTOR|EXEC_LOCATION|SOURCE_TELEMETRY|QUELLEN_FENSTER_TAG|QUELLEN_SEKUNDEN_TAG|ORIGINALABRUFE_TAG|ANBIETER_STEUERUNG|KLASSEN_GRENZEN|JOB_DISPATCH_MODE|SOURCE_MODE|V3_STORE|V3_MATCHING|BRIEFING_FRISCHE|VERSTEHEN_CAS|TESTKOHORTE_QUELLEN)$/.test(key)));
}

function google(job) {
  // Nur Testdaten: Der Abruf von Google ist seit Abbauplan Schritt D entfernt, solche Aufträge enden ohne Abruf.
  const wege = require("../lib/helmut/source-demand").abrufwege(job.payload.quelle);
  return wege.length > 0 && wege.every(weg => /^(https?:\/\/)?news\.google\.com\//i.test(weg));
}

async function seedRueckstand(storage, profil) {
  const demand = require("../lib/helmut/source-demand");
  const { fristen } = require("../lib/helmut/quellen-faelligkeit");
  const { getSourcesForProfile } = require("../lib/helmut/scheduler");
  const cache = {};
  const rueckstand = [];
  for (let offset = 5; offset >= 1; offset--) {
    const { auftraege, fehlerhafteProfile } = await demand.kompiliereQuellenbedarf({
      profile: [profil], jetztMs: START - offset * TAG,
      quellenFuerProfil: p => getSourcesForProfile(p, { planCache: cache })
    });
    assert.deepEqual(fehlerhafteProfile, []);
    for (const job of auftraege.filter(j => j.payload.art === "geteilt" && google(j))) {
      rueckstand.push({ ...job, payload: { ...job.payload, faelligkeit: fristen(job, job.dueAt) } });
    }
  }
  if (rueckstand.length < 754) {
    const { auftraege } = await demand.kompiliereQuellenbedarf({
      profile: [profil], jetztMs: START - 6 * TAG,
      quellenFuerProfil: p => getSourcesForProfile(p, { planCache: cache })
    });
    const extra = auftraege.filter(j => j.payload.art === "geteilt" && google(j));
    rueckstand.unshift(...extra.map(job => ({ ...job, payload: { ...job.payload, faelligkeit: fristen(job, job.dueAt) } })));
  }
  assert(rueckstand.length >= 754, "Synthetische Katalogwege fehlen für den Rückstand");
  const auftraege = rueckstand.slice(-754);
  for (let i = 0; i < auftraege.length; i += 12) {
    const results = await Promise.all(auftraege.slice(i, i + 12).map(job => storage.jobQueueEnqueue(job)));
    assert(results.every(r => r.verfuegbar && r.neu), "Rückstandseinreihung unbestätigt");
  }
  assert(cache.plan?.aktiv.length > 0, "Relationaler Quellenplan fehlt");
}

async function startApp() {
  const server = http.createServer(require("../api/index"));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const basis = `http://127.0.0.1:${server.address().port}`;
  return {
    async cron(path, autorisiert = true) {
      const response = await fetch(basis + path, {
        headers: autorisiert ? { authorization: `Bearer ${process.env.CRON_SECRET}` } : {},
        signal: AbortSignal.timeout(60000)
      });
      return { status: response.status, data: await response.json() };
    },
    async stoppe() {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  };
}

async function leseKundenausgabe(app, profil) {
  const r = await app.cron(`/api/cron/briefing-nachweis?mandat=${encodeURIComponent(profil.id)}`);
  assert.equal(r.status, 200, "Gespeicherte Kundenausgabe nicht rücklesbar");
  return r.data;
}

async function leseKundenstart(app, profil) {
  const r = await app.cron(`/api/app/start?politicianId=${encodeURIComponent(profil.id)}`, false);
  assert.equal(r.status, 200, "Lokaler Kundenstart nicht rücklesbar");
  assert.equal(r.data.profile?.id, profil.id, "Kundenstart weicht vom lokalen Mandat ab");
  return r.data.briefing;
}

async function leseRegulaeresMorgenpaket(app, profil) {
  const r = await app.cron(`/api/briefing/latest?politicianId=${encodeURIComponent(profil.id)}`, false);
  assert.equal(r.status, 200, "Regulärer Kundenleser nicht erreichbar");
  return r.data;
}

function sichereAzureKundenausgabe(stand, profil, zeitMs, tag) {
  const pfad = process.env.HELMUT_QUELLEN_PRUEFBERICHT;
  if (!pfad) return;
  const { html } = require("./lib/briefing-ansichten")(stand, new Date(zeitMs).toISOString(), profil);
  const teile = [["Lage", html.lage], ["Radar", html.radar], ["Morgenbriefing", html.briefing]];
  const stil = "body{font:16px/1.6 system-ui,sans-serif;max-width:65rem;margin:auto;padding:2rem;color:#17282d}"
    + "main>section{border-top:1px solid #d5dddd;padding:1rem 0}svg{width:1em;height:1em}a{color:#145876}button{font:inherit}"
    + "article,.radar2-card{display:block;border:1px solid #d5dddd;margin:.75rem 0;padding:.75rem}p{max-width:75ch}";
  writeFileSync(`${pfad}.kundenausgabe-${tag}.html`, `<!doctype html><html lang="de"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>HELMUT · Synthetische Azure-Abnahme</title><style>${stil}</style>
<main><h1>HELMUT · Synthetische Azure-Abnahme</h1>
<p>Virtueller Morgen am ${tag}, 07:30 Uhr Berliner Zeit. Mandat, Quellen und politische Fallinhalte sind synthetisch.
Der Kundenstand stammt aus dem lokalen Rücklesen nach der Verarbeitung mit dem getrennten Azure-Testdeployment.</p>
${teile.map(([titel, darstellung]) => `<section><h2>${titel}</h2>${darstellung}</section>`).join("\n")}</main></html>`,
  { flag: "wx", mode: 0o600 });
}

function kundenstand(stand, zeitMs, tag, profil) {
  const kopf = stand.currentHelmutState;
  const radar = stand.currentRadarState?.anzeige || stand.currentRadarState;
  const { pilotmeldung } = require("./fixtures/quellen-pruefstand");
  const { fachinhalt, html } = require("./lib/briefing-ansichten")(stand, new Date(zeitMs).toISOString(), profil || null, Boolean(betriebstag || paketerholung));
  if (paketerholung && profil) paketerholung.sichereAnsichten(html, zeitMs);
  const Q = require("./lib/quellenluecke");
  const konkreteLuecken = zweiMandateTeilmorgen || pilotMorgenAusfall || pilotMorgenTeilfeed || paketerholung;
  const informationsluecken = konkreteLuecken ? require("../lib/helmut/morgen-abdeckung").luecken(kopf?.versorgung) : [];
  return {
    gelesenAm: new Date(zeitMs).toISOString(),
    paket: stand.paketStatus?.zustand ?? null, gebunden: stand.paketStatus?.quittungGebunden === true,
    vollstaendig: stand.paketStatus?.vollstaendig === true,
    paketErzeugtAm: stand.gespeicherterNachweis?.erzeugtAm ?? null,
    paketHash: stand.gespeicherterNachweis?.inhaltHash ?? null,
    briefing: { status: kopf?.status ?? null, leerzustand: kopf?.emptyState?.kind ?? null,
      hatTagesanlass: Boolean(kopf?.tagesAnlass), sichtbarerFachinhalt: fachinhalt.briefing,
      quellenluecke: Q.quellenluecke(kopf, stand.paketStatus?.fehler), nurStandSichtbar: Q.nurStandSichtbar(html.briefing, kopf),
      standBefund: Q.lueckentext(html.briefing, kopf),
      ...(konkreteLuecken ? { informationsluecken } : {}),
      ...(dreitage ? { artikelLuecken: kopf?.versorgung?.artikelLuecken || 0 } : {}),
      ...(paketerholung ? { prioritaeten: kopf?.primaryItem ? 1 + (kopf.items?.length || 0) : 0,
        versorgung: { version: kopf?.versorgung?.version ?? null, zustand: kopf?.versorgung?.zustand ?? null },
        art: kopf?.tagesAnlass?.art ?? null, original: kopf?.primaryItem?.sourceUrl ?? null,
        belegSichtbar: Boolean(kopf?.primaryItem?.sourceUrl && html.briefing.includes(kopf.primaryItem.sourceUrl)),
        mandatsbezugSichtbar: html.briefing.includes("betrifft Ihren Hauptausschuss Arbeit und Soziales") } : {}) },
    lage: { absaetze: stand.lageBriefing?.paragraphs?.length || 0,
      sichtbareVorgaenge: fachinhalt.lage, tagesmeldungSichtbar: html.lage.includes(pilotmeldung(tag).url),
      ...(paketerholung && !siebentage ? { ueberweisung: paketerholung.sichtUeberweisung(html.lage) } : {}) },
    radar: { vorhanden: Boolean(radar), status: radar?.status ?? null,
      letzterBeleg: radar?.lastUpdated ?? null, sichtbareSignale: fachinhalt.radar,
      sichtbaresAusschussoriginal: (radar?.environment?.committees || []).some(i =>
        i.publishedAt === tag && i.beobachtungsBeleg?.art === "geplanter-ausschusstermin"
        && i.sourceUrl?.startsWith("https://www.bundestag.de/resource/blob/")
        && html.radar.includes(i.sourceUrl)) },
    ...((betriebstag || paketerholung) ? { buero: (betriebstag || require("./fixtures/pilot-betriebstag")).buero(stand, html.buero) } : {}),
    fehler: stand.paketStatus?.fehler || []
  };
}

function termine(pfad) {
  return terminkonfig.crons.filter(cron => pfad.test(cron.path)).flatMap(({ path, schedule }) => {
    const [minuten, stunden, ...rest] = schedule.split(" ");
    assert.deepEqual(rest, ["*", "*", "*"], "Cron-Ausdruck des Prüfstands weicht ab");
    const ms = minuten === "*/15" ? [0, 15, 30, 45] : minuten.split(",").map(Number);
    const hs = stunden === "*" ? Array.from({ length: 24 }, (_, i) => i) : stunden.split(",").map(Number);
    return hs.flatMap(h => ms.map(m => ({ path, zeit: [h, m].map(n => String(n).padStart(2, "0")).join(":") })));
  }).sort((a, b) => a.zeit.localeCompare(b.zeit));
}

function workerTermine(tag) {
  const tagStart = tagesbeginn(tag);
  return Array.from({ length: tagesbetrieb.MAX_FENSTER }, (_, index) => {
    const termin = tagStart + index * (TAG / tagesbetrieb.MAX_FENSTER);
    const treffer = tagesbetrieb.quellenslot(termin);
    return treffer ? { zeit: treffer.slot, termin, path: "worker.js", worker: true } : null;
  }).filter(Boolean);
}

async function messung(db, tag, start, laeufe, uhr, transport, mandat, katalog, laufzeitMs) {
  const storage = db.storage;
  const journal = require("../lib/helmut/quellen-planungsrest").erzeugePlanungsrest({
    request: storage.supabaseRequest, storeId: process.env.HELMUT_SUPABASE_STORE_ID || "main"
  });
  const manifest = await journal.lesen(tag);
  const abgleich = await require("../lib/helmut/quellenarchitektur/faelligkeitsabgleich")
    .lese({ catalog: katalog, profiles: [mandat], jetztMs: uhr.now() });
  const plan = (manifest?.auftraege || []).filter(j => j.jobType === "source_fetch");
  const planbeleg = dreitage && dreitage.planbeleg(plan);
  const mitBefund = new Map(abgleich.faelligkeiten.map(j => [j.kennung, j]));
  const schluessel = value => require("../lib/helmut/briefing-speicher").hash(value);
  const quellen = plan.map(j => {
    const b = mitBefund.get(schluessel(j.idempotencyKey));
    return { quelle: j.payload.quelle.id, anbieter: google(j) ? "google" : j.payload.quelle.crawlMethod,
      neu: j.payload.art !== "person-archiv" || j.freshnessWindow.startsWith(tag),
      ...(b || { abruf: "fehlt", produkt: "ausstehend", grund: "queue_eintrag_fehlt" }) };
  });
  const gruppen = await queue(db, tag);
  const konten = await db.psql(`select coalesce(sum(verbraucht) filter (where schluessel='google|news|quellenabruf' and fensterart='minute'),0),
    coalesce(sum(verbraucht) filter (where schluessel='quellenarbeit|originalabrufe' and fensterart='tag'),0),
    coalesce(sum(verbraucht) filter (where schluessel='quellenarbeit|fenster' and fensterart='tag'),0)
    from public.helmut_anbieter_fenster where fenster_start >= '${tag}'::date and fenster_start < '${tag}'::date + 1`);
  const [googleReservierungen, originalReservierungen, fenster] = konten.trim().split("|").map(Number);
  assert([googleReservierungen, originalReservierungen, fenster].every(Number.isSafeInteger));
  const heute = quellen.filter(q => q.neu);
  const morgen = heute.filter(q => q.morgenbriefingFrist);
  const originalAbrufe = [...transport.proOriginal].filter(([adresse]) => adresse.startsWith(tag + "|"));
  const ausgaben = await storage.listRenderedBriefingsV3ForTenants([mandat.id], ["lage", "mandatsbriefing", "morgenlage"], tag);
  const folgearbeit = JSON.parse(db.psql(`select coalesce(jsonb_agg(to_jsonb(bilanz)), '[]'::jsonb) from (
    select job_type, status, split_part(last_error, ':', 1) as grund, count(*) as anzahl
    from public.helmut_jobs where job_type <> 'source_fetch'
      and first_due_at >= to_timestamp(${tagesbeginn(tag) / 1000})
      and first_due_at < to_timestamp(${tagesende(tag) / 1000})
    group by job_type, status, grund order by job_type, status, grund) bilanz`));
  const dipAnalyse = JSON.parse(db.psql(`select coalesce(jsonb_agg(jsonb_build_object(
      'status', a.status, 'prioritaet', a.priority, 'grund', a.last_error, 'fertigAm', a.finished_at)), '[]'::jsonb)
    from public.helmut_jobs s
    join public.helmut_store b on b.id = 'main-quellenfaelligkeit-' || s.id
    cross join lateral jsonb_array_elements(b.data#>'{ergebnis,analyse}') beleg
    left join public.helmut_jobs a on a.id::text = beleg->>'jobId'
    where s.job_type = 'source_fetch' and s.payload->'quelle'->>'id' = 'dip'
      and s.first_due_at >= to_timestamp(${tagesbeginn(tag) / 1000})
      and s.first_due_at < to_timestamp(${tagesende(tag) / 1000})`));
  return {
    tag, bedarf: pilottag || wiederanlauf || pilotMorgen ? heute.length : (tag === pruefzeiten[0] ? 162 : 161) + (mitPflichtwegen ? PFLICHTWEGE.length : 0),
    eingeplant: heute.length - heute.filter(q => q.abruf === "fehlt").length,
    technischErledigt: gruppen.erledigt, fristgerecht: heute.filter(q => !q.grund && !q.verspaetet && q.belegHash).length,
    blockiert: heute.filter(q => q.abruf === "gesperrt" || /(?:http[- ](?:429|503)|verbindungsabbruch)/i.test(q.blocker || "")).length,
    vertagt: heute.filter(q => q.abruf === "voruebergehend_blockiert").length,
    googleBedarf: pilottag || wiederanlauf || pilotMorgen ? heute.filter(q => q.anbieter === "google").length : tag === pruefzeiten[0] ? 145 : 144,
    googleErledigt: gruppen.googleErledigt, googleReservierungen,
    googleAbschluesseGesamt: gruppen.googleAbschluesseGesamt,
    originalReservierungen, fenster, laufzeitMs: Math.round(laufzeitMs),
    verschiedeneOriginaladressen: originalAbrufe.length,
    wiederholteOriginalabrufe: originalAbrufe.reduce((sum, [, n]) => sum + n - 1, 0),
    simulierteArbeitszeitMs: laeufe.reduce((sum, r) => sum + r.simulierteMs, 0),
    rueckstandBeginn: start.offen, rueckstandEnde: gruppen.offen, historischErledigt: gruppen.historischErledigt,
    lageFrist: morgen.length === 6 && morgen.every(q => !q.verspaetet && !q.grund && q.produkt === "mandatspaket_belegt"),
    briefingFrist: morgen.length === 6 && morgen.every(q => q.grund !== "morgenpaket_verspaetet" && q.produkt === "mandatspaket_belegt"),
    ausgaben: ausgaben.map(({ slot, generated_at }) => ({ slot, generated_at })),
    planluecken: abgleich.planluecken, luecken: abgleich.luecken,
    alteFaelligkeiten: abgleich.faelligkeiten.filter(q => !q.aktuell),
    httpAnfragen: Object.fromEntries([...transport.zaehler].filter(([k]) => k.startsWith(tag + "|"))
      .map(([k, n]) => [k.split("|")[1], n])),
    laeufe, folgearbeit, dipAnalyse, quellen, ...(dreitage ? { planbeleg } : {})
  };
}

async function queue(db, tag) {
  const auszug = await db.psql(`with quellen as (
    select status,
      first_due_at >= to_timestamp(${tagesbeginn(tag) / 1000})
        and first_due_at < to_timestamp(${tagesende(tag) / 1000}) as heute,
      finished_at >= to_timestamp(${tagesbeginn(tag) / 1000})
        and finished_at < to_timestamp(${tagesende(tag) / 1000}) and status = 'erledigt' as abgeschlossen,
      (payload->'quelle'->>'url' like 'https://news.google.com/%'
        or payload->'quelle'->>'rssUrl' like 'https://news.google.com/%') as google
    from public.helmut_jobs where job_type='source_fetch')
    select count(*) filter (where status <> 'erledigt'),
      count(*) filter (where heute and abgeschlossen), count(*) filter (where heute and abgeschlossen and google),
      count(*) filter (where not heute and abgeschlossen), count(*) filter (where abgeschlossen and google)
    from quellen`);
  const [offen, erledigt, googleErledigt, historischErledigt, googleAbschluesseGesamt] = auszug.trim().split("|").map(Number);
  assert([offen, erledigt, googleErledigt, historischErledigt, googleAbschluesseGesamt].every(Number.isSafeInteger));
  return { offen, erledigt, googleErledigt, historischErledigt, googleAbschluesseGesamt };
}

async function pruefeSpeichergrenze() {
  // Ausschließlich ein kleiner isolierter V8-Worker erreicht die Testgrenze.
  // Der Prüfprozess und der SQL-Server behalten ihre normalen Ressourcen.
  const worker = new Worker(
    'const bloecke = []; for (let i = 0; i < 64; i++) bloecke.push(Array(131072).fill(i));',
    { eval: true, env: {}, resourceLimits: { maxOldGenerationSizeMb: 16 } }
  );
  try {
    const error = await new Promise((resolve, reject) => {
      worker.once("error", resolve);
      worker.once("exit", () => reject(Error("Speichergrenze wurde im Prüfling nicht erreicht")));
    });
    assert.equal(error.code, "ERR_WORKER_OUT_OF_MEMORY");
  } finally {
    await worker.terminate();
  }
}

// Die kurze Abnahme verwendet denselben Cluster für zwei reguläre Morgen.
async function pruefeZweiMandate({ db, app, uhr, transport, quellenlauf, ausgaben, profil, schreibeZwischenstand }) {
  const B = {
    id: "synthetik-zweites-morgenmandat", fullName: "Nora Zweites Testmandat", parliamentType: "Bundestag",
    party: "SPD", faction: "SPD", state: "Niedersachsen", constituency: "Stadt Hannover I",
    committees: ["Gesundheit"], deputyCommittees: ["Arbeit und Soziales"], focusTopics: ["Arbeit", "Gesundheit"],
    profileActive: false
  };
  const BUDGET_A = 8, BUDGET_B = 1;
  const { storage } = db;
  const kosten = require("../lib/helmut/betriebskosten-budget");
  const konto = await require("../lib/helmut/accounts").createUser({
    email: "zweites-morgenmandat@example.org", name: B.fullName, role: "abgeordneter", politicianId: B.id, active: false
  });
  assert.equal(konto.politicianId, B.id);
  assert.equal(konto.active, false);
  await storage.saveProfile(B);
  assert.equal((await storage.getProfile(B.id)).profileActive, false);
  process.env.HELMUT_TENANT_LLM_CAP = "on";
  process.env.HELMUT_TENANT_LLM_LIMITS = JSON.stringify({ [profil.id]: BUDGET_A, [B.id]: BUDGET_B });
  const vertrag = kosten.vertrag();
  assert.deepEqual(kosten.pruefeProfile(vertrag, await storage.listFullProfiles()).profileIds, [profil.id]);
  note("Gesperrtes zweites Konto und inaktives Mandatsprofil im selben Datenbestand", "geprueft");
  schreibeZwischenstand();

  function auftraege(tag, id) {
    return Number(db.psql(`select count(*) from public.helmut_jobs
      where first_due_at >= to_timestamp(${tagesbeginn(tag) / 1000})
        and first_due_at < to_timestamp(${tagesende(tag) / 1000}) and tenant_id = '${id}'`));
  }
  function buch(tag) {
    return JSON.parse(db.psql(`select coalesce(jsonb_agg(jsonb_build_array(x.id,x.c) order by x.id),'[]')::text
      from public.helmut_store s cross join lateral jsonb_each(s.data->'betriebskostenBudget'->'calls') as x(id,c)
      where s.id = 'main-auth' and c->>'day' = '${tag}'`));
  }
  const beobachte = async (id, tag) => {
    const [stand, pakete] = await Promise.all([
      leseKundenausgabe(app, { id }),
      storage.listRenderedBriefingsV3ForTenants([id], ["mandatsbriefing"], tag)
    ]);
    const info = kundenstand(stand, uhr.now(), tag);
    return { info, stand, erzeugtAm: pakete[0]?.generated_at ?? null };
  };

  // Diesem Katalog fehlt der erlaubte Wirtschaftsdienst. Beide Bereiche wären mit ihm gedeckt
  // und bleiben deshalb Pflicht. Die Regionalpresse hat keine Erlaubnis und ist keine Lücke mehr.
  const teilMorgenPflichtluecken = [
    "Fachberichterstattung (Ausschuss für Wirtschaft und Energie)",
    "Fachberichterstattung (Arbeit und Soziales)"
  ];
  let vormorgen;
  for (const tag of szenarioTage) {
    uhr.setze(tagesbeginn(tag));
    const zweiterTag = tag === szenarioTage[1];
    if (zweiterTag) {
      await storage.saveProfile({ ...B, profileActive: true });
      const bestand = await storage.listFullProfiles();
      assert.throws(() => kosten.pruefeProfile(vertrag, bestand), /aktive-profile-abweichend/,
        "Die bisherige Einprofilzulassung muss bei zwei aktiven Profilen sperren");
      process.env[kosten.ZULASSUNG_ENV] = JSON.stringify({
        version: 1, budgetContractHash: vertrag.contractHash, profileIds: [profil.id, B.id]
      });
      assert.deepEqual(kosten.pruefeProfile(vertrag, bestand).profileIds, [profil.id, B.id].sort());
      note("Bewusste lokale Aktivierung mit zwei ausdrücklich zugelassenen Profilen", "geprueft");
      schreibeZwischenstand();
    }

    const { frist, redaktionsschluss } = tagesbetrieb.zeiten(uhr.now());
    const termine = [...workerTermine(tag), ...ausgaben]
      .map(slot => ({ ...slot, soll: slot.termin ?? Date.parse(`${tag}T${slot.zeit}:00Z`) }))
      .sort((a, b) => a.soll - b.soll);
    const ausfuehren = async ({ soll, ...slot }) => {
      uhr.setze(soll);
      assert.equal(Number(db.psql("select extract(epoch from now())::bigint")), soll / 1000);
      if (slot.worker) {
        const run = await quellenlauf();
        if (run.arbeitsfenster) assert.equal(run.lauftelemetrie?.ende, true, "Worker-Abschluss nicht quittiert");
      } else {
        assert.equal((await app.cron(slot.path)).status, 200, `Ausgabe-Cron ${slot.path}`);
      }
    };
    for (const slot of termine.filter(t => t.soll < frist)) await ausfuehren(slot);
    uhr.setze(frist);

    const A = await beobachte(profil.id, tag);
    const teilabrufe = A.info.vollstaendig ? [] : JSON.parse(db.psql(`select coalesce(jsonb_agg(to_jsonb(t)), '[]')
      from (select j.payload->'quelle'->>'id' as quelle, b.data#>>'{ergebnis,art}' as quittung, j.status
        from public.helmut_jobs j
        join public.helmut_store b on b.id = 'main-quellenfaelligkeit-' || j.id
        where j.job_type = 'source_fetch'
          and j.first_due_at >= to_timestamp(${tagesbeginn(tag) / 1000})
          and j.first_due_at < to_timestamp(${tagesende(tag) / 1000})
          and j.first_due_at <= to_timestamp(${redaktionsschluss / 1000})
          and (j.tenant_id is null or j.tenant_id = '${profil.id}')
          and b.data#>>'{ergebnis,art}' = 'teilweise'
        order by quelle limit 8) t`));
    const eingangsfehler = teilabrufe.length === 0 ? [] : JSON.parse(db.psql(`select coalesce(jsonb_agg(to_jsonb(t)), '[]')
      from (select payload->>'dipDokumentId' as dokument, payload->>'artikelFehler' as code, status,
          payload#>>'{dipFehlerdiagnose,phase}' as phase, payload#>>'{dipFehlerdiagnose,feld}' as feld,
          payload#>>'{dipFehlerdiagnose,grund}' as grund
        from public.helmut_jobs where job_type = 'document_understanding'
          and first_due_at >= to_timestamp(${tagesbeginn(tag) / 1000})
          and first_due_at < to_timestamp(${tagesende(tag) / 1000})
          and payload ? 'artikelFehler' order by dokument, code limit 8) t`));
    const pflichtstand = mitPflichtwegen ? await pflichtabrufe(db, { profil, schnitt: redaktionsschluss }) : null;
    const bestandsbeleg = {
      ...A.info, pflichtabrufe: pflichtstand,
      informationsluecken: A.stand.currentHelmutState?.versorgung?.informationsluecken ?? null,
      artikelLuecken: A.stand.currentHelmutState?.versorgung?.artikelLuecken ?? null,
      ...(teilabrufe.length ? { teilabrufe, eingangsfehler } : {})
    };
    const fachinhaltVorhanden = A.info.gebunden && A.info.lage.absaetze > 0
      && A.info.briefing.hatTagesanlass && A.info.radar.vorhanden;
    const bestandPuenktlich = A.erzeugtAm && Date.parse(A.erzeugtAm) <= frist;
    const fachabruf = zweiMandateTeilmorgen ? JSON.parse(db.psql(`select coalesce(jsonb_agg(to_jsonb(e)), '[]')
      from (select j.first_due_at as faellig, j.status, j.attempts, b.data#>>'{ergebnis,art}' as quittung
        from public.helmut_jobs j left join public.helmut_store b on b.id='main-quellenfaelligkeit-'||j.id
        where j.job_type='source_fetch'
          and j.first_due_at >= to_timestamp(${tagesbeginn(tag) / 1000})
          and j.first_due_at < to_timestamp(${tagesende(tag) / 1000})
          and (j.payload#>>'{quelle,retrievalPathId}'='rp-fach-irights-rss'
            or j.payload#>>'{quelle,id}'='fach-irights-rss')
        order by j.first_due_at limit 8) e`)) : [];
    let standGeprueft = A.info.vollstaendig && isDeepStrictEqual(pflichtstand?.bereiche, PFLICHTBEREICHE)
      && pflichtstand.bestaetigt === pflichtstand.geplant;
    let ausgabeart = "vollständige Bestandsausgabe";
    if (zweiMandateTeilmorgen) {
      // Die Fixture schaltet diese sechs Wege ausdrücklich frei und liefert
      // leere Feeds. Ihre zeit- und auftragsgebundenen Quittungen müssen
      // vorliegen, bevor die daraus entfallenden Lücken akzeptiert werden.
      const leerfeedIds = ["bmas", "bt-fach-arbeit-soziales-rss", "bt-fach-wirtschaft-energie-rss",
        "bundesregierung", "bundestag", "tagesschau-politik"];
      const leerfeeds = JSON.parse(db.psql(`select coalesce(json_agg(row_to_json(t)), '[]') from (
        select j.id, j.tenant_id, j.first_due_at, j.payload, j.status, b.data
        from public.helmut_jobs j left join public.helmut_store b on b.id='main-quellenfaelligkeit-'||j.id
        where j.job_type='source_fetch' and j.first_due_at >= to_timestamp(${tagesbeginn(tag) / 1000})
          and j.first_due_at <= to_timestamp(${redaktionsschluss / 1000})
          and j.payload#>>'{quelle,id}' in (${leerfeedIds.map(id => `'${id}'`).join(",")}) limit 20) t`));
      const bestaetigteLeerfeeds = leerfeeds.length === leerfeedIds.length
        && new Set(leerfeeds.map(row => row.payload?.quelle?.id)).size === leerfeedIds.length
        && leerfeeds.every(row => row.tenant_id === null && row.status === "erledigt" && row.data?.ergebnis?.art === "keine-funde"
          && Date.parse(row.data.bestaetigtAm) <= redaktionsschluss
          && require("../lib/helmut/quellen-faelligkeit").belegGueltig(row.data,
            { id: row.id, tenantId: row.tenant_id, firstDueAt: row.first_due_at, payload: row.payload }));
      const luecken = A.info.briefing.informationsluecken.slice().sort();
      const digitaleLuecke = "Fachberichterstattung (Ausschuss für Digitales und Staatsmodernisierung)";
      const fachquittung = fachabruf.some(abruf => Date.parse(abruf.faellig) <= redaktionsschluss
        && abruf.status === "erledigt" && abruf.quittung === "keine-funde");
      // Im getrennten Lauf ohne Aktivierung lag dieser Abruf am zweiten Morgen
      // ebenfalls nach der Paketfrist. Jede weitere Änderung der Lücken bleibt ein Fehler.
      const spaeterFachabruf = zweiterTag && fachabruf.length === 1 && fachabruf.every(abruf =>
        Date.parse(abruf.faellig) > frist && abruf.status === "wartend" && abruf.attempts === 0);
      const erwarteteLuecken = [...teilMorgenPflichtluecken];
      if (spaeterFachabruf) erwarteteLuecken.push(digitaleLuecke);
      standGeprueft = A.info.paket === "teilweise" && !A.info.vollstaendig
        && A.info.briefing.quellenluecke && A.info.briefing.nurStandSichtbar
        && bestaetigteLeerfeeds && isDeepStrictEqual(luecken, erwarteteLuecken.sort()) && (fachquittung || spaeterFachabruf);
      ausgabeart = "sichtbarer Stand mit intern nachgewiesenen Quellenlücken";
    }
    const bestandGeprueft = bestandPuenktlich && fachinhaltVorhanden && standGeprueft;
    note(`${tag} ${ausgabeart} bis 07:30 Uhr Berlin`, bestandGeprueft ? "geprueft" : "fehlgeschlagen",
      bestandGeprueft && !zweiMandateTeilmorgen ? undefined : JSON.stringify(bestandsbeleg));
    if (!bestandGeprueft) process.exitCode = 1;
    assert(!JSON.stringify(A.stand).includes(B.fullName), "Bestandspaket enthält fremden Profilnamen");
    const dipAbrufe = db.psql(`select count(*), count(*) filter (where status = 'erledigt' and tenant_id is null)
      from public.helmut_jobs where job_type = 'source_fetch'
      and first_due_at >= to_timestamp(${tagesbeginn(tag) / 1000})
      and first_due_at < to_timestamp(${tagesende(tag) / 1000})
      and payload->'quelle'->>'id' = 'dip'`).split("|").map(Number);
    assert.deepEqual(dipAbrufe, [1, 1], "Geteilter amtlicher Abruf muss genau einmal und ohne Mandatsbindung abgeschlossen sein");
    const bericht = { tag, mandatsprofile: zweiterTag ? 2 : 1, bestand: bestandsbeleg, dipAbschluesse: dipAbrufe[1],
      ...(zweiMandateTeilmorgen ? { fachabruf } : {}) };
    tage.push(bericht);
    schreibeZwischenstand();
    if (!zweiterTag) {
      assert.equal(auftraege(tag, B.id), 0, "Inaktives Mandat hat Aufträge");
      assert.deepEqual(await storage.listRenderedBriefingsV3ForTenants([B.id], ["mandatsbriefing", "lage", "morgenlage"], tag), []);
      note("Inaktives Zweitmandat hat weder Aufträge noch Morgenpakete", "geprueft");
      schreibeZwischenstand();
      // Der zweite Morgen übernimmt den regulären Abendbestand und keine per
      // Zeitsprung künstlich liegen gelassenen Aufträge des ersten Tages.
      for (const slot of termine.filter(t => t.soll >= frist)) await ausfuehren(slot);
      const [abendPaket] = await storage.listRenderedBriefingsV3ForTenants([profil.id], ["mandatsbriefing"], tag);
      vormorgen = { tag, paketHash: abendPaket?.payload?.inhaltHash, buch: buch(tag) };
      assert(vormorgen.paketHash && vormorgen.buch.length > 0);
    } else {
      const neu = await beobachte(B.id, tag);
      const zaehler = Object.fromEntries(JSON.parse(db.psql(`select coalesce(jsonb_agg(jsonb_build_array(scope,used)),'[]')
        from public.llm_budget_counters where day = '${tag}'`)));
      assert.equal(zaehler["tenant:" + B.id], BUDGET_B, "Zweitmandatsgrenze wurde nicht erreicht");
      assert(zaehler["tenant:" + profil.id] > 0 && zaehler.global > BUDGET_B, "Bestandsmandat konnte kein KI-Budget nutzen");
      const used = zaehler.global;
      const limit = await storage.reserveLlmCall({ politicianId: B.id, callType: "lageBriefing" });
      assert.equal(limit.allowed, false);
      assert.equal(limit.scope, "tenant");
      assert.equal(limit.reason, "tenant-daily-budget-reached");
      assert.equal(limit.atomic, true);
      assert.equal(Number(db.psql(`select used from public.llm_budget_counters where day = '${tag}' and scope = 'global'`)), used,
        "Der abgewiesene Tenant-Call darf den globalen Zähler nicht anrühren");
      assert(auftraege(tag, B.id) > 0, "Aktives Zweitmandat hat keine gebundenen Aufträge");
      if (neu.erzeugtAm) {
        assert(neu.info.gebunden && neu.info.paketHash && neu.info.paketHash !== A.info.paketHash,
          "Zweitmandatspaket ist ungeprüft oder mit dem Bestandspaket vermischt");
      } else {
        assert.equal(neu.info.paket, "fehlt", "Nicht gespeichertes Zweitmandatspaket wird nicht ehrlich ausgewiesen");
      }
      assert(!JSON.stringify(neu.stand).includes(profil.fullName), "Zweitmandat enthält fremden Profilnamen");
      assert.deepEqual(buch(vormorgen.tag), vormorgen.buch, "Buchungen des ersten Tags wurden verändert");
      const [alt] = await storage.listRenderedBriefingsV3ForTenants([profil.id], ["mandatsbriefing"], vormorgen.tag);
      assert(alt && alt.payload?.inhaltHash === vormorgen.paketHash, "Bestandspaket vom Vortag hat seine Bindung verloren");
      Object.assign(bericht, { zweitmandat: neu.info, zaehler, zweitmandatsgrenze: limit.reason });
      note("Zweitmandatsgrenze sperrt atomar ohne Verbrauch im gemeinsamen Aufrufzähler", "geprueft", limit.reason);
      note("Getrennte Paketbindung und unveränderte Bestandsquittungen des Vortags", "geprueft");
    }
    schreibeZwischenstand();
  }
  assert.deepEqual(transport.unbekannt, [], `Unbekannte Fixture-Ziele: ${transport.unbekannt.join(", ")}`);
  if (!process.exitCode) note(abnahmeAbgeschlossen, "geprueft");
}

async function main(schreibeZwischenstand) {
  assert(process.env.HELMUT_LOKALER_SCHUTZ === "aktiv" && !schutz.simulierteUmgebung() && !schutz.pruefe().length,
    "Prüfstand braucht den aktiven lokalen Netzschutz");
  assert(![".env.local", ".env", "env.local", "env.local.html"].some(pfad => existsSync(pfad)),
    "Prüfstand braucht einen Checkout ohne lokale Zugangsdaten");
  assert.equal(konfiguration.fensterSekunden, 300, "Dauer des Quellenfensters");
  const ausgaben = termine(pilottag ? /^\/api\/cron\// : /^\/api\/cron\/(lage-briefing|morning-briefing)(\?|$)/);
  if (!pilottag) assert.equal(ausgaben.length, 8);
  konfiguration.quellenfenster = workerTermine(szenarioTage[0]).length;
  const uhr = uhrStart(process.env.HELMUT_QUELLEN_DB_UHR);
  const mac = process.platform === "darwin" && process.env.HELMUT_LOKAL_PLATTFORM === "mac";
  const zeiten = { leerlaufAnzahl: 0, virtuellerLeerlaufMs: 0, slots: [] };
  const schlafe = require("./lokal-umgebung/virtueller-leerlauf").virtuellerLeerlauf(uhr, zeiten);
  if (mac) konfiguration.lokaleZeitmessung = zeiten;
  let produktpipeline, originalArbeite;
  let db, transport, app;
  try {
    const { starteQuellenDatenbank } = require("./quellen-pruefstand-datenbank");
    if (kapazitaetsprobe) {
      await pruefeSpeichergrenze();
      note("Isolierte V8-Heapgrenze", "geprueft",
        "Ein Test-Worker meldet bei 16 MiB ERR_WORKER_OUT_OF_MEMORY. Der Speicherverbrauch und ein möglicher Abbruch des produktiven Dienstes sind damit offen.", "simulation");
      db = await starteQuellenDatenbank({ begrenzterPool: true });
      konfiguration.poolStoerprobe = await db.pruefeEngpass();
      note("Langsame Datenbank und erschöpfte Poolverbindung", "geprueft",
        "Eine isolierte Poolverbindung, Reservierung bei Timeout abgewiesen, nach Freigabe einzeln bestätigt", "simulation");
      await db.stoppe();
    }
    db = await starteQuellenDatenbank({ monatslauf: monat, synthetischeBundesmedien: Boolean(paketerholung),
      spaetereMigrationen: livePlan ? livePlan.migrationen().zurueckgehalten : [] });
    konfiguration.datenbank = db.konfiguration;
    const fixture = require("./fixtures/quellen-pruefstand");
    const abnahme = dreitage ? dreitage.vorbereiten(fixture) : null;
    const eingabe = livePlan ? livePlan.katalogVorDerSperre() : abnahme?.katalog || fixture.katalog(monat, pilotMorgen, zweiMandateTeilmorgen, pilotMorgen15, mitPflichtwegen);
    const mandat = livePlan ? livePlan.mandat : abnahme?.mandat || (pilotMorgen15 ? fixture.mandat15Dez : fixture.mandat);
    transport = await fixture.transport(uhr, { saubererMorgen: !kapazitaetsprobe, stoertag, monat, optionalerStoertag,
      pilottag, pilotfolge: pilotfolge || zweiMandate, pilotMorgen, pilotMorgenAusfall, pilotMorgenTeilfeed, abnahme, azure,
      eigeneAntworten: livePlan ? livePlan.antworten(uhr) : null,
      dipFixtureTage: zweiMandate || (!livePlan && !dreitage && !monat && szenarioTage.length > 1 && !kapazitaetsprobe) ? szenarioTage : null,
      teilmorgenFeeds: [...(eingabe.teilmorgenFeeds || []), ...(eingabe.morgenBelegPfade || []).map(pfad => pfad.url)] });
    setzeVertrag(livePlan ? { AZURE: fixture.AZURE, mandat } : fixture);
    const url = "https://nachrichten.fixture.invalid/feeds/9.xml";
    if (!livePlan) {
    const transportVorher = transport.zaehler.get(szenarioTage[0] + "|sonstige") || 0;
    const probe = await require("../lib/helmut/crawler").crawlAllSources([
      { id: "mess-feed", url, rssUrl: url, crawlMethod: "rss", active: true }
    ]);
    const httpAnfragen = transport.zaehler.get(szenarioTage[0] + "|sonstige") - transportVorher;
    assert.equal(probe.results[0]?.status, "empty");
    assert.equal(probe.rawItems.length, 0);
    assert.equal(httpAnfragen, 1);
    transport.zaehler.delete(szenarioTage[0] + "|sonstige");
    const arbeitsschluessel = "identische-leere-rss-antwort-fixture-v1";
    vergleich = { vorher: { arbeitsschluessel, bedarf: 1, httpAnfragen: 2 },
      nachher: { arbeitsschluessel, bedarf: 1, httpAnfragen } };
    note("Identische leere RSS-Antwort", "geprueft", "7b1f55b0 → Arbeitsstand: 2 → 1 Abrufe, 1 → 0 falsche Fundstücke");
    }
    konfiguration.fixtureHash = createHash("sha256").update(JSON.stringify({
      katalog: eingabe, mandat, ...(saubererMorgen ? { saubererMorgen } : {}),
      ...(siebentage ? { tage: siebentage.tage, drosselung: siebentage.drosselung,
        infra: siebentage.infra, profilaufnahme: siebentage.profilaufnahme,
        fehlendesOriginal: siebentage.fehlendesOriginal, unbelegterAbsatz: siebentage.unbelegterAbsatz } : {}),
      ...(stoertag ? { stoertag } : {}), ...(optionalerStoertag ? { optionalerStoertag } : {}), ...(pilottag ? { pilottag, pilotfolge } : {})
    })).digest("hex");
    const { catalog: katalog } = await db.seed({ profile: mandat, catalog: eingabe, legacySources: abnahme?.legacySources });
    if (livePlan) for (const name of livePlan.migrationen().angewendet) db.migriere(name);
    if (pilotMorgen15) await sichereVorabendbelege(db, eingabe.morgenBelegPfade, szenarioTage[0]);
    assert.deepEqual((await db.storage.listFullProfiles()).map(p => p.id), [mandat.id]);
    const profil = await db.storage.getProfile(mandat.id);
    const altauftraege = dreitage ? await dreitage.seedAltauftraege(db, START, profil) : [];
    const fassungskonflikte = dreitage ? await dreitage.seedFassungskonflikte(db) : null;
    if (dreitage) {
      dreitage.pruefeRadarQuellen();
      note("Radar: identischer Neudruck bleibt ohne Signal, belegte Weiterentwicklung erhält ihre Originalzeit", "geprueft");
      konfiguration.pilotplan = { manifest: abnahme.manifest, wegeHash: dreitage.wegeHash, altauftraege,
        ...(abnahme.planvertrag ? { planvertrag: abnahme.planvertrag } : {}) };
    }
    if (kapazitaetsprobe) await seedRueckstand(db.storage, profil);
    if (monat) {
      konfiguration.synthetischerStartbestand = await monatsbestand.startbestand(db, profil, fixture);
      konfiguration.betriebsbuchVorwert = monatsbestand.betriebskostenVorwert(db);
      konfiguration.modellaufrufeProUtcTag = 100;
      abweichungen[0] = "Synthetischer Bestand aus der Produktionsbilanz vom 26.11. um 11:02 Uhr Berlin, auf den Vergleichszeitraum abgebildet. Alle offenen Beträge einschließlich der am 26.11. hinzugekommenen Buchung werden als unveränderte historische Bindungen geprüft. Zustellungen, Artikeltexte und einzelne Quellzuordnungen sind simuliert.";
    }
    // queue().offen enthält auch den historischen terminalen Quellenabruf.
    assert.equal((await queue(db, szenarioTage[0])).offen, konfiguration.historischWartendZuBeginn + (monat ? 1 : 0));
    if (monat) konfiguration.geparkteRequeues = await monatsbestand.parken(db);
    note("Relationaler Katalog und ein gespeichertes Mandat", "geprueft",
      `${konfiguration.historischWartendZuBeginn} synthetische Altaufträge`);
    const vorflug = await require("../lib/helmut/worker-betrieb").readiness();
    assert(vorflug.bereit, "Produktionsvorflug: " + JSON.stringify(vorflug.gruende));
    function installiereLeerlaufAdapter() {
      if (!mac) return;
      // Der Produktworker hat dafür einen Schlaf-Adapter. Nur sein Leerlauf bewegt
      // die gemeinsame Prüfuhr vor; Netzwerk-, Lease- und Prozesswächter bleiben echt.
      produktpipeline = require("../lib/helmut/scalable-pipeline");
      originalArbeite = produktpipeline.arbeite;
      produktpipeline.arbeite = (optionen) => originalArbeite({
        ...optionen,
        deps: { schlafe, ...optionen.deps }
      });
    }
    installiereLeerlaufAdapter();
    let { quellenlauf } = require("../worker");
    // Simulierter Serverneustart: der Prozess verliert seinen Arbeitsspeicher (Caches, Zaehler,
    // Zwischenstaende der Anwendungsmodule). Die Datenbank bleibt, wie bei einem Neustart des Workers.
    function neustartWorker() {
      const wurzel = require("node:path").resolve(__dirname, "..") + require("node:path").sep;
      let n = 0;
      for (const pfad of Object.keys(require.cache)) {
        const rel = pfad.slice(wurzel.length);
        if (pfad.startsWith(wurzel) && !pfad.includes("node_modules") && (/^(lib|worker\.js|server\.js|api)/.test(rel))) { delete require.cache[pfad]; n++; }
      }
      // Der Neuaufbau lädt auch die echte Rechteliste neu. Ohne diese Zeile fiel der Plan danach von 194 auf 24 Aufträge.
      if (!livePlan) require("./fixtures/quellenrechte-offen")({ simuliertesNetz: true });
      installiereLeerlaufAdapter();
      ({ quellenlauf } = require("../worker"));
      return n;
    }
    app = await startApp();
    assert.equal((await app.cron(ausgaben[0].path, false)).status, 403);

    if (livePlan) {
      // Verlangt ein Anbieter Abstand zwischen zwei Abrufen, vergeht im Lauf die Prüfuhr statt echter Zeit.
      const crawler = require("../lib/helmut/crawler"), { crawlAllSources } = crawler;
      const sleep = require("./lokal-umgebung/virtueller-leerlauf").virtuellerLeerlauf(uhr, { leerlaufAnzahl: 0, virtuellerLeerlaufMs: 0 });
      crawler.crawlAllSources = (quellen, optionen = {}) => crawlAllSources(quellen, { ...optionen, sleep });
      await require(`./${process.argv[2]}-abnahme`)({ db, app, uhr, transport, quellenlauf, ausgaben, profil, note, pruefungen, schreibeZwischenstand,
        tage, workerTermine, tagesbeginn, tagesende, leseKundenausgabe, leseKundenstart, abnahmeAbgeschlossen });
      return;
    }

    if (zweiMandate) {
      await pruefeZweiMandate({ db, app, uhr, transport, quellenlauf, ausgaben, profil, schreibeZwischenstand });
      return;
    }

    for (const tag of szenarioTage) {
      const beginn = performance.now(), start = await queue(db, tag), laeufe = [];
      const { frist, paketStart, redaktionsschluss } = tagesbetrieb.zeiten(tagesbeginn(tag));
      const slots = workerTermine(tag).filter(slot => !betriebstag || betriebstag.slots.includes(slot.zeit));
      assert.equal(slots.length, betriebstag ? betriebstag.slots.length : 93, "Belegte Quellenfenster je Testtag");
      const { berlinZeitpunkt } = require("../lib/helmut/briefing-frische");
      const kundenabrufe = pilottag ? (betriebstag ? [[13, 5], [17, 6]] : paketerholung ? [[13, 5], [18, 5], [23, 59]] : [[13, 5], [23, 59]]).map(([stunde, minute]) => ({
        zeit: berlinZeitpunkt(tag, stunde, minute).toISOString().slice(11, 16),
        termin: berlinZeitpunkt(tag, stunde, minute).getTime(), kundenabruf: true,
        ...(betriebstag && stunde === 17 ? { genaueZeit: Date.parse(betriebstag.stichtag) } : {})
      })) : [];
      if (siebentage && tag !== szenarioTage[0]) {
        const termin = berlinZeitpunkt(tag, 6, 35);
        kundenabrufe.push({ zeit: termin.toISOString().slice(11, 16), termin: termin.getTime(), vortag: true });
      }
      const kundenausgaben = [];
      const tagesCrons = ausgaben.filter(slot => !betriebstag || betriebstag.cron(slot));
      const slotZeit = slot => slot.termin ?? Date.parse(`${tag}T${slot.zeit}:00Z`);
      const ablauf = [...slots, ...tagesCrons, ...kundenabrufe].sort((a, b) => slotZeit(a) - slotZeit(b));
      let morgenstand = null, pflichtstand = null, pflichtanalysenFreigegeben = false, geaenderteFassungBelegt = false;
      let vortag = null, probeOriginal = null, ausfallAuftrag = null, unterbrochenerAuftrag = null;
      let artikelLueckeGesetzt = false, gesperrteAnalyse = null;
      const modellaufrufe = () => transport.zaehler.get(tag + "|modell") || 0;
      for (const slot of ablauf) {
        if (tag === pruefzeiten[1] && slot.zeit === "00:15" && slot.worker) continue;
        // Lokale Infrastruktur-Stoerungen (scripts/lokal-umgebung/stoerungen.js), nur auf ausdruecklichen Wunsch.
        const stoerungslauf = await stoerungen.vorSlot({ tag, slot, db, neustartWorker, szenario: siebentage?.infra });
        const verzoegerung = tag === pruefzeiten[1] && slot.zeit === "05:30" && slot.worker ? 240 : 0;
        const soll = Math.floor((slot.genaueZeit ?? slotZeit(slot)) / 1000) + verzoegerung;
        uhr.setze(soll * 1000);
        assert.equal(Number(await db.psql("select extract(epoch from now())::bigint")), soll, "Anwendungs- und SQL-Uhr weichen ab");
        if (slot.vortag) {
          const stand = await leseKundenstart(app, profil);
          const ansichten = kundenstand(stand, soll * 1000, tag, profil);
          vortag = { ansichten, lage: stand.lageBriefing?.vomVortag?.tag ?? null,
            briefing: stand.vortagBriefing?.tag ?? null, prioritaetHeute: Boolean(stand.currentHelmutState?.primaryItem) };
          continue;
        }
        if (siebentage?.profilaufnahme?.tag === tag && slot.worker && slot.zeit === siebentage.profilaufnahme.slot) {
          await siebentage.nehmeProfilAuf(db.storage);
        }
        if (siebentage?.fehlendesOriginal?.tag === tag && slot.worker && slot.zeit === "10:00") {
          probeOriginal = await siebentage.pruefeOriginal();
        }
        if (siebentage?.infra?.[0].tag === tag && slot.worker) {
          if (slot.zeit === "09:45") ausfallAuftrag = await siebentage.reserviereUnterbrochenenAuftrag(db.storage, profil);
          if (slot.zeit === siebentage.infra[1].ab)
            unterbrochenerAuftrag = await siebentage.schliesseUnterbrochenenAuftrag(db.storage, ausfallAuftrag);
        }
        if (slot.kundenabruf) {
          const ausgabe = kundenstand(await leseKundenausgabe(app, profil), soll * 1000, tag);
          if (dreitage) ausgabe.kundenstart = kundenstand(await leseKundenstart(app, profil), soll * 1000, tag, paketerholung ? profil : null);
          kundenausgaben.push(ausgabe);
          continue;
        }
        const pruefeArtikelLuecke = artikelLuecke || (dreitage && !betriebstag && tag === dreitage.dipUnbelegt.tag);
        if (pruefeArtikelLuecke && !artikelLueckeGesetzt && soll * 1000 >= redaktionsschluss) {
          setzeTerminaleArtikelLuecke(db, tag);
          artikelLueckeGesetzt = true;
        }
        if (monat && tag === szenarioTage[0] && !pflichtanalysenFreigegeben && slot.worker && soll * 1000 < frist) {
          pflichtanalysenFreigegeben = await monatsbestand.pflichtanalysenFreigeben(db, tag, soll * 1000);
        }
        if (soll * 1000 === frist && morgenstand === null) {
          const stand = await leseKundenausgabe(app, profil);
          const kundensicht = azure ? await leseRegulaeresMorgenpaket(app, profil) : stand;
          if (azure) {
            assert(kundensicht.gespeicherterNachweis?.inhaltHash, "Quittung fehlt im regulären Kundenleser");
            assert.equal(kundensicht.gespeicherterNachweis.inhaltHash, stand.gespeicherterNachweis?.inhaltHash,
              "Kundenleser und Laufquittung binden verschiedene Morgenpakete");
            sichereAzureKundenausgabe(kundensicht, profil, soll * 1000, tag);
          }
          if (mitPflichtwegen || dreitage) pflichtstand = await pflichtabrufe(db, { profil, schnitt: redaktionsschluss });
          if (pilottag || pilotMorgen) {
            const ausgabe = kundenstand(kundensicht, soll * 1000, tag);
            if (dreitage) ausgabe.kundenstart = kundenstand(await leseKundenstart(app, profil), soll * 1000, tag, paketerholung ? profil : null);
            kundenausgaben.push(ausgabe);
          }
          const kopf = stand.currentHelmutState;
          const prioritaeten = [kopf?.primaryItem, ...(kopf?.items || [])].filter(Boolean);
          const absaetze = stand.lageBriefing?.paragraphs || [];
          if (azure && process.env.HELMUT_QUELLEN_PRUEFBERICHT) {
            const { lageAbsatzHash } = require("./lokal-umgebung/azure-vermittlung");
            const hashAbsatz = p => ({ text: p.text, quelle_id: p.sources?.[0]?.quelleId });
            const hash = lageAbsatzHash((kundensicht.lageBriefing?.paragraphs || []).map(hashAbsatz));
            assert.equal(hash, lageAbsatzHash(absaetze.map(hashAbsatz)),
              "Kundenleser und Laufquittung liefern unterschiedliche Lageabsätze");
            writeFileSync(`${process.env.HELMUT_QUELLEN_PRUEFBERICHT}.lage-ausgabehash`, hash || "", { mode: 0o600 });
          }
          if (monat && tag === szenarioTage[0]) geaenderteFassungBelegt = monatsbestand.geaenderteFassungGelesen(db);
          morgenstand = { abrufbar: stand.available === true, vollstaendig: stand.paketStatus?.vollstaendig === true,
            lageAbsaetze: absaetze.length,
            ...(azure || pilotMorgen || dreitage ? { lageQuellenGebunden: absaetze.length >= 2 && absaetze.every(p => p.vorgangIds?.length === 1
              && p.sources?.length === 1 && p.sources[0].quelleId && p.sources[0].url)
              && (!azure || stand.lageBriefing?.model === azure.model),
              paketGebunden: stand.paketStatus?.quittungGebunden === true } : {}),
            ...(dreitage ? { lageQuellenUrls: absaetze.map(p => p.sources?.[0]?.url ?? null) } : {}),
            ...(artikelLuecke || ki503 ? { paketZustand: stand.paketStatus?.zustand,
              paketGebunden: stand.paketStatus?.quittungGebunden === true } : {}),
            ...(artikelLuecke ? { leerzustand: kopf?.emptyState?.kind ?? null,
              tagesAnlass: Boolean(kopf?.tagesAnlass), qualitaet: kopf?.qualityStatus,
              nurStandSichtbar: require("./lib/quellenluecke").nurStandSichtbar(
                require("./lib/briefing-ansichten")(stand, new Date(soll * 1000).toISOString()).html.briefing, kopf) } : {}),
            ...(ki503 ? { grund: stand.reason ?? null, ausstehenderLagetext: stand.lageBriefing?.pendingNarrative === true,
              lageKarten: stand.lageBriefing?.vorgaenge?.length || 0, briefingKarten: stand.items?.length || 0 } : {}),
            prioritaeten: new Set(prioritaeten.map(p => p.id)).size,
            mitDipBeleg: prioritaeten.some(p => Boolean(p.dipDokumentbeleg)),
            ...(!kapazitaetsprobe ? { versorgung: kopf?.versorgung, paketFehler: stand.paketStatus?.fehler } : {}),
            ...(wiederanlauf || pilotfolge ? { dipDokumente: [...new Set(prioritaeten.flatMap(p =>
              p.dipDokumentbeleg?.url ? [p.dipDokumentbeleg.url] : []))] } : {}) };
          assert(morgenstand.prioritaeten <= 3, "Mehr als drei Tagesprioritäten");
          note(`Produktleser um 07:30 Uhr Berlin am ${tag}`, "geprueft",
            `Abrufbar: ${morgenstand.abrufbar}. Vollständig: ${morgenstand.vollstaendig}. Lageabsätze: ${morgenstand.lageAbsaetze}. Tagesprioritäten: ${morgenstand.prioritaeten}. DIP-Beleg: ${morgenstand.mitDipBeleg}.`);
          schreibeZwischenstand();
          if (!pilottag && !kapazitaetsprobe && !monat && tag === szenarioTage.at(-1)) break;
        }
        const analyse = betriebstag && slot.worker && slot.zeit === betriebstag.pruefslot
          ? await betriebstag.seedGesperrteAnalyse(db, soll * 1000) : null;
        const vorherAufrufe = analyse ? modellaufrufe() : 0;
        const slotStart = performance.now();
        const parallel = !pilottag && !pilotMorgen && tag === szenarioTage[0] && slot === slots[0];
        let resultate;
        try {
          if (slot.worker) {
            resultate = await Promise.all(Array.from({ length: parallel ? 2 : 1 }, () => quellenlauf()));
          } else {
            const antwort = await app.cron(slot.path);
            assert.equal(antwort.status, 200, `Cron-Transportfehler ${slot.path}`);
            resultate = [antwort.data];
          }
        } catch (fehler) {
          // Nur waehrend einer absichtlichen Stoerung ist ein gescheiterter Slot eine BEOBACHTUNG
          // (der Produktcode haette sich zu erholen); sonst bleibt es ein Fehler des Szenarios.
          if (!stoerungslauf.aktiv) throw fehler;
          stoerungen.beobachte(slot.zeit, fehler);
          laeufe.push({ slot: slot.zeit, pfad: slot.path, ok: false, grund: "stoerung: " + String(fehler.message).split("\n")[0].slice(0, 120), arbeitsfenster: false, simulierteMs: 0 });
          continue;
        } finally {
          if (mac) zeiten.slots.push({ tag, slot: slot.zeit, worker: !!slot.worker,
            echtMs: Math.round(performance.now() - slotStart), virtuellMs: uhr.now() - soll * 1000 });
        }
        if (analyse) gesperrteAnalyse = betriebstag.pruefeGesperrteAnalyse(db, analyse, modellaufrufe() - vorherAufrufe);
        const mitFenster = resultate.filter(r => r.arbeitsfenster);
        if (parallel) assert.equal(mitFenster.length, 1, "Keine eindeutige Arbeitsfensterreservierung bei Parallelstart");
        const r = mitFenster[0] || resultate[0];
        if (slot.worker && mitFenster.length) {
          assert(r.lauf?.laufId && r.lauftelemetrie?.ende === true, "Worker-Lauf ohne bestätigten Abschluss");
        }
        if (stoerungslauf.aktiv) stoerungen.slotErgebnis(slot.zeit, r.ok ?? null, r.grund || r.reason || r.lauftelemetrie?.fehlerklasse || null);
        const istLage = slot.path.startsWith("/api/cron/lage-briefing?");
        const istMorgen = slot.path.startsWith("/api/cron/morning-briefing?");
        laeufe.push({ slot: slot.zeit, startVerzoegerungS: verzoegerung, pfad: slot.path, ok: r.ok ?? null,
          grund: r.grund || r.reason || r.lauftelemetrie?.fehlerklasse || null, arbeitsfenster: Boolean(r.arbeitsfenster),
          simulierteMs: uhr.now() - soll * 1000,
          ...(paketerholung && (istLage || istMorgen) ? { laufquittung: r.ausgabeAbgeschlossen === true && r.lauftelemetrie?.gespeichert === true } : {}),
          ...(istLage ? { lage: { gespeichert: r.prewarmed ?? 0, vollstaendig: r.vollstaendig === true,
            ergebnisse: (r.results || []).map(({ available, reason, diagnose }) => ({ available, reason, diagnose })) } } : {}),
          ...(istMorgen ? { morgenversorgung: r.versorgung ?? null,
            morgenergebnisse: (r.results || []).map(({ reason, paketBeleg }) => ({ reason, paketBeleg })) } : {}) });
      }
      if (betriebstag) uhr.setze(Date.parse(betriebstag.stichtag));
      else if (pilottag || monat || kapazitaetsprobe || tag !== szenarioTage.at(-1)) uhr.setze(tagesende(tag) - 60000);
      const tagesbericht = await messung(db, tag, start, laeufe, uhr, transport, profil, katalog, performance.now() - beginn);
      tagesbericht.morgenstand = morgenstand;
      tagesbericht.pflichtabrufe = pflichtstand;
      tagesbericht.briefingFrist &&= morgenstand?.abrufbar === true;
      if (azure) {
        const analysen = tagesbericht.folgearbeit.filter(a => a.job_type === "document_understanding");
        const gesamt = analysen.reduce((n, a) => n + Number(a.anzahl), 0);
        const fertig = analysen.filter(a => a.status === "erledigt").reduce((n, a) => n + Number(a.anzahl), 0);
        note("Artikelanalysen im Azure-Morgen", gesamt > 0 && fertig === gesamt ? "geprueft" : "fehlgeschlagen",
          `${fertig} von ${gesamt} Analyseaufträgen abgeschlossen`);
        if (gesamt === 0 || fertig !== gesamt) process.exitCode = 1;
      }
      if (pilottag || pilotMorgen) tagesbericht.kundenausgaben = kundenausgaben;
      if (pilotMorgen || dreitage) {
        const [ausgabe] = kundenausgaben;
        tagesbericht.lageFrist = laeufe.some(lauf => lauf.lage?.vollstaendig)
          && tagesbericht.ausgaben.some(a => a.slot === "lage" && Date.parse(a.generated_at) <= paketStart);
        tagesbericht.briefingFrist = ausgabe?.gebunden === true && ausgabe.vollstaendig && Date.parse(ausgabe.paketErzeugtAm) <= frist;
      }
      if (pilotfolge) {
        tagesbericht.budgettage = JSON.parse(db.psql(`select coalesce(jsonb_agg(to_jsonb(tage) order by tag), '[]'::jsonb) from (
          select to_char((c->>'createdAt')::timestamptz at time zone 'Europe/Berlin', 'YYYY-MM-DD') as tag,
            count(*) as aufrufe,
            count(*) filter (where c->>'status' <> 'abgerechnet') as nicht_abgerechnet,
            sum((c->>'cost')::bigint) as abgerechnet_mikro_usd
          from public.helmut_store s cross join lateral jsonb_each(s.data->'betriebskostenBudget'->'calls') as x(id,c)
          where s.id='main-auth' group by 1) tage`));
      }
      if (monat) {
        tagesbericht.betriebsbuch = monatsbestand.tagesbeleg(db, tag, konfiguration.betriebsbuchVorwert);
        const rechtzeitig = new Set(tagesbericht.ausgaben
          .filter(ausgabe => Date.parse(ausgabe.generated_at) <= frist).map(ausgabe => ausgabe.slot));
        const morgenGespeichert = ["lage", "mandatsbriefing", "morgenlage"].every(slot => rechtzeitig.has(slot));
        tagesbericht.lageFrist = rechtzeitig.has("lage") && laeufe.some(lauf => lauf.lage?.vollstaendig);
        tagesbericht.briefingFrist = morgenGespeichert && morgenstand?.vollstaendig === true;
        const ids = db.psql(`select count(distinct a->>'jobId') from public.helmut_store s
          cross join lateral jsonb_array_elements(s.data->'ergebnis'->'analyse') a
          join helmut_monat.startbestand b on b.id::text = a->>'jobId' and b.amtlich
          where (s.data->>'bestaetigtAm')::timestamptz >= to_timestamp(${tagesbeginn(tag) / 1000})
            and (s.data->>'bestaetigtAm')::timestamptz < to_timestamp(${tagesende(tag) / 1000});`);
        tagesbericht.wiederbeobachteteTerminalfassungen = Number(ids);
        tagesbericht.repariertePflichtanalysenBisFrist = Number(db.psql(`select count(*) from helmut_monat.reaktivierung r
          join public.helmut_jobs j using(id) where j.status='erledigt' and j.finished_at<=to_timestamp(${frist / 1000});`));
        const sollStoerung = stoertag.includes(tag);
        const sollOptionaleStoerung = tag === optionalerStoertag;
        tagesbericht.teilfassungErwartet = sollStoerung || tag === szenarioTage[0];
        const abdeckung = morgenstand?.versorgung?.abrufabdeckung;
        const pflichtAbdeckung = morgenstand?.versorgung?.pflichtAbrufabdeckung;
        const tagechecks = {
          produktLesbar: morgenstand?.abrufbar === true,
          ausgabenVorFrist: morgenGespeichert && morgenstand?.lageAbsaetze > 0,
          vollstaendigeAusgabenWieErwartet: tagesbericht.briefingFrist === !tagesbericht.teilfassungErwartet
            && (tagesbericht.teilfassungErwartet || tagesbericht.lageFrist),
          abdeckungBelegt: abdeckung?.geplant > 0 && abdeckung.bestaetigt <= abdeckung.geplant,
          vollstaendigWieErwartet: morgenstand?.vollstaendig === !tagesbericht.teilfassungErwartet,
          teilfassungBenannt: !tagesbericht.teilfassungErwartet || morgenstand?.paketFehler?.includes("quellenversorgung-unvollstaendig"),
          dipTagesbeleg: morgenstand?.dipDokumente?.includes(fixture.dipProbe(tag,true).original),
          originalquote: tagesbericht.originalReservierungen <= 16,
          slotgrenze: tagesbericht.fenster <= konfiguration.fenster && laeufe.filter(l => l.arbeitsfenster).length <= slots.length,
          buchGeklaert: tagesbericht.betriebsbuch.ungeklaert === 0,
          keinNeuerFaelligerAltbestand: tagesbericht.betriebsbuch.rueckstand.every(row => row.neuerAltbestand === 0),
          simulierteWegeBekannt: transport.unbekannt.length === 0,
          startfassungen: tagesbericht.wiederbeobachteteTerminalfassungen === (tag === szenarioTage[0] ? 3 : 0),
          alteRegierungsfassungenRepariert: (tag !== szenarioTage[0] || pflichtanalysenFreigegeben)
            && tagesbericht.betriebsbuch.bestand.amtlichErledigt === 2 && tagesbericht.repariertePflichtanalysenBisFrist === 2,
          neuerTextstandGelesen: tag !== szenarioTage[0] || geaenderteFassungBelegt,
          pflichtAbdeckungWieErwartet: pflichtAbdeckung?.geplant > 0
            && pflichtAbdeckung.geplant-pflichtAbdeckung.bestaetigt === (sollStoerung ? 1 : 0),
          abdeckungWieErwartet: abdeckung?.geplant > 0
            && abdeckung.geplant-abdeckung.bestaetigt === (sollStoerung || sollOptionaleStoerung ? 1 : 0),
          wiederaufnahme: !sollStoerung || tagesbericht.quellen.some(q => q.quelle === "bt-termine-plenum"
            && q.belegHash && q.verspaetet && ["terminstand", "bestaetigt_unveraendert"].includes(q.abruf)),
          tagesquelleBleibtNachholbar: !sollOptionaleStoerung || (transport.anzahlOptionaleStoerungen() > 0
            && morgenstand.vollstaendig && tagesbericht.quellen.some(q => q.quelle === "rp-fixture-rss-10" && q.belegHash))
        };
        for (const [name,ok] of Object.entries(tagechecks)) note(tag + " " + name, ok ? "geprueft" : "fehlgeschlagen");
        tage.push(tagesbericht);
        schreibeZwischenstand();
        console.log(JSON.stringify({tag,erledigteTage:tage.length,morgenstand: morgenstand?.vollstaendig,
          abdeckung, laufzeitMs:tagesbericht.laufzeitMs,fehlend:Object.entries(tagechecks).filter(([,ok])=>!ok).map(([k])=>k)}));
        continue;
      }
      tage.push(tagesbericht);
      if (betriebstag) {
        tagesbericht.gesperrteAnalyse = gesperrteAnalyse;
        const quellenchecks = dreitage.pruefeTag(db, tagesbericht, null, {
          slots: slots.length, cronTermine: tagesCrons.length, transport, altauftraege, tageslimit,
          fassungskonflikte, frist, paketStart, dipOriginal: fixture.dipProbe(tag, true).original, mandatsId: profil.id
        });
        betriebstag.abschluss({ tagesbericht, morgenstand, kundenausgaben, transport, note, slots, tagesCrons, quellenchecks });
        schreibeZwischenstand();
        continue;
      }
      if (paketerholung) {
        tagesbericht.eingangsfehler = JSON.parse(db.psql(`select coalesce(json_agg(to_jsonb(d)), '[]') from (
          select payload->>'artikelFehler' as code, payload->'dipFehlerdiagnose' as diagnose, status
          from public.helmut_jobs where job_type='document_understanding'
            and first_due_at >= to_timestamp(${tagesbeginn(tag) / 1000})
            and first_due_at < to_timestamp(${tagesende(tag) / 1000})
          and payload ? 'artikelFehler') d`));
        const belege = paketerholung.pruefeTag(tagesbericht, tag === szenarioTage[0], fixture.dipProbe(tag, true).original,
          { lageTeilstand: siebentage?.unbelegterAbsatz?.tag === tag, mitUeberweisung: !siebentage });
        belege.keinePausiertenLeitmedien = dreitage.keinePausiertenLeitmedien(tagesbericht.quellen);
        belege.synthetischesLeitmediumQuittiert = dreitage.synthetischesLeitmediumQuittiert(tagesbericht.quellen);
        if (siebentage) Object.assign(belege, await siebentage.pruefeTag({ db, app, profil, transport, vortag,
          original: probeOriginal, unterbrochenerAuftrag, bericht: tagesbericht, vorher: tage.at(-2), fassungskonflikte,
          infra: stoerungen.protokoll }));
        for (const [name, ok] of Object.entries(belege)) note(`${tag} ${name}`, ok ? "geprueft" : "fehlgeschlagen");
        if (Object.values(belege).some(ok => !ok)) process.exitCode = 1;
        schreibeZwischenstand();
        if (siebentage) console.log(JSON.stringify({ tag, tagesnachweis: Object.values(belege).filter(Boolean).length,
          fehlend: Object.keys(belege).filter(name => !belege[name]) }));
        continue;
      }
      if (dreitage) {
        const checks = dreitage.pruefeTag(db, tagesbericht, tage.at(-2), {
          slots: slots.length, cronTermine: ausgaben.length, transport, altauftraege, tageslimit, fassungskonflikte, frist, paketStart,
          dipOriginal: fixture.dipProbe(tag, true).original, mandatsId: profil.id, planvertrag: abnahme.planvertrag
        });
        for (const [name, ok] of Object.entries(checks)) note(`${tag} ${name}`, ok ? "geprueft" : "fehlgeschlagen");
        const fehlend = Object.keys(checks).filter(name => !checks[name]);
        if (fehlend.length) process.exitCode = 1;
        schreibeZwischenstand();
        console.log(JSON.stringify({ tag, laufzeitMs: tagesbericht.laufzeitMs, fehlend }));
        continue;
      }
      schreibeZwischenstand();
      if (!kapazitaetsprobe) {
        assert.deepEqual(transport.unbekannt, [], "Unbekannte Fixture-Ziele");
        assert(tagesbericht.originalReservierungen <= konfiguration.originalReservierungen, "Originalquote überschritten");
        const abdeckung = pflichtstand;
        if (mitPflichtwegen) assert.deepEqual(abdeckung?.bereiche, PFLICHTBEREICHE, "Pflichtbereiche weichen vom erwarteten Plan ab");
        if (artikelLuecke) {
          assert(artikelLueckeGesetzt && morgenstand?.abrufbar && !morgenstand.vollstaendig && morgenstand.paketGebunden
            && morgenstand.paketZustand === "teilweise" && morgenstand.mitDipBeleg && morgenstand.tagesAnlass
            && morgenstand.qualitaet === "partial" && morgenstand.leerzustand !== "quiet"
            && morgenstand.paketFehler?.includes("quellenversorgung-unvollstaendig"),
          "Belegte Priorität in einer quittierten Teilfassung fehlt: " + JSON.stringify(morgenstand));
          assert.equal(morgenstand.versorgung?.zustand, "offen");
          assert.equal(morgenstand.versorgung?.verarbeitungBeendet, true);
          assert.equal(morgenstand.versorgung?.artikelLuecken, 1, "Gescheiterter Pflichtartikel fehlt im Versorgungsstand");
          assert.equal(morgenstand.nurStandSichtbar, true, "Das Briefing zeigt mehr oder weniger als den Stand");
          note("Quittierte Teilfassung mit belegter Tagespriorität und einer Artikellücke", "geprueft", JSON.stringify(morgenstand));
          if (prozessWiederanlauf) {
            const lese = slot => db.storage.getRenderedBriefingV3(profil.id, slot, tag, { strict: true });
            const vorherPaket = await lese("mandatsbriefing"), vorherQuittung = await lese("morgenlage");
            assert(vorherPaket && vorherQuittung && morgenstand.paketGebunden, "Gebundener Ausgangsstand fehlt");
            const ausgabeAnzahl = () => db.psql(`select count(*) from public.briefings
              where user_id='${profil.id}' and slot in ('mandatsbriefing','morgenlage') and id like '%-${tag}'`);
            const vorherAusgaben = ausgabeAnzahl();
            assert.equal(vorherAusgaben, "2", "Genau ein Paket und eine Morgenquittung erwartet");
            const counts = () => db.psql("select count(*) filter (where sent_at is not null), count(*) filter (where confirmed_at is not null) from public.helmut_job_outbox");
            const vorherVersand = counts();
            const quelldaten = (id = null) => JSON.parse(db.psql(`select row_to_json(x) from (
              select j.id, j.tenant_id, j.first_due_at, j.payload, b.data
              from public.helmut_jobs j join public.helmut_store b on b.id='main-quellenfaelligkeit-' || j.id
              where j.job_type='source_fetch' and j.status='erledigt' ${id ? `and j.id='${id}'` : ""} limit 1) x`));
            const quelle = quelldaten();
            const gueltig = q => require("../lib/helmut/quellen-faelligkeit").belegGueltig(q.data,
              { id: q.id, tenantId: q.tenant_id, firstDueAt: q.first_due_at, payload: q.payload });
            assert(quelle && gueltig(quelle), "Gebundene Quellenquittung fehlt");
            uhr.setze(Date.parse(tag + "T06:30:00Z") + TAG);
            const root = require("node:path").resolve(__dirname, "..");
            const neustart = auftragsAbbruch
              ? await require("./lokal-umgebung/worker-auftragsabbruch")({ root, uhr, storage: db.storage })
              : await require("./lokal-umgebung/worker-prozess-neustart")({ root, uhr });
            assert.deepEqual(await lese("mandatsbriefing"), vorherPaket, "Vorhandenes Paket wurde doppelt oder verändert gespeichert");
            assert.deepEqual(await lese("morgenlage"), vorherQuittung, "Morgenquittung hat ihre Bindung verloren");
            assert.equal(ausgabeAnzahl(), vorherAusgaben, "Doppelte sichtbare Ausgabe oder Morgenquittung");
            const quelleDanach = quelldaten(quelle.id);
            assert.deepEqual(quelleDanach, quelle, "Vorhandene Quellenquittung hat ihre Bindung verloren");
            assert(gueltig(quelleDanach));
            assert.equal(counts(), vorherVersand, "Versandzustand hat sich geändert");
            const sicht = await app.cron(`/api/cron/briefing-nachweis?mandat=${encodeURIComponent(profil.id)}&tag=${tag}`);
            assert.equal(sicht.status, 200);
            assert.equal(sicht.data?.gespeicherterNachweis?.inhaltHash, vorherPaket.payload.inhaltHash);
            note("Echter Worker-Neustart erhält Paket-, Quellenquittung und Versandzustand", "geprueft", auftragsAbbruch
              ? `Auftrag ${neustart.id}, ${neustart.versuche} Versuche; Fake-Push ${neustart.push}.`
              : `Zwei Prozesse ${neustart.erster.pid}/${neustart.zweiter.pid}, zwei reguläre quittierte Quellenfenster; Dispatcher jeweils 0/0.`);
          }
          continue;
        }
        if (pilotMorgenAusfall || pilotMorgenTeilfeed) {
          const [ausgabe] = kundenausgaben;
          if (pilotMorgenTeilfeed) {
            const bundestagsFeed = tagesbericht.quellen.find(q => q.wegId === "rp-bundestag");
            assert.equal(bundestagsFeed?.abruf, "teilweise", "Treffer aus den Pressemitteilungen bestätigen den ausgefallenen HIB-Feed nicht");
            assert.deepEqual(ausgabe.briefing.informationsluecken, ["Parlamentsmeldungen (Bund Basis)"]);
          } else {
            const ausgefalleneFeeds = tagesbericht.quellen.filter(q => fixture.PILOT_AUSFALL_15_DEZ.has("rp-" + q.quelle));
            assert.equal(ausgefalleneFeeds.length, 11);
            assert(ausgefalleneFeeds.every(q => q.abruf === "voruebergehend_blockiert"),
              "Die elf betroffenen Ausschusswege müssen tatsächlich ausfallen");
          }
          const morgenslots = laeufe.filter(lauf => lauf.morgenversorgung);
          assert.equal(morgenslots.length, 2, "Beide regulären Morgenslots müssen quittiert sein");
          assert(morgenslots.every(lauf => lauf.morgenversorgung.vollstaendig === false),
            "Kein vollständiger Abschluss bei fehlendem Pflichtbereich");
          assert(morgenstand?.abrufbar && morgenstand.paketGebunden && !morgenstand.vollstaendig
            && morgenstand.mitDipBeleg && morgenstand.prioritaeten > 0
            && morgenstand.paketFehler?.includes("quellenversorgung-unvollstaendig"),
          "Belegte Priorität in der abrufbaren Teilfassung fehlt: " + JSON.stringify(morgenstand));
          assert(ausgabe.gebunden && ausgabe.paket === "teilweise" && !ausgabe.vollstaendig
            && ausgabe.briefing.sichtbarerFachinhalt && ausgabe.briefing.hatTagesanlass
            && ausgabe.briefing.quellenluecke && ausgabe.briefing.informationsluecken.length > 0 && ausgabe.briefing.nurStandSichtbar
            && ausgabe.lage.sichtbareVorgaenge && ausgabe.radar.vorhanden && ausgabe.radar.sichtbareSignale,
          "Sichtbare Inhalte, belegte Lücken oder der reine Stand fehlen: " + JSON.stringify(ausgabe));
          note("15. Dezember · brauchbare Teilfassung um 07:30 Uhr", "geprueft",
            pilotMorgenTeilfeed
              ? "Pressemitteilungen bleiben erhalten, HIB fehlt, Lage und Radar bleiben sichtbar."
              : "Elf simulierte Ausschussausfälle, intern belegte Lücken und belegte Inhalte in Briefing, Lage und Radar.");
          continue;
        }
        if (pilotMorgen15) {
          const [ausgabe] = kundenausgaben;
          assert(morgenstand?.abrufbar && morgenstand.vollstaendig
            && morgenstand.mitDipBeleg && morgenstand.lageQuellenGebunden && tagesbericht.lageFrist && tagesbericht.briefingFrist,
          "Ausreichende Quellenbelege ergeben kein rechtzeitiges vollständiges Paket: " + JSON.stringify(morgenstand));
          assert(ausgabe.gebunden && ausgabe.vollstaendig && ausgabe.briefing.sichtbarerFachinhalt && ausgabe.briefing.hatTagesanlass
            && ausgabe.lage.sichtbareVorgaenge && ausgabe.lage.absaetze === 2
            && ausgabe.radar.status === "fresh" && ausgabe.radar.sichtbareSignale,
          "Vollständige Kundenausgabe fehlt: " + JSON.stringify(ausgabe));
          note("15. Dezember · vollständiges Morgenbriefing um 07:30 Uhr", "geprueft",
            "Quittungsgebundenes Briefing mit Tagesanlass, zwei belegten Lageabsätzen und aktuellem Radar.");
          continue;
        }
        if (saubererMorgen && ki503) {
          const erwartungen = { "503-voll": [4, 1, 3], "503-teil": [4, 2, 2], "503-budget": [3, 1, 2] };
          const [anfragen, fehler, abgerechnet] = erwartungen[ki503];
          const ki = transport.kiNachweis();
          assert.equal(ki.anfragen, anfragen);
          assert.equal(ki.injiziert.serverfehler, fehler);
          const buch = JSON.parse(db.psql(`select jsonb_build_object(
            'gebunden', (data->'betriebskostenBudget'->>'bound')::bigint,
            'offen', (select count(*) from jsonb_each(data->'betriebskostenBudget'->'calls') as x(id,c) where c->>'status'='ungeklaert'),
            'abgerechnet', (select count(*) from jsonb_each(data->'betriebskostenBudget'->'calls') as x(id,c) where c->>'status'='abgerechnet'),
            'offeneReserve', (select coalesce(sum((c->>'reserved')::bigint),0) from jsonb_each(data->'betriebskostenBudget'->'calls') as x(id,c)
              where c->>'status'='ungeklaert'))
            from public.helmut_store where id='main-auth' limit 1`));
          assert(buch.gebunden >= buch.offeneReserve && buch.offeneReserve > 0);
          assert(buch.gebunden <= (Number(process.env.HELMUT_LOKAL_KI_TAGESLIMIT_USD) || 1) * 1_000_000);
          assert.equal(buch.offen, fehler);
          assert.equal(buch.abgerechnet, abgerechnet);
          note("KI-503 und gebundene Kostenreserven", "geprueft", JSON.stringify({ anfragen, fehler, ...buch }));
          if (ki503 !== "503-voll") {
            assert(morgenstand.abrufbar && !morgenstand.vollstaendig && morgenstand.paketGebunden
              && morgenstand.paketZustand === "teilweise" && morgenstand.paketFehler?.includes("lage-text-fehlt")
              && morgenstand.briefingKarten > 0 && morgenstand.lageKarten > 0
              && morgenstand.lageAbsaetze === 0 && morgenstand.ausstehenderLagetext,
            "Verifizierte Teilfassung mit sichtbarer Lagelücke fehlt: " + JSON.stringify(morgenstand));
            note("Kundenleser liefert quittierte Teilfassung mit sichtbarer Lagelücke", "geprueft",
              `${morgenstand.briefingKarten} Briefingkarten, ${morgenstand.lageKarten} Lagekarten, 0 unbelegte Lageabsätze`);
            continue;
          }
        }
        if (wiederanlauf || pilotfolge) assert(morgenstand?.dipDokumente.includes(fixture.dipProbe(tag, true).original),
          "Kein tagesaktueller DIP-Beleg: " + JSON.stringify(morgenstand));
        if (tag === stoertag) {
          assert(transport.anzahlStoerungen() > 0, "503 am Bundestag wurde nicht ausgelöst");
          assert(abdeckung?.geplant > 0 && abdeckung.bestaetigt === abdeckung.geplant - 1,
            "Genau der gestörte Morgenabruf muss offen sein: " + JSON.stringify(abdeckung));
          assert(morgenstand.abrufbar && !morgenstand.vollstaendig && morgenstand.lageAbsaetze > 0
            && morgenstand.paketFehler?.includes("quellenversorgung-unvollstaendig"),
          "Die Störung muss in einer abrufbaren Teilfassung sichtbar sein: " + JSON.stringify(morgenstand));
          const plenum = tagesbericht.quellen.find(quelle => quelle.quelle === "bt-termine-plenum");
          assert(plenum?.belegHash && plenum.verspaetet && ["terminstand", "bestaetigt_unveraendert"].includes(plenum.abruf),
            "Der ursprüngliche Plenarauftrag muss nach der Störung noch am selben Tag bestätigt werden: " + JSON.stringify(plenum));
          note(`Teilfassung nach Bundestag-503 am ${tag}`, "geprueft",
            `${abdeckung.bestaetigt} von ${abdeckung.geplant} Pflichtbereichen bestätigt, Plenarauftrag später am selben Tag nachgeholt`);
          continue;
        }
        assert(abdeckung?.geplant > 0 && abdeckung.bestaetigt === abdeckung.geplant,
          "Morgenabrufe unvollständig: " + JSON.stringify(abdeckung));
        assert.deepEqual(morgenstand?.versorgung, { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] },
          "Das Paket nennt einen anderen Stand als die zurückgelesenen Belege");
        assert(laeufe.some(lauf => lauf.lage?.vollstaendig), "Kein vollständiger Lage-Lauf vor 07:30 Uhr");
        assert(morgenstand?.abrufbar && morgenstand.vollstaendig && morgenstand.lageAbsaetze > 0 && morgenstand.mitDipBeleg,
          "Gesunder Morgen ohne vollständiges Briefing und DIP-Beleg: " + JSON.stringify(morgenstand));
        if (azure) {
          assert(morgenstand.lageQuellenGebunden && morgenstand.paketGebunden,
            "Azure-Morgen ohne geprüfte Quellenreferenzen oder gespeicherte Paketbindung");
          note("Azure-Quellenreferenzen in der Kundenausgabe", "geprueft",
            `${morgenstand.lageAbsaetze} Absätze mit je einem gebundenen Dokument und quittiertem Morgenbriefing`);
        }
        note(`Vollständiger Morgen vor 07:30 Uhr mit DIP-Beleg am ${tag}`, "geprueft",
          `${abdeckung.bestaetigt} von ${abdeckung.geplant} Pflichtbereichen bestätigt`);
        if (pilotMorgen) {
          const wege = ["dip", ...require("../lib/helmut/quellen-bundestag-termine").QUELLEN.filter(q => q.packageId !== `pkg-${q.id}`).map(q => q.id),
            ...fixture.pilotPflichtfeeds().feeds.map(({ pfad }) => pfad.legacy_source_id)];
          const belege = tagesbericht.quellen.filter(q => q.aktuell && q.morgenbriefingFrist && q.belegHash);
          assert.equal(start.offen, 0, "Pilotmorgen braucht einen leeren Startbestand");
          assert.equal(wege.length, PILOT_PFLICHTWEGE, "Pflichtplan weicht vom bestätigten Pilotmorgen ab");
          assert.deepEqual(belege.map(q => q.quelle).sort(), wege.sort(), "Ein Pilot-Pflichtweg fehlt im Rücklesen");
          assert.deepEqual([abdeckung.geplant, abdeckung.bestaetigt, abdeckung.offen], [PFLICHTBEREICHE.length, PFLICHTBEREICHE.length, []]);
          assert.equal(tagesbericht.planluecken, 0);
          assert.deepEqual(laeufe.map(lauf => [lauf.slot, lauf.pfad]), ablauf.filter(termin =>
            slotZeit(termin) < frist).map(termin => [termin.zeit, termin.path]));
          const analysen = tagesbericht.folgearbeit.filter(a => a.job_type === "document_understanding");
          assert.deepEqual(analysen.map(a => [a.status, Number(a.anzahl)]), [["erledigt", 2]], "RSS- und DIP-Analyse müssen abgeschlossen sein");
          assert.equal(tagesbericht.dipAnalyse.length, 1);
          assert.equal(tagesbericht.dipAnalyse[0].status, "erledigt");
          const [ausgabe] = kundenausgaben;
          assert(tagesbericht.lageFrist && tagesbericht.briefingFrist && ausgabe.briefing.hatTagesanlass && morgenstand.lageQuellenGebunden
            && ausgabe.lage.sichtbareVorgaenge && ausgabe.lage.absaetze === 2
            && ausgabe.radar.vorhanden && ausgabe.radar.status === "fresh" && ausgabe.radar.sichtbareSignale,
          "Gebundene Kundenausgabe fehlt oder ist verspätet");
          note("Pilot-Pflichtquellen und Kundenausgaben", "geprueft",
            `${PILOT_PFLICHTWEGE} rückgelesene Pflichtquellen, 2 abgeschlossene Analysen, Lage, Radar-Signal und Morgenbriefing.`);
        }
        if (pilottag) {
          assert.equal(start.offen, 0, "Der Pilottag muss ohne Queue-Altbestand beginnen");
          assert.deepEqual(laeufe.map(lauf => [lauf.slot, lauf.pfad]),
            ablauf.filter(termin => !termin.kundenabruf).map(termin => [termin.zeit, termin.path]));
          assert.equal(tagesbericht.planluecken, 0, "Abweichung zwischen Quellenplan und Queue");
          assert.equal(tagesbericht.rueckstandEnde, 0, "Quellenaufträge sind am Tagesende offen");
          assert.equal(kundenausgaben.length, 3);
          assert(kundenausgaben.every(ausgabe => ausgabe.gebunden && ausgabe.vollstaendig && ausgabe.briefing.sichtbarerFachinhalt
            && ausgabe.lage.sichtbareVorgaenge && ausgabe.radar.vorhanden),
          "Kundenansichten fehlen an einem Tageslesepunkt: " + JSON.stringify(kundenausgaben));
          assert(kundenausgaben.slice(0, 2).every(ausgabe => !ausgabe.lage.tagesmeldungSichtbar));
          assert(kundenausgaben[2].lage.tagesmeldungSichtbar
            && kundenausgaben.every(ausgabe => ausgabe.paketErzeugtAm === kundenausgaben[0].paketErzeugtAm),
          "Die Tagesmeldung muss in der Lage sichtbar sein und der Morgenstand muss seine Bindung behalten");
          note("Regulärer Tag ohne Altbestand vollständig ausgeführt", "geprueft",
            `${slots.length} Quellenfenster, ${ausgaben.length} Ausgabe-Crontermine, ${kundenausgaben.length} bestätigte Kundenlesungen`);
          if (pilotfolge) {
            const vorher = tage.at(-2);
            assert.deepEqual(tagesbericht.budgettage.map(eintrag => eintrag.tag), szenarioTage.slice(0, tage.length));
            const buch = tagesbericht.budgettage.at(-1);
            assert(buch.aufrufe > 0 && buch.nicht_abgerechnet === 0);
            assert.equal(buch.aufrufe, tagesbericht.httpAnfragen.modell);
            const tageslimit = (Number(process.env.HELMUT_LOKAL_KI_TAGESLIMIT_USD) || 1) * 1_000_000;
            assert(Number.isSafeInteger(buch.abgerechnet_mikro_usd) && buch.abgerechnet_mikro_usd > 0
              && buch.abgerechnet_mikro_usd <= tageslimit, "Tagesabrechnung fehlt oder überschreitet das Fixture-Limit");
            assert(tagesbericht.dipAnalyse.length > 0 && tagesbericht.dipAnalyse.every(a => a.status === "erledigt"),
              "Der DIP-PDF-Beleg muss auch mit abgeschlossener Analyse quittiert sein");
            if (vorher) {
              assert.deepEqual(tagesbericht.budgettage.slice(0, -1), vorher.budgettage, "Buchungen vom Vortag wurden verändert");
              assert(Date.parse(kundenausgaben[0].paketErzeugtAm) > Date.parse(vorher.kundenausgaben[0].paketErzeugtAm),
                "Der neue Tag muss ein frisch quittiertes Morgenpaket liefern");
            }
            note(`UTC-Budgettag ${tag} und unabhängige Kundenausgabe bestätigt`, "geprueft",
              `${buch.aufrufe} abgerechnete Fixture-Modellaufrufe`);
          }
        }
        continue;
      }
      assert.equal(tagesbericht.eingeplant, tagesbericht.bedarf, `Tagesplan oder Queue unvollständig für ${tag}`);
      assert.equal(tagesbericht.planluecken, 0, `Quellenplanabweichung für ${tag}`);
    }
    if (!kapazitaetsprobe) {
      if (siebentage) {
        assert.deepEqual(tage.map(t => t.tag), siebentage.tage);
        note("Quellen- und Modellantworten, PostgREST-Ausfall und Worker-Modulcache-Neubau", "geprueft",
          "Synthetische Daten, abgeschotteter Fixture-Transport und 0 Live-Provider-Aufrufe", "simulation");
      }
      if (monat) {
        assert.deepEqual(tage.map(t => t.tag), szenarioTage);
        const archiv = JSON.parse(db.psql("select json_build_object('fenster',count(distinct freshness_window),'erledigt',count(*) filter(where status='erledigt')) from public.helmut_jobs where job_type='source_fetch' and payload->>'art'='person-archiv';"));
        konfiguration.archiv = archiv;
        note("Archivwechsel über den gesamten Monat", archiv.fenster >= 4 && archiv.erledigt >= 4 ? "geprueft" : "fehlgeschlagen", JSON.stringify(archiv));
        if(pruefungen.some(p=>p.status==="fehlgeschlagen")) process.exitCode=1;
      }
      if (!process.exitCode) note(abnahmeAbgeschlossen, "geprueft");
      return;
    }
    const archivreste = await db.psql("select count(*) from public.helmut_jobs where job_type='source_fetch' and payload->>'art'='person-archiv'");
    assert.equal(Number(archivreste), 1, "Archivauftrag wurde erneut statt fortgesetzt");
    const { fensterKennung, fensterKonfig } = require("../lib/helmut/source-demand");
    const archivStunden = fensterKonfig().archivStundenFenster;
    assert.notEqual(fensterKennung(START - TAG, archivStunden), fensterKennung(START, archivStunden));
    note("Archivwechsel und keine erneute Anlage im selben Archivfenster", "geprueft");
    const berlin = require("../lib/helmut/briefing-frische");
    assert.equal(berlin.berlinTagKey("2026-10-24T22:03:00Z"), "2026-10-25");
    assert.equal(berlin.berlinTagKey("2026-10-25T22:03:00Z"), "2026-10-25");
    assert.equal(berlin.berlinTagKey("2026-03-28T22:03:00Z"), "2026-03-28");
    assert.equal(berlin.berlinTagKey("2026-03-29T22:03:00Z"), "2026-03-30");
    note("Sommer- und Winterzeit", "geprueft", "Tagesgrenzen des produktiven Berliner Kalenders");
    const crawler = require("../lib/helmut/crawler");
    await assert.rejects(crawler.fetchUrl(url, 0, { binary: true, maxBytes: 16 }), /Response too large/);
    await assert.rejects(crawler.fetchUrl(url, 0, { now: uhr.now, deadlineMs: uhr.now() }), /quellenabruf-zeitbudget/);
    note("Abrufzeitbudget und Speichergrenze für HTTP-Antworten", "geprueft",
      "Echter Abrufparser an kleinem Fixture mit abgesenkter Byte-Grenze und abgelaufener Frist", "simulation");
    assert.deepEqual(transport.unbekannt, [], "Unbekannte Fixture-Ziele");
    konfiguration.datenbankEndzustand = db.stand();
    konfiguration.spitzenRssBytes = process.resourceUsage().maxRSS * 1024;
    note("Hetzner-Worker, Ausgabe-Crons, atomare Doppelstart-Sperre und PostgreSQL-Zeitwechsel", "geprueft", "Zwei UTC-Tage");
    note("Atomarer Anbieter-/Originalverbrauch und technische Abschlüsse", "geprueft", "Aus PostgreSQL am Ende jedes Morgens");
    note("Ausgaben und einzelne Quellenbelege abgeglichen", "geprueft", "Echter Fälligkeitsabgleich liest gespeicherte Belege, Jobstatus und Ausgabe");
    if (!tage.some(t => t.googleErledigt < t.googleBedarf && t.googleReservierungen > 0)
      || !tage.some(t => t.originalReservierungen === 16 && t.quellen.some(q => /originalquote/.test(q.blocker || ""))))
      note("Reproduktion der bekannten Anbieter- und Originalmängel", "offen", "Beide beobachteten Engpässe sind im Lauf noch zu bestätigen.");
    else note("Reproduktion der bekannten Anbieter- und Originalmängel", "geprueft");
  } finally {
    if (db) {
      const { dauerMs: _uhrwert, ...restMessung } = db.restBericht();
      konfiguration.datenbankTageslauf = restMessung;
    }
    await app?.stoppe();
    await transport?.stoppe();
    await db?.stoppe();
    if (produktpipeline) produktpipeline.arbeite = originalArbeite;
    uhr.stoppe();
  }
}

if (require.main === module) {
  const lauf = process.env.GITHUB_RUN_ID || randomUUID();
  let commit = null;
  try {
    if (monat && process.env.HELMUT_MONATS_MANIFEST) {
      // Der netzlose Container erhält ein überprüftes Archiv des korrigierten Checkouts.
      // Die Bereitstellung hat die Dateiliste außerhalb des Containers aus Git gewonnen.
      const manifest = require("node:fs").readFileSync(process.env.HELMUT_MONATS_MANIFEST,"utf8");
      const beleg=JSON.parse(manifest);
      assert(/^[a-f0-9]{40}$/.test(beleg.commit) && Array.isArray(beleg.dateien) && beleg.dateien.length > 100);
      for (const [pfad, soll] of beleg.dateien) {
        assert(!pfad.startsWith("/") && !pfad.split("/").includes(".."));
        assert.equal(createHash("sha256").update(require("node:fs").readFileSync(pfad)).digest("hex"),soll,pfad);
      }
      commit = beleg.commit;
      process.env.HELMUT_COMMIT_SHA = commit;
      konfiguration.dateimanifestSha256 = createHash("sha256").update(manifest).digest("hex");
      konfiguration.arbeitsbaumSauber = beleg.sauber;
    } else {
      commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
      konfiguration.arbeitsbaumSauber = !execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim();
    }
    if (process.env.GITHUB_SHA) assert.equal(commit, process.env.GITHUB_SHA, "Checkout stimmt nicht mit Github-SHA überein");
    if (!konfiguration.arbeitsbaumSauber) abweichungen.push("Lokaler Arbeitsbaum weicht vom Bericht-Commit ab.");
  } catch (error) {
    note("Commitbindung", "fehlgeschlagen", error.message);
    process.exitCode = 1;
  }
  function schreibeBericht() {
    const daten = { commit, lauf, versuch: process.env.GITHUB_RUN_ATTEMPT || null,
      konfiguration, tage, pruefungen, abweichungen, vergleich };
    const bericht = !kapazitaetsprobe
      ? { ...daten, szenario: process.argv[2], ergebnis: process.exitCode ? "fehlgeschlagen"
        : pruefungen.some(p => p.name === abnahmeAbgeschlossen) ? "bestanden" : "offen" }
      : erstelleBericht({ ...daten, szenario: "produktionsnah-20261119" });
    const pfad = process.env.HELMUT_QUELLEN_PRUEFBERICHT;
    if (pfad) {
      writeFileSync(pfad + ".json", JSON.stringify(bericht, null, 2) + "\n");
      writeFileSync(pfad + ".md", formatiere(bericht));
    }
    return bericht;
  }
  const formatiere = bericht => kapazitaetsprobe ? formatiereBericht(bericht) : [
    livePlan ? `## HELMUT ${livePlan.TITEL}`
      : siebentage ? "## HELMUT lokaler Siebentagesnachweis" : paketerholung ? "## HELMUT lokale Paketerholung über zwei Betriebstage" : betriebstag ? "## HELMUT lokaler Betriebsnachlauf 11. Dezember" : dreitage ? "## HELMUT lokale Dreitagesabnahme" : pilottag ? "## HELMUT regulärer Pilottag"
      : zweiMandateTeilmorgen ? "## HELMUT Zwei-Mandats-Morgennachweis mit Teilversorgung"
      : zweiMandate ? "## HELMUT Zwei-Mandats-Morgennachweis"
      : wiederanlauf ? "## HELMUT Wiederanlauf nach Quellenstörung" : "## HELMUT Morgen ohne simulierte Störungen", "",
    `Commit ${bericht.commit} · Lauf ${bericht.lauf}/${bericht.versuch} · Ergebnis **${bericht.ergebnis}**`, "",
    ...(siebentage ? [...formatiereSiebentage(bericht.tage), ""] : []),
    ...bericht.pruefungen.map(p => `- ${p.name} · ${p.status}${p.beleg ? " · " + p.beleg : ""}`), ""
  ].join("\n");
  const ausfuehrung = process.exitCode ? Promise.resolve() : main(schreibeBericht);
  ausfuehrung.catch(error => {
    note("Laufzeitvertrag", "fehlgeschlagen", error.message);
    console.error(error.stack);
    process.exitCode = 1;
  }).finally(() => {
    console.log(formatiere(schreibeBericht()));
  });
}
