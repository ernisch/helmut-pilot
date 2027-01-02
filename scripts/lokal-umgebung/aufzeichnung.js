"use strict";

// Einmal aufgezeichnete echte Antworten der öffentlichen Adressen unserer erlaubten Wege, für `lauf live-woche --echt`.
// Der abgeschottete Lauf ruft nichts ab. Er nennt nur die Adressen, die ihm fehlen. Der Befehl `aufzeichnen` holt sie danach außerhalb des Laufs,
// jede Adresse genau einmal, mit den Kopfzeilen von Helmut, nach robots.txt und mit Abstand. Die Antworten bleiben auf dem Mac und gehören nie ins Repo.
// Der Bundestag-DIP braucht einen Schlüssel. Er bleibt simuliert.

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const GDELT = "https://data.gdeltproject.org", SIMULIERT = ["https://search.dip.bundestag.de", "https://dserver.bundestag.de"];
// Die GDELT-Abrufe im Betrieb tragen die Vorgabe „node“. Beim Aufzeichnen nennt sich Helmut auch dort.
const EIGENER_AGENT = "HelmutBot/1.0 political-briefing";
const AGENT = /^HelmutBot\/1\.0 (?:political-briefing|\(\+https:\/\/www\.mithelmut\.de\/impressum\.html\))$/;
const ABSTAND_MS = 2000, GRENZE = 200, GRENZE_JE_HOST = 60, MAX_BYTES = 80 * 1024 * 1024, TAG = 86400000;

// Alle Arbeitskopien teilen sich den Ordner neben dem Hauptrepo.
function ordner() {
  if (process.env.HELMUT_LOKAL_AUFZEICHNUNG) return process.env.HELMUT_LOKAL_AUFZEICHNUNG;
  const r = require("node:child_process").spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: __dirname, encoding: "utf8" });
  return path.join(r.status === 0 ? path.dirname(r.stdout.trim()) : path.resolve(__dirname, "../.."), ".helmut-lokal/aufzeichnung");
}
const ORDNER = ordner(), INDEX = path.join(ORDNER, "index.json");
const lies = datei => { try { return JSON.parse(fs.readFileSync(datei, "utf8")); } catch (error) { if (error.code === "ENOENT") return null; throw error; } };
const liesIndex = () => lies(INDEX) || { version: 1, aufgezeichnetAm: null, antworten: {} };
const tag = ms => new Date(ms).toISOString().slice(0, 10);

// Die Woche beginnt am Tag nach der Aufzeichnung. So liegt keine echte Meldung in der Zukunft.
const ersterTag = (index = liesIndex(), jetzt = Date.now()) => tag(Date.parse(index.aufgezeichnetAm || tag(jetzt)) + TAG);

// GDELT hat für 72 Stunden über tausend Dateien. Aufgezeichnet wird eine Stunde vom Vormittag, sie steht für jede Stunde.
function gdeltStichprobe(url, erster) {
  const m = /^\/gdeltv3\/gal\/\d{10}(\d{2})00\.gal\.json\.gz$/.exec(url.pathname);
  return m && `${GDELT}/gdeltv3/gal/${tag(Date.parse(erster) - 2 * TAG).replaceAll("-", "")}09${m[1]}00.gal.json.gz`;
}

// Antworten für den Lauf. Was fehlt, wird notiert und als 404 beantwortet. Der Lauf ist dann rot, bis nichts mehr fehlt.
function spielplan(uhr, tage, basis) {
  const index = liesIndex(), fehlend = new Map(), genaehert = new Set(), gesperrt = new Map(), erster = tage[0];
  const ohneAbfrage = new Map(Object.keys(index.antworten).filter(href => href.includes("?")).map(href => [href.split("?")[0], href]));
  function vorab(url, kopf = {}) {
    if (SIMULIERT.includes(url.origin)) return null;
    const ziel = url.origin === GDELT ? gdeltStichprobe(url, erster) : url.href;
    if (!ziel) return { status: 404, body: "" };
    let a = index.antworten[ziel];
    // Abfragen mit Datum (EUR-Lex, RKI) ändern sich täglich. Dann gilt die aufgezeichnete Antwort derselben Adresse.
    if (!a && url.search && ohneAbfrage.has(ziel.split("?")[0])) { a = index.antworten[ohneAbfrage.get(ziel.split("?")[0])]; genaehert.add(ziel.split("?")[0]); }
    // Was die robots.txt verbietet, bekommt auch der Lauf nicht.
    if (!a && index.ausgelassen?.[ziel]) { gesperrt.set(ziel, index.ausgelassen[ziel]); return { status: 403, body: "" }; }
    const gleicheAdresse = url.search && [...fehlend.keys()].some(href => href.split("?")[0] === ziel.split("?")[0]);
    if (!a && gleicheAdresse) return { status: 404, body: "" };
    if (!a) { fehlend.set(ziel, { url: ziel, kopf: Object.fromEntries(["user-agent", "accept", "accept-language"].filter(k => kopf[k]).map(k => [k, kopf[k]])) }); return { status: 404, body: "" }; }
    return { status: a.status, headers: a.headers, type: a.headers["content-type"], body: a.datei ? fs.readFileSync(path.join(ORDNER, a.datei)) : "" };
  }
  return { ...basis, erster, vorab, stoere: () => null, modellFehler: () => null, aufzeichnung: { fehlend, genaehert, gesperrt, index } };
}

