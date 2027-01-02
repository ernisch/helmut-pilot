"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const S = require("../infra/hetzner/health-watch-supabase");

const env = { SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "offline-synthetik" };
const gesund = {
  ram: 2000, available: 600, commit: 2000, commitLimit: 3000,
  swap: 1000, swapFree: 200, swapIn: 1000, swapOut: 2000, oom: 0,
  connections: 8, connectionLimit: 90, poolWait: 0, transactionSeconds: 2,
  tempBytes: 120, statements: 2000, statementSeconds: 20
};
const alsText = sample => Object.entries(S.SERIES).map(([field, metric]) => metric + '{test="weg"} ' + sample[field]).join("\n");
const historisch = sample => ({ at: 1000, sample });

test("Nutzbare Metriken bleiben numerisch. Fremde Labels und Abfragetexte gelangen nicht in die Ausgabe.", () => {
  const values = S.parseMetrics(alsText(gesund) + '\npg_stat_statements_unknown{query="TEXT"} 42\n');
  assert.deepEqual(values, gesund);
  assert.deepEqual(S.parseMetrics(alsText(gesund).split("\n").map(line => " " + line + " ").join("\n")), gesund);
  assert.throws(() => S.parseMetrics(alsText(gesund).replace("node_vmstat_pswpout", "ausgelassen")), /fehlende/);
  assert.throws(() => S.parseMetrics(alsText(gesund) + "\nnode_memory_MemTotal_bytes 2000"), /mehrdeutige/);
});

test("Poolserien werden auf ihr Maximum reduziert. Labels werden verworfen.", () => {
  const values = S.parseMetrics(alsText(gesund) + '\npgbouncer_pools_client_waiting_connections{user="beispiel"} 3');
  assert.equal(values.poolWait, 3);
  assert.deepEqual(S.bilanz(values, null, 301000).befunde, ["verbindungspool-wartet"]);
});

test("Hohe Speicherzusage und wenig freier Swap sind vom Ein- und Auslagern getrennt", () => {
  const sample = { ...gesund, commit: 4900, swapFree: 40 };
  assert.deepEqual(S.bilanz(sample, historisch(gesund), 301000).befunde, ["speicherzusage-nahe-grenze", "swap-reserve-niedrig"]);
  const paging = { ...sample, swapOut: 2700, swapIn: 1005, oom: 1 };
  const b = S.bilanz(paging, historisch(sample), 301000);
  assert.equal(b.delta.aus, 700);
  assert.equal(b.delta.ein, 5);
  assert(b.befunde.includes("swap-aktivitaet-hoch"));
  assert(b.befunde.includes("speicher-prozessabbruch"));
});

// Echte Messwerte vom 02.01.2027, 11:08 UTC: Zusage 128 %, RAM 35 % frei, Swap 55 % frei, 300 s Intervall.
const echt = {
  ...gesund, ram: 1924177920, available: 679456768, commit: 2600177664, commitLimit: 2035826688,
  swap: 1073737728, swapFree: 589606912, swapIn: 5000, swapOut: 9000, connections: 7
};
const nachEcht = aenderung => S.bilanz({ ...echt, ...aenderung }, historisch(echt), 301000).befunde;

test("Echte Messwerte ohne Speicherdruck melden nichts und bleiben sichtbar", () => {
  assert.deepEqual(nachEcht({}), []);
  assert.deepEqual(nachEcht({ swapIn: echt.swapIn + 1169 }), []);
  assert.deepEqual(nachEcht({ swapIn: echt.swapIn + 1169, swapOut: echt.swapOut + 599 }), []);
  assert.deepEqual(S.bilanz(echt, null, 301000).befunde, []);
});

test("Speicherzusage und Swap-Aktivität melden bei knappem RAM, knappem Swap oder ohne Swap", () => {
  const ein = { swapIn: echt.swapIn + 1169 };
  const beide = ["speicherzusage-nahe-grenze", "swap-aktivitaet-hoch"];
  assert.deepEqual(nachEcht({ ...ein, available: Math.floor(echt.ram * 0.24) }), beide);
  assert.deepEqual(nachEcht({ ...ein, swapFree: Math.floor(echt.swap * 0.24) }), beide);
  assert.deepEqual(S.bilanz({ ...echt, swap: 0, swapFree: 0 }, null, 301000).befunde, ["speicherzusage-nahe-grenze"]);
  // Genau an der Grenze ist noch nicht knapp.
  assert.deepEqual(nachEcht({ ...ein, ram: 4000, available: 1000, swap: 4000, swapFree: 1000 }), []);
});

test("Nennenswertes Auslagern meldet auch bei ausreichendem Speicher", () => {
  assert.deepEqual(nachEcht({ swapOut: echt.swapOut + 600 }), ["swap-aktivitaet-hoch"]);
});

