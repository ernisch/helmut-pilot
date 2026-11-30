"use strict";

// Quellen-Textmatrix: prueft fuer JEDE Direktquelle des Katalogs, ob ihr Feed
// echten Text mitliefert. Reines Betreiberwerkzeug (kein CI-Test, keine DB,
// keine Zugangsdaten, kein Schreibzugriff). Netz: nur die oeffentlichen Feeds.
//
// Aufruf:
//   node scripts/quellen-text-matrix.js [--mit-google] [--out <datei>] [--json]
//
// Klassifikation je Quelle (Median der Textlaenge im Feed):
//   Volltext  >= 800 Zeichen      Teaser 120..799      Nur Titel < 120
// Google-News-Wege werden standardmaessig NICHT abgerufen: sie liefern
// bauartbedingt nur Titel. --mit-google nimmt sie zur Kontrolle mit auf.

const https = require("node:https");
const http = require("node:http");
const zlib = require("node:zlib");
const fs = require("node:fs");
const { v1Sources } = require("../lib/helmut/sources");

const UA = "HelmutBot/1.0 quellen-textmatrix";
const TIMEOUT_MS = 20000;
const CONCURRENCY = 6;
const args = process.argv.slice(2);
const MIT_GOOGLE = args.includes("--mit-google");
const AS_JSON = args.includes("--json");
const OUT = (() => { const i = args.indexOf("--out"); return i >= 0 ? args[i + 1] : null; })();

function feedUrl(source) {
  const kandidaten = [source.rssUrl, ...(Array.isArray(source.rssUrls) ? source.rssUrls : [])].filter(Boolean);
  if (kandidaten.length) return kandidaten[0];
  // Vorbereitete Katalogeintraege tragen ihre Feedadresse in `url`.
  return /rss|feed|\.xml/i.test(String(source.url || "")) ? source.url : "";
}

function istGoogle(url) { return String(url || "").includes("news.google.com"); }

function hole(url, tiefe = 0) {
  return new Promise((resolve) => {
    if (tiefe > 3) { resolve({ status: 0, body: "", grund: "zu-viele-weiterleitungen" }); return; }
    let ziel;
    try { ziel = new URL(url); } catch { resolve({ status: 0, body: "", grund: "url-ungueltig" }); return; }
    if (ziel.protocol !== "https:" && ziel.protocol !== "http:") { resolve({ status: 0, body: "", grund: "protokoll" }); return; }
    const client = ziel.protocol === "https:" ? https : http;
    const req = client.get(ziel, { headers: { "user-agent": UA, accept: "application/rss+xml,application/xml,text/xml,*/*" }, timeout: TIMEOUT_MS }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        resolve(hole(new URL(res.headers.location, ziel).toString(), tiefe + 1));
        return;
      }
      const teile = [];
      let groesse = 0;
      const strom = res.headers["content-encoding"] === "gzip" ? res.pipe(zlib.createGunzip()) : res;
      strom.on("data", (c) => { groesse += c.length; if (groesse <= 4 * 1024 * 1024) teile.push(c); else res.destroy(); });
      strom.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(teile).toString("utf8"),
        typ: res.headers["content-type"] || "" }));
      strom.on("error", () => resolve({ status: res.statusCode, body: "", grund: "lesefehler" }));
    });
    req.on("timeout", () => { req.destroy(); resolve({ status: 0, body: "", grund: "zeitlimit" }); });
    req.on("error", (e) => resolve({ status: 0, body: "", grund: e.code || "netzfehler" }));
  });
}

