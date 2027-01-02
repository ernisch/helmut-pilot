"use strict";

// Offline-Vertragstest der lokalen Testumgebung (scripts/helmut-lokal.js, scripts/lokal-umgebung/*).
// Prueft Logik, Schutzgrenzen und den lokalen Quellenpfad ohne externe Dienste.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ki = require("./lokal-umgebung/ki-modi");
const st = require("./lokal-umgebung/stoerungen");
const dg = require("./lokal-umgebung/diagnose");
const { SZENARIEN, finde } = require("./lokal-umgebung/szenarien");
const { QUELLEN } = require("./lokal-umgebung/werkzeuge");
const { pruefeOsNetzsperre } = require("./lokal-umgebung/os-netzsperre");
const { pruefstandEnv, VARIANTEN } = require("./helmut-lokal");
const { pruefeFreigabe, leseFreigabe } = require("./lokal-umgebung/azure-freigabe");
const { anfragen, fachanfrage, liesAzureAntwort, azureDrahtpaket } = require("./lokal-umgebung/azure-vermittlung");

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("PASS", name); };

t("KI-Fehlerangabe wird streng geparst", () => {
  assert.deepEqual(ki.parseFehler("timeout:2,fehlformat:1:3"), [{ art: "timeout", anzahl: 2, ab: 1 }, { art: "fehlformat", anzahl: 1, ab: 3 }]);
  assert.throws(() => ki.parseFehler("zauberei"), /unbekannt/);
  assert.throws(() => ki.parseFehler("timeout:0"), /ungueltig/);
  assert.throws(() => ki.parseFehler("timeout:99"), /ungueltig/);
  assert.deepEqual(ki.parseFehler(""), []);
});
t("Fehlerinjektion trifft genau die vorgesehenen Aufrufe", () => {
  const l = ki.parseFehler("timeout:2,fehlformat:1:5");
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(i => ki.waehleFehler(l, i)), ["timeout", "timeout", null, null, "fehlformat", null]);
});
t("Fehlerantworten sind HTTP-Antworten wie vom Dienst; timeout hat bewusst keine", () => {
  assert.equal(ki.fehlerAntwort("limit-429").status, 429);
  assert.equal(ki.fehlerAntwort("limit-429").headers["retry-after"], "1");
  assert.equal(ki.fehlerAntwort("serverfehler").status, 503);
  assert.throws(() => JSON.parse(JSON.parse(ki.fehlerAntwort("fehlformat").body).output_text));
  assert.equal(JSON.parse(ki.fehlerAntwort("leer").body).output_text, "");
  assert.equal(ki.fehlerAntwort("timeout"), null);
});
t("Tageslimit nur in (0,1] USD", () => {
  assert.equal(ki.parseTageslimit(undefined), null);
  assert.equal(ki.parseTageslimit("0.0001"), 0.0001);
  assert.throws(() => ki.parseTageslimit("5"), /\(0, 1\]/);
  assert.throws(() => ki.parseTageslimit("0"), /\(0, 1\]/);
});
t("Nur simulierte KI, Offline-Suiten benötigen keine Datenbank", () => {
  const env = pruefstandEnv(null, "/tmp/x", { fehler: "timeout:1" });
  assert.equal(ki.erzeugeKi({ HELMUT_LOKAL_KI_MODUS: "azure" }).protokoll.modus, "simuliert");
  for (const k of Object.keys(env)) assert(!/KEY|TOKEN|SECRET|PASSWORD|SUPABASE_URL|TEST_PG|AZURE_OPENAI/i.test(k), "verbotene Variable " + k);
  assert.equal(env.HELMUT_LOKAL_PLATTFORM, "mac");
});

