"use strict";

// Technische Protokolle (console.*) tragen keine Kundenkennung, keinen Inhalt und keinen rohen Fehlertext.
// Teil 1 prueft den Quelltext aller produktiven Ausgaben, Teil 2 das Verhalten der Hilfsfunktionen
// und der wichtigsten Stellen mit Kennung, E-Mail und Text in der Fehlermeldung.
//   node scripts/lokal.js -- node scripts/protokoll-ohne-kundenbezug-test.js
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed += 1; console.log(`PASS  ${name}`); }
  else { failed += 1; console.log(`FAIL  ${name}${detail ? "  — " + detail : ""}`); }
}

// ── Teil 1: Quelltext ─────────────────────────────────────────────────────────
// Bewusste Ausnahmen: Textstelle der Ausgabe und Begruendung. Jede muss noch vorkommen.
const AUSNAHMEN = [
  ["server.js", '"[blocker2-nurlese]"', "fehlerDiagnose baut feste Felder ohne Text"],
  ["server.js", 'console[ladeStoerung ? "error" : "warn"]', "waehlt nur error oder warn, Grund ist einer der festen aus tenant-context"],
  ["server.js", "[debug/system-errors]", "Anzahl je fester Bereichskennung"],
  ["worker.js", 'ereignis: "nicht-bereit"', "Gruende gegen feste Zeichenform geprueft"],
  ["worker.js", 'ereignis: "start-fehler"', "Grund gegen feste Zeichenform geprueft"],
  ["worker.js", '"eingeschraenkt" : "bereit"', "feste Kennung der Startpruefung"],
  ["scripts/hetzner-app-direkt.js", "JSON.stringify(result)", "ausgabeAntwort liefert nur Status und Ja/Nein"],
  ["scripts/hetzner-app-direkt.js", "console.error(error.message)", "Startpruefung vor jeder Kundenanfrage, eigene feste Texte"],
  ["scripts/health-watch-check.js", "const { warn, error } = console", "merkt sich die Ausgaben, um sie danach wiederherzustellen"],
  ["scripts/health-watch-check.js", "Object.assign(console, { warn, error })", "stellt die gemerkten Ausgaben wieder her"],
  ["scripts/health-watch-check.js", "console.warn", "schaltet Rohausgaben der Datenbankleser ab"],
  ["scripts/health-watch-check.js", "befunde.join", "feste Befundcodes"],
  ["scripts/health-watch-check.js", "zustellung.neu.join", "feste Befundcodes"],
  ["scripts/health-watch-check.js", "zustellung.grund", "feste Zustellcodes"],
  ["infra/hetzner/health-watch-supabase.js", 'monitor: "supabase"', "Messwerte und feste Befundcodes"],
  ["infra/hetzner/health-watch-supabase.js", "result.befunde.join", "feste Befundcodes"],
  ["lib/helmut/crawler.js", "`[${name}]", "Name der oeffentlichen Quelle"],
  ["lib/helmut/dip.js", "`[dip-${name}] unvollst", "feste dip-Codes"],
  ["lib/helmut/dip.js", "nicht zuordenbar", "amtliche Ausschussbezeichnung oder Drucksachennummer"],
  ["lib/helmut/lambda-relay.js", "helmutUrsache", "feste Ursachencodes"],
  ["lib/helmut/quellen-wiederaufnahme.js", "vorschau(input)", "Ausgabe eines Betreiberbefehls, kein Dienstprotokoll"],
  ["lib/helmut/quellen-wiederaufnahme.js", "nativeAntwort", "Ausgabe eines Betreiberbefehls, kein Dienstprotokoll"],
  ["lib/helmut/quellen-eurlex-auszug.js", "[eurlex-original]", "feste Diagnosefelder"],
  ["lib/helmut/quellen-wiederaufnahme.js", "wiederaufnahme-unbekannter-ausgang", "nur feste wiederaufnahme-Codes"],
  ["lib/helmut/release-wartung.js", "release-wartung-wirkung-unklar", "feste Gruende aus wirkungUnklar"],
  ["lib/helmut/retention-lauf.js", '"speicher-retention-fehler"', "Klasse gegen feste Zeichenform geprueft"],
  ["lib/helmut/scheduler.js", "datenstandVermerk", "Zaehler und Laufkennung"],
  ["lib/helmut/storage.js", "[llmUsage] TELEMETRIEFEHLER", "zufaellige Belegkennung"],
  ["lib/helmut/understanding.js", "[understanding-gate:shadow] ${JSON", "Anzahl je Entscheidung"]
];

