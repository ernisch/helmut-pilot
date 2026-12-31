"use strict";

// Testet nur einen frischen synthetischen Datei-Store auf Loopback. Der
// tatsächliche App-Handler und der vorgesehene Apache-VHost werden verwendet.
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const path = require("node:path");
const os = require("node:os");
const { checkServerIdentity } = require("node:tls");
const { createHash, randomBytes, X509Certificate } = require("node:crypto");
const { briefingLauf, konfiguration, starte } = require("./hetzner-app-direkt");

const root = path.join(__dirname, "..");
const host = "127.0.0.1";
const password = "Nur-lokaler-Pruefzugang-52";
const auswahl = [
  "assets", "verwaltung", "lib", "server.js", "index.html", "client.js", "styles.css",
  "sw.js", "site.webmanifest", "helmut-flags.json", "scripts/fixtures",
  "scripts/bb-nachweis-importpaket-generator.js", "scripts/einfache-verwaltung-paket.js", "scripts/original-verwaltung-paket.js", "scripts/profil-auswahl-paket.js"
];

function kopiereTestlaufzeit(target) {
  const files = execFileSync("git", ["ls-files", "-z", "--", ...auswahl], { cwd: root }).toString().split("\0");
  for (const file of files.filter(Boolean)) {
    const source = path.join(root, file);
    const destination = path.join(target, file);
    assert.ok(fs.lstatSync(source).isFile(), "Nur reguläre versionierte Laufzeitdateien");
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(source, destination);
  }
  assert.ok(!fs.existsSync(path.join(target, ".helmut-data")));
}

async function portsFuerProbe() {
  const sockets = Array.from({ length: 3 }, () => http.createServer().listen(0, host));
  await Promise.all(sockets.map(socket => once(socket, "listening")));
  const ports = sockets.map(socket => socket.address().port);
  await Promise.all(sockets.map(socket => new Promise(resolve => socket.close(resolve))));
  return ports;
}

function tlsDateien(dir) {
  const cert = path.join(dir, "server.crt");
  const key = path.join(dir, "server.key");
  const config = path.join(dir, "openssl.cnf");
  fs.writeFileSync(config, "[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=localhost\n[ext]\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n");
  execFileSync("openssl", ["req", "-x509", "-nodes", "-newkey", "rsa:2048", "-days", "1",
    "-config", config, "-keyout", key, "-out", cert], { stdio: "pipe", timeout: 10000 });
  return { cert, key };
}

function wartungsFixture(parent) {
  const basis = path.join(parent, "wartung");
  fs.mkdirSync(path.join(basis, "arbeit", String(process.getuid())), { recursive: true });
  fs.writeFileSync(path.join(basis, "protokoll"), "1\n");
  fs.mkdirSync(path.join(basis, "erststart-bestaetigt"));
  return basis;
}

function starteApache(dir, proxyPort, appPort, { cert, key }) {
  // Bereits auf dem Mac mitgeliefertes Apache, keine Paketinstallation.
  const binary = "/usr/sbin/httpd";
  const modules = "/usr/libexec/apache2";
  const conf = path.join(dir, "httpd.conf");
  const moduleNames = ["mpm_event", "unixd", "authz_core", "log_config", "setenvif", "ssl", "headers", "proxy", "proxy_http"];
  const appConf = path.join(dir, "app-apache.conf");
  fs.copyFileSync(path.join(root, "docs/betrieb/hetzner-app-direkt-apache.conf"), appConf);
  fs.writeFileSync(conf, [
    `ServerRoot "${dir}"`, "ServerName localhost", `Listen ${host}:${proxyPort}`,
    `PidFile "${dir}/httpd.pid"`, `ErrorLog "${dir}/httpd-errors.log"`, "LogLevel warn",
    ...moduleNames.map(name => `LoadModule ${name}_module "${modules}/mod_${name}.so"`),
    `DocumentRoot "${dir}"`, `Mutex file:${dir} default`,
    `Define HELMUT_APP_LISTEN ${host}:${proxyPort}`, `Define HELMUT_APP_UPSTREAM_PORT ${appPort}`,
    "Define HELMUT_APP_HOST localhost", `Define HELMUT_APP_CERT "${cert}"`, `Define HELMUT_APP_KEY "${key}"`,
    `Include "${appConf}"`
  ].join("\n") + "\n");
  try { execFileSync(binary, ["-t", "-f", conf], { stdio: "pipe", timeout: 10000 }); }
  catch (error) { throw Error("Lokale Apache-Konfiguration abgewiesen:\n" + String(error.stderr)); }
  const proxy = spawn(binary, ["-X", "-f", conf], { stdio: "ignore" });
  return { proxy, log: path.join(dir, "httpd-errors.log") };
}

