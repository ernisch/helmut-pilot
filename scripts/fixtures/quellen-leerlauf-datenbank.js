"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: warte } = require("node:timers/promises");
const leerlauf = require("../../lib/helmut/quellen-leerlauf");
const { erzeugePlanungsrest } = require("../../lib/helmut/quellen-planungsrest");
const { pruefe: pruefeAutomatik } = require("../../lib/helmut/quellen-automatik");
const { bereiteOp03RlsVor } = require("../op03-rls-datenbank-test");

const supabase = path.join(__dirname, "../../supabase");
const sql = datei => fs.readFileSync(path.join(supabase, datei), "utf8");
const store = "http-leerlauf";
const replay = store + "-replay";
const abgelaufen = store + "-abgelaufen";
const userId = "2ffab6b0-23cd-4a14-8417-e180b43604d0";
const sessionId = "1903483b-7ec0-45b7-928a-128432fc0183";
const statusId = storeId => storeId + "-quellen-leerlauf-hetzner";
const pfad = "/rest/v1/helmut_store";
const start = Date.parse("2026-12-27T22:15:07Z");
const slotMs = 15 * 60_000;
const beobachtet = start + slotMs + 10;
const schaue = beobachtet + 30_000;
const tag = "2026-12-27";
const sha = "a".repeat(40);
const instanz = "1".repeat(12);
const env = { HELMUT_EXEC_LOCATION: "hetzner-de", HELMUT_CRAWL_EXECUTOR: "hetzner",
  HELMUT_COMMIT_SHA: sha, HELMUT_SUPABASE_STORE_ID: store, HELMUT_QUELLEN_ARBEITSFENSTER: "on" };
const wartet = { uebersprungen: true, verarbeitet: false, grund: "automatik-wartet" };
const erledigt = { uebersprungen: true, verarbeitet: false, grund: "automatik-erledigt" };
const iso = ms => new Date(ms).toISOString();

function installiereStore(psql) {
  // Kanonische Store-Tabelle, RLS und Zeittrigger. Die bestehende Suite seedet selbst.
  const schema = sql("schema.sql");
  const ende = schema.indexOf("insert into public.helmut_store (id, data)");
  assert.ok(ende > 0);
  psql(schema.slice(0, ende));
}

async function bereiteVor(psql) {
  // Minimaler Auth-Provider-Unterbau für die eingecheckte OP-03-Migration.
  // PostgREST validiert die signierten synthetischen Rollentokens.
  // Der vorige Kostenfall verwendet seinen eigenen vereinfachten Zähler.
  // Auf demselben Prüfcluster bekommt OP-03 jetzt seine kanonische Tabelle.
  psql(`alter table public.llm_budget_counters rename to fixture_llm_budget_counters;
    create schema auth;
    create table auth.users (id uuid primary key);
    create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(), not_after timestamptz);
    grant usage on schema auth to authenticated, service_role;`);
  await bereiteOp03RlsVor({ psql });
  psql(sql("migrations/20260727_process_runs_relational.sql"));
  psql(sql("migrations/20261113165614_frische_tagesarbeit.sql"));
  psql(`grant select on public.process_runs to service_role;
    insert into auth.users values ('${userId}');
    insert into auth.sessions (id,user_id) values ('${sessionId}','${userId}');
    insert into helmut_authz.accounts values ('leerlauf-konto','${userId}','active',1,now()-interval '1 minute',now());
    insert into public.mandate_profiles (user_id,aktiv) values ('leerlauf-mandat',true);
    insert into helmut_authz.memberships values ('leerlauf-konto','leerlauf-mandat','owner',true,null,true);
    insert into public.helmut_store (id,data) values ('main-p-leerlauf-mandat','{}');
    notify pgrst, 'reload schema';`);
}

async function pruefeRollen(base, signiere) {
  async function get(role, id, claims) {
    const response = await fetch(base + pfad + "?id=eq." + id + "&select=id,data,updated_at", {
      headers: { Authorization: "Bearer " + signiere(role, claims) },
      signal: AbortSignal.timeout(2000), redirect: "error"
    });
    return { status: response.status, rows: await response.json() };
  }
  const claims = { sub: userId, session_id: sessionId };
  const eigen = await get("authenticated", "main-p-leerlauf-mandat", claims);
  const fremd = await get("authenticated", statusId(store), claims);
  const anonym = await get("anon", statusId(store));
  console.log(`Quellen-Leerlaufstatus Rollen-HTTP: eigen=${eigen.status} betriebsstatus=${fremd.status} anon=${anonym.status}`);
  assert.equal(eigen.status, 200);
  assert.equal(eigen.rows[0]?.id, "main-p-leerlauf-mandat");
  assert.deepEqual(fremd, { status: 200, rows: [] });
  assert.equal(anonym.status, 403);
}

