import { createRequire } from "node:module";
import { writeFileSync, renameSync, chmodSync } from "node:fs";
const require = createRequire(import.meta.url);
const assert = require("node:assert/strict");
const root = process.env.HELMUT_TEST_ROOT;
const params = JSON.parse(Buffer.from(process.env.HELMUT_TEST_WORKER_CONFIG, "base64").toString());
assert.equal(process.env.HELMUT_LOKALER_SCHUTZ, "aktiv");
assert.equal(require(root + "/scripts/lokal-umgebung/os-netzsperre").pruefeWorkerIsolation().ok, true);
// `live-woche` bringt eigene Antworten mit und lässt die Rechteliste unverändert aktiv.
const woche = params.woche && require(root + "/scripts/fixtures/live-woche");
if (!woche) require(root + "/scripts/fixtures/quellenrechte-offen")({ simuliertesNetz: true });
assert.match(params.rest, /^http:\/\/127\.0\.0\.1:\d+$/);
Object.assign(process.env, params.env, { SUPABASE_URL: "https://helmut-fixture.supabase.co",
  HELMUT_WORKER_SUPABASE_HOST: "helmut-fixture.supabase.co" });
let millis = params.zeit;
const Echtzeit = globalThis.Date;
globalThis.Date = new Proxy(Echtzeit, {
  get(target, property, receiver) { return property === "now" ? () => millis : Reflect.get(target, property, receiver); },
  construct(target, args, cls) { return Reflect.construct(target, args.length ? args : [millis], cls); },
  apply() { return new Echtzeit(millis).toString(); }
});
const uhr = { now: () => millis, setze(zeit) {
  millis = zeit;
  const pfad = process.env.HELMUT_QUELLEN_DB_UHR;
  writeFileSync(pfad + ".tmp", new Echtzeit(zeit).toISOString().slice(0, 19).replace("T", " ") + "\n", { mode: 0o644 });
  chmodSync(pfad + ".tmp", 0o644); renameSync(pfad + ".tmp", pfad);
} };
let angehalten = false;
const spur = () => woche ? { abrufe: fixture.abrufe, modellarbeit: fixture.modellarbeit, injiziert: fixture.injizierteAntworten } : {};
const fixture = await require(root + "/scripts/fixtures/quellen-pruefstand").transport(uhr, {
  saubererMorgen: true, eigeneAntworten: woche ? woche.antworten(uhr) : null,
  rendezvous: ziel => {
    if (!params.unterbrechen || angehalten || typeof ziel !== "string"
        || !ziel.startsWith("https://search.dip.bundestag.de/")) return false;
    angehalten = true;
    process.send?.({ art: "quellenantwort-wartet", ziel, zeit: uhr.now(), ...spur() });
    return true;
  }
});
const fetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin === "https://helmut-fixture.supabase.co") {
    assert(!(input instanceof Request));
    return fetch(params.rest + url.pathname + url.search, init);
  }
  return fetch(input, init);
};
const pipeline = require(root + "/lib/helmut/scalable-pipeline");
const dispatch = require(root + "/lib/helmut/job-dispatch");
const versende = dispatch.versendeAbsichten;
let pushKontrolle = true, pushAnzahl = 0;
const fakePush = async () => {
  pushAnzahl++;
  process.send?.({ art: "fake-push", kontrolle: pushKontrolle });
  return { ok: true };
};
await fakePush();
assert.equal(pushAnzahl, 1);
pushKontrolle = false;
pushAnzahl = 0;
dispatch.versendeAbsichten = optionen => versende({ ...optionen,
  deps: { ...optionen?.deps, transport: { name: "synthetisch", verfuegbar: true,
    sende: fakePush } } });
// Die echte Betreiberschleife wartet auf das nächste Viertelstundenfenster.
// Nur ihre Wartezeit wird durch die gesteuerte lokale Uhr ersetzt; Reservierungen
// und deren Ablauf bleiben in PostgreSQL unverändert.
const timer = require("node:timers/promises");
const warten = timer.setTimeout;
timer.setTimeout = (ms, value, options) => {
  if (!options?.signal || ms > 30000) return warten(ms, value, options);
  return new Promise(resolve => {
    const ende = () => { options.signal.removeEventListener("abort", ende); process.removeListener("message", weiter); resolve(value); };
    const weiter = message => {
      if (message === "naechster-regeltermin") uhr.setze(Math.ceil((uhr.now() + 1) / 900000) * 900000);
      ende();
    };
    options.signal.addEventListener("abort", ende, { once: true });
    process.once("message", weiter);
    process.send?.({ art: "worker-wartet", zeit: uhr.now() });
  });
};
const arbeite = pipeline.arbeite;
const schlafe = require(root + "/scripts/lokal-umgebung/virtueller-leerlauf").virtuellerLeerlauf(uhr, { leerlaufAnzahl: 0, virtuellerLeerlaufMs: 0 });
pipeline.arbeite = optionen => arbeite({ ...optionen, deps: { schlafe, ...optionen.deps } });
process.on("SIGTERM", async () => {
  process.send?.({ art: "fixture-ende", zeit: millis, unbekannt: fixture.unbekannt, ...spur() });
  await fixture.stoppe();
});