// ── Aufzeichnen ────────────────────────────────────────────────────────────
// Die längste passende Regel gewinnt, bei Gleichstand „Allow“ (RFC 9309). Eine eigene Gruppe für HelmutBot geht vor.
function robotsRegeln(text) {
  const gruppen = [];
  let gruppe = null, kopf = false;
  for (const roh of String(text).split(/\r?\n/)) {
    const m = /^\s*([A-Za-z-]+)\s*:\s*(.*?)\s*$/.exec(roh.replace(/#.*/, ""));
    if (!m) continue;
    const name = m[1].toLowerCase(), wert = m[2];
    if (name === "user-agent") { if (!kopf) gruppen.push(gruppe = { agenten: [], regeln: [], abstandMs: 0 }); gruppe.agenten.push(wert.toLowerCase()); kopf = true; continue; }
    if (!gruppe) continue;
    if (name === "allow" || name === "disallow") { kopf = false; if (wert) gruppe.regeln.push({ erlaubt: name === "allow", wert }); }
    else if (name === "crawl-delay") { kopf = false; gruppe.abstandMs = Math.max(gruppe.abstandMs, (Number(wert) || 0) * 1000); }
  }
  const eigene = gruppen.filter(g => g.agenten.some(a => a !== "*" && "helmutbot".includes(a))), gilt = eigene.length ? eigene : gruppen.filter(g => g.agenten.includes("*"));
  const muster = wert => new RegExp("^" + wert.replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\$$/, "§").replaceAll("$", "\\$").replace("§", "$"));
  const regeln = gilt.flatMap(g => g.regeln).map(r => ({ ...r, muster: muster(r.wert) })).sort((a, b) => b.wert.length - a.wert.length || b.erlaubt - a.erlaubt);
  return { abstandMs: Math.max(0, ...gilt.map(g => g.abstandMs)), erlaubt: url => { const u = new URL(url), ziel = u.pathname + u.search; return regeln.find(r => r.muster.test(ziel))?.erlaubt ?? true; } };
}

// Nur https, nur Adressen, die Helmut nach seiner Rechteliste abrufen darf. Schlüssel in der Adresse sind nie erlaubt.
function zulaessig(eintrag) {
  const url = new URL(eintrag.url), { recht } = require("../../lib/helmut/quellenrechte"), T = require("../../lib/helmut/quellen-bundestag-termine");
  if (url.protocol !== "https:" || url.port || url.username || url.password) return "keine einfache https-Adresse";
  if (SIMULIERT.includes(url.origin)) return "bleibt simuliert";
  if (/(?:api_?key|token|secret|password)=/i.test(url.search)) return "Schlüssel in der Adresse";
  if (!AGENT.test(eintrag.kopf?.["user-agent"] || "")) return "Kennung ist nicht die von Helmut";
  if (!T.QUELLEN.some(q => T.faktenadresse(q.id, url.href)) && recht(url.href).nutzung === "nein") return "Anbieter gesperrt";
  return null;
}

function hole(url, kopf) {
  return new Promise((resolve, reject) => {
    const req = require("node:https").get(url, { headers: kopf, timeout: 30000 }, res => {
      const teile = []; let bytes = 0;
      res.on("data", t => { bytes += t.length; if (bytes > MAX_BYTES) req.destroy(new Error("Antwort zu groß")); else teile.push(t); });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(teile) }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("Zeitüberschreitung")));
    req.on("error", reject);
  });
}