const erlaubtePatchCodes = new Set([
  "PGRST100", "PGRST102", "PGRST107", "PGRST116", "PGRST122", "PGRST204", "PGRST205",
  "22007", "22023", "22P02", "23502", "23505", "23514", "42501", "42601", "42702", "42703", "42804", "42883", "42P01"
]);

function klassifizierePatchFehler(status, antwort) {
  if (erlaubtePatchCodes.has(antwort?.code)) {
    return { status, schicht: antwort.code.startsWith("PGRST") ? "postgrest" : "sqlstate", code: antwort.code };
  }
  if (status === 502 && typeof antwort?.message === "string" && antwort.message.startsWith("datenbanktor: ")) {
    return { status, schicht: "gateway", code: "UPSTREAM" };
  }
  return { status, schicht: "unbekannt" };
}

async function patchDiagnose(base, pruefung) {
  const ziel = new URL(pfad, base).href + "?";
  const transport = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const antwort = await transport(url, opts);
    if (typeof url === "string" && url.startsWith(ziel) && opts?.method === "PATCH" && !antwort.ok) {
      // Nur die isolierte PATCH-Antwort beobachten. Produktionstransport und
      // Assertions behalten die Originalantwort. Weder Body noch Header loggen.
      const body = await antwort.clone().json().catch(() => null);
      console.log("Quellen-Leerlaufstatus PATCH-Fehler", JSON.stringify(klassifizierePatchFehler(antwort.status, body)));
    }
    return antwort;
  };
  try {
    return await pruefung();
  } finally {
    globalThis.fetch = transport;
  }
}