test("Kritische Verbindungen, Transaktionsdauer und SQL-Last brauchen keine Rohabfragen", () => {
  const sample = { ...gesund, connections: 70, transactionSeconds: 35, tempBytes: 40 * 1024 * 1024,
    statements: 2020, statementSeconds: 26 };
  assert.deepEqual(S.bilanz(sample, historisch(gesund), 301000).befunde,
    ["datenbankverbindungen-hoch", "lange-transaktion", "temporaere-sql-auslagerung", "sql-laufzeit-hoch"]);
  const reset = S.bilanz({ ...gesund, swapOut: 1 }, historisch(gesund), 301000);
  assert.equal(reset.delta.aus, null);
  assert.deepEqual(reset.befunde, ["metrikzaehler-neu"]);
  assert.deepEqual(S.bilanz(gesund, historisch(gesund), 1201000).befunde, ["metrikintervall-fehlt"]);
  assert.deepEqual(S.bilanz({ ...gesund, oom: 1 }, historisch(gesund), 1201000).befunde,
    ["speicher-prozessabbruch", "metrikintervall-fehlt"]);
});

test("Metrikzugriff bleibt ein reservierter GET und verweigert Fremdhost, Weiterleitung und Übergröße", async () => {
  let called = 0;
  const fixture = async (target, options) => {
    called++;
    assert.equal(target.href, env.SUPABASE_URL + "/customer/v1/privileged/metrics");
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, "Basic " + Buffer.from("service_role:offline-synthetik").toString("base64"));
    return new Response(alsText(gesund));
  };
  assert.deepEqual(await S.leseMetriken(env, fixture), gesund);
  await assert.rejects(() => S.leseMetriken({ ...env, SUPABASE_URL: "https://fremd.invalid" }, fixture), /ungueltiger/);
  assert.equal(called, 1);
  await assert.rejects(() => S.leseMetriken(env, async () => ({ ok: true, redirected: true })), /nicht-lesbar/);
  await assert.rejects(() => S.leseMetriken(env, async () => new Response(" ".repeat(1024 * 1024 + 1))), /zu-gross/);
});

test("Der Folgelauf liest die gesicherte Stichprobe. Ein Abruffehler überschreibt sie nicht.", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "helmut-health-watch-"));
  const local = { ...env, STATE_DIRECTORY: dir };
  const fetch = async () => new Response(alsText(gesund));
  try {
    await fs.writeFile(path.join(dir, "app.env"),
      'UNRELATED_TEST_KEY=synthetisch\nSUPABASE_URL="' + env.SUPABASE_URL + '"\nSUPABASE_SERVICE_ROLE_KEY=offline-synthetik\n');
    assert.deepEqual(await S.ladeZugang({ CREDENTIALS_DIRECTORY: dir, STATE_DIRECTORY: dir }), local);
    assert.equal((await S.lauf({ env: local, fetch, now: () => 1000 })).phase, "basis");
    const file = path.join(dir, "letzte-metriken.json");
    await assert.rejects(() => S.lauf({ env: local, fetch: async () => new Response("", { status: 503 }) }), /nicht-lesbar/);
    assert.equal(JSON.parse(await fs.readFile(file, "utf8")).at, 1000);
    const result = await S.lauf({ env: local, fetch, now: () => 301000 });
    assert.equal(result.phase, "vergleich");
    assert.deepEqual(result.befunde, []);
    assert.equal(result.delta.aus, 0);
    await fs.writeFile(file, "{");
    const repariert = await S.lauf({ env: local, fetch, now: () => 601000 });
    assert.equal(repariert.phase, "basis");
    assert.deepEqual(repariert.befunde, ["metrikbasis-ungueltig"]);
    assert.equal(JSON.parse(await fs.readFile(file, "utf8")).at, 601000);
  } finally { await fs.rm(dir, { recursive: true }); }
});

test("Festplatte wird ab 70 Prozent getrennt vom RAM gewarnt; die Datenplatte zählt", () => {
  const disk = `
node_filesystem_size_bytes{mountpoint="/"} 1000
node_filesystem_avail_bytes{mountpoint="/"} 900
node_filesystem_size_bytes{mountpoint="/data"} 1000
node_filesystem_avail_bytes{mountpoint="/data"} 300
`;
  const werte = S.parseMetrics(alsText(gesund) + "\n" + disk);
  assert.equal(werte.diskSize, 1000);
  assert.equal(werte.diskFree, 300);
  assert.deepEqual(S.bilanz(werte, null, 1000).befunde, ["festplattenauslastung-hoch"]);
  const knapp = S.parseMetrics(alsText(gesund) + `
node_filesystem_size_bytes{mountpoint="/data"} 1000
node_filesystem_avail_bytes{mountpoint="/data"} 300.0001
`);
  assert.deepEqual(S.bilanz(knapp, null, 1000).befunde, []);
  assert.equal(knapp.diskSize, 1000);
});

