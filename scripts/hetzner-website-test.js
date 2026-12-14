"use strict";

// Prüft nur die lokale statische Website über einen eigenen Apache-TLS-VHost.
// Keine Produktion, keine externen Abrufe, keine echten Zertifikate oder Daten.
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const path = require("node:path");
const os = require("node:os");
const { checkServerIdentity } = require("node:tls");
const { createHash, X509Certificate } = require("node:crypto");

const root = path.join(__dirname, "..");
const website = path.join(root, "website");
const host = "127.0.0.1";
const websiteHost = "www.mithelmut.de";
const apexHost = "mithelmut.de";
const appHost = "app.mithelmut.de";

function freiePorts() {
  const sockets = Array.from({ length: 3 }, () => http.createServer().listen(0, host));
  return Promise.all(sockets.map(socket => once(socket, "listening"))).then(async () => {
    const ports = sockets.map(socket => socket.address().port);
    await Promise.all(sockets.map(socket => new Promise(resolve => socket.close(resolve))));
    return ports;
  });
}

function tlsDateien(dir) {
  const cert = path.join(dir, "server.crt");
  const key = path.join(dir, "server.key");
  const config = path.join(dir, "openssl.cnf");
  fs.writeFileSync(config, `[req]
prompt=no
distinguished_name=dn
x509_extensions=ext
[dn]
CN=${websiteHost}
[ext]
subjectAltName=DNS:${websiteHost},DNS:${apexHost},DNS:${appHost}
`);
  execFileSync("openssl", ["req", "-x509", "-nodes", "-newkey", "rsa:2048", "-days", "1",
    "-config", config, "-keyout", key, "-out", cert], { stdio: "pipe", timeout: 10000 });
  return { cert, key };
}

function starteApache(dir, httpPort, httpsPort, appPort, tls, siteRoot) {
  const binary = "/usr/sbin/httpd";
  const modules = "/usr/libexec/apache2";
  const conf = path.join(dir, "httpd.conf");
  const moduleNames = ["mpm_event", "unixd", "authz_core", "authz_host", "log_config", "setenvif",
    "mime", "dir", "rewrite", "ssl", "headers", "proxy", "proxy_http"];
  // Apache läuft auf macOS ohne Zugriff auf den Projektordner; getestet wird
  // eine bytegleiche Kopie der versionierten Konfiguration im Temp-Ordner.
  const siteConf = path.join(dir, "website-apache.conf");
  fs.copyFileSync(path.join(root, "docs/betrieb/hetzner-website-apache.conf"), siteConf);
  const appConf = path.join(dir, "app-apache.conf");
  fs.copyFileSync(path.join(root, "docs/betrieb/hetzner-app-direkt-apache.conf"), appConf);
  fs.writeFileSync(conf, [
    `ServerRoot "${dir}"`, "ServerName localhost",
    `Listen ${host}:${httpPort}`, `Listen ${host}:${httpsPort}`,
    `PidFile "${dir}/httpd.pid"`, `ErrorLog "${dir}/httpd-errors.log"`, "LogLevel warn",
    ...moduleNames.map(name => `LoadModule ${name}_module "${modules}/mod_${name}.so"`),
    `DocumentRoot "${dir}"`, `Mutex file:${dir} default`,
    `Define HELMUT_WEBSITE_HTTP_LISTEN ${host}:${httpPort}`,
    `Define HELMUT_WEBSITE_LISTEN ${host}:${httpsPort}`,
    `Define HELMUT_WEBSITE_HOST ${websiteHost}`,
    `Define HELMUT_WEBSITE_APEX ${apexHost}`,
    `Define HELMUT_WEBSITE_CERT "${tls.cert}"`, `Define HELMUT_WEBSITE_KEY "${tls.key}"`,
    `Define HELMUT_WEBSITE_ROOT "${siteRoot}"`,
    `Define HELMUT_WEBSITE_ERROR_LOG "${dir}/site-errors.log"`,
    `Define HELMUT_WEBSITE_ACCESS_LOG "${dir}/site-access.log"`,
    `Include "${siteConf}"`, `Define HELMUT_APP_LISTEN ${host}:${httpsPort}`,
    `Define HELMUT_APP_HOST ${appHost}`, `Define HELMUT_APP_UPSTREAM_PORT ${appPort}`,
    `Define HELMUT_APP_CERT "${tls.cert}"`, `Define HELMUT_APP_KEY "${tls.key}"`, `Include "${appConf}"`
  ].join("\n") + "\n");
  try { execFileSync(binary, ["-t", "-f", conf], { stdio: "pipe", timeout: 10000 }); }
  catch (error) { throw Error("Lokale Apache-Konfiguration abgewiesen:\n" + String(error.stderr)); }
  const proxy = spawn(binary, ["-X", "-f", conf], { stdio: "ignore" });
  return { proxy, log: path.join(dir, "httpd-errors.log"), siteLog: path.join(dir, "site-errors.log") };
}