async function pruefe({ psql, base, signiere, request, datenbanktor }) {
  assert.equal(new URL(base).hostname, "127.0.0.1");
  console.log("Quellen-Leerlaufstatus Phase: Schema und OP-03");
  await bereiteVor(psql);
  const bereitBis = Date.now() + 5000;
  for (;;) {
    try {
      await request("/rest/v1/process_runs?select=run_id&limit=1", { timeoutMs: 1000 });
      break;
    } catch (error) {
      // Nur den erwarteten vorübergehenden Schema-Cache-Miss abwarten.
      if (Date.now() >= bereitBis || !error.message.includes("PGRST205")) throw error;
      await warte(50);
    }
  }
  const anfragen = [];
  const anzahlSchreibzugaenge = () => Object.entries(datenbanktor.messung.nachRpc)
    .filter(([name]) => !name.startsWith("GET "))
    .reduce((summe, [, anzahl]) => summe + anzahl, 0);
  let timeout;
  async function protokolliert(ziel, optionen) {
    const methode = optionen?.method || "GET";
    anfragen.push(methode);
    try {
      return await request(ziel, optionen);
    } catch (error) {
      const http = /^Supabase storage failed \(([45]\d{2})\):/.exec(error.message);
      if (http && ["GET", "PATCH", "POST"].includes(methode)) {
        console.log(`Quellen-Leerlaufstatus Transport-HTTP: ${methode} ${http[1]}`);
      }
      if (/^Supabase storage timed out after \d+ms: \/rest\/v1\/helmut_store$/.test(error.message)) timeout = error;
      throw error;
    }
  }

  const prozessStartMs = start - slotMs;
  const write = (zeit, ergebnis = erledigt, prozess = prozessStartMs) =>
    leerlauf.schreibe({ startMs: zeit, jetztMs: zeit, ergebnis, env, instanz, prozessStartMs: prozess, request: protokolliert });
  const row = async () => {
    const rows = await request(pfad + "?id=eq." + statusId(store) + "&select=id,data,updated_at");
    assert.equal(rows.length, 1);
    return rows[0];
  };
  console.log("Quellen-Leerlaufstatus Phase: Einfügen und konkurrierende Slots");
  const serverSeit = psql("select clock_timestamp()");
  assert.equal(await write(start), true);
  assert.deepEqual(anfragen.splice(0), ["PATCH", "POST"]);
  const erster = await row();
  assert.equal(erster.data.beobachtetAm, iso(start));
  assert.ok(Date.parse(erster.updated_at) >= Date.parse(serverSeit));
  assert.ok(Date.parse(erster.updated_at) <= Date.parse(psql("select clock_timestamp()")));

  // Zwei konkurrierende PATCHes: Eine ältere Startzeit darf den jüngeren Slot
  // auch bei vertauschter HTTP-Reihenfolge nicht überschreiben.
  assert.deepEqual(await Promise.all([write(beobachtet, wartet), write(start + 1)]), [true, true]);
  assert.equal(anfragen.splice(0).filter(methode => methode === "POST").length, 1);
  const aktuell = await row();
  assert.equal(aktuell.data.beobachtetAm, iso(beobachtet));
  assert.equal(aktuell.data.entscheidung, "automatik-wartet", "Geplante Ruhe ist ein eigener positiver Beleg");
  assert.ok(Date.parse(aktuell.updated_at) > Date.parse(erster.updated_at));

  console.log("Quellen-Leerlaufstatus Phase: Watch-Entscheid und Queue");
  // Der Writer stammt aus echter DB-Zeit. Für den Watch wird dieselbe Nutzlast
  // mit einem passenden gespeicherten Zeitstempel im historischen Slot abgespielt.
  // So hängen Positivfall und Pause 06:45–07:30 nicht von der CI-Uhr ab.
  psql(`insert into public.helmut_store (id,data,updated_at)
    select '${statusId(replay)}',data,'${iso(beobachtet + 10)}'
    from public.helmut_store where id='${statusId(store)}';
    insert into public.helmut_store (id,data,updated_at)
    select '${statusId(abgelaufen)}',data,'${iso(start)}'
    from public.helmut_store where id='${statusId(store)}';`);
  await erzeugePlanungsrest({ storeId: replay, request }).sichereManifest(tag, { auftraege: [] });
  const read = ({ jetztMs = schaue, release = sha, storeId = replay, bereitsGeprueft = false,
    gestartetMs = prozessStartMs, zwischenLesungen = false } = {}) => {
    let bedarfGeprueft = false;
    return leerlauf.bestaetigt({
      jetztMs, env: { ...env, HELMUT_SUPABASE_STORE_ID: storeId }, request: protokolliert,
      leseZeit: () => jetztMs + (zwischenLesungen && bedarfGeprueft ? 200 : 0),
      leseWorker: () => ({ version: 1, commit: release, instanz, gestartetMs,
        beobachtetMs: jetztMs + (zwischenLesungen && bedarfGeprueft ? 100 : -1000) }),
      pruefe: async ({ env, request }) => {
        const entscheid = bereitsGeprueft ? { erlaubt: false, grund: "automatik-erledigt" }
          : await pruefeAutomatik({ env, now: () => jetztMs, ganztags: true, deps: { request } });
        bedarfGeprueft = true;
        return entscheid;
      }
    });
  };
  // Vollständiger Vergleich ohne die großen Altbestands-Fixtures aus PostgreSQL
  // zu übertragen. Der vorgelagerte WAL-Test legt mehr als 8 MB Store-Daten ab.
  const fachstand = () => psql(`select encode(sha256(convert_to(jsonb_build_array(
    (select jsonb_agg(to_jsonb(r) order by run_id, process) from public.process_runs r),
    (select jsonb_agg(to_jsonb(j) order by id) from public.helmut_jobs j),
    (select jsonb_agg(to_jsonb(s) order by id) from public.helmut_store s
      where id not in ('${statusId(store)}','${statusId(replay)}')))::text, 'UTF8')), 'hex');`);
  const vorher = fachstand();
  const schreibzugaenge = anzahlSchreibzugaenge();
  assert.equal(await read(), true, "Passender historischer Slot ohne Bedarf muss nach echtem HTTP-Read bestätigt werden");
  assert.equal(await read({ storeId: abgelaufen }), false, "Serverstempel außerhalb des belegten Slots");
  assert.equal(await read({ release: "b".repeat(40) }), false);
  assert.equal(await read({ jetztMs: schaue + slotMs }), false);
  const aktualisierterIstbeleg = await read({ zwischenLesungen: true });
  assert.ok(anfragen.length > 0 && anfragen.splice(0).every(methode => methode === "GET"));
  assert.equal(fachstand(), vorher);

  const neustart = beobachtet + 1, neuerTick = neustart + 1;
  assert.equal(await read({ gestartetMs: neustart }), false, "Die alte Quittung gilt nach dem Neustart nicht");
  assert.ok(anfragen.length > 0 && anfragen.splice(0).every(methode => methode === "GET"));
  assert.equal(anzahlSchreibzugaenge(), schreibzugaenge);
  assert.equal(await write(neuerTick, erledigt, neustart), true);
  const neuGeschrieben = (await row()).data.beobachtetAm === iso(neuerTick) && anfragen.splice(0).join() === "PATCH";
  console.log(`Quellen-Leerlaufstatus Reviewfälle: Neustart=${neuGeschrieben} Istbeleg-Aktualisierung=${aktualisierterIstbeleg}`);
  assert.deepEqual([neuGeschrieben, aktualisierterIstbeleg], [true, true]);
  assert.equal(await write(neuerTick + 1, erledigt, prozessStartMs), true);
  assert.deepEqual(anfragen.splice(0), ["PATCH", "POST"]);
  assert.equal((await row()).data.beobachtetAm, iso(neuerTick), "Verspäteter Vorgänger darf jüngeren Prozess nicht überholen");
  assert.equal(await write(neuerTick + 1, erledigt, neustart), true);
  assert.deepEqual(anfragen.splice(0), ["PATCH", "POST"]);
  assert.equal((await row()).data.beobachtetAm, iso(neuerTick), "Derselbe Prozess darf den Slot nicht neu quittieren");
  // Der native Trigger setzt updated_at bei UPDATE serverseitig auf die Echtzeit.
  // Nur die historische Replay-Zeile neu seeden, die Writer-Zeile bleibt unberührt.
  psql(`begin;
    delete from public.helmut_store where id='${statusId(replay)}';
    insert into public.helmut_store (id,data,updated_at)
    select '${statusId(replay)}',data,'${iso(neuerTick + 10)}'
    from public.helmut_store where id='${statusId(store)}';
    commit;`);
  const schreibzugaengeNachNeustart = anzahlSchreibzugaenge();
  assert.equal(await read({ gestartetMs: neustart }), true, "Watch bestätigt den per PATCH übernommenen Beleg derselben Docker-ID");

  psql(`insert into public.helmut_jobs (job_type,idempotency_key,freshness_window,due_at)
    values ('source_fetch','leerlauf-http-job','2026-12-27T22Z','${iso(beobachtet)}');`);
  assert.equal(await read({ gestartetMs: neustart }), false, "Fällige echte Queue-Zeile überstimmt den Leerlaufstatus");
  // Neue Arbeit kann auch zwischen Automatikentscheid und letzter Queue-Lesung auftauchen.
  assert.equal(await read({ bereitsGeprueft: true, gestartetMs: neustart }), false, "Letzte Queue-GET muss fällige Arbeit erkennen");
  assert.ok(anfragen.length > 0 && anfragen.splice(0).every(methode => methode === "GET"));
  assert.equal(anzahlSchreibzugaenge(), schreibzugaengeNachNeustart, "Der gesamte Watch-Pfad darf ausschließlich GET absetzen");
  const mitJob = fachstand();

  console.log("Quellen-Leerlaufstatus Phase: Entkräftung und Rollenrechte");
  const entwertung = neuerTick + 2;
  assert.equal(await write(entwertung, null, neustart), true);
  assert.deepEqual(anfragen.splice(0), ["PATCH"]);
  const entkraeftet = await row();
  assert.equal(entkraeftet.data.entscheidung, "unbestaetigt");
  assert.equal(await write(entwertung, null, neustart), true);
  assert.deepEqual(anfragen.splice(0), ["PATCH", "POST"]);
  assert.deepEqual(await row(), entkraeftet, "Der Rückgabezweig darf einen gleichen Zeitstempel nie erneut schreiben");
  assert.deepEqual(await Promise.all([
    write(entwertung + 2, erledigt, entwertung + 1),
    write(entwertung + 4, erledigt, entwertung + 3)
  ]), [true, true]);
  assert.deepEqual(anfragen.splice(0).sort(), ["PATCH", "PATCH", "POST", "POST"]);
  assert.deepEqual(await row(), entkraeftet, "Auch konkurrierende neue Prozesse können eine Entkräftung nicht überschreiben");
  await pruefeRollen(base, signiere);

  console.log("Quellen-Leerlaufstatus Phase: Transportdeadline");
  // Die vorhandene HTTP-Deadline muss einen echten, in PostgreSQL
  // blockierten PATCH abbrechen. Die Testfunktion erzeugt keinen Write.
  psql(`create function public.fixture_leerlauf_langsam() returns trigger language plpgsql as $$
    begin perform pg_sleep(3); return null; end $$;
    create trigger fixture_leerlauf_langsam before update on public.helmut_store
    for each row when (old.id = '${statusId(store)}') execute function public.fixture_leerlauf_langsam();`);
  assert.equal(await write(beobachtet + slotMs), false);
  assert.ok(timeout, "HTTP-Deadline muss vom Produktions-Transport kommen");
  assert.deepEqual(anfragen.splice(0), ["PATCH", "GET"], "Bei unbekanntem PATCH-Ausgang darf kein POST folgen, nur ein Nachlesen");
  assert.deepEqual(await row(), entkraeftet);
  assert.equal(fachstand(), mitJob, "Statuspfad darf Prozessläufe, Aufträge und übrige Store-Zeilen nicht ändern");
  console.log("PASS Quellen-Leerlaufstatus: PostgreSQL/PostgREST, OP-03 und Transportdeadline");
}

module.exports = {
  installiereStore,
  pruefe: args => patchDiagnose(args.base, () => pruefe(args)),
  klassifizierePatchFehler
};
