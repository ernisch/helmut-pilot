"use strict";

// Ablauf und Abnahme der Variante `live-woche`: sieben Betriebstage im selben Bestand, drei Mandate, Zeitplan vom Server.
// Die Prüfpunkte stehen fest in live-woche-pruefpunkte.js. Jeder läuft immer. Fehlt einer, ist der Lauf rot.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const W = require("./fixtures/live-woche"), P = require("./fixtures/live-plan");
const STUNDE = 3600000;

// Uhrzeiten aus den Timern des Servers (infra/hetzner), Berliner Zeit. Der Betriebstag beginnt um 00:00 Uhr Berlin, im Winter 23:00 UTC.
function timer(name) {
  const text = fs.readFileSync(path.join(__dirname, "../infra/hetzner", name + ".timer"), "utf8");
  return [...text.matchAll(/^OnCalendar=\*-\*-\* (\S+?):(\S+?):00 Europe\/Berlin$/gm)].flatMap(([, h, m]) =>
    (h === "*" ? Array.from({ length: 24 }, (_, i) => i) : h.split(",").map(Number)).flatMap(stunde => m.split(",").map(minute => (stunde * 60 + Number(minute)) * 60000)));
}

async function beobachte(umgebung) {
  const { db, app, uhr, transport, ausgaben, tage, workerTermine, tagesbeginn, tagesende, leseKundenausgabe, leseKundenstart } = umgebung;
  const worker = require("../worker"), tagesbetrieb = require("../lib/helmut/quellen-tagesbetrieb"), ansichten = require("./lib/briefing-ansichten");
  const monitor = require("../lib/helmut/betriebsmonitor"), abgleich = require("../lib/helmut/quellenarchitektur/faelligkeitsabgleich");
  const json = sql => JSON.parse(db.psql(`select coalesce(json_agg(t),'[]') from (${sql}) t`));
  const marke = text => db.psql("select string_agg(tablename, ',' order by tablename) from pg_tables where schemaname = 'public'").split(",")
    .filter(tabelle => db.psql(`select exists(select 1 from public."${tabelle}" x where x::text like '%${text}%')`) === "t");

  // Echte Dauer je Schritt und je Datenbankanfrage. Die Prüfuhr steht dabei still, deshalb zählt hier die Uhr des Rechners.
  const dauer = {}, datenbank = { anfragen: 0, maxMs: 0, pfad: null }, echterAbruf = globalThis.fetch;
  const miss = async (art, lauf) => { const start = performance.now(); try { return await lauf(); } finally { (dauer[art] ||= []).push(Math.round(performance.now() - start)); } };
  globalThis.fetch = async (input, init) => {
    if (!String(input).startsWith(process.env.SUPABASE_URL)) return echterAbruf(input, init);
    const start = performance.now();
    try { return await echterAbruf(input, init); } finally {
      const ms = Math.round(performance.now() - start); datenbank.anfragen++;
      if (ms > datenbank.maxMs) Object.assign(datenbank, { maxMs: ms, pfad: new URL(String(input)).pathname });
    }
  };

  // Zweites Mandat im selben Bestand. Die Zulassung nennt beide Kennungen, wie in Production bei mehr als einem Kunden.
  const kosten = require("../lib/helmut/betriebskosten-budget");
  for (const m of W.mandate.slice(1)) await db.storage.saveProfile(m);
  process.env[kosten.ZULASSUNG_ENV] = JSON.stringify({ version: 1, budgetContractHash: kosten.vertrag().contractHash, profileIds: W.mandate.map(m => m.id) });
  const profile = await db.storage.listFullProfiles();
  kosten.pruefeProfile(kosten.vertrag(), profile);
  const mandate = W.mandate.map(m => profile.find(p => p.id === m.id));
  const A = require("./lokal-umgebung/altbestand"), menge = process.env.HELMUT_LOKAL_MENGE === "on";
  const altbestand = menge ? A.lege(db, { beginnMs: tagesbeginn(W.tage[0]), mandate }) : null;
  const katalog = await db.storage.listSourceArchitectureRows();
  const suchen = mandate.flatMap(m => require("../lib/helmut/scheduler").mandateNewsSources(m).filter(require("../lib/helmut/gdelt-suche").istGdeltQuelle)
    .map(q => ({ id: q.id, mandat: m.id, url: q.url })));
  const geplant = Object.fromEntries(mandate.map(m => [m.id, require("../lib/helmut/morgen-abdeckung").planFuerMandat(m, katalog)
    .map(b => ({ name: b.name, wege: b.pfade.map(p => p.id) }))]));

  // Der Leerlaufbeleg läuft über den echten Code. Nur die Systemdatei des Servers, die den laufenden Worker nennt, ist nachgestellt.
  const leerlauf = require("../lib/helmut/quellen-leerlauf"), instanz = "0123456789ab", gestartetMs = uhr.now() - STUNDE;
  process.env.HELMUT_COMMIT_SHA ||= "0".repeat(40);
  // Wie auf dem Server. Ohne beide Angaben entsteht kein Leerlaufbeleg, und jede Ruhe sähe nach Stillstand aus.
  Object.assign(process.env, { HELMUT_CRAWL_EXECUTOR: "hetzner", HELMUT_EXEC_LOCATION: "hetzner-de" });
  const leseWorker = () => ({ version: 1, commit: process.env.HELMUT_COMMIT_SHA, instanz, gestartetMs, beobachtetMs: uhr.now() });
  const ruhe = {}, abbruch = [], fenster = [], doppelt = [];
  const { setze: rolle } = require("./lokal-umgebung/schalter");
  async function quellenfenster() {
    rolle("worker");
    const startMs = uhr.now();
    let ergebnis;
    await worker.einmal({ signal: new AbortController().signal, jetzt: uhr.now, log: () => {},
      lauf: () => miss("Worker", async () => (ergebnis = await worker.quellenlauf())) });
    // `einmal` schreibt den Beleg nicht, das macht im Dauerbetrieb `betreibe` nach jedem Fenster.
    await leerlauf.schreibe({ startMs, jetztMs: uhr.now(), ergebnis, instanz, prozessStartMs: gestartetMs });
    if (!ergebnis.arbeitsfenster) ruhe[ergebnis.grund] = (ruhe[ergebnis.grund] || 0) + 1;
    if (ergebnis.arbeitsfenster) fenster.push({ startMs, ende: ergebnis.lauftelemetrie?.ende === true, status: ergebnis.lauftelemetrie?.status ?? null });
    return ergebnis;
  }
  const gesundheit = async morgen => {
    const r = await miss("Health Watch", () => monitor.lese({ morgen, now: new Date(uhr.now()), leseQuellenleerlauf: jetztMs => leerlauf.bestaetigt({ jetztMs, leseWorker, leseZeit: uhr.now, request: db.storage.supabaseRequest }) }));
    return { zeit: new Date(uhr.now()).toISOString(), morgen: r.morgen, befunde: r.befunde };
  };

  // Der Worker wird genau in dem Fenster beendet, in dem der Abruf beim Bundestag fällig ist.
  const dipFaellig = () => db.psql(`select exists(select 1 from public.helmut_jobs where job_type = 'source_fetch' and status = 'wartend'
    and payload->'quelle'->>'id' = '${W.STOERUNGEN.abbruch.id}' and first_due_at <= to_timestamp(${uhr.now() / 1000}))`) === "t";

  // Das Bundesgesetzblatt bleibt im Plan aus. Seine echte Antwort liest hier der Crawler direkt am ersten Tag, ohne etwas zu speichern.
  const einzeln = W.echt ? (uhr.setze(tagesbeginn(W.tage[0])), await require("./live-woche-echt").liesEinzeln()) : null;
  const ergebnis = {};
  for (const tag of W.tage) {
    // Fehlen Aufzeichnungen, ist der Lauf ohnehin rot. Dann genügt der erste Tag, um die fehlenden Adressen zu nennen.
    if (W.aufzeichnungsstand()?.fehlend.size) break;
    const beginn = tagesbeginn(tag);
    uhr.setze(beginn);
    const { frist } = tagesbetrieb.zeiten(uhr.now()), health = [];
    const ausgabe = (name, wort) => timer(name).map(ms => ({ soll: beginn + ms, pfad: ausgaben.find(a => a.path.includes(wort)).path }));
    const slots = [...workerTermine(tag).map(t => ({ soll: t.termin, worker: true })), ...ausgabe("helmut-briefing-lage", "lage-briefing"), ...ausgabe("helmut-briefing-morgen", "morning-briefing"),
      ...timer("helmut-health-watch-betrieb").map(ms => ({ soll: beginn + ms, watch: false })), ...timer("helmut-health-watch-morgen").map(ms => ({ soll: beginn + ms, watch: true })),
      { soll: frist, lesen: true }].sort((a, b) => a.soll - b.soll);
    let gelesen = null, abbruchOffen = !W.echt && tag === W.STOERUNGEN.abbruch.tag, doppeltOffen = !W.echt && tag === W.STOERUNGEN.doppelt.tag;
    for (const slot of slots) {
      // Ein ausgefallener Worker holt verpasste Viertelstunden nicht nach. Alle anderen Termine kommen wie geplant.
      if (slot.worker && slot.soll < uhr.now() - 60000) continue;
      uhr.setze(Math.max(slot.soll, uhr.now()));
      rolle(slot.worker ? "worker" : "app");
      if (slot.lesen) {
        gelesen = Object.fromEntries(await Promise.all(mandate.map(async m => {
          const stand = await miss("Kundenansicht", () => leseKundenausgabe(app, m)), start = await leseKundenstart(app, m);
          return [m.id, { stand, start, ...ansichten(stand, new Date(frist).toISOString(), m) }];
        })));
      } else if (slot.worker && abbruchOffen && dipFaellig()) {
        abbruchOffen = false;
        const r = await require("./lokal-umgebung/worker-auftragsabbruch")({ root: path.resolve(__dirname, ".."), uhr, storage: db.storage, woche: true });
        transport.abrufe.push(...r.abrufe); transport.modellarbeit.push(...r.modellarbeit); transport.injizierteAntworten.push(...r.injiziert);
        abbruch.push({ tag, id: r.id, versuche: r.versuche, push: r.push });
      } else if (slot.worker && doppeltOffen) {
        doppeltOffen = false;
        doppelt.push(...(await Promise.all([quellenfenster(), worker.quellenlauf()])).map(r => ({ art: "worker", gestartet: Boolean(r.arbeitsfenster), grund: r.grund || r.reason || null })));
      } else if (slot.worker) await quellenfenster();
      else if (slot.pfad) {
        const mal = !W.echt && tag === W.STOERUNGEN.doppelt.tag ? 2 : 1;
        for (const r of await Promise.all(Array.from({ length: mal }, () => miss(slot.pfad.includes("lage") ? "Lage" : "Briefing", () => app.cron(slot.pfad))))) assert.equal(r.status, 200, `Ausgabe-Cron ${slot.pfad}`);
      } else health.push(await gesundheit(slot.watch));
    }
    uhr.setze(tagesende(tag) - 1000);
    const abrufauftraege = json(`select j.id, j.payload->'quelle'->>'id' as quelle, j.status, j.attempts as versuche, j.finished_at as fertig, j.tenant_id as mandat, b.data#>>'{ergebnis,art}' as ergebnis
      from public.helmut_jobs j left join public.helmut_store b on b.id = 'main-quellenfaelligkeit-' || j.id
      where j.job_type = 'source_fetch' and j.first_due_at >= to_timestamp(${beginn / 1000}) and j.first_due_at < to_timestamp(${tagesende(tag) / 1000}) order by 2`);
    // Wartend ist nur ein Auftrag, der fällig war und nicht erledigt ist. Der Grund steht dabei.
    const offen = json(`select job_type as art, status, last_error as grund, payload->>'url' as url, extract(epoch from (now() - first_due_at))/3600 as stunden, lease_owner is not null as belegt
      from public.helmut_jobs where status not in ('erledigt','abgebrochen','uebersprungen') and first_due_at <= now() order by first_due_at`);
    const stoerungen = await miss("Abgleich", async () => abgleich.lese({ catalog: await db.storage.listSourceArchitectureRows(), profiles: mandate, jetztMs: uhr.now(), storage: db.storage }));
    ergebnis[tag] = { gelesen, abrufauftraege, offen, health, abgleich: { zustand: stoerungen.zustand, fehler: stoerungen.faelligkeiten.filter(f => f.abruf === "fehlgeschlagen").map(f => ({ weg: f.wegId, blocker: f.blocker })),
      luecken: stoerungen.luecken } };
    tage.push({ tag, abrufe: abrufauftraege.length, offen: offen.length, modellaufrufe: transport.modellarbeit.filter(m => m.tag === tag).length,
      ...Object.fromEntries(mandate.map((m, i) => ["mandat" + "ABC"[i], { paket: gelesen[m.id].stand.paketStatus?.zustand ?? null, lageAbsaetze: gelesen[m.id].stand.lageBriefing?.paragraphs?.length || 0 }])) });
    umgebung.schreibeZwischenstand();
  }
  const aufnahme = W.aufzeichnungsstand();
  globalThis.fetch = echterAbruf;
  const messung = { altbestand, ende: A.bestand(db), datenbank, dauer: Object.fromEntries(Object.entries(dauer).map(([art, werte]) => {
    const w = [...werte].sort((a, c) => a - c); return [art, { anzahl: w.length, mitte: w[w.length >> 1], max: w.at(-1) }]; })) };
  return { mandate, geplant, messung, einzeln, aufnahme: aufnahme && { fehlend: [...aufnahme.fehlend.values()], genaehert: [...aufnahme.genaehert], gesperrt: [...aufnahme.gesperrt],
      am: aufnahme.index.aufgezeichnetAm, antworten: Object.entries(aufnahme.index.antworten).map(([url, a]) => ({ url, status: a.status, bytes: a.bytes })) }, suchen, tage: ergebnis, abbruch, fenster, ruhe, doppelt,
    wege: json(`select id, legacy_source_id as quelle from public.retrieval_paths where status not in ('paused','archived') and activation_mode not in ('manual','dev_only') order by id`),
    ruhend: Number(db.psql("select count(*) from public.retrieval_paths where status in ('paused','archived')")),
    dokumente: json("select source_id as quelle, title as titel, summary as text, url, created_at as gespeichert from public.raw_documents where id not like 'rd-altbestand-%' order by url"),
    termine: json(`select s.data->>'sourceId' as quelle, max(jsonb_array_length(s.data->'documents')) as dokumente,
      max(jsonb_array_length(s.data->'meetings') + (select coalesce(sum(jsonb_array_length(coalesce(d->'events', '[]'))), 0) from jsonb_array_elements(s.data->'documents') d)) as termine,
      max((select max(coalesce(e->>'startDay', e->>'day')) from jsonb_array_elements(s.data->'documents') d, jsonb_array_elements(coalesce(d->'events', d->'meetings')) e)) as spaetester
      from public.helmut_store s where s.id like '%-bt-terminstand-%' group by 1 order by 1`),
    vorgaenge: json("select vorgang_id, best_source_url as url from public.knowledge_objects where id not like 'ko-vg-altbestand-%'"),
    briefings: json("select user_id as mandat, slot, id from public.briefings order by id"),
    mandatsauftraege: json("select tenant_id as mandat, payload::text as inhalt from public.helmut_jobs where tenant_id is not null"),
    zaehler: json("select day::text as tag, scope, used from public.llm_budget_counters order by 1, 2"),
    spuren: { text: marke(P.SPERRTEXT), gesperrt: [...marke("GESPERRTERANBIETER"), ...marke("gesperrter-beitrag")] },
    abrufe: transport.abrufe, unbekannt: transport.unbekannt, injiziert: transport.injizierteAntworten, modellarbeit: transport.modellarbeit };
}