function anfrage(port, ca, route, { cookie, method = "GET", headers = {}, body } = {}) {
  const bytes = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const request = (ca ? https : http).request({
      hostname: host, port, path: route, method, timeout: 8000, agent: false,
      ...(ca ? { ca, servername: "localhost", checkServerIdentity: (_, certificate) => checkServerIdentity(host, certificate) } : {}),
      headers: { ...(cookie ? { Cookie: cookie } : {}),
        ...(bytes ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(bytes) } : {}), ...headers }
    }, (response) => {
      const negotiated = response.socket.getProtocol?.();
      const chunks = [];
      response.on("data", chunk => chunks.push(chunk));
      response.on("error", reject);
      response.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        const json = response.headers["content-type"]?.startsWith("application/json") ? JSON.parse(raw) : null;
        resolve({ status: response.statusCode, headers: response.headers, raw, json, negotiated });
      });
    });
    request.on("timeout", () => request.destroy(new Error("Lokales HTTPS-Zeitlimit")));
    request.on("error", reject);
    request.end(bytes);
  });
}

function sichereSitzung(response) {
  assert.equal(response.status, 200);
  const cookie = (response.headers["set-cookie"] || []).find(value => value.startsWith("helmut_session="));
  assert.ok(cookie);
  for (const attribute of ["Secure", "HttpOnly", "SameSite=Lax", "Path=/"]) assert.ok(cookie.split("; ").includes(attribute));
  assert.ok(!/;\s*Domain=/i.test(cookie));
  return cookie.split(";")[0];
}