function dateien() {
  const gefunden = ["server.js", "worker.js", "scripts/hetzner-app-direkt.js", "scripts/health-watch-check.js"];
  const sammle = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      if (e.isDirectory()) sammle(`${dir}/${e.name}`);
      else if (e.name.endsWith(".js")) gefunden.push(`${dir}/${e.name}`);
    }
  };
  ["api", "lambda", "lib", "infra"].forEach(sammle);
  return gefunden;
}

// Liest ab der oeffnenden Klammer bis zur passenden schliessenden. `code` enthaelt nur
// Ausdruecke: Zeichenketten und Kommentare fehlen, aus Vorlagen bleiben die `${...}`.
function leseAufruf(text, start) {
  const stapel = [];
  let code = "", i = start;
  for (; i < text.length; i += 1) {
    const c = text[i], oben = stapel[stapel.length - 1];
    if (oben === '"' || oben === "'") {
      if (c === "\\") i += 1; else if (c === oben) { stapel.pop(); code += '"'; }
    } else if (oben === "`") {
      if (c === "\\") i += 1;
      else if (c === "`") { stapel.pop(); code += '"'; }
      else if (c === "$" && text[i + 1] === "{") { stapel.push("${"); code += " + ("; i += 1; }
    } else if (c === "/" && text[i + 1] === "/") {
      while (text[i + 1] !== "\n") i += 1;
    } else if (c === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i) + 1;
    } else if (c === "/" && /[(,=:?&|!]\s*$/.test(code)) { // regulaerer Ausdruck
      for (i += 1; text[i] !== "/"; i += 1) if (text[i] === "\\") i += 1;
      code += '"';
    } else if (c === '"' || c === "'" || c === "`") stapel.push(c), code += '"';
    else if (c === "(" || c === "{") { stapel.push(c); code += c; }
    else if (c === ")" || c === "}") {
      code += stapel.pop() === "${" ? ") + " : c;
      if (!stapel.length) return { code, ende: i + 1 };
    } else code += c;
  }
  throw new Error(`Aufruf ohne Ende ab Zeichen ${start}`);
}