module.exports = async function abnahme(umgebung) {
  const { note, pruefungen, schreibeZwischenstand, abnahmeAbgeschlossen } = umgebung;
  const { PUNKTE, NAMEN } = require("./live-woche-pruefpunkte");
  const b = await beobachte(umgebung);
  if (process.env.HELMUT_QUELLEN_PRUEFBERICHT) fs.writeFileSync(process.env.HELMUT_QUELLEN_PRUEFBERICHT + ".woche.json", JSON.stringify(b), { mode: 0o600 });
  if (b.aufnahme && process.env.HELMUT_QUELLEN_PRUEFBERICHT) fs.writeFileSync(process.env.HELMUT_QUELLEN_PRUEFBERICHT + ".fehlend.json", JSON.stringify(b.aufnahme.fehlend, null, 1), { mode: 0o600 });
  for (const [name, pruefe] of PUNKTE) {
    try { note(name, "geprueft", pruefe(b)); } catch (error) { note(name, "fehlgeschlagen", String(error.message).replace(/\s+/g, " ").slice(0, 1500)); }
  }
  schreibeZwischenstand();
  const offen = NAMEN.filter(name => pruefungen.filter(p => p.name === name && p.status === "geprueft").length !== 1);
  assert.deepEqual(offen, [], "Prüfpunkte nicht erfüllt");
  note(abnahmeAbgeschlossen, "geprueft", `${NAMEN.length} Prüfpunkte an ${W.tage.length} Betriebstagen`);
};