function textLaengen(body) {
  const items = body.match(/<(?:item|entry)[\s>][\s\S]*?<\/(?:item|entry)>/gi) || [];
  const tag = (block, name) => (block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i")) || [])[1] || "";
  const saeubere = (wert) => wert
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(?:nbsp|#160);/gi, " ").replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ").trim().length;
  const laengen = [];
  for (const block of items) {
    const titel = saeubere(tag(block, "title"));
    const werte = ["description", "summary", "content:encoded", "content"].map((n) => saeubere(tag(block, n)));
    const best = Math.max(0, ...werte);
    // Text, der nur den Titel wiederholt, ist kein Text.
    laengen.push(best > titel + 40 ? best : 0);
  }
  return laengen;
}

function median(werte) {
  if (!werte.length) return 0;
  const s = [...werte].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

async function pruefe(source) {
  const url = feedUrl(source);
  if (!url) return { ...basis(source), klasse: "Fehler", grund: "keine-feed-url" };
  const antwort = await hole(url);
  if (!antwort.body || !/<(rss|feed|item|entry)[\s>]/i.test(antwort.body))
    return { ...basis(source), klasse: "Fehler", grund: antwort.grund || `http-${antwort.status}` };
  const laengen = textLaengen(antwort.body);
  const med = median(laengen);
  return {
    ...basis(source), items: laengen.length, median: med, max: Math.max(0, ...laengen),
    mitText: laengen.filter((n) => n >= 120).length,
    klasse: med >= 800 ? "Volltext" : med >= 120 ? "Teaser" : "Nur Titel"
  };
}

function basis(source) {
  return { id: source.id, name: source.name, typ: source.type || "", aktiv: source.active !== false,
    vorbereitet: source.preparedOnly === true, url: feedUrl(source) };
}

async function alle(quellen) {
  const ergebnis = [];
  let index = 0;
  const arbeiter = Array.from({ length: CONCURRENCY }, async () => {
    while (index < quellen.length) {
      const i = index++;
      ergebnis[i] = await pruefe(quellen[i]);
    }
  });
  await Promise.all(arbeiter);
  return ergebnis;
}

function tabelle(zeilen) {
  const kopf = "| Quelle | Typ | Betrieb | Items | Median | Max | mit Text | Klasse |\n|---|---|---|---|---|---|---|---|";
  const inhalt = zeilen.map((z) => `| ${z.id} | ${z.typ} | ${z.aktiv ? "aktiv" : z.vorbereitet ? "vorbereitet" : "inaktiv"} `
    + `| ${z.items ?? "-"} | ${z.median ?? "-"} | ${z.max ?? "-"} | ${z.mitText ?? "-"} | `
    + `${z.klasse === "Volltext" ? "Volltext" : z.klasse === "Teaser" ? "Teaser" : z.klasse === "Nur Titel" ? "nur Titel" : z.grund || "Fehler"} |`).join("\n");
  return `${kopf}\n${inhalt}`;
}

(async () => {
  const quellen = v1Sources.filter((s) => MIT_GOOGLE || !istGoogle(feedUrl(s)));
  const zeilen = await alle(quellen);
  const rang = { Volltext: 0, Teaser: 1, "Nur Titel": 2, Fehler: 3 };
  zeilen.sort((a, b) => (rang[a.klasse] - rang[b.klasse])
    || (a.aktiv === b.aktiv ? 0 : a.aktiv ? -1 : 1) || String(a.id).localeCompare(String(b.id)));
  const zaehler = zeilen.reduce((m, z) => ({ ...m, [z.klasse]: (m[z.klasse] || 0) + 1 }), {});
  if (AS_JSON) { console.log(JSON.stringify({ geprueft: zeilen.length, zaehler, zeilen }, null, 2)); return; }
  const kopf = [`# Quellen-Textmatrix (${new Date().toISOString().slice(0, 10)})`, "",
    `Geprueft: ${zeilen.length} Direktfeeds. Volltext: ${zaehler.Volltext || 0}, Teaser: ${zaehler.Teaser || 0}, `
    + `nur Titel: ${zaehler["Nur Titel"] || 0}, Fehler: ${zaehler.Fehler || 0}.`,
    "Google-News-Wege sind ausgelassen (liefern bauartbedingt nur Titel).", ""].join("\n");
  const bericht = `${kopf}${tabelle(zeilen)}\n`;
  if (OUT) fs.writeFileSync(OUT, bericht);
  console.log(bericht);
})().catch((e) => { console.error(e.stack); process.exitCode = 1; });