const SICHER = /(?<!\w)(?<![\w)\]]\.)(?:protokoll[A-Z]\w*|classifyPipelineError|fehlerKlasse|fehlerklasse)\(/;
function ohneSichereAufrufe(code) {
  for (let m; (m = SICHER.exec(code));) {
    const auf = m.index + m[0].length - 1;
    code = `${code.slice(0, m.index)}0${code.slice(leseAufruf(code, auf).ende)}`;
  }
  return code;
}

const VERBOTEN = [
  [/(?<![\w.])(?:error|err|e|ex|fehler|meldung|markError|singleError)\b(?!:|\??\.(?:name|code|length)\b)/, "roher Fehler"],
  [/\.(?:message|stack|cause|fehler|error|grund|reason|input|zustandFehler)\b/, "Fehler- oder Grundtext ohne protokollFehler/protokollGrund"],
  [/(?<![\w.])\w*(?:[gG]rund|[fF]ehler)\b(?!:|\.length)/, "Grund aus Variable"],
  [/(?<!\w)(?:tenantId|politicianId|userId|user_id|mandatId|mandat|mandatsId|naechstesMandat|storeKey|jobName|vorgangId|vorgang_id)\b(?!:|\.length)/, "Kennung ohne protokollKennung"],
  [/\.(?:id|url|href|title|titel|summary|email|text|name|content|vollname)\b(?<!error\??\.name)/, "Kennung, Adresse oder Inhalt"],
  [/(?<![\w.])(?:url|title|titel|email|name|text)\b(?!:)/, "Adresse, Name oder Inhalt"],
  [/(?<!\w)(?:String|inspect|format)\(/, "Umwandlung eines beliebigen Werts in Text"],
  [/\.join\(/, "Aufzaehlung statt Anzahl oder protokollKennungen"],
  [/JSON\.stringify\((?!\{|0\))/, "ganzes Objekt"],
  [/\.\.\.(?!0)/, "ausgebreitetes Objekt"]
];

// Jede Nennung von console und process.stdout/stderr. Ein Aufruf wird geprueft, alles andere
// (Alias, Auswahl ueber [...], weitergereichte Funktion) ist ein Befund.
const AUSGABE = String.raw`console(?!\w)(?:\s*(?:\?\.|\.)\s*(?:log|warn|error|info|debug|trace|dir|table)(?!\w))?`
  + String.raw`|process\s*(?:\?\.|\.)\s*std(?:out|err)(?!\w)(?:\s*(?:\?\.|\.)\s*write(?!\w))?|process\s*(?:\?\.)?\[`;

function pruefe(datei, text) {
  const befunde = [];
  const eigenerLog = /\blog = (?:deps\.log \|\| )?console\.\w+/.test(text) || datei.endsWith("ko-enrichment.js");
  const muster = new RegExp(`(?<![\\w.$"'\`-])(?:${AUSGABE}${eigenerLog ? "|log(?![\\w.])" : ""})`, "g");
  let anzahl = 0;
  for (let m; (m = muster.exec(text));) {
    const zeilenstart = text.lastIndexOf("\n", m.index) + 1;
    const davor = text.slice(zeilenstart, m.index);
    if (/^\s*\/\/|^\s*\*/.test(davor) || /\/\/[^"'`]*$/.test(davor)) continue;
    const zeile = text.slice(0, m.index).split("\n").length;
    const nach = m.index + m[0].length;
    const aufruf = /^\s*(?:\?\.\s*)?\(/.exec(text.slice(nach, nach + 20));
    if (!aufruf || !/(?:log|warn|error|info|debug|trace|dir|table|write)$/.test(m[0])) {
      // Weitergereichte Ausgabe: erlaubt ist nur der Standardwert `log = console.log`.
      if (m[0] !== "log" && !(/^console\.\w+$/.test(m[0]) && /log = (?:deps\.log \|\| )?$/.test(davor))) {
        befunde.push({ datei, zeile, art: "Ausgabe nicht direkt aufgerufen", roh: text.slice(zeilenstart, m.index + 60) });
      }
      continue;
    }
    anzahl += 1;
    const { code, ende } = leseAufruf(text, nach + aufruf[0].length - 1);
    // Was nur eine Bedingung ist (`x ? …`, `x === …`), wird nicht ausgegeben.
    const rest = ohneSichereAufrufe(code).replace(/(?<![\w.])[\w.]+(?= (?:\? |[!=]==))/g, "0");
    const treffer = VERBOTEN.filter(([regel]) => regel.test(rest)).map(([, art]) => art);
    if (treffer.length) befunde.push({ datei, zeile, art: treffer.join(" + "), roh: text.slice(m.index, ende) });
  }
  return { befunde, anzahl };
}

let ausgaben = 0;
const offen = [], genutzt = new Set();
for (const datei of dateien()) {
  const { befunde, anzahl } = pruefe(datei, fs.readFileSync(path.join(ROOT, datei), "utf8"));
  ausgaben += anzahl;
  for (const b of befunde) {
    const ausnahme = AUSNAHMEN.find(([d, stelle]) => d === datei && b.roh.includes(stelle));
    if (ausnahme) genutzt.add(ausnahme); else offen.push(b);
  }
}
check(`Keine der ${ausgaben} produktiven Ausgaben traegt Kennung, Inhalt oder rohen Fehler`, ausgaben > 250 && offen.length === 0,
  offen.map((b) => `\n      ${b.datei}:${b.zeile} ${b.art}: ${b.roh.replace(/\s+/g, " ").slice(0, 200)}`).join(""));
check("Jede Ausnahme wird noch gebraucht", AUSNAHMEN.every((a) => genutzt.has(a)),
  AUSNAHMEN.filter((a) => !genutzt.has(a)).map((a) => a.slice(0, 2).join(": ")).join("; "));

// Gegenprobe: Der Waechter erkennt die Formen des alten Codes.
for (const [name, zeile] of [
  ["Mandatskennung in der Vorlage", "console.error(`[cron] BAUFEHLER mandat=${tenantId} tag=${tag}`)"],
  ["Mandatskennung am Objekt", "console.error(`[cron] mandat=${r.politicianId}`)"],
  ["Profilkennung", "console.log(`fertig ${profile.id}`)"],
  ["Kennungen als Liste", 'console.log(`geplant=${fairness.geplant.join(",") || "-"}`)'],
  ["Fehlertext", 'console.error("x:", error && error.message)'],
  ["gekuerzter Fehlertext", "console.error(`x ${String(e?.message || e).slice(0, 200)}`)"],
  ["ganzes Fehlerobjekt", 'console.error("Server error", error)'],
  ["Grund aus Variable", "console.error(`x grund=${grund}`)"],
  ["ganzes Ergebnis", "console.log(`x ${JSON.stringify({ processed, ...result })}`)"],
  ["Titel", 'console.warn("x", dokument.title)'],
  ["Fehlerrueckruf", "lauf().catch(console.error)"],
  ["Alias", "const c = console; c.log(tenantId)"],
  ["zerlegter Alias", "const { log } = console; log(tenantId)"],
  ["Auswahl ueber Klammer", 'console[art]("x", tenantId)'],
  ["fester Name in Klammer", 'console["error"]("x", tenantId)'],
  ["optionaler Zugriff", 'console?.error("x", tenantId)'],
  ["optionaler Aufruf", 'console.error?.("x", tenantId)'],
  ["String(x)", 'console.log("x", String(wert))'],
  ["util.inspect", 'console.log("x", util.inspect(wert))'],
  ["process.stdout.write", "process.stdout.write(`mandat=${tenantId}`)"],
  ["process.stderr.write", "process.stderr.write(String(wert))"],
  ["Alias auf stdout", "const aus = process.stdout; aus.write(tenantId)"],
  ["stdout ueber Klammer", 'process["stdout"].write(tenantId)']
]) check(`Gegenprobe erkannt: ${name}`, pruefe("probe.js", zeile).befunde.length === 1);
check("Gegenprobe erlaubt: verdichtete Ausgabe", pruefe("probe.js",
  "console.error(`x mandat=${protokollKennung(tenantId)} grund=${protokollGrund(error && error.message, tenantId)} n=${liste.length}`, protokollFehler(error))").befunde.length === 0);

// ── Teil 2: Verhalten ─────────────────────────────────────────────────────────
const R = require("../lib/helmut/redact");
const MANDAT = "erika-beispielfrau", MAIL = "erika@beispiel.example", INHALT = "Haltung zur Rentenreform";
const GIFTIG = `Profil ${MANDAT} (${MAIL}): "${INHALT}" unter https://beispiel.example/app?mandat=${MANDAT}`;
const SPUREN = [MANDAT, "beispielfrau", MAIL, "erika@", INHALT, "Rentenreform", "beispiel.example"];
const sauber = (text) => SPUREN.every((spur) => !String(text).toLowerCase().includes(spur.toLowerCase()));

function helfer() {
  const fehler = Object.assign(new Error(`Supabase storage failed (503): ${GIFTIG}`), { code: "ECONNRESET" });
  check("Fehler wird zu Klasse, Status und Code", /^db\/http-503\/ECONNRESET\/protokoll-ohne-kundenbezug-test\.js:\d+$/.test(R.protokollFehler(fehler)), R.protokollFehler(fehler));
  check("Unbekannter Fehler behaelt nur seine Art", /^unknown\/TypeError\/protokoll-ohne-kundenbezug-test\.js:\d+$/.test(R.protokollFehler(new TypeError(GIFTIG))), R.protokollFehler(new TypeError(GIFTIG)));
  check("Code mit Inhalt wird nicht uebernommen", sauber(R.protokollFehler(Object.assign(new Error("x"), { code: MANDAT, name: MAIL }))));
  check("Ohne Fehler keine Ausnahme", R.protokollFehler(null) === "unknown" && R.protokollFehler(undefined) === "unknown");
  const ohneZugriff = new Proxy({}, { get() { throw new Error(GIFTIG); } });
  check("Unlesbarer Fehler wirft nicht", R.protokollFehler(ohneZugriff) === "unknown");

  check("Fester Grund bleibt lesbar", ["zeitbudget-zu-knapp", "vertrag-nicht-pruefbar:http-503", "HTTP 500"].every((g) => R.protokollGrund(g) === g));
  check("Freier Grund wird verdichtet", sauber(R.protokollGrund(GIFTIG)) && sauber(R.protokollGrund(new Error(GIFTIG))));
  check("Grundkennung vor freiem Text bleibt", R.protokollGrund(`bestand-nicht-lesbar:${GIFTIG}`) === "bestand-nicht-lesbar:unknown", R.protokollGrund(`bestand-nicht-lesbar:${GIFTIG}`));
  check("Grund mit Mandatskennung wird verdichtet", [MANDAT, `${MANDAT}: gesperrt`, `crawl-${MANDAT}`, `sperre-${MANDAT}:x`].every((g) => sauber(R.protokollGrund(g, MANDAT))));
  check("Fehlender Grund heisst unbekannt", R.protokollGrund(null) === "unbekannt");

  const k = R.protokollKennung(MANDAT, 0);
  check("Kennung ist kurz und am selben Tag gleich", /^k-[0-9a-f]{10}$/.test(k) && k === R.protokollKennung(MANDAT, 86399999));
  check("Kennung unterscheidet Mandate", k !== R.protokollKennung("max-muster", 0));
  check("Kennung wechselt am naechsten Tag", k !== R.protokollKennung(MANDAT, 86400000));
  const fremd = require("child_process").execFileSync(process.execPath, ["-e",
    `process.stdout.write(require(${JSON.stringify(path.join(ROOT, "lib/helmut/redact"))}).protokollKennung(${JSON.stringify(MANDAT)}, 0))`], { encoding: "utf8" });
  check("Anderer Prozess, andere Kennung (nicht durchprobierbar)", /^k-[0-9a-f]{10}$/.test(fremd) && fremd !== k);
  check("Leere Kennung und leere Liste", R.protokollKennung(null) === "-" && R.protokollKennungen([]) === "-" && R.protokollKennungen(undefined) === "-");

  const bilanz = R.protokollBilanz({ ok: true, tag: "2027-01-02", geprueft: 3, name: MANDAT, liste: [GIFTIG], grund: GIFTIG,
    gruende: { "nicht-vollstaendig": 2, [GIFTIG]: 1 } });
  check("Bilanz behaelt Zahlen und feste Gruende", bilanz.ok === true && bilanz.tag === "2027-01-02" && bilanz.geprueft === 3
    && bilanz.gruende["nicht-vollstaendig"] === 2 && sauber(JSON.stringify(bilanz)), JSON.stringify(bilanz));
}

function codestellen() {
  const mitStapel = (stack, message = GIFTIG) => R.protokollFehler({ message, stack });
  const fremd = `Error: x\n    at lies (/opt/fremd/${MANDAT}.js:3:4)\n    at Module._compile (node:internal/modules/cjs/loader:1:2)\n`
    + `    at get (${ROOT}/node_modules/paket/index.js:5:6)\n`;
  const server = path.join(ROOT, "server.js");
  require("../server");
  check("Erste eigene Codestelle, fremde Stellen und Pfade fehlen", mitStapel(`${fremd}    at async bau (${server}:42:7)\n    at ${ROOT}/worker.js:9:9`) === "unknown/server.js:42",
    mitStapel(`${fremd}    at async bau (${server}:42:7)`));
  check("Nur fremde Stellen: keine Codestelle", mitStapel(fremd) === "unknown", mitStapel(fremd));
  check("Erfundene Datei im Meldungstext wird nicht uebernommen", sauber(mitStapel(`Error: a\n    at x (${ROOT}/${MANDAT}.js:1:1)`)));
  const db = (koerper) => R.protokollFehler(`Supabase storage failed (400): ${koerper}`);
  for (const code of ["42703", "23505", "57014", "P0001", "PGRST204"]) {
    const ist = db(JSON.stringify({ code, details: GIFTIG, hint: null, message: GIFTIG }));
    check(`Datenbankcode ${code} aus dem Antworttext`, ist === `db/http-400/${code}`, ist);
  }
  check("Datenbankcode auch nach anderen Feldern", db(`{"message":"x","code":"42703"}`) === "db/http-400/42703");
  check("Fremde Codes im Antworttext entfallen", [db(`{"code":"${MANDAT}"}`), db(`{"code":"ERIKA"}`),
    db(JSON.stringify({ message: '{"code":"10115"}' }))].every((z) => z === "db/http-400"));
  check("Ursache nur als symbolischer Code", R.protokollFehler({ message: "fetch failed", cause: { code: "ECONNREFUSED", message: GIFTIG } }) === "unknown/ECONNREFUSED"
    && R.protokollFehler({ message: "fetch failed", cause: { code: MANDAT } }) === "unknown");
}

// Eine Protokollzeile darf den Lauf, den sie beschreibt, nie abbrechen.
function keinWurf() {
  const wirft = () => { throw new Error(GIFTIG); };
  const widerrufen = Proxy.revocable([], {}); widerrufen.revoke();
  const faelle = { "werfender Proxy": new Proxy({}, { get: wirft, ownKeys: wirft }), "widerrufener Proxy": widerrufen.proxy,
    "Objekt ohne Prototyp": Object.assign(Object.create(null), { x: Object.create(null), grund: Object.create(null), gruende: Object.create(null) }),
    "werfendes toString": { toString: wirft, grund: { toString: wirft }, gruende: { a: { valueOf: wirft } } },
    "werfender Zugriff": { get message() { return wirft(); }, get grund() { return wirft(); } },
    Symbol: Symbol(MANDAT), "Nicht-Array": { length: 2 }, Text: GIFTIG, Zahl: 7, Funktion: wirft, "Array mit Symbol": [Symbol(MANDAT), Object.create(null)] };
  for (const [name, wert] of Object.entries(faelle)) {
    for (const f of ["protokollFehler", "protokollGrund", "protokollBilanz", "protokollKennung", "protokollKennungen"]) {
      let ist, fehler = null;
      try { ist = R[f](wert); ist = typeof ist === "string" ? ist : JSON.stringify(ist); } catch (e) { fehler = e; }
      check(`${f} wirft nicht und bleibt sauber: ${name}`, !fehler && typeof ist === "string" && sauber(ist), fehler ? "geworfen" : ist);
    }
  }
  let zweites = null;
  try { zweites = R.protokollGrund("zeitbudget", faelle["werfendes toString"]); } catch (_) { /* unten bewertet */ }
  check("protokollGrund: unlesbares Mandat wirft nicht", zweites === "unknown", String(zweites));
}

// Alle festen Gruende aus dem Quelltext: Zeichenketten hinter grund/reason/fehler/abgebrochen,
// in Error(...) und in Grundzaehlern.
function festeGruende() {
  const form = "[a-z][a-z0-9]*(?:[-_:|][a-z0-9]+)*", gruende = new Map();
  const stelle = /\b\w*(?:[gG]rund|GRUND|[rR]eason|abgebrochen|[fF]ehler)\w*["']?\]?\s*(?:[:=](?!=))\s*([^,;}\n]*)|(?:\bError|\bzaehle|\bgruende)[([]\s*([^,;\n]*)/g;
  for (const datei of dateien()) {
    const text = fs.readFileSync(path.join(ROOT, datei), "utf8").replace(/^\s*(?:\/\/|\*).*$/gm, "");
    for (const m of text.matchAll(stelle)) {
      const wert = (m[1] ?? m[2]).replace(/[!=]==? "[^"]*"/g, "");
      for (const w of wert.matchAll(new RegExp(`(?<!\\[)"(${form}):?(?=["\\s])|\`(${form})[-:]?(?=[\`$])`, "g"))) gruende.set(w[1] || w[2], datei);
    }
  }
  return gruende;
}

function gruende() {
  // Treffer der Suche, die kein Grund sind (Auswahlwerte wie Aufwand, Quelle, Stufe).
  const keinGrund = new Set(["eigen", "einzig", "gruppe", "stufe", "vom", "rbb", "low", "medium", "other", "demo"]);
  const alle = festeGruende();
  const verloren = [...alle].filter(([g]) => !keinGrund.has(g) && R.protokollGrund(g) !== g);
  check(`Alle ${alle.size} festen Gruende im Code bleiben lesbar`, alle.size > 1000 && verloren.length === 0,
    `in GRUNDWOERTER ergaenzen: ${verloren.slice(0, 20).map((v) => v.join(" in ")).join("; ")}`);
  const namen = [MANDAT, "erika", "max-mustermann", "anna-von-der-aue", "karl-gross", "maria-kurz", "helmut-alt", "paul-berlin",
    "ute-brandenburg", "jan-aus-der-au", "lena-zu-hohenfels", "petra-stand-voll", "mdb_12345", "abgeordnete-nord-2"];
  const durch = namen.filter((n) => R.protokollGrund(n).includes(n));
  check("Mandatskennung ohne zweites Argument wird verdichtet", durch.length === 0, durch.join(", "));
  const zusammen = namen.flatMap((n) => [`${n}:gesperrt`, `vertrag-nicht-pruefbar:${n}`, `zeitbudget|${n}`, `${n}: nicht lesbar`]);
  check("Mandatskennung neben festem Grund wird verdichtet", zusammen.every((g) => !namen.some((n) => R.protokollGrund(g).split(/[:|/]/).includes(n))));
  check("Fester Teil bleibt neben der Kennung", R.protokollGrund(`vertrag-nicht-pruefbar:${MANDAT}`) === "vertrag-nicht-pruefbar:unknown"
    && R.protokollGrund("anbietergrenze: http-503") === "anbietergrenze:http-503" && R.protokollGrund("mehrfachtreffer:2") === "mehrfachtreffer:2");
  const bilanz = R.protokollBilanz({ erledigt: 1, [MANDAT]: 2, gruende: { [MANDAT]: 1, "nicht-vollstaendig": 2 } });
  check("Bilanz: Kennung als Feldname oder Grund entfaellt", sauber(JSON.stringify(bilanz)) && bilanz.erledigt === 1 && bilanz.gruende["nicht-vollstaendig"] === 2);
}

// Zeichnet jede Ausgabe so auf, wie sie im Dienstprotokoll stuende.
async function mitschnitt(fn) {
  const { format } = require("util");
  const alt = {}, zeilen = [];
  for (const art of ["log", "warn", "error", "info"]) { alt[art] = console[art]; console[art] = (...w) => zeilen.push(format(...w)); }
  try { await fn(); } finally { Object.assign(console, alt); }
  return zeilen;
}
function pruefeZeilen(name, zeilen, erwartet) {
  const text = zeilen.join("\n");
  check(`${name}: Ereignis bleibt sichtbar`, erwartet.test(text), text.slice(0, 300));
  check(`${name}: ohne Kennung, E-Mail und Text`, zeilen.length > 0 && sauber(text), text.slice(0, 300));
}

async function stellen() {
  // HTTP-Wurzel: Ein Fehler mitten in der Anfrage.
  const requestHandler = require("../server");
  let status = null, koerper = "";
  const anfrage = { method: "GET", url: "/", headers: new Proxy({}, { get() { throw new Error(GIFTIG); } }) };
  const antwort = { headersSent: false, setHeader() {}, writeHead(s) { status = s; this.headersSent = true; }, end(t) { koerper = String(t || ""); } };
  pruefeZeilen("HTTP-Fehler", await mitschnitt(() => requestHandler(anfrage, antwort)), /Unhandled request error unknown/);
  check("HTTP-Fehler: Antwort bleibt neutral", status === 500 && sauber(koerper), `${status} ${koerper}`);

  // Programmfehler und Datenbankfehler hinter HTTP 500: Ursache und Codestelle sind erkennbar.
  const ohneUrl = { method: "GET", url: "/", get headers() { return undefined; } };
  const antwort2 = { headersSent: false, setHeader() {}, writeHead() { this.headersSent = true; }, end() {} };
  pruefeZeilen("HTTP 500 Programmfehler", await mitschnitt(() => requestHandler(ohneUrl, antwort2)),
    /Unhandled request error unknown\/TypeError\/(?!protokoll-ohne)[\w-]+\.js:\d+$/m);
  const quelle = fs.readFileSync(path.join(ROOT, "server.js"), "utf8"), ab = quelle.indexOf("function respondError(");
  const respondError = require("vm").runInNewContext(quelle.slice(ab, quelle.indexOf("\n}\n", ab) + 2) + "\nrespondError",
    { ...R, console, accounts: {}, verfolgeSystemfehler() {}, sendJson() {}, jsonHeaders: () => ({}) });
  const dbFehler = new Error(`Supabase storage failed (400): ${JSON.stringify({ code: "42703", message: GIFTIG })}`);
  pruefeZeilen("HTTP 500 Datenbankfehler", await mitschnitt(() => respondError({ writeHead() {}, end() {}, setHeader() {} }, dbFehler)),
    /Server error db\/http-400\/42703\/protokoll-ohne-kundenbezug-test\.js:\d+$/m);

  // Speicher: gescheiterter Nutzungs- und Laufbeleg.
  const storage = require("../lib/helmut/storage");
  const wirft = async () => { throw new Error(`Supabase storage failed (400): ${GIFTIG}`); };
  const auth = { processRuns: [], llmUsage: [] };
  pruefeZeilen("Laufbeleg", await mitschnitt(() => storage.recordProcessRun(
    { runId: "probe-1", process: "probe", status: "success", startedAt: new Date().toISOString() },
    { relationalAktiv: true, readAuth: async () => auth, writeAuth: async () => {}, insertRelational: wirft })),
  /\[processRun\] TELEMETRIEFEHLER .*"runId":"probe-1".*relational:/);

  // Frischebeleg eines fremden Mandats.
  const lauf = require("../lib/helmut/briefing-lauf");
  const fremd = { id: `bf-${MANDAT}-x`, user_id: MANDAT, generated_at: "2027-01-02T06:00:00Z", payload: { tenantId: MANDAT, berlinTag: "2027-01-02", status: "erfolg" } };
  pruefeZeilen("Fremder Frischebeleg", await mitschnitt(() => lauf.ladeTageslauf(
    { getRenderedBriefingV3: async () => fremd }, "max-muster", "2027-01-02")), /VERWORFEN — fremder Mandant: angefragt=k-/);

  // Quellenworker: Das Ereignis, das der Updater liest, bleibt vollstaendig.
  const { betreibe } = require("../worker");
  const ende = new AbortController(), zeilen = [];
  await betreibe({
    signal: ende.signal, jetzt: () => Date.parse("2027-01-04T11:00:00Z"), log: (z) => zeilen.push(z),
    lauf: async () => ({ ok: true, arbeitsfenster: {}, lauf: { laufId: "cron-crawl-20270104110000-abcde" },
      lauftelemetrie: { status: "success", ende: true }, verarbeitung: { erledigt: 2 }, grund: GIFTIG,
      paketNachzug: { ok: true, geprueft: 1, gruende: { [GIFTIG]: 1, unveraendert: 2 } }, originaltexte: { ok: false, grund: GIFTIG } }),
    speichereQuellenstatus: async () => true, pause: async () => ende.abort(),
    retention: async () => ({}), koAbschluss: async () => ({})
  });
  pruefeZeilen("Quellenfenster", zeilen, /"ereignis":"quellenfenster"/);
  const e = zeilen.map((z) => JSON.parse(z)).find((z) => z.ereignis === "quellenfenster") || {};
  check("Quellenfenster: Felder des Updaters unveraendert", e.dienst === "quellenworker" && e.gestartet === true && e.quittungGespeichert === true
    && e.laufId === "cron-crawl-20270104110000-abcde" && e.status === "success" && e.erledigt === 2
    && e.paketNachzug.gruende.unveraendert === 2, JSON.stringify(e));
}

(async () => {
  helfer();
  codestellen();
  keinWurf();
  gruende();
  await stellen();
  console.log(`\n${passed} PASS, ${failed} FAIL`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