// `abruf`, `warte` und `jetzt` sind für die Prüfung austauschbar. Eine bekannte Adresse wird nie ein zweites Mal geholt.
async function zeichneAuf(liste, { abruf = hole, warte = ms => new Promise(r => setTimeout(r, ms)), jetzt = Date.now, log = () => {}, ordner: ziel = ORDNER } = {}) {
  assert(process.env.HELMUT_LOKALER_SCHUTZ !== "aktiv", "Aufzeichnen läuft nie in einem Test");
  const datei = path.join(ziel, "index.json"), index = lies(datei) || { version: 1, aufgezeichnetAm: null, antworten: {} };
  fs.mkdirSync(ziel, { recursive: true, mode: 0o700 });
  const { abrufabstand } = require("../../lib/helmut/quellenrechte"), robots = new Map(), zuletzt = new Map(), ausgelassen = [];
  const sichere = () => { fs.writeFileSync(datei + ".tmp", JSON.stringify(index, null, 1), { mode: 0o600 }); fs.renameSync(datei + ".tmp", datei); };
  async function lade(url, kopf, abstandMs) {
    if (index.antworten[url]) return index.antworten[url];
    const host = new URL(url).hostname, frei = (zuletzt.get(host) ?? -Infinity) + Math.max(ABSTAND_MS, abstandMs, abrufabstand(url)?.ms || 0);
    if (frei > jetzt()) await warte(frei - jetzt());
    let r;
    // Auch ein Fehlschlag ist die eine Anfrage an diese Adresse. Er steht als Status 0 im Verzeichnis.
    try { r = await abruf(url, kopf); } catch (error) { r = { status: 0, headers: {}, body: Buffer.alloc(0), fehler: error.code || error.message }; }
    zuletzt.set(host, jetzt());
    const headers = Object.fromEntries(["content-type", "location", "tdm-reservation", "x-robots-tag", "last-modified", "retry-after"].filter(k => r.headers[k] !== undefined).map(k => [k, r.headers[k]]));
    const name = r.body.length ? crypto.createHash("sha256").update(r.body).digest("hex") : null;
    if (name) fs.writeFileSync(path.join(ziel, name), r.body, { mode: 0o600 });
    index.aufgezeichnetAm ||= tag(jetzt());
    index.antworten[url] = { status: r.status, headers, datei: name, bytes: r.body.length, am: new Date(jetzt()).toISOString(), ...(r.fehler ? { fehler: r.fehler } : {}) };
    sichere();
    log(`${r.status} ${r.body.length} Bytes ${url.slice(0, 120)}`);
    return index.antworten[url];
  }
  const jeHost = new Map();
  for (const roh of liste.slice(0, GRENZE)) {
    const eintrag = new URL(roh.url).origin === GDELT ? { ...roh, kopf: { ...roh.kopf, "user-agent": EIGENER_AGENT } } : roh;
    const { origin, hostname } = new URL(eintrag.url), auslassen = grund => { ausgelassen.push({ url: eintrag.url, grund }); (index.ausgelassen ||= {})[eintrag.url] = grund; sichere(); log(`ausgelassen (${grund}) ${eintrag.url.slice(0, 120)}`); };
    if (index.antworten[eintrag.url]) continue;
    const nein = zulaessig(eintrag);
    if (nein) { auslassen(nein); continue; }
    if ((jeHost.get(hostname) || 0) >= GRENZE_JE_HOST) { ausgelassen.push({ url: eintrag.url, grund: "Grenze je Anbieter in diesem Durchgang" }); continue; }
    if (!robots.has(origin)) {
      let adresse = `${origin}/robots.txt`, a;
      for (let i = 0; i < 4; i++) {
        a = await lade(adresse, { ...eintrag.kopf, accept: "text/plain,*/*;q=0.8" }, 0);
        if (a.status < 300 || a.status > 399 || !a.headers.location) break;
        adresse = new URL(a.headers.location, adresse).href;
        if (!adresse.startsWith("https://")) break;
      }
      // Ohne robots.txt (4xx) gibt es keine Regel. Ist sie nicht lesbar, bleibt der Anbieter aus.
      robots.set(origin, a.status >= 200 && a.status < 300 ? robotsRegeln(a.datei ? fs.readFileSync(path.join(ziel, a.datei), "utf8") : "") : a.status >= 400 && a.status < 500 ? robotsRegeln("") : null);
    }
    const regeln = robots.get(origin);
    if (!regeln) { auslassen("robots.txt nicht lesbar"); continue; }
    if (!regeln.erlaubt(eintrag.url)) { auslassen("robots.txt"); continue; }
    jeHost.set(hostname, (jeHost.get(hostname) || 0) + 1);
    await lade(eintrag.url, eintrag.kopf, regeln.abstandMs);
  }
  return { gesamt: Object.keys(index.antworten).length, ausgelassen, rest: Math.max(0, liste.length - GRENZE) };
}

module.exports = { ORDNER, liesIndex, ersterTag, gdeltStichprobe, spielplan, robotsRegeln, zulaessig, zeichneAuf };