async function warteAufListener(proxy, port, ca) {
  for (let n = 0; n < 30; n++) {
    if (proxy.exitCode !== null) throw Error("Der lokale Listenerprozess wurde vorzeitig beendet");
    try { return await anfrage(port, ca, "/"); }
    catch (error) { if (!["ECONNREFUSED", "ECONNRESET"].includes(error.code)) throw error; }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error("Kein bestätigter Loopback-Listener");
}

async function browserProbe(origin, ca, cookie) {
  const { chromium } = require("playwright");
  // Nur der in diesem Lauf erzeugte Testschlüssel wird im temporären Browser
  // gepinnt. Der separate Node-Client verifiziert zusätzlich Zertifikat/IP.
  const spki = new X509Certificate(ca).publicKey.export({ type: "spki", format: "der" });
  const pin = createHash("sha256").update(spki).digest("base64");
  const browser = await chromium.launch({ headless: true,
    args: ["--disable-background-networking", "--ignore-certificate-errors-spki-list=" + pin] });
  try {
    for (const [label, viewport, isMobile] of [["Desktop", { width: 1280, height: 800 }, false],
      ["Mobil", { width: 390, height: 844 }, true]]) {
      const context = await browser.newContext({ viewport, isMobile, hasTouch: isMobile, serviceWorkers: "block" });
      try {
        context.setDefaultTimeout(15000);
        const foreign = [];
        await context.route("**/*", route => {
          if (new URL(route.request().url()).origin === origin) return route.continue();
          foreign.push(new URL(route.request().url()).origin);
          return route.abort();
        });
        await context.addCookies([{ name: "helmut_session", value: cookie.split("=").slice(1).join("="),
          url: origin, secure: true, httpOnly: true, sameSite: "Lax" }]);
        await context.addInitScript(() => sessionStorage.setItem("helmut:install-dismissed", "1"));
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        const start = page.waitForResponse(response => new URL(response.url()).pathname === "/api/app/start");
        await page.goto(origin + "/", { waitUntil: "domcontentloaded" });
        assert.equal((await start).status(), 200);
        const nav = isMobile ? ".mobile-dock" : ".nav-list";
        for (const [view, selector] of [["helmut", ".ui-page-header"], ["briefing", ".ui-lage-page-heading"],
          ["radar", "#radar2-root"], ["office", ".buero-view"]]) {
          await page.locator(nav + ' [data-view="' + view + '"]').click();
          await page.locator(selector + ":visible").first().waitFor({ state: "visible" });
        }
        assert.deepEqual(errors, [], label);
        assert.deepEqual(foreign, [], label + ": fremde Anforderung");
        console.log("PASS Chromium " + label + ": vier Bereiche über dieselbe HTTPS-Herkunft");
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
}

async function main() {
  assert.ok(typeof process.env.NODE_OPTIONS === "string" && process.env.NODE_OPTIONS.includes("lokaler-netzschutz"),
    "Ausführung nur mit scripts/lokal.js");
  assert.equal(process.env.HELMUT_STORAGE_BACKEND, "local");
  assert.equal(process.env.HELMUT_SOURCE_MODE, "off");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "helmut-app-direkt-"));
  const appTree = path.join(dir, "checkout");
  const wartungsBasis = wartungsFixture(dir);
  const originalFetch = globalThis.fetch;
  let app, apache, privat, webAttempts = 0, requests = 0;
  try {
    kopiereTestlaufzeit(appTree);
    const [appPort, port, briefingPort] = await portsFuerProbe();
    const origin = `https://${host}:${port}`;
    const env = {
      NODE_ENV: "production", HELMUT_AUTH_MODE: "accounts", HELMUT_CRAWL_EXECUTOR: "hetzner",
      HELMUT_CANONICAL_HOST: host, HELMUT_PUBLIC_URL: origin, HELMUT_TESTLAUF_KOMMUNIKATION: "gesperrt",
      HELMUT_MAIL_TRANSPORT: "off", HELMUT_STORE_CACHE_MS: "0", PORT: String(appPort),
      HELMUT_RELEASE_WARTUNG: wartungsBasis
    };
    for (const change of [{ VERCEL: "1" }, { CRON_SECRET: "Test" }, { HELMUT_CRAWL_EXECUTOR: "vercel" },
      { HELMUT_PUBLIC_URL: "https://127.0.0.1/app" }, { HELMUT_CANONICAL_HOST: "fremd.invalid" }]) {
      assert.throws(() => konfiguration({ ...env, ...change }));
    }
    for (const briefingBetrieb of [false, true]) {
      assert.throws(() => konfiguration({ ...env, OPENAI_API_KEY: "synthetisch",
        CRON_SECRET: briefingBetrieb ? "synthetisch" : undefined }, briefingBetrieb), /OpenAI/);
    }
    Object.assign(process.env, env);
    for (const name of ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "AZURE_OPENAI_KEY", "OPENAI_API_KEY", "HELMUT_SMTP_PASSWORD",
      "HELMUT_OP03_LOCAL", "VERCEL", "VERCEL_ENV", "VERCEL_URL", "CRON_SECRET"]) assert.equal(process.env[name], undefined, name);
    globalThis.fetch = async () => { webAttempts++; throw Error("Fehlgeschlagener Netzversuch im Direkt-App-Test"); };

    const accounts = require(path.join(appTree, "lib/helmut/accounts"));
    const storage = require(path.join(appTree, "lib/helmut/storage"));
    const { testPoliticianOne, testPoliticianTwo } = require(path.join(appTree, "scripts/fixtures/test-profiles"));
    const fixture = require(path.join(appTree, "scripts/fixtures/profilhash-integration"));
    const alpha = { ...testPoliticianOne, ...fixture.profile, profileActive: false, onboardedAt: new Date().toISOString() };
    const beta = { ...testPoliticianTwo, id: "synth-direkt-beta", profileActive: false };
    const betaMarker = "Privater Mandatsmarker ausschliesslich Beta";
    const adminMail = "admin@direkt.invalid";
    const ownerMail = "alpha@direkt.invalid";
    await accounts.createUser({ name: "Synthetische Verwaltung", email: adminMail, role: "admin", password });
    await accounts.createUser({ name: alpha.fullName, email: ownerMail, role: "abgeordneter", politicianId: alpha.id, password });
    await accounts.createUser({ name: beta.fullName, email: "beta@direkt.invalid", role: "abgeordneter", politicianId: beta.id, password });
    const aide = await accounts.createUser({ name: "Synthetisches Büro", email: "buero@direkt.invalid", role: "referent", password });
    await accounts.addAssignment(aide.id, alpha.id);
    await storage.saveProfile(alpha);
    await storage.saveProfile(beta);
    await storage.saveUserNote({ id: "synth-direkt-note", user_id: beta.id, text: betaMarker });

    // Vorhandenen Fach-Fixturesatz nur am Lesespeicher einsetzen. HTTP-Pfad,
    // Konten, Sitzungen, Mandatswahl, Profil und alle Serializer bleiben echt.
    const B = require(path.join(appTree, "lib/helmut/briefing-speicher"));
    // Die App läuft hier wie in Production. Dort gelten Testadressen nicht als frei, deshalb amtliche Drucksachenadressen.
    fixture.docs.forEach((doc, i) => { doc.url = `https://dserver.bundestag.de/btd/21/000/210000${i + 1}.pdf`; });
    const sache = fixture.fixture(alpha);
    const briefing = { ...sache.briefing, currentRadarState: { status: "fresh", articles: [{
      vorgangId: "vg-synth-1", title: "Synthetischer Radarhinweis"
    }] } };
    let snapshot;
    await B.materialisiere({ profile: alpha, userId: alpha.id, now: fixture.now, briefing,
      lageAnsicht: B.lageAusgabe(sache.text.payload), storage: {
        assertTenant: storage.assertTenant,
        getRenderedBriefingV3: async (_id, slot) => structuredClone(slot === "lage" ? sache.text : snapshot || null),
        insertRenderedBriefingV3: async row => { snapshot = structuredClone(row); return { saved: true }; }
      } });
    assert.ok(snapshot);
    const normalRead = storage.getRenderedBriefingV3;
    storage.listKnowledgeObjectsByIds = require("./fixtures/paket-rechtestand");
    storage.getRenderedBriefingV3 = (id, slot, day, opts) => slot === B.SLOT && day === fixture.day
      ? (id === alpha.id ? structuredClone(snapshot) : null) : normalRead(id, slot, day, opts);

    app = starte(require(path.join(appTree, "server.js")));
    await once(app, "listening");
    assert.equal(app.address().address, host);
    assert.equal(app.address().port, appPort);
    const certs = tlsDateien(dir);
    const ca = fs.readFileSync(certs.cert);
    apache = starteApache(dir, port, appPort, certs);
    const shell = await warteAufListener(apache.proxy, port, ca);
    async function send(route, expected, options) {
      const response = await anfrage(port, ca, route, options);
      requests++;
      assert.equal(response.status, expected, route.split("?")[0]);
      assert.equal(response.headers["cache-control"], "no-store", route.split("?")[0]);
      assert.equal(response.headers["referrer-policy"], "no-referrer", route.split("?")[0]);
      assert.equal(response.headers["access-control-allow-origin"], undefined);
      if (response.headers.location) assert.equal(new URL(response.headers.location, origin).origin, origin);
      return response;
    }
    const login = async (email, value = password, headers) =>
      sichereSitzung(await send("/api/auth/login", 200, { method: "POST", body: { email, password: value }, headers }));
    const csrf = async cookie => (await send("/api/security/csrf", 200, { cookie })).json.token;
    const schreiben = (cookie, token, body) => ({ method: "POST", cookie, headers: { "X-CSRF-Token": token }, body });

    assert.equal(shell.status, 200);
    assert.match(shell.headers["content-security-policy"], /connect-src 'self'/);
    assert.match(shell.raw, /client\.js/);
    assert.match(shell.negotiated, /^TLSv1\.[23]$/);
    await send("/client.js", 200);
    await send("/site.webmanifest", 200);
    await send("/sw.js", 200);
    await send("/api/app/start", 401);
    await send("/verwaltung/einfach/", 401);
    await send("/server.js", 404);
    await send("/api/app/start", 400, { headers: { Host: "fremd.invalid" } });
    console.log("PASS TLS, statische Shell und abgewiesene fremde Herkunft");

    const spoof = { "X-Forwarded-For": "203.0.113.12", "X-Forwarded-Host": "fremd.invalid",
      "X-Forwarded-Proto": "http", "X-Real-IP": "203.0.113.13", "CF-Connecting-IP": "203.0.113.14" };
    const ownerCookie = await login(ownerMail, password, spoof);
    const adminCookie = await login(adminMail);
    const betaCookie = await login("beta@direkt.invalid");
    const aideCookie = await login("buero@direkt.invalid");
    const auth = await storage.readAuthStore();
    assert.ok(auth.auditEvents.some(entry => entry.action === "auth.login" && entry.actorEmail === ownerMail && entry.ip === host));
    assert.ok(auth.auditEvents.every(entry => !String(entry.ip).startsWith("203.0.113.")));
    await send("/verwaltung/einfach/", 403, { cookie: ownerCookie });
    await send("/verwaltung/einfach/", 200, { cookie: adminCookie });
    await send("/verwaltung/", 200, { cookie: adminCookie });
    await send("/api/admin/users", 200, { cookie: adminCookie });
    await send("/api/admin/users", 403, { cookie: aideCookie });
    const a = await send(`/api/app/start?politicianId=${beta.id}`, 200, { cookie: ownerCookie });
    const b = await send("/api/app/start", 200, { cookie: betaCookie });
    assert.equal(a.json.profile.id, alpha.id);
    assert.equal(b.json.profile.id, beta.id);
    assert.ok(!a.raw.includes(betaMarker) && b.raw.includes(betaMarker));
    for (const section of ["currentHelmutState", "currentRadarState", "lageBriefing", "officeTopics"]) assert.ok(a.json.briefing[section], section);
    const history = await send(`/api/briefing/latest?gespeichert=${fixture.day}`, 200, { cookie: ownerCookie });
    assert.ok(history.raw.includes("Synthetischer Radarhinweis"));
    assert.ok(history.json.lageBriefing.paragraphs.length);
    assert.equal(history.json.gespeicherterNachweis.inhaltHash, snapshot.payload.inhaltHash);
    const fremdeHistorie = await send(`/api/briefing/latest?gespeichert=${fixture.day}&politicianId=${alpha.id}`, 200, { cookie: betaCookie });
    assert.equal(fremdeHistorie.json.reason, "briefing-nicht-gespeichert");
    console.log("PASS echte Konten, Secure-Cookie, Administration, Mandatstrennung, Lage, Radar und Briefing");
    if (process.argv.includes("--browser")) await browserProbe(origin, ca, ownerCookie);

    const ownerCsrf = await csrf(ownerCookie);
    const office = "/api/communication/generate";
    await send(office, 403, { method: "POST", cookie: ownerCookie, body: { office: true } });
    const noOrder = await send(office, 200, schreiben(ownerCookie, ownerCsrf, { office: true }));
    assert.equal(noOrder.json.fallbackReason, "entwurf-nicht-beauftragt");
    const noSource = await send(office, 200, schreiben(ownerCookie, ownerCsrf, { office: true, userInitiated: true, channel: "press" }));
    assert.equal(noSource.json.fallbackReason, "anlass-nicht-verfuegbar");
    const draft = await send(office, 200, schreiben(ownerCookie, ownerCsrf, { channel: "press",
      decision: { title: "Synthetische Beratung", statement: "Synthetischer Anlass" } }));
    assert.equal(draft.json.aiEnabled, false);
    assert.ok(draft.json.degraded && draft.json.text && draft.json.sourceNote);
    const privacy = await send(`/api/privacy/export?politicianId=${beta.id}`, 200, { cookie: ownerCookie });
    assert.ok(privacy.raw.includes(alpha.id) && !privacy.raw.includes(betaMarker));
    await send("/api/privacy/export", 403, { cookie: aideCookie });
    await send("/api/privacy/delete", 403, schreiben(aideCookie, await csrf(aideCookie), { confirm: "DELETE" }));
    await send("/api/privacy/delete", 400, schreiben(ownerCookie, ownerCsrf, {}));
    await send("/api/cron/crawl", 404);
    const source = await send("/api/admin/quellenlauf", 503, schreiben(adminCookie, await csrf(adminCookie), {}));
    assert.equal(source.json.grund, "quellenlauf-auf-hetzner");
    console.log("PASS Büro-Schutz, echte Datenschutzrouten und kein zweiter Quellenstarter");

    const adminCsrf = await csrf(adminCookie);
    const newMail = "eingeladen@direkt.invalid";
    await send("/api/admin/users", 200, schreiben(adminCookie, adminCsrf,
      { name: "Synthetisches Testkonto", email: newMail, role: "abgeordneter", party: "SPD" }));
    const newUser = await accounts.getUserByEmailRaw(newMail);
    const invited = await send(`/api/admin/users/${newUser.id}/invite`, 200,
      { ...schreiben(adminCookie, adminCsrf, {}), headers: { ...spoof, "X-CSRF-Token": adminCsrf } });
    assert.equal(invited.json.mail.sent, false);
    const link = new URL(invited.json.inviteUrl);
    assert.equal(link.origin, origin);
    assert.equal(link.pathname, "/passwort-setzen");
    assert.ok(link.searchParams.get("token"));
    const tokenBody = { token: link.searchParams.get("token"), password };
    await send(link.pathname + link.search, 200);
    sichereSitzung(await send("/api/auth/set-password", 200, { method: "POST", body: tokenBody }));
    await send("/api/auth/set-password", 410, { method: "POST", body: tokenBody });
    const invitedCookie = await login(newMail);
    const reset = await send("/api/auth/request-reset", 200, { method: "POST", cookie: invitedCookie, body: { email: newMail }, headers: spoof });
    assert.equal(new URL(reset.json.resetUrl).origin, origin);
    assert.equal(reset.json.mail.sent, false);
    const passwordNeu = password + "-neu";
    sichereSitzung(await send("/api/auth/set-password", 200, { method: "POST", body: {
      token: new URL(reset.json.resetUrl).searchParams.get("token"), password: passwordNeu
    } }));
    assert.equal((await send("/api/auth/session", 200, { cookie: invitedCookie })).json.authenticated, false);
    await send("/api/auth/login", 401, { method: "POST", body: { email: newMail, password } });
    const renewed = await login(newMail, passwordNeu);
    await send("/api/auth/logout", 200, { method: "POST", cookie: renewed });
    assert.equal((await send("/api/auth/session", 200, { cookie: renewed })).json.authenticated, false);
    assert.deepEqual((await send("/api/auth/request-reset", 200, { method: "POST", body: { email: newMail } })).json,
      (await send("/api/auth/request-reset", 200, { method: "POST", body: { email: "unbekannt@direkt.invalid" } })).json);
    console.log("PASS Einladung, Einmalnutzung, Passwortreset, Sperre alter Sitzung und Logout");
    // Das Cron-Secret existiert ausschließlich im getrennten Kindprozess und
    // im synthetischen Testgeber. Außerhalb des Berliner Zeitfensters
    // erreichen beide authentifizierten GETs den unveränderten Skip-Pfad.
    const cronKey = randomBytes(32).toString("hex");
    const privateEnv = { ...process.env, PORT: String(briefingPort), CRON_SECRET: cronKey,
      HELMUT_EXEC_LOCATION: "hetzner-de" };
    const laufzeitDatei = path.join(appTree, "scripts/hetzner-app-direkt.js");
    fs.copyFileSync(path.join(__dirname, "hetzner-app-direkt.js"), laufzeitDatei);
    const uhr = path.join(dir, "test-uhr.js");
    fs.writeFileSync(uhr, "Date.now = () => Date.parse('2026-12-12T13:00:00Z');\n");
    privat = spawn(process.execPath, ["--require", uhr, laufzeitDatei, "--briefing-betrieb"],
      { env: privateEnv, stdio: "ignore" });
    assert.equal((await warteAufListener(privat, briefingPort)).status, 404);
    const ausgabeRouten = require(path.join(appTree, "lib", "helmut", "zeitplan.json")).crons.map(cron => cron.path);
    assert.deepEqual(ausgabeRouten, ["/api/cron/lage-briefing?betrieb=24h", "/api/cron/morning-briefing?betrieb=24h"]);
    const bearer = { headers: { Authorization: "Bearer " + cronKey } };
    for (const route of ausgabeRouten) {
      await send(route, 404, bearer);
      assert.equal((await anfrage(briefingPort, null, route)).status, 403);
      assert.equal((await anfrage(briefingPort, null, route + "&extra=1", bearer)).status, 404);
      assert.equal((await anfrage(briefingPort, null, route, { ...bearer, method: "POST" })).status, 404);
    }
    assert.equal((await anfrage(briefingPort, null, "/api/app/start", bearer)).status, 404);
    for (const art of ["lage", "morgen"]) assert.deepEqual(await briefingLauf(art, privateEnv),
      { httpStatus: 200, anfrageBestaetigt: true, ausgabefensterUebersprungen: true, ausgabeAbgeschlossen: false });
    console.log("PASS zwei reguläre Ausgabe-GETs ausschließlich im privaten Listener, echter Zeitfenster-Skip");
    await new Promise(resolve => app.close(resolve));
    app = null;
    await send("/", 503);
    console.log("PASS App-Ausfall bleibt auf dem Direkt-Host");
    assert.equal(webAttempts, 0);
    console.log(`PASS ${requests} HTTPS-Anfragen, 0 ausgehende Fetch-Versuche`);
  } catch (error) {
    if (apache?.log && fs.existsSync(apache.log)) console.error(fs.readFileSync(apache.log, "utf8").slice(-1800));
    throw error;
  } finally {
    globalThis.fetch = originalFetch;
    if (apache?.proxy && apache.proxy.exitCode === null) {
      apache.proxy.kill("SIGTERM");
      await once(apache.proxy, "exit");
    }
    if (privat && privat.exitCode === null) {
      privat.kill("SIGTERM");
      await once(privat, "exit");
    }
    if (app) await new Promise(resolve => app.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