const jetztFreigabe = Date.parse("2026-12-10T09:00:00Z");
function deployment(konto, rg) {
  const resourceId = "/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/" + rg
    + "/providers/Microsoft.CognitiveServices/accounts/" + konto;
  return { resourceId, deploymentId: resourceId + "/deployments/gpt-5-mini-eu",
    endpoint: "https://" + konto + ".openai.azure.com", model: "gpt-5-mini", modelVersion: "2025-08-07",
    location: "swedencentral", sku: "DataZoneStandard", versionUpgradeOption: "NoAutoUpgrade", provisioningState: "Succeeded" };
}
function freigabe(arbeitsbereich = "/workspace/helmut") {
  return { version: 1, id: "00000000-0000-0000-0000-000000000002", commit: "a".repeat(40),
    arbeitsbereich, zweck: "synthetischer-morgen", von: "2026-12-10T08:30:00Z", bis: "2026-12-10T10:00:00Z",
    abgeglichenAm: "2026-12-10T08:55:00Z",
    maxAufrufe: 4, budgetMicroUsd: 900000,
    produktion: deployment("helmut-resource", "prod"), test: deployment("synthetische-testressource", "test") };
}
const pruefe = f => pruefeFreigabe(f, { commit: "a".repeat(40), arbeitsbereich: f.arbeitsbereich, jetzt: jetztFreigabe });
t("Azure-Freigabe bindet zwei unterschiedliche Ressourcen, Modellversion, Checkout und Zeit", () => {
  const f = freigabe(), r = pruefe(f);
  assert.equal(r.testEndpoint, f.test.endpoint);
  assert.equal(r.model, "gpt-5-mini-eu");
  const anderesDeployment = { ...f.test, deploymentId: f.test.resourceId + "/deployments/briefing-test-mini",
    versionUpgradeOption: "OnceNewDefaultVersionAvailable" };
  assert.equal(pruefe({ ...f, test: anderesDeployment }).testDeployment, "briefing-test-mini");
  assert.throws(() => pruefe({ ...f, test: f.produktion }), /nicht-getrennt/);
  assert.throws(() => pruefe({ ...f, test: { ...f.test, endpoint: f.produktion.endpoint } }), /ressourcenbindung/);
  assert.throws(() => pruefe({ ...f, test: { ...f.test, modelVersion: "2026-01-01" } }), /modellstand/);
  assert.throws(() => pruefe({ ...f, test: { ...f.test, endpoint: "https://synthetisch.example.invalid" } }), /ressourcenbindung/);
  assert.throws(() => pruefe({ ...f, commit: "b".repeat(40) }), /freigabe-ungueltig/);
  assert.throws(() => pruefe({ ...f, bis: "2026-12-10T09:00:00Z" }), /freigabezeit/);
  assert.throws(() => pruefe({ ...f, bis: "2026-12-10T10:00:00" }), /freigabezeit/);
  assert.throws(() => pruefe({ ...f, abgeglichenAm: "2026-12-10T08:40:00Z" }), /bestand-nicht-aktuell/);
  assert.throws(() => pruefe({ ...f, budgetMicroUsd: 2000001 }), /budget-ungueltig/);
});
t("Azure-Freigabe ist privat und ihr Nachweis hängt nicht am Dateinamen", () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(require("node:os").tmpdir(), "azure-freigabe-test-")));
  const arbeitsbereich = path.join(dir, "arbeitsbereich");
  const bindung = { commit: "a".repeat(40), arbeitsbereich, jetzt: jetztFreigabe };
  try {
    const p = path.join(dir, "freigabe.json"), kopie = path.join(dir, "kopie.json");
    const raw = JSON.stringify(freigabe(arbeitsbereich));
    fs.writeFileSync(p, raw, { mode: 0o644 });
    assert.throws(() => leseFreigabe(p, bindung), /nicht-privat/);
    fs.chmodSync(p, 0o600);
    fs.writeFileSync(kopie, raw, { mode: 0o600 });
    const r = leseFreigabe(p, bindung);
    assert.equal(r.journal, leseFreigabe(kopie, bindung).journal);
    assert.equal(r.hash, leseFreigabe(kopie, bindung).hash);
    fs.symlinkSync(p, path.join(dir, "link.json"));
    assert.throws(() => leseFreigabe(path.join(dir, "link.json"), bindung), /freigabedatei-ungueltig/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
t("Anwendung erhält nur den authentifizierten Loopback-Port der Vermittlung", () => {
  const env = pruefstandEnv(null, "/tmp/x", { azure: { port: 43210, token: "1".repeat(64), model: "gpt-5-mini-eu",
    budgetMicroUsd: 900000, key: "niemals-im-kind", endpoint: "https://niemals-im-kind.invalid" } });
  assert(!JSON.stringify(env).includes("niemals-im-kind"));
  assert.equal(ki.azureVermittlung(env).port, 43210);
  assert.throws(() => ki.azureVermittlung({ ...env, HELMUT_LOKAL_PLATTFORM: "linux" }), /vermittl/);
});
t("Stoerungsplan wird streng geparst", () => {
  assert.deepEqual(st.parse("db-ausfall@03:00+4,neustart@03:15"), [{ art: "db-ausfall", ab: "03:00", slots: 4 }, { art: "neustart", ab: "03:15", slots: 0 }]);
  assert.throws(() => st.parse("blitz@03:00"), /ungueltig/);
  assert.throws(() => st.parse("db-ausfall@3:00"), /ungueltig/);
});
t("Szenariokatalog: eindeutige Kennungen, vorhandene Tests und Belege", () => {
  assert.equal(new Set(SZENARIEN.map(s => s.id)).size, SZENARIEN.length);
  for (const s of SZENARIEN) {
    assert(["vorfall", "probe"].includes(s.ursprung), s.id);
    assert([undefined, "bestanden", "auswirkung-sichtbar"].includes(s.erwartet), s.id);
    assert([undefined, "nicht-abschliessend-ausgewertet", "suite-veraltet"].includes(s.status), s.id);
    if (s.art === "tests") for (const x of s.tests) assert(fs.existsSync(path.join(__dirname, x)), `${s.id}: ${x} fehlt`);
    else assert(Object.hasOwn(VARIANTEN, s.variante), s.id);
    if (s.beleg?.startsWith("https://")) {
      assert.match(s.beleg, /^https:\/\/github\.com\/ernisch\/helmut-pilot\/pull\/[1-9][0-9]*$/, `${s.id}: ungültiger PR-Beleg`);
    } else if (s.beleg) {
      assert(fs.existsSync(path.join(__dirname, "..", s.beleg)), `${s.id}: Beleg fehlt`);
    }
    if (s.optionen?.kiFehler) ki.parseFehler(s.optionen.kiFehler);
    if (s.optionen?.stoerung) st.parse(s.optionen.stoerung);
    if (s.optionen?.kiTageslimit) ki.parseTageslimit(s.optionen.kiTageslimit);
  }
  assert(finde("pilot-morgen-sauber"));
  assert.equal(finde("gibt-es-nicht"), null);
});
t("Diagnose ordnet Fehler ein und nennt Simuliertes", () => {
  const ok = dg.diagnose({ bericht: { ergebnis: "bestanden", pruefungen: [{ name: "A", status: "geprueft" }, { name: "B", status: "geprueft", art: "simulation" }] }, exitCode: 0 });
  assert.equal(ok.ergebnis, "bestanden"); assert.deepEqual(ok.simuliert, ["B"]); assert.equal(ok.klasse, null);
  const mig = dg.diagnose({ bericht: { pruefungen: [{ name: "Laufzeitvertrag", status: "fehlgeschlagen", beleg: "Migration im Prüfstand fehlgeschlagen (x.sql): ERROR" }] }, exitCode: 1 });
  assert.equal(mig.klasse, "datenbank");
  assert.equal(dg.klassifiziere("connect ECONNREFUSED 127.0.0.1").art, "umgebung");
  assert.equal(dg.klassifiziere("assert.equal(1,2)").art, "produkt");
  const text = dg.alsText(mig, { variante: "x" });
  assert(/FEHLGESCHLAGEN/.test(text) && /Erstfehler/.test(text));
});
t("Werkzeugquellen sind auf feste Versionen und Pruefsummen gebunden", () => {
  assert.equal(QUELLEN.postgresql.version, "17.6");
  assert.equal(QUELLEN.postgrest.version, "12.2.3");
  for (const q of Object.values(QUELLEN)) { assert.match(q.sha256, /^[a-f0-9]{64}$/); assert(q.url.startsWith("https://")); }
});
t("libfaketime-Anpassung passt genau oder bricht den Bau ab, eine unveraenderte Bibliothek faellt auf", () => {
  const { wendeFaketimePatchAn, faketimeAngepasst } = require("./lokal-umgebung/werkzeuge");
  const patch = fs.readFileSync(path.join(__dirname, "lokal-umgebung/macos/libfaketime-macos-fork.patch"), "utf8").split("\n");
  // Die alte Quelle entsteht aus den Patchabschnitten selbst: jede alte Zeile an ihrer genannten Stelle.
  const quelle = [];
  let zeile = 0;
  for (const text of patch) {
    const kopf = /^@@ -(\d+)/.exec(text);
    if (kopf) zeile = Number(kopf[1]) - 1;
    else if (/^(?: |-(?!-- ))/.test(text)) quelle[zeile++] = text.slice(1);
  }
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "helmut-faketime-"));
  const datei = path.join(dir, "src/libfaketime.c");
  try {
    fs.mkdirSync(path.join(dir, "src"));
    fs.writeFileSync(datei, Array.from(quelle, z => z ?? "").join("\n") + "\n");
    assert.equal(faketimeAngepasst(datei), false);
    wendeFaketimePatchAn(dir);
    assert.equal(faketimeAngepasst(datei), true);
    assert.match(fs.readFileSync(datei, "utf8"), /clock_gettime_nsec_np/);
    fs.writeFileSync(datei, "int andere_fassung;\n");
    assert.throws(() => wendeFaketimePatchAn(dir), /passt nicht zu dieser libfaketime-Quelle/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
t("live-plan leitet den Abrufplan aus den Datenmigrationen ab und laeuft in der Pflicht-CI", () => {
  const P = require("./fixtures/live-plan"), { NAMEN } = require("./live-plan-abnahme");
  const { zurueckgehalten, angewendet } = P.migrationen();
  assert.equal(angewendet[0], P.SPERRE);
  assert.deepEqual(zurueckgehalten.filter(name => !angewendet.includes(name)), [...P.NICHT_ANGEWENDET].sort());
  const katalog = P.katalogVorDerSperre(), ids = new Set(katalog.retrievalPaths.map(w => w.id));
  assert(katalog.retrievalPaths.every(w => !["paused", "archived"].includes(w.status)), "Vor der Sperre ist jeder Weg eingeschaltet");
  assert(!ids.has("rp-bundesregierung-presse-govdata-rss") && ids.has("rp-bundesregierung"), "Spaeter angelegte Wege kommen nur aus ihrer Migration");
  assert(katalog.packagePaths.every(l => ids.has(l.retrieval_path_id)));
  assert(NAMEN.length >= 12 && new Set(NAMEN).size === NAMEN.length);
  const ablauf = fs.readFileSync(path.join(__dirname, "../.github/workflows/manuelle-quellenpruefung.yml"), "utf8");
  assert.match(ablauf, /quellen-entwicklungspruefung\.js produktionsnah ohne live-plan/);
  assert.match(ablauf, /require\("\.\/scripts\/live-plan-abnahme"\)/);
});
t("Prüfstand löscht nur den selbst angelegten Ordner, nie den vorgefundenen TMPDIR", () => {
  const fremd = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "helmut-fremd-"));
  try {
    fs.writeFileSync(path.join(fremd, "fremde-datei"), "bleibt");
    // In der CI steht GITHUB_SHA auf einem anderen Commit als der Checkout. Darum geht es hier nicht.
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GITHUB_"))), TMPDIR: fremd };
    delete env.HELMUT_QUELLEN_DB_UHR; // Ohne Datenbankuhr endet der Lauf sofort, das Aufräumen läuft trotzdem.
    const r = require("node:child_process").spawnSync(process.execPath, [path.join(__dirname, "quellen-pruefstand.js"), "live-plan"], { env, encoding: "utf8" });
    assert.match(r.stdout + r.stderr, /Kontrollierte Datenbankuhr fehlt/);
    assert.deepEqual(fs.readdirSync(fremd), ["fremde-datei"]);
  } finally { fs.rmSync(fremd, { recursive: true, force: true }); }
});
t("live-woche hat sieben Tage, feste Prüfpunkte und ist in der CI von Hand startbar", () => {
  const W = require("./fixtures/live-woche"), { NAMEN } = require("./live-woche-pruefpunkte");
  assert.equal(W.tage.length, 7);
  W.tage.slice(1).forEach((tag, i) => assert.equal(Date.parse(tag) - Date.parse(W.tage[i]), 86400000, "Die Tage folgen aufeinander"));
  assert(new Set(W.tage.map(tag => tag.slice(0, 7))).size === 2, "Monatswechsel fehlt");
  assert(W.tage.some(tag => new Date(tag).getUTCDay() === 6) && W.tage.some(tag => new Date(tag).getUTCDay() === 0), "Wochenende fehlt");
  assert.equal(new Set(W.mandate.map(m => m.id)).size, 3);
  assert(["Berlin", "Brandenburg"].every(land => W.mandate.some(m => m.state === land)), "Beide Regionalpakete brauchen ein Mandat");
  assert(NAMEN.length >= 26 && new Set(NAMEN).size === NAMEN.length);
  const ablauf = fs.readFileSync(path.join(__dirname, "../.github/workflows/manuelle-quellenpruefung.yml"), "utf8");
  assert.match(ablauf, /- live-plan\n\s+- live-woche\n/);
  assert.match(ablauf, /inputs\.pruefvariante != 'live-woche' && '24' \|\| '22\.24\.0'/, "Die Woche läuft mit dem Node des Servers");
  assert.doesNotMatch(ablauf, /produktionsnah ohne live-woche/, "Über zwei Minuten: nicht im Pflichtlauf");
});
t("Schalterabgleich meldet jede Abweichung und verweigert Zugangsdaten", () => {
  const S = require("./lokal-umgebung/schalter"), dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "helmut-schalter-")), datei = path.join(dir, "liste.txt");
  const schreibe = werte => { fs.writeFileSync(datei, Object.entries(werte).map(([n, w]) => `${n}=${w}`).join("\n") + `\nNODE ${process.version}\n`); return S.bericht("worker", datei); };
  try {
    assert.equal(schreibe(S.ROLLEN.worker).offen, 0);
    const { HELMUT_AUTH_PATCH_V1: _ohne, ...fehlt } = S.ROLLEN.worker;
    assert.equal(schreibe(fehlt).abweichungen[0].name, "HELMUT_AUTH_PATCH_V1");
    assert.equal(schreibe({ ...S.ROLLEN.worker, HELMUT_NEUER_SCHALTER: "on" }).offen, 1);
    assert.equal(schreibe({ ...S.ROLLEN.worker, HELMUT_V3_STORE: "off" }).offen, 1);
    assert.throws(() => schreibe({ HELMUT_API_TOKEN: "geheimer-wert" }), error => /HELMUT_API_TOKEN/.test(error.message) && !error.message.includes("geheimer-wert"));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
t("OS-Netzsperrenachweis ist ein Versuch, keine Selbstauskunft", () => {
  const r = pruefeOsNetzsperre({ spawn: () => ({ stdout: "EPERM\n" }) });
  assert.equal(r.ok, process.platform === "darwin");
  assert.equal(pruefeOsNetzsperre({ spawn: () => ({ stdout: "ZEITGRENZE\n" }) }).ok, false);
  assert.equal(pruefeOsNetzsperre({ spawn: () => ({ stdout: "OFFEN\n" }) }).ok, false);
});
t("Worker-Isolation unterscheidet Linux-Loopback von fremden Schnittstellen", () => {
  const { pruefeWorkerIsolation } = require("./lokal-umgebung/os-netzsperre");
  assert.equal(pruefeWorkerIsolation({ platform: "linux", read: () => " lo: 0\n" }).ok, true);
  assert.equal(pruefeWorkerIsolation({ platform: "linux", read: () => " lo: 0\n eth0: 0\n" }).ok, false);
  assert.equal(pruefeWorkerIsolation({ platform: "linux", read: () => { throw Error("fehlt"); } }).ok, false);
  assert.equal(pruefeWorkerIsolation({ platform: "darwin", probe: () => ({ ok: false }) }).ok, false);
});

(async () => {
  {
    // Aufzeichnung ohne Netz: jede Adresse einmal, nach robots.txt, mit Abstand, nur erlaubte Anbieter, nie im Testlauf.
    const A = require("./lokal-umgebung/aufzeichnung"), dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "helmut-aufzeichnung-"));
    const regeln = A.robotsRegeln("User-agent: *\nDisallow: /intern\nAllow: /intern/frei$\nCrawl-delay: 5\n\nUser-agent: AndererBot\nDisallow: /");
    assert.deepEqual(["/a", "/intern/x", "/intern/frei", "/intern/frei2"].map(p => regeln.erlaubt("https://beispiel.de" + p)), [true, false, true, false]);
    assert.equal(regeln.abstandMs, 5000);
    assert.equal(A.robotsRegeln("User-agent: HelmutBot\nDisallow: /\n\nUser-agent: *\nAllow: /").erlaubt("https://beispiel.de/a"), false);
    const kopf = { "user-agent": "HelmutBot/1.0 political-briefing" }, abrufe = [], schutz = process.env.HELMUT_LOKALER_SCHUTZ;
    let uhr = Date.parse("2027-01-01T10:00:00Z");
    const deps = { ordner: dir, jetzt: () => uhr, warte: async ms => { uhr += ms; },
      abruf: async url => { abrufe.push([url, uhr]); return { status: 200, headers: {}, body: Buffer.from(url.endsWith("robots.txt") ? "User-agent: *\nDisallow: /gesperrt" : "ok") }; } };
    const liste = ["https://www.diw.de/de/rss_publications.xml", "https://www.diw.de/gesperrt/a", "https://search.dip.bundestag.de/api/v1/vorgang", "https://news.google.com/rss",
      "http://www.diw.de/a", "https://www.diw.de/a?apikey=1"].map(url => ({ url, kopf }));
    try {
      process.env.HELMUT_LOKALER_SCHUTZ = "aktiv";
      await assert.rejects(A.zeichneAuf(liste, deps), /nie in einem Test/);
      assert.equal(abrufe.length, 0);
      delete process.env.HELMUT_LOKALER_SCHUTZ;
      const r = await A.zeichneAuf(liste, deps);
      assert.deepEqual(abrufe.map(([url]) => url), ["https://www.diw.de/robots.txt", liste[0].url]);
      assert(abrufe[1][1] - abrufe[0][1] >= 20000, "Abstand des Anbieters fehlt");
      assert.equal(r.ausgelassen.length, 5);
      await A.zeichneAuf(liste, deps);
      assert.equal(abrufe.length, 2, "Keine Adresse wird ein zweites Mal geholt");
      assert.equal(A.zulaessig({ url: liste[0].url, kopf: { "user-agent": "Mozilla/5.0" } }), "Kennung ist nicht die von Helmut");
    } finally { if (schutz === undefined) delete process.env.HELMUT_LOKALER_SCHUTZ; else process.env.HELMUT_LOKALER_SCHUTZ = schutz; fs.rmSync(dir, { recursive: true, force: true }); }
    console.log("PASS Aufzeichnung hält robots.txt, Abstand, Rechteliste und einen Abruf je Adresse ein");
  }
  const { virtuellerLeerlauf } = require("./lokal-umgebung/virtueller-leerlauf");
  let jetzt = 1000;
  const messung = { leerlaufAnzahl: 0, virtuellerLeerlaufMs: 0 };
  const schlafe = virtuellerLeerlauf({ now: () => jetzt, setze: zeit => { jetzt = zeit; } }, messung);
  await Promise.all([schlafe(20_000), schlafe(20_000)]);
  assert.equal(jetzt, 21_000);
  await schlafe(20_000);
  assert.equal(jetzt, 41_000);
  assert.deepEqual(messung, { leerlaufAnzahl: 3, virtuellerLeerlaufMs: 40_000 });
  console.log("PASS Virtueller Worker-Leerlauf vereinigt parallele Warteintervalle");
  const f = pruefe(freigabe());
  const bytes = felder => Buffer.from(JSON.stringify({ model: f.model, input: "Fiktiver Beleg", max_output_tokens: 3000,
    reasoning: { effort: "low" }, text: { format: { type: "json_schema", strict: true, schema: { properties: felder } } } }));
  const modellantwort = { status: "completed", model: f.replyModel, usage: { input_tokens: 10, output_tokens: 20 } };
  const antwort = Buffer.from(JSON.stringify(modellantwort));
  const a = bytes({ was_ist_passiert: {} }), l = bytes({ paragraphs: {} }), q = bytes({ pruefungen: {}, vergleiche: {} });
  assert.equal(fachanfrage(bytes({ frei: {} }), f.model), null);
  assert.equal(fachanfrage(a, "anderes-modell"), null);
  assert.equal(azureDrahtpaket(a, f), a);
  assert.deepEqual(JSON.parse(azureDrahtpaket(a, { ...f, testDeployment: "briefing-test-mini" })),
    { ...JSON.parse(a), model: "briefing-test-mini" });
  const { Readable } = require("node:stream");
  const fAzure = { ...f, testDeployment: "briefing-test-mini", budgetMicroUsd: 500000, maxAufrufe: 3 };
  const azureAntwort = Buffer.from(JSON.stringify({ status: "completed", model: fAzure.testDeployment,
    usage: { input_tokens: 7248, output_tokens: 775, total_tokens: 8023 } }));
  const azureTransport = (body, servedModel) => liesAzureAntwort(Object.assign(Readable.from([body]), {
    complete: true, statusCode: 200, headers: servedModel === undefined ? {} : { "x-ms-served-model": servedModel }
  }));
  const azureJournal = [];
  const azure = anfragen(fAzure, z => azureJournal.push(z), () => azureTransport(azureAntwort, fAzure.replyModel),
    () => jetztFreigabe);
  assert.equal((await azure(a)).body.toString(), azureAntwort.toString());
  assert.equal((await azure(l)).status, 200);
  assert.equal((await azure(q)).status, 200);
  assert.deepEqual(azureJournal.filter(z => z.phase === "reserviert").map(z => z.art), ["artikel", "lage", "quellenpruefung"]);
  assert.deepEqual(azureJournal.filter(z => z.phase === "bestaetigt").map(z => z.microUsd), [6724, 6724, 6724]);
  assert.equal(azureJournal[1].antwortheader["x-ms-served-model"], fAzure.replyModel);
  assert.equal((await azure(q)).status, 429);
  for (const [body, servedModel] of [
    [azureAntwort, undefined],
    [azureAntwort, "gpt-5-mini-2026-01-01"],
    [azureAntwort, `${fAzure.replyModel}, ${fAzure.replyModel}`],
    [antwort, "gpt-5-mini-2026-01-01"],
    [Buffer.from(JSON.stringify({ ...modellantwort, model: "fremdes-deployment" })), fAzure.replyModel]
  ]) {
    const gesperrt = anfragen(fAzure, () => {}, () => azureTransport(body, servedModel), () => jetztFreigabe);
    assert.equal((await gesperrt(a)).status, 502);
    assert.equal((await gesperrt(l)).status, 403);
  }
  const mehrdeutig = anfragen({ ...fAzure, testDeployment: fAzure.replyModel }, () => {},
    () => azureTransport(antwort), () => jetztFreigabe);
  assert.equal((await mehrdeutig(a)).status, 502);
  console.log("PASS Azure-Deploymentname braucht den passenden Modellversionsheader, Abweichungen sperren den Lauf");
  const zeilen = [], empfangen = [];
  const sende = anfragen({ ...f, budgetMicroUsd: 500000, maxAufrufe: 3 }, z => zeilen.push(z), async input => {
    assert.equal(zeilen.at(-1).phase, "reserviert");
    empfangen.push(input);
    return { status: 200, body: antwort };
  }, () => jetztFreigabe);
  for (const b of [a, l, q]) assert.equal((await sende(b)).body, antwort);
  assert.deepEqual(empfangen, [a, l, q]);
  assert.deepEqual(zeilen.filter(z => z.phase === "reserviert").map(z => z.art), ["artikel", "lage", "quellenpruefung"]);
  assert.equal((await sende(q)).status, 429);
  assert.equal(empfangen.length, 3);
  const volleAntwort = Buffer.from(JSON.stringify({ ...modellantwort,
    usage: { input_tokens: 400000, output_tokens: 3000, total_tokens: 403000 } }));
  const knapp = anfragen({ ...f, budgetMicroUsd: 500000 }, () => {}, async () => ({ status: 200, body: volleAntwort }),
    () => jetztFreigabe);
  for (const b of [a, l]) assert.equal((await knapp(b)).status, 200);
  assert.equal((await knapp(q)).status, 429);
  console.log("PASS Produktionsmodell-Anfragen bleiben bytegleich, die Vollreserve greift vor dem Versand");
  const kleinJournal = [];
  const klein = anfragen({ ...f, budgetMicroUsd: 100000, maxAufrufe: 6 }, z => kleinJournal.push(z),
    async () => ({ status: 200, body: antwort }), () => jetztFreigabe);
  for (const request of [a, l, q]) assert.equal((await klein(request)).status, 200);
  assert(kleinJournal.filter(z => z.phase === "reserviert").every(z => z.maximal <= 100000 && z.maxEingabeTokens < 400000));
  const sprengt = anfragen({ ...f, budgetMicroUsd: 100000 }, () => {},
    async () => ({ status: 200, body: volleAntwort }), () => jetztFreigabe);
  assert.equal((await sprengt(a)).status, 502);
  assert.equal((await sprengt(l)).status, 403);
  const zuGross = Buffer.from(JSON.stringify({ ...JSON.parse(a), input: "x".repeat(80000) }));
  assert.equal((await klein(zuGross)).status, 429);
  const { lageAbsatzHash } = require("./lokal-umgebung/azure-vermittlung");
  const absatz = { text: "Ein  belegter Antrag.", quelle_id: "q-1" };
  assert.equal(lageAbsatzHash([absatz]), lageAbsatzHash([{ ...absatz, text: "Ein belegter Antrag." }]));
  assert.notEqual(lageAbsatzHash([absatz]), lageAbsatzHash([{ ...absatz, quelle_id: "q-2" }]));
  console.log("PASS Das kleine Testbudget beschränkt die Anfragen und bindet Lageabsätze an ihre Quelle");
  for (const [body, grund] of [
    ["{", "azure-lokal-antwort-json-ungueltig"],
    [JSON.stringify({ ...modellantwort, status: "in_progress", id: "resp_test123" }), "azure-lokal-modellstatus-unbestaetigt"],
    [JSON.stringify({ ...modellantwort, model: undefined }), "azure-lokal-modellangabe-fehlt"],
    [JSON.stringify({ ...modellantwort, model: "abweichender-modellstand" }), "azure-lokal-modellversion-abweichend"],
    [JSON.stringify({ ...modellantwort, usage: { input_tokens: 10, output_tokens: 20, total_tokens: 31 } }),
      "azure-lokal-verbrauch-unbestaetigt"]
  ]) {
    let netz = 0;
    const unklar = anfragen(f, z => zeilen.push(z), async () => { netz++; return { status: 200, body: Buffer.from(body) }; },
      () => jetztFreigabe);
    assert.equal((await unklar(a)).status, 502);
    assert.equal((await unklar(a)).status, 403);
    assert.equal(netz, 1);
    assert.equal(zeilen.at(-1).grund, grund);
    if (grund === "azure-lokal-modellstatus-unbestaetigt") {
      assert.equal(zeilen.at(-1).antwortId, "resp_test123");
      assert.equal(zeilen.at(-1).modellstatus, "in_progress");
    }
  }
  assert.equal(zeilen.at(-1).phase, "unklar");
  assert.equal((await anfragen(f, () => assert.fail(), () => assert.fail(), () => f.bis)(a)).status, 403);
  const ohneBeleg = anfragen(f, () => { throw Error("das Journal ist nicht beschreibbar"); }, () => assert.fail(), () => jetztFreigabe);
  await assert.rejects(ohneBeleg(a), /Journal/);
  let jetztVorVersand = jetztFreigabe;
  const spaet = anfragen(f, z => { zeilen.push(z); jetztVorVersand = f.bis; }, () => assert.fail(), () => jetztVorVersand);
  assert.equal((await spaet(a)).status, 403);
  assert.equal(zeilen.at(-1).phase, "nicht-gesendet");
  console.log("PASS Unklarer Ausgang, Ablauf und fehlender Journalbeleg stoppen weitere Modellaufrufe");
  const provider503 = complete => Object.assign(Readable.from([Buffer.from("Test-503")]), { complete, statusCode: 503 });
  const voll503 = anfragen(f, () => {}, () => liesAzureAntwort(provider503(true)), () => jetztFreigabe);
  assert.equal((await voll503(a)).status, 503);
  const abgebrochen503 = anfragen(f, () => {}, () => liesAzureAntwort(provider503(false)), () => jetztFreigabe);
  assert.equal((await abgebrochen503(a)).status, 502);
  assert.equal((await abgebrochen503(a)).status, 403);
  console.log("PASS Status 503 bleibt an eine vollständige Azure-Antwort gebunden");
  let tatsaechlicheAufrufe = 0;
  const rate = anfragen(f, z => zeilen.push(z), async () => { tatsaechlicheAufrufe++; return { status: 429 }; }, () => jetztFreigabe);
  assert.equal((await rate(a)).status, 429);
  assert.equal((await rate(l)).status, 403);
  assert.equal(tatsaechlicheAufrufe, 1);
  assert.equal(zeilen.at(-1).status, 429);
  const rateBericht = dg.diagnose({ exitCode: 1, ki: { modus: "azure", providerFehler: [429], unbekannt: 1 } });
  assert.equal(rateBericht.klasse, "umgebung");
  assert.match(rateBericht.empfehlung, /Azure antwortete mit HTTP 429/);
  console.log("PASS Azure-429 stoppt den Morgen und bleibt im Diagnosebericht sichtbar");
  const fremdeDaten = "VERTRAULICH_NUR_ATTRAPPE";
  const sichereHeader = { "apim-request-id": "12345678-1234-1234-1234-123456789abc",
    "x-ratelimit-remaining-tokens": "42", "retry-after-ms": "700" };
  const providerAntwort = await liesAzureAntwort(Object.assign(
    Readable.from([Buffer.from(JSON.stringify({ error: { code: 429, message: fremdeDaten } }))]),
    { complete: true, statusCode: 429, headers: { ...sichereHeader, "set-cookie": fremdeDaten,
      authorization: fremdeDaten, "x-request-id": fremdeDaten, "x-ratelimit-remaining-requests": [1, 2] } }
  ));
  const journal = [];
  const ratelimit = anfragen(f, z => journal.push(z), async () => providerAntwort, () => jetztFreigabe);
  const ablehnung = await ratelimit(a);
  assert.equal(ablehnung.status, 429);
  assert.equal(JSON.parse(ablehnung.body).error.code, "azure-lokal-providerstatus");
  assert.deepEqual(journal.at(-1), { phase: "unklar", nr: 1, status: 429, antwortheader: sichereHeader, providercode: "429" });
  assert(!JSON.stringify(journal).includes(fremdeDaten));
  const okmitHeader = anfragen(f, z => journal.push(z), async () => ({
    status: 200, body: antwort, antwortheader: { ...sichereHeader, "api-key": fremdeDaten }
  }), () => jetztFreigabe);
  assert.equal((await okmitHeader(a)).status, 200);
  assert.equal(journal.at(-1).modellstatus, "completed");
  assert.deepEqual(journal.at(-1).antwortheader, sichereHeader);
  assert(!JSON.stringify(journal).includes(fremdeDaten));
  console.log("PASS Azure-Belege speichern nur erlaubte Fehlercodes und sichere Antwortheader");
  const http = require("node:http"), https = require("node:https"), { once } = require("node:events");
  const fixture = require("./fixtures/quellen-pruefstand");
  let wire;
  const token = "1".repeat(64);
  const bridge = http.createServer(async (req, res) => {
    const teile = [];
    for await (const teil of req) teile.push(teil);
    wire = { body: Buffer.concat(teile), url: req.url, headers: req.headers };
    res.writeHead(200).end(antwort);
  });
  bridge.listen(0, "127.0.0.1");
  await once(bridge, "listening");
  let uhr = Date.parse("2026-11-19T05:30:00Z");
  let transport, fixtureZiel;
  const nativ = http.request;
  http.request = (url, optionen, callback) => {
    if (optionen?.headers?.["x-helmut-fixture-ziel"]) fixtureZiel = url;
    return nativ(url, optionen, callback);
  };
  try {
    transport = await fixture.transport({ now: () => uhr, setze: zeit => { uhr = zeit; } },
      { saubererMorgen: true, azure: { port: bridge.address().port, token } });
    const lade = (url, opts, body) => new Promise((resolve, reject) => {
      const req = https.request(url, opts, async res => {
        try {
          const teile = [];
          for await (const teil of res) teile.push(teil);
          resolve(Buffer.concat(teile));
        } catch (error) { reject(error); }
      });
      req.on("error", reject);
      if (body) req.end(body); else req.end();
    });
    await lade("https://www.bundestag.de/robots.txt", { method: "GET" });
    assert.equal(wire, undefined);
    const dipUrl = fixture.dipProbe("2026-11-19", false).original;
    const dipAuszug = await require("../lib/helmut/dip-volltext").holeText(dipUrl, {
      fetchUrl: async url => ({ status: 200, finalUrl: url, bytes: await lade(url, { method: "GET" }) })
    });
    assert.equal(dipAuszug.ok, true, dipAuszug.reason);
    assert.match(dipAuszug.auszug, /ein Konzept zur Arbeitsmarktpolitik vorzulegen\./);
    assert.match(dipAuszug.auszug, /eine öffentliche Anhörung zur Anerkennung ausländischer Berufsabschlüsse beschlossen\./);
    assert.doesNotMatch(dipAuszug.auszug, /Pruefstandstext ohne reale Aussage/);
    assert.equal(wire, undefined);
    console.log("PASS DIP-PDF liefert dem Lagepfad Antrag und eigenständigen Ausschussbeschluss als Beleg");
    const utf8 = Buffer.from(a.toString().replace("Fiktiver", "Fiktiver für Prüfung"));
    const direkterStatus = await new Promise((resolve, reject) => {
      const req = nativ(fixtureZiel, { method: "POST", headers: {
        "x-helmut-fixture-ziel": fixture.AZURE + "/openai/v1/responses"
      } }, res => { res.resume(); resolve(res.statusCode); });
      req.on("error", reject);
      req.end(utf8);
    });
    assert.equal(direkterStatus, 403);
    assert.equal(wire, undefined);
    assert.deepEqual(await lade(fixture.AZURE + "/openai/v1/responses", {
      method: "POST", headers: { "api-key": "nur-attrappe" }
    }, utf8), antwort);
    assert.deepEqual(wire.body, utf8);
    assert.equal(wire.url, "/openai/v1/responses");
    assert.equal(wire.headers["x-helmut-lokal-freigabe"], token);
    assert.equal(wire.headers["api-key"], undefined);
  } finally {
    await transport?.stoppe();
    http.request = nativ;
    bridge.closeAllConnections();
    await new Promise(resolve => bridge.close(resolve));
  }
  console.log("PASS Quellen bleiben lokal und der Azure-Vermittler erhält nur den unveränderten Modell-POST");
  console.log(`\n${n + 9} Pruefungen bestanden`);
})().catch(error => { console.error(error); process.exitCode = 1; });
