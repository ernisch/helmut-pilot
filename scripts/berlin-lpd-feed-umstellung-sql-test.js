"use strict";
// Paket B: Production-Umstellungs-SQL (nicht ausgefuehrt) — Form, Begrenzung, Rollback, Wirkung auf toCrawlerSource.
const fs = require("fs");
const path = require("path");
const SM = require("../lib/helmut/quellenarchitektur/source-mode");
const dir = path.join(__dirname, "..", "supabase", "seeds");
const up = fs.readFileSync(path.join(dir, "20261208_berlin_lpd_feed_umstellung.sql"), "utf8");
const rb = fs.readFileSync(path.join(dir, "20261208_berlin_lpd_feed_umstellung_rollback.sql"), "utf8");
let fail = 0;
const check = (n, c) => { console.log(`${c ? "PASS" : "FAIL"}  ${n}`); if (!c) fail += 1; };
const code = (t) => t.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
const FEED = "https://www.berlin.de/presse/pressemitteilungen/index/feed?page=1";

for (const [name, t] of [["Umstellung", up], ["Rollback", rb]]) {
  const c = code(t);
  check(`${name}: transaktional (begin/commit)`, /\bbegin;/.test(c) && /\bcommit;/.test(c));
  check(`${name}: genau eine Zeile (rp-be-landesregierung), kein anderer Weg`, [...new Set(c.match(/rp-[a-z0-9_-]+/gi))].join() === "rp-be-landesregierung");
  check(`${name}: kein delete/drop/truncate/insert`, !/\b(delete|drop|truncate|insert)\b/i.test(c));
  check(`${name}: Statusfelder werden nicht veraendert`, !/set[^;]*\b(status|activation_mode)\s*=/i.test(c));
}
check("Umstellung: Vorbedingung prueft html + Portaladresse und healthy/auto", /ist\.method <> 'html'/.test(up) && /status <> 'healthy'/.test(up));
check("Umstellung: kein Google, kein Key", !/google|api[_-]?key|secret/i.test(code(up)));

const pfad = { id: "rp-be-landesregierung", legacy_source_id: "be-landesregierung", publisher_id: "publisher-berlin.de", method: "html", url: "https://www.berlin.de/presse/", status: "healthy", activation_mode: "auto", max_items: 16 };
check("Vorzustand -> Senatskette", SM.toCrawlerSource(pfad).crawlMethod === "berlin_senatsquellen_kette");
const nach = SM.toCrawlerSource({ ...pfad, method: "rss", url: FEED, parser: "berlin-lpd-feed-v1" });
check("Nachzustand -> LPD-Feed (government, maxItems 16)", nach.crawlMethod === "berlin_lpd_feed" && nach.type === "government" && nach.maxItems === 16);
check("Falsche Adresse bleibt ungebunden", SM.toCrawlerSource({ ...pfad, method: "rss", url: FEED.replace("page=1", "page=1&institutions[]=x") }).crawlMethod !== "berlin_lpd_feed");
console.log(fail ? `${fail} FEHLER` : "ALLE GRUEN");
process.exit(fail ? 1 : 0);