function anfrage({ protocol, port, hostname = websiteHost, route, method = "GET", headers = {}, tls }) {
  const secure = protocol === "https";
  return new Promise((resolve, reject) => {
    const request = (secure ? https : http).request({
      hostname: host, port, path: route, method, timeout: 8000, agent: false,
      ...(secure ? { ca: tls.ca, servername: hostname,
        checkServerIdentity: (_servername, certificate) => checkServerIdentity(hostname, certificate) } : {}),
      headers: { Host: hostname, ...headers }
    }, (response) => {
      const negotiated = response.socket.getProtocol?.();
      const chunks = [];
      response.on("data", chunk => chunks.push(chunk));
      response.on("error", reject);
      response.on("end", () => {
        const body = Buffer.concat(chunks);
        resolve({ status: response.statusCode, headers: response.headers, body,
          text: body.toString("utf8"), negotiated });
      });
    });
    request.on("timeout", () => request.destroy(new Error("Lokales Zeitlimit")));
    request.on("error", reject);
    request.end();
  });
}

async function warteAufApache(server, port, tls) {
  for (let n = 0; n < 30; n++) {
    if (server.proxy.exitCode !== null) throw Error("Der lokale Apache wurde vorzeitig beendet");
    try { return await anfrage({ protocol: "https", port, route: "/", tls }); }
    catch (error) { if (!["ECONNREFUSED", "ECONNRESET"].includes(error.code)) throw error; }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error("Kein bestätigter lokaler Website-Listener");
}

function externeReferenzen(html) {
  const found = [];
  for (const match of html.matchAll(/(?:src|href)="(https?:\/\/[^"]+)"/g)) found.push(match[1]);
  for (const match of html.matchAll(/url\(\s*['"]?(https?:\/\/[^)'"]+)/g)) found.push(match[1]);
  return found;
}

async function browserProbe(origin, tls) {
  const kontakt = fs.readFileSync(path.join(website, "kontakt.html"), "utf8");
  const mailtoNavigation = "window.location.href = 'mailto:";
  assert.equal(kontakt.split(mailtoNavigation).length, 2, "Der Kontaktentwurf muss vor der Browserausführung abgefangen werden");
  // Externe Protokollhandler liegen außerhalb der üblichen HTTP-Request-Interception.
  const kontaktOhneMailprogramm = kontakt.replace(mailtoNavigation, "window.helmutTestEntwurf = 'mailto:");
  const { chromium } = require("playwright");
  const spki = new X509Certificate(tls.ca).publicKey.export({ type: "spki", format: "der" });
  const pin = createHash("sha256").update(spki).digest("base64");
  const launchArgs = ["--disable-background-networking", "--ignore-certificate-errors-spki-list=" + pin,
    "--host-resolver-rules=MAP www.mithelmut.de 127.0.0.1, MAP * ~NOTFOUND"];
  // System-Chrome kann H.264/MP4 dekodieren; das gebündelte Chromium nicht überall.
  let browser;
  try { browser = await chromium.launch({ channel: "chrome", headless: true, args: launchArgs }); }
  catch (_) { browser = await chromium.launch({ headless: true, args: launchArgs }); }
  const profile = [
    { name: "Desktop", viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 },
    { name: "Mobil", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
  ];
  try {
    for (const device of profile) {
      const context = await browser.newContext({ serviceWorkers: "block", viewport: device.viewport,
        isMobile: device.isMobile, hasTouch: device.hasTouch, deviceScaleFactor: device.deviceScaleFactor });
      const foreign = [];
      const failedResponses = [];
      const localResponses = [];
      await context.route("**/*", route => {
        const url = route.request().url();
        const target = new URL(url);
        if (target.origin === origin) {
          if (target.pathname !== "/kontakt.html") return route.continue();
          return route.fulfill({ contentType: "text/html; charset=utf-8", body: kontaktOhneMailprogramm,
            headers: { "x-helmut-kontakt-test": "entwurf-im-speicher" } });
        }
        foreign.push(url);
        return route.abort();
      });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("response", response => {
        localResponses.push({ url: response.url(), status: response.status() });
        if (response.status() >= 400) failedResponses.push(`${response.status()} ${response.url()}`);
      });
      await page.goto(origin + "/", { waitUntil: "domcontentloaded" });
      await page.locator(".nav-brand").first().waitFor({ state: "visible", timeout: 20000 });
      await page.waitForFunction(() => document.fonts.status === "loaded", null, { timeout: 15000 });
      assert.deepEqual(errors, [], device.name + ": keine Laufzeitfehler der Website");
      assert.deepEqual(foreign, [], device.name + ": Kein externer Abruf der Website");

      // Schriftarten: alle drei lokalen Familien sind geladen und nutzbar.
      const fonts = await page.evaluate(async () => {
        const familien = [["16px Spectral", "Spectral"], ["16px \"Hanken Grotesk\"", "Hanken Grotesk"], ["16px \"IBM Plex Mono\"", "IBM Plex Mono"]];
        for (const [spec] of familien) await document.fonts.load(spec);
        await document.fonts.ready;
        return {
          checks: Object.fromEntries(familien.map(([spec, name]) => [name, document.fonts.check(spec)])),
          loaded: [...document.fonts].filter(f => f.status === "loaded").map(f => f.family.replace(/["']/g, "")),
          errored: [...document.fonts].filter(f => f.status === "error").map(f => f.family)
        };
      });
      assert.ok(fonts.checks.Spectral && fonts.checks["Hanken Grotesk"] && fonts.checks["IBM Plex Mono"],
        device.name + ": alle Schriftarten nutzbar " + JSON.stringify(fonts));
      assert.deepEqual(fonts.errored, [], device.name + ": keine fehlerhafte Schriftart");

      // Navigation und Anmeldelinks je Gerätegröße.
      const nav = await page.evaluate(() => {
        const sichtbar = el => { if (!el) return false; const r = el.getBoundingClientRect(); const c = getComputedStyle(el);
          return r.width > 0 && r.height > 0 && c.display !== "none" && c.visibility !== "hidden"; };
        const links = [...document.querySelectorAll(".nav-links a")].map(a => a.getAttribute("href"));
        const mobile = [...document.querySelectorAll(".mobile-nav-panel a")].map(a => a.getAttribute("href"));
        const login = [...document.querySelectorAll('a[href="https://app.mithelmut.de"]')].map(a => ({
          href: a.getAttribute("href"), target: a.getAttribute("target"), rel: a.getAttribute("rel"), sichtbar: sichtbar(a) }));
        return {
          links, mobile, login,
          navLinksSichtbar: sichtbar(document.querySelector(".nav-links")),
          mobileNavSichtbar: sichtbar(document.querySelector(".mobile-nav")),
          loginLinkSichtbar: sichtbar(document.querySelector(".login-link")),
          ctaSichtbar: sichtbar(document.querySelector(".nav-cta")),
          cta: document.querySelector(".nav-cta")?.getAttribute("href"),
          ziele: links.map(h => !!document.querySelector(h))
        };
      });
      assert.deepEqual(nav.links, ["#vorteile", "#produkt", "#sicherheit"], device.name + ": Desktop-Navigation");
      assert.ok(nav.ziele.every(Boolean), device.name + ": alle Navigationsziele vorhanden");
      assert.ok(nav.mobile.includes("https://app.mithelmut.de"), device.name + ": mobiler Anmeldelink");
      assert.ok(nav.login.length >= 2 && nav.login.every(l => l.href === "https://app.mithelmut.de" && l.target === "_blank" && /noopener/.test(l.rel || "")),
        device.name + ": Anmeldelinks auf die App-Domain");
      assert.equal(nav.cta, "kontakt.html#vorfuehrung", device.name + ": Vorführungs-CTA");
      if (device.isMobile) {
        assert.ok(nav.mobileNavSichtbar && !nav.navLinksSichtbar && !nav.loginLinkSichtbar && !nav.ctaSichtbar,
          "Mobil: mobiles Menü sichtbar, Desktop-Navigation ausgeblendet");
        await page.locator(".mobile-nav summary").click();
        await page.locator(".mobile-nav-panel").waitFor({ state: "visible", timeout: 5000 });
        assert.ok(await page.locator('.mobile-nav-panel a[href="https://app.mithelmut.de"]').isVisible(), "Mobil: Anmeldelink im Menü sichtbar");
        await page.locator('.mobile-nav-panel a[href="#vorteile"]').click();
        await page.waitForFunction(() => location.hash === "#vorteile", null, { timeout: 5000 });
        assert.equal(await page.evaluate(() => document.querySelector(".mobile-nav").open), false, "Mobil: Menü schließt nach Navigation");
      } else {
        assert.ok(nav.navLinksSichtbar && !nav.mobileNavSichtbar && nav.loginLinkSichtbar && nav.ctaSichtbar,
          "Desktop: Desktop-Navigation und Anmeldung sichtbar, mobiles Menü ausgeblendet");
        await page.locator('.nav-links a[href="#produkt"]').click();
        await page.waitForFunction(() => location.hash === "#produkt", null, { timeout: 5000 });
      }

      // Produktvideo: passende Quelle je Gerätegröße, Poster und Attribute.
      const expectedSource = device.isMobile ? "/videos/helmut-mobile.mp4" : "/videos/helmut-desktop.mp4";
      const expectedPoster = device.isMobile ? "helmut-mobile-poster.webp" : "helmut-desktop-poster.webp";
      await page.waitForFunction(poster => document.querySelector(".product-video")?.poster.endsWith(poster),
        expectedPoster, { timeout: 10000 });
      const video = await page.evaluate(async () => {
        const v = document.querySelector(".product-video");
        if (!v) return null;
        const attrs = { controls: v.controls, playsInline: v.playsInline, muted: v.muted, loop: v.loop,
          autoplay: v.autoplay, poster: v.poster, canH264: v.canPlayType('video/mp4; codecs="avc1.42E01E"') !== "",
          sources: [...v.querySelectorAll("source")].map(s => ({ src: s.getAttribute("src"), media: s.getAttribute("media"), type: s.getAttribute("type") })) };
        if (!attrs.canH264) {
          await new Promise(resolve => setTimeout(resolve, 1500));
          return { ...attrs, status: "codec-fehlt", currentSrc: v.currentSrc, videoWidth: v.videoWidth, videoHeight: v.videoHeight };
        }
        v.preload = "auto";
        v.load();
        const status = await new Promise(resolve => {
          const timer = setTimeout(() => resolve("timeout"), 20000);
          if (v.readyState >= 1) { clearTimeout(timer); return resolve("ready"); }
          v.addEventListener("loadedmetadata", () => { clearTimeout(timer); resolve("ready"); }, { once: true });
          v.addEventListener("error", () => { clearTimeout(timer); resolve("error:" + (v.error && v.error.code)); }, { once: true });
        });
        v.pause();
        return { ...attrs, status, currentSrc: v.currentSrc, videoWidth: v.videoWidth, videoHeight: v.videoHeight };
      });
      assert.ok(video, device.name + ": Produktvideo vorhanden");
      assert.ok(video.controls && video.playsInline && video.muted && video.loop, device.name + ": Videoattribute");
      assert.deepEqual(video.sources.map(s => s.src), ["videos/helmut-mobile.mp4", "videos/helmut-desktop.mp4"],
        device.name + ": beide Videoquellen vorhanden");
      assert.equal(video.sources[0].media, "(max-width: 767px)", device.name + ": mobile Medienabfrage");
      assert.ok(video.currentSrc.endsWith(expectedSource), device.name + ": gewählte Videoquelle " + video.currentSrc);
      assert.ok(localResponses.some(r => r.url.endsWith(expectedSource) && [200, 206].includes(r.status)),
        device.name + ": Videodatei lokal ausgeliefert");
      if (video.status === "codec-fehlt") {
        console.log("SKIP Chromium " + device.name + ": H.264-Dekodierung im gebündelten Chromium nicht verfügbar; Quelle und Auslieferung geprüft");
      } else {
        assert.ok(video.status === "ready" && video.videoWidth > 0 && video.videoHeight > 0,
          device.name + ": Videometadaten lesbar (" + video.status + ")");
      }

      // Kontaktseite: Navigation dorthin und Formular ohne Backend.
      const kontaktAntwort = page.waitForResponse(response => new URL(response.url()).pathname === "/kontakt.html");
      if (device.isMobile) {
        await page.locator(".mobile-nav summary").click();
        await page.locator('.mobile-nav-panel a[href="kontakt.html#vorfuehrung"]').click();
      } else {
        await page.locator(".nav-cta").click();
      }
      await page.waitForURL(url => url.pathname.endsWith("/kontakt.html") && url.hash === "#vorfuehrung", { timeout: 10000 });
      assert.equal((await kontaktAntwort).headers()["x-helmut-kontakt-test"], "entwurf-im-speicher",
        device.name + ": Formular nur mit aktivem Mailto-Ersatz absenden");
      await page.locator("#demo-form").waitFor({ state: "visible", timeout: 10000 });
      await page.waitForFunction(() => { const b = document.querySelector('#demo-form button[type="submit"]'); return b && !b.disabled; }, null, { timeout: 10000 });
      const form = await page.evaluate(() => {
        const f = document.getElementById("demo-form");
        return { method: f.getAttribute("method"), action: f.getAttribute("action"),
          felder: [...f.querySelectorAll("input,select,textarea")].map(e => e.name).sort(),
          pflicht: [...f.querySelectorAll("[required]")].map(e => e.name).sort(),
          statusText: (document.getElementById("form-status").textContent || "").trim(),
          statusSichtbar: (() => { const el = document.getElementById("form-status"); if (!el) return false;
            const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; })(),
          datenschutzLink: !!f.querySelector('a[href="datenschutz.html"]'),
          direkt: document.querySelector("a.direct-contact")?.getAttribute("href") || "" };
      });
      assert.equal(form.method, "post", device.name + ": Formularmethode");
      assert.equal(form.action, null, device.name + ": kein Formular-Backend");
      assert.deepEqual(form.felder, ["email", "name", "need", "organisation", "privacy", "role"], device.name + ": Formularfelder");
      assert.deepEqual(form.pflicht, ["email", "name", "privacy", "role"], device.name + ": Pflichtfelder");
      assert.ok(form.statusText === "" && !form.statusSichtbar && form.datenschutzLink, device.name + ": Status leer/verborgen, Datenschutz verlinkt");
      assert.ok(form.direkt.startsWith("mailto:hallo@mithelmut.de?subject="), device.name + ": direkter Mailto-Kontakt");
      const submit = page.locator('#demo-form button[type="submit"]');
      await submit.click();
      assert.equal(await page.locator("#form-status").isVisible(), false, device.name + ": leeres Formular öffnet keinen Entwurf");
      assert.equal(await page.evaluate(() => window.helmutTestEntwurf), undefined, device.name + ": kein Entwurf gespeichert");
      await page.fill("#name", "Test Büro");
      await page.fill("#email", "test@example.invalid");
      await page.fill("#organisation", "Testbüro");
      await page.selectOption("#role", { label: "Büroleitung / Referent/in" });
      await page.fill("#need", "Fristen im Überblick");
      await page.check("#privacy");
      assert.equal(await page.evaluate(() => document.getElementById("demo-form").checkValidity()), true, device.name + ": Formular gültig");
      await submit.click();
      const entwurf = await page.evaluate(() => ({
        target: window.helmutTestEntwurf,
        statusSichtbar: !document.getElementById("form-status").hidden,
        statusText: document.getElementById("form-status").textContent }));
      assert.ok(entwurf.target?.startsWith("mailto:hallo@mithelmut.de?subject="), device.name + ": Mailto-Entwurf erzeugt");
      const params = new URL(entwurf.target).searchParams;
      assert.ok((params.get("subject") || "").includes("Test Büro") && (params.get("subject") || "").includes("Testbüro"),
        device.name + ": Betreff enthält Name und Organisation");
      const body = params.get("body") || "";
      assert.ok(["Test Büro", "test@example.invalid", "Büroleitung / Referent/in", "Fristen im Überblick"].every(text => body.includes(text)),
        device.name + ": Entwurf enthält alle Angaben");
      assert.ok(entwurf.statusSichtbar && entwurf.statusText.includes("hallo@mithelmut.de"), device.name + ": Statushinweis sichtbar");

      assert.deepEqual(errors, [], device.name + ": keine Laufzeitfehler nach Navigation/Formular");
      assert.deepEqual(foreign, [], device.name + ": weiterhin kein externer Abruf");
      assert.deepEqual(failedResponses, [], device.name + ": keine fehlerhaften lokalen Antworten");
      console.log("PASS Chromium " + device.name + ": Navigation, Video, Schriften, Kontaktformular und Anmeldelinks");
      await context.close();
    }
  } finally { await browser.close(); }
}

async function main() {
  assert.ok(typeof process.env.NODE_OPTIONS === "string" && process.env.NODE_OPTIONS.includes("lokaler-netzschutz"),
    "Ausführung nur mit scripts/lokal.js");
  assert.equal(process.env.HELMUT_STORAGE_BACKEND, "local");
  assert.equal(process.env.HELMUT_SOURCE_MODE, "off");

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "helmut-website-"));
  const siteRoot = path.join(dir, "site");
  fs.cpSync(website, siteRoot, { recursive: true });
  fs.writeFileSync(path.join(siteRoot, ".versteckprobe"), "nicht ausliefern\n");
  fs.mkdirSync(path.join(siteRoot, ".git"), { recursive: true });
  fs.writeFileSync(path.join(siteRoot, ".git/config"), "[core]\n\trepositoryformatversion = 0\n");
  fs.mkdirSync(path.join(siteRoot, ".well-known/acme-challenge"), { recursive: true });
  fs.writeFileSync(path.join(siteRoot, ".well-known/acme-challenge/token_1"), "lokaler-nachweis");
  fs.symlinkSync(path.join(siteRoot, "impressum.html"), path.join(siteRoot, "link.html"));

  const originalFetch = globalThis.fetch;
  let app, requests = 0, fetchAttempts = 0;
  try {
    globalThis.fetch = async () => { fetchAttempts++; throw Error("Netzversuch im Website-Test"); };
    const [httpPort, httpsPort, appPort] = await freiePorts();
    const tls = tlsDateien(dir);
    tls.ca = fs.readFileSync(tls.cert);
    app = starteApache(dir, httpPort, httpsPort, appPort, tls, siteRoot);
    await warteAufApache(app, httpsPort, tls);

    const get = async (route, options = {}) => {
      requests++;
      return anfrage({ protocol: "https", port: httpsPort, route, tls, ...options });
    };
    const getHttp = async (route, options = {}) => {
      requests++;
      return anfrage({ protocol: "http", port: httpPort, route, ...options });
    };

    // Statische Seiten, Header, Cookies und MIME-Typen.
    for (const route of ["/", "/datenschutz.html", "/impressum.html", "/kontakt.html"]) {
      const response = await get(route);
      assert.equal(response.status, 200, route);
      assert.match(response.headers["content-type"] || "", /^text\/html;\s*charset=utf-8/i, route);
      assert.equal(response.headers["x-content-type-options"], "nosniff", route);
      assert.equal(response.headers["referrer-policy"], "strict-origin-when-cross-origin", route);
      assert.equal(response.headers["cache-control"], "public, max-age=300", route);
      assert.equal(response.headers["set-cookie"], undefined, route);
      assert.ok(!(response.headers["cache-control"] || "").includes("no-store"), route);
      assert.ok(/^TLSv1\.[23]$/.test(response.negotiated || ""), "TLS >= 1.2: " + response.negotiated);
    }
    console.log("PASS vier öffentliche Seiten über TLS, Header, kein Cookie");

    // Inhalte und lokale Ressourcen: keine externen Skripte, Schriften oder Abrufe.
    const index = (await get("/")).text;
    assert.equal((index.match(/href="https:\/\/app\.mithelmut\.de"/g) || []).length, 2);
    const datenschutz = (await get("/datenschutz.html")).text;
    assert.ok(datenschutz.includes("Hetzner Online GmbH"));
    assert.ok(!/vercel/i.test(datenschutz), "Website-Datenschutz nennt kein Vercel mehr");
    const kontakt = (await get("/kontakt.html")).text;
    assert.ok(kontakt.includes("mailto:hallo@mithelmut.de"));
    assert.ok(!/<form[^>]*\saction=/i.test(kontakt), "Kontaktformular nutzt kein Backend");
    for (const file of ["index.html", "datenschutz.html", "impressum.html", "kontakt.html"]) {
      const html = fs.readFileSync(path.join(siteRoot, file), "utf8");
      assert.ok(html.indexOf("window.__resources") >= 0 && html.indexOf("window.__resources") < html.indexOf('./support.js'), file + ": __resources vor support.js");
      assert.ok(html.includes('"./vendor/react.production.min.js"'), file);
      assert.ok(html.includes('"./vendor/react-dom.production.min.js"'), file);
      assert.ok(html.includes('"./vendor/babel.min.js"'), file);
      const extern = externeReferenzen(html);
      for (const url of extern) {
        assert.ok(url === "https://app.mithelmut.de" || url.startsWith("https://www.mithelmut.de/"), file + ": unerwartete externe Referenz " + url);
      }
      assert.ok(!/<script[^>]+src="https?:\/\//i.test(html), file + ": kein externes Skript");
    }
    console.log("PASS lokale Ressourcen, Login-Links auf app.mithelmut.de, Datenschutz und Kontakt lokal");

    // Vendor-Bibliotheken mit SRI-Größen und MIME-Typ.
    for (const name of ["react.production.min.js", "react-dom.production.min.js", "babel.min.js"]) {
      const response = await get("/vendor/" + name);
      assert.equal(response.status, 200, name);
      assert.match(response.headers["content-type"] || "", /^text\/javascript;/i, name);
      assert.equal(response.body.length, fs.statSync(path.join(siteRoot, "vendor", name)).size, name);
      assert.equal(response.headers["cache-control"], "public, max-age=3600", name);
    }
    console.log("PASS Vendor-Bibliotheken lokal und vollständig");

    // Schriften, Bilder, Videos, Range-Requests.
    const font = await get("/fonts/Spectral-Regular.ttf");
    assert.equal(font.status, 200);
    assert.equal(font.headers["content-type"], "font/ttf");
    assert.equal(font.headers["cache-control"], "public, max-age=604800");
    const fontSize = fs.statSync(path.join(siteRoot, "fonts/Spectral-Regular.ttf")).size;
    const fontRange = await get("/fonts/Spectral-Regular.ttf", { headers: { Range: "bytes=0-99" } });
    assert.equal(fontRange.status, 206);
    assert.equal(fontRange.body.length, 100);
    assert.equal(fontRange.headers["content-range"], `bytes 0-99/${fontSize}`);
    const video = await get("/videos/helmut-desktop.mp4", { headers: { Range: "bytes=0-1023" } });
    assert.equal(video.status, 206);
    assert.equal(video.body.length, 1024);
    assert.equal(video.headers["content-type"], "video/mp4");
    assert.equal(video.headers["cache-control"], "public, max-age=604800");
    for (const [route, type] of [["/favicon.svg", "image/svg+xml"], ["/og-image.png", "image/png"],
      ["/og-image.jpg", "image/jpeg"], ["/videos/helmut-desktop-poster.webp", "image/webp"]]) {
      const response = await get(route);
      assert.equal(response.status, 200, route);
      assert.equal(response.headers["content-type"], type, route);
    }
    console.log("PASS Schriften, Bilder, Videos und Range-Requests");

    // Kanonische Domain und getrennte HTTP/HTTPS-Weiterleitung.
    const apex = await get("/datenschutz.html?a=1", { hostname: apexHost });
    assert.equal(apex.status, 301);
    assert.equal(apex.headers.location, "https://www.mithelmut.de/datenschutz.html?a=1");
    const httpWww = await getHttp("/impressum.html?x=1", { hostname: websiteHost });
    assert.equal(httpWww.status, 301);
    assert.equal(httpWww.headers.location, "https://www.mithelmut.de/impressum.html?x=1");
    const httpApex = await getHttp("/", { hostname: apexHost });
    assert.equal(httpApex.status, 301);
    assert.equal(httpApex.headers.location, "https://www.mithelmut.de/");
    const acme = await getHttp("/.well-known/acme-challenge/token_1", { hostname: apexHost });
    assert.equal(acme.status, 200);
    assert.equal(acme.text, "lokaler-nachweis");
    assert.equal((await getHttp("/.well-known/acme-challenge/token_1", { hostname: appHost })).text, "lokaler-nachweis");
    assert.equal((await getHttp("/", { hostname: appHost })).headers.location, "https://app.mithelmut.de/");
    assert.equal((await get("/", { headers: { Host: "wwwXmithelmutYde" } })).status, 301);
    const appVhost = await get("/", { hostname: appHost });
    assert.equal(appVhost.status, 503);
    assert.equal(appVhost.headers["cache-control"], "no-store");
    console.log("PASS HTTP->HTTPS und Apex->www mit Pfaderhalt");

    // Keine Verzeichnislistings, keine versteckten Dateien, keine App-Routen, kein Proxy.
    const dirList = await get("/fonts/");
    assert.ok([403, 404].includes(dirList.status), "Verzeichnislisting: " + dirList.status);
    assert.ok(!dirList.text.includes("Index of"), "Keine Verzeichnisliste");
    assert.equal((await get("/.versteckprobe")).status, 403);
    assert.equal((await get("/.git/config")).status, 403);
    assert.equal((await get("/link.html")).status, 403);
    assert.equal((await get("/gibt-es-nicht.html")).status, 404);
    assert.equal((await get("/api/health")).status, 404);
    assert.equal((await get("/api/app/start")).status, 404);
    assert.equal((await get("/", { method: "POST", headers: { "Content-Length": "0" } })).status, 405);
    console.log("PASS Verzeichnis-, Datei- und Methodenschutz, keine App-/Proxy-Route");

    if (process.argv.includes("--browser")) {
      await browserProbe(`https://${websiteHost}:${httpsPort}`, tls, siteRoot);
    } else {
      console.log("SKIP Chromium-Website-Prüfung nicht angefordert (--browser); statische Prüfung bestanden");
    }
    assert.equal(fetchAttempts, 0);
    console.log(`PASS ${requests} lokale Anfragen, 0 ausgehende Fetch-Versuche`);
  } catch (error) {
    for (const file of [app?.log, app?.siteLog]) {
      if (file && fs.existsSync(file)) console.error(fs.readFileSync(file, "utf8").slice(-1800));
    }
    throw error;
  } finally {
    globalThis.fetch = originalFetch;
    if (app?.proxy && app.proxy.exitCode === null) {
      app.proxy.kill("SIGTERM");
      await once(app.proxy, "exit");
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