test("Volle Systemplatte von Supabase ist kein Befund der Datenplatte", () => {
  const platten = (system, daten) => S.parseMetrics(alsText(gesund) + `
node_filesystem_size_bytes{device="/dev/a",fstype="ext4",mountpoint="/"} 10359754752
node_filesystem_avail_bytes{device="/dev/a",fstype="ext4",mountpoint="/"} ${system}
node_filesystem_size_bytes{device="/dev/b",fstype="ext4",mountpoint="/data"} 8000
node_filesystem_avail_bytes{device="/dev/b",fstype="ext4",mountpoint="/data"} ${daten}
`);
  const normal = platten(1748520960, 6000);
  assert.equal(normal.diskSize, 8000);
  assert.equal(normal.systemDiskFree, 1748520960);
  assert.deepEqual(S.bilanz(normal, null, 1000).befunde, []);
  assert.deepEqual(S.bilanz(platten(1748520960, 2400), null, 1000).befunde, ["festplattenauslastung-hoch"]);
  assert.deepEqual(S.bilanz(platten(100000000, 6000), null, 1000).befunde, ["systemplatte-fast-voll"]);
  const ohneDaten = S.parseMetrics(alsText(gesund) + `
node_filesystem_size_bytes{mountpoint="/"} 1000
node_filesystem_avail_bytes{mountpoint="/"} 200
node_filesystem_size_bytes{mountpoint="/database"} 1000
node_filesystem_avail_bytes{mountpoint="/database"} 900
`);
  assert.equal(ohneDaten.diskFree, 200);
  assert.equal(ohneDaten.systemDiskSize, undefined);
});

test("Nutzbarer Platz geht vor freiem Platz, Untermounts zählen zur Datenplatte, Fehlendes wird nicht ersetzt", () => {
  const beide = reihenfolge => S.parseMetrics(alsText(gesund) + "\n" + [
    'node_filesystem_size_bytes{mountpoint="/"} 1000', 'node_filesystem_size_bytes{mountpoint="/data"} 1000',
    ...reihenfolge.flatMap(art => [
      `node_filesystem_${art}_bytes{mountpoint="/"} ${art === "avail" ? 0 : 52}`,
      `node_filesystem_${art}_bytes{mountpoint="/data"} ${art === "avail" ? 300 : 350}`])].join("\n"));
  for (const reihenfolge of [["avail", "free"], ["free", "avail"]]) {
    assert.deepEqual(S.bilanz(beide(reihenfolge), null, 1000).befunde, ["festplattenauslastung-hoch", "systemplatte-fast-voll"]);
  }
  const unter = S.parseMetrics(alsText(gesund) + `
node_filesystem_size_bytes{mountpoint="/data"} 1000
node_filesystem_avail_bytes{mountpoint="/data"} 900
node_filesystem_size_bytes{mountpoint="/data/pgdata"} 1000
node_filesystem_avail_bytes{mountpoint="/data/pgdata"} 100
`);
  assert.deepEqual(S.bilanz(unter, null, 1000).befunde, ["festplattenauslastung-hoch"]);
  const ohneFrei = S.parseMetrics(alsText(gesund) + `
node_filesystem_size_bytes{mountpoint="/"} 1000
node_filesystem_avail_bytes{mountpoint="/"} 100
node_filesystem_size_bytes{mountpoint="/data"} 1000
node_filesystem_size_bytes{mountpoint="/snap/a"} 10
node_filesystem_avail_bytes{mountpoint="/snap/a"} 0
`);
  assert.equal(ohneFrei.diskSize, undefined);
  assert.deepEqual(S.bilanz(ohneFrei, null, 1000).befunde, []);
});

test("WAL im Normalbetrieb bis max_wal_size meldet nichts", () => {
  for (const gb of [0.55, 4]) assert.deepEqual(S.bilanz({ ...gesund, walBytes: gb * 1024 ** 3 }, null, 1000).befunde, []);
});

test("WAL und RAM werden getrennt erkannt und benannt", () => {
  const wal = S.parseMetrics(alsText(gesund) + "\npg_wal_size_bytes 700\n");
  assert.equal(wal.walBytes, 700);
  assert.deepEqual(S.bilanz(wal, null, 1000).befunde, []);
  const vielWal = { ...gesund, walBytes: 6 * 1024 * 1024 * 1024, commit: 4900 };
  const befunde = S.bilanz(vielWal, null, 1000).befunde;
  assert.ok(befunde.includes("speicherzusage-nahe-grenze"));
  assert.ok(befunde.includes("wal-hoch"));
  assert.ok(!befunde.includes("festplattenauslastung-hoch"));
});
