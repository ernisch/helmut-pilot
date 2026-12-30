"use strict";

// HELMUT Motor-Wächter auf dem Mac mini. launchd startet ihn halbstündlich.
// Ohne KI: Er liest über einen eingeschränkten SSH-Schlüssel nur Befundcodes und Zeitpunkte des Health Watch.
// Eine KI startet nur bei einem neuen, noch offenen Technikbefund und einmal täglich zur gründlichen Prüfung.
// Sie arbeitet eingesperrt (motor-waechter-sperre.js). Push und Pull Request macht dieses Skript, einen Merge niemand.
// Betrieb, Grenzen und Rückweg: docs/betrieb/motor-waechter-20261230.md
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const sperrregeln = require("./motor-waechter-sperre");

const REPO = process.env.HELMUT_WAECHTER_REPO || "/Volumes/External/Helmut";
const ABLAGE = path.join(process.env.HOME || "", "Library/Application Support/Helmut-Waechter");
const MODELL = "claude-opus-5-6";
const DENKSTUFE = "high";
const TAG_MS = 24 * 3600000;
const PRUEFUNG_MAX_ALTER_MS = 75 * 60000;
const REPARATUREN_JE_TAG = 3;
// Nach einem Versuch erst wieder, wenn der Befund zwischendurch weg war. Danach der Betreiber.
const VERSUCHE_JE_BEFUND = 2;
const VERSUCHSFENSTER_MS = 7 * TAG_MS;
// Nach der letzten Morgenprüfung (08:36 Uhr). Morgenbefunde gehören allein der Tagesprüfung.
const TAGESPRUEFUNG_AB_STUNDE = 9;
const KOPIE = /^waechter-\d{12}(?:-abnahme)?$/;
const ZEITGRENZE_MS = 2 * 3600000;
const ABNAHME_ZEITGRENZE_MS = 3600000;
const ERGEBNISSE = ["korrektur-bereit", "nichts-gefunden", "nicht-geloest", "braucht-betreiber"];
// Die KI darf nur Fachcode, Tests und Dokumentation ändern. Davon ausgenommen sind Überwachung, Fehlerklassen, Geld, Anmeldung,
// Mandantentrennung, Quellenrechte, Versand, Löschung, Zeitplan und Schalter. Alles Übrige ist gesperrt, auch in anderer Schreibweise.
const ERLAUBTE_DATEIEN = /^(?:lib\/helmut\/.+\.js|docs\/.+\.md|scripts\/[a-z0-9-]+-test\.js|server\.js|client\.js|styles\.css)$/;
const HEIKLE_DATEIEN = /(?:alarm|monitor|befund|abschluss|watch|kosten|budget|cost|auth|account|tenant|mandatsloeschung|retention|mail|push|einladung|kommunikation|redact|riegel|flags|cron|wartung|waechter|ci-pruefplan|lokal-|tagesbetrieb|zeitplan|op03|herausgeber)/i;
// Meldet das Journal nur den Zustellfehler, ist der Zustand der Befunde unbekannt.
const ZUSTELLFEHLER = /^alarm/;

const leererMerkstand = () => ({ version: 1, gesehen: {}, versuche: [], blindSeit: null, blindGemeldet: null, gestartet: null, tagespruefung: null, startfehler: null, meldungen: [] });

function berlinTag(ms) {
  const t = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit",
    day: "2-digit" }).formatToParts(new Date(ms)).map(p => [p.type, p.value]));
  return `${t.year}-${t.month}-${t.day}`;
}

// Unlesbar oder veraltet ist nie „in Ordnung“.
function blindGrund(stand, jetztMs) {
  if (!stand || stand.version !== 1) return "zugang";
  if (!stand.betrieb || !stand.morgen || !Array.isArray(stand.betrieb.offen)) return "stand-unvollstaendig";
  const alter = jetztMs - Date.parse(stand.betrieb.gelaufen);
  return alter >= -5 * 60000 && alter <= PRUEFUNG_MAX_ALTER_MS ? null : "pruefung-steht";
}

// Ein Befund, dessen Meldung nicht ankam, gilt als offen: Das Journal nennt dann nur den Zustellfehler.
const istOffen = (stand, code) => stand.betrieb.offen.includes(code) || Object.hasOwn(stand.betrieb.verpasst, code);
const istSicherWeg = (stand, code) => !istOffen(stand, code) && !stand.betrieb.offen.some(c => ZUSTELLFEHLER.test(c));

function neueFaelle(stand, gesehen) {
  const faelle = new Map();
  const s = stand.betrieb;
  for (const code of s.neu) if (s.tag) faelle.set(`${s.tag}|${code}`, code);
  for (const [code, zeit] of Object.entries(s.verpasst)) if (zeit) faelle.set(`${berlinTag(Date.parse(zeit))}|${code}`, code);
  return [...faelle].filter(([schluessel]) => !Object.hasOwn(gesehen, schluessel)).map(([schluessel, code]) => ({ schluessel, code }));
}

// Reine Entscheidung ohne Nebenwirkung. Auf einem unsicheren Stand startet keine KI, die Fälle bleiben für später stehen.
function entscheide({ stand, merk, jetztMs }) {
  const tag = berlinTag(jetztMs);
  const blind = blindGrund(stand, jetztMs);
  const nichts = { tag, blind, reparieren: [], melden: [], widerspruch: [], erledigt: [], tageslimit: false, tagespruefung: false, ki: false };
  if (blind) return nichts;
  const faelle = neueFaelle(stand, merk.gesehen);
  // Erster Start: Altes ist Sache der Tagesprüfung, nicht einer Reparaturwelle.
  if (!merk.gestartet)
    return { ...nichts, erledigt: faelle, ersterStart: true };
  const versuche = merk.versuche.filter(v => jetztMs - Date.parse(v.zeit) < VERSUCHSFENSTER_MS);
  const gesperrt = code => {
    const eigene = versuche.filter(v => v.codes.includes(code));
    return eigene.length >= VERSUCHE_JE_BEFUND || eigene.some(v => !v.erholt?.includes(code));
  };
  const offen = faelle.filter(f => istOffen(stand, f.code));
  const reparieren = offen.filter(f => !gesperrt(f.code));
  const heute = versuche.filter(v => berlinTag(Date.parse(v.zeit)) === tag).length;
  const tageslimit = reparieren.length > 0 && heute >= REPARATUREN_JE_TAG;
  const stunde = Number(new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(jetztMs)).find(p => p.type === "hour").value);
  const reparatur = reparieren.length > 0 && !tageslimit;
  // Je Lauf eine KI. Eine Reparatur geht vor, die Tagesprüfung folgt beim nächsten Lauf.
  const tagespruefung = !reparatur && stunde >= TAGESPRUEFUNG_AB_STUNDE && merk.tagespruefung !== tag;
  // „Nichts gefunden“ zählt nur, wenn die nächste Prüfung das bestätigt. Sonst hört der Betreiber davon, auch nach einem Absturz.
  const widerspruch = versuche.filter(v => ["nichts-gefunden", "abgebrochen"].includes(v.ergebnis) && !v.nachgemeldet
    && Date.parse(stand.betrieb.gelaufen) > Date.parse(v.ende || v.zeit))
    .flatMap(v => v.codes.filter(c => !v.erholt?.includes(c) && istOffen(stand, c)));
  return { tag, blind, reparieren, widerspruch, melden: offen.filter(f => gesperrt(f.code)), erledigt: faelle.filter(f => istSicherWeg(stand, f.code)),
    tageslimit, tagespruefung, ki: reparatur || tagespruefung };
}

function leseErgebnis(text) {
  const status = /^ERGEBNIS=([a-z-]+)\s*$/m.exec(text || "")?.[1];
  const meldung = /^MELDUNG=(.{1,300})$/m.exec(text || "")?.[1]?.trim();
  return ERGEBNISSE.includes(status) ? { ergebnis: status, meldung: meldung || "Ohne Beschreibung." }
    : { ergebnis: "nicht-geloest", meldung: "Der KI-Lauf endete ohne klares Ergebnis." };
}
const leseAbnahme = text => ({ ja: /^ABNAHME=ja\s*$/m.test(text || "") && !/^ABNAHME=nein/m.test(text),
  grund: /^GRUND=(.{1,300})$/m.exec(text || "")?.[1]?.trim() || "Ohne Begründung." });
const gesperrteDateien = dateien => dateien.filter(d => !ERLAUBTE_DATEIEN.test(d) || HEIKLE_DATEIEN.test(d));

// ---- Ausführung ----

const starte = (befehl, args, opt = {}) => spawnSync(befehl, args, { encoding: "utf8", maxBuffer: 32 << 20, timeout: 60000, ...opt });
const git = (...args) => starte("git", ["-C", REPO, ...args], { timeout: 180000 });

function server(...befehl) {
  return starte("ssh", ["-T", "-F", "/dev/null", "-i", path.join(process.env.HOME, ".ssh/helmut_waechter"),
    "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "UpdateHostKeys=no",
    "-o", "ConnectTimeout=15", "-o", "ClearAllForwardings=yes", "root@188.245.70.6", ...befehl], { input: "" });
}
function leseStand() {
  const lauf = server();
  try { return lauf.status === 0 ? JSON.parse(lauf.stdout) : null; } catch { return null; }
}

function mitteilung(titel, text) {
  console.log(`${new Date().toISOString()} ${titel}: ${text}`);
  starte("osascript", ["-e", "on run a", "-e", "display notification (item 2 of a) with title (item 1 of a)", "-e", "end run", titel, text]);
}

// Aufs Handy geht nur eine feste Meldungsart mit PR-Nummer, der Text steht auf dem Server.
// Was nicht zugestellt ist, bleibt stehen und wird bei jedem Lauf erneut versucht.
function sendeMeldungen(merk) {
  merk.meldungen = [...new Set(merk.meldungen)].filter(m => {
    const lauf = server("melde", ...m.split(" "));
    return !(lauf.status === 0 && lauf.stdout.trim() === "gemeldet");
  });
  if (merk.meldungen.length) console.log(`${new Date().toISOString()} Handy-Meldung offen: ${merk.meldungen.join(", ")}`);
}

function ladeMerkstand() {
  const datei = path.join(ABLAGE, "merkstand.json");
  if (!fs.existsSync(datei)) return leererMerkstand();
  const merk = JSON.parse(fs.readFileSync(datei, "utf8")); // Kaputt heißt Abbruch, nicht „alles neu“.
  if (merk?.version !== 1 || !Array.isArray(merk.versuche) || typeof merk.gesehen !== "object") throw Error("merkstand-ungueltig");
  return merk;
}
function speichereMerkstand(merk) {
  const datei = path.join(ABLAGE, "merkstand.json");
  fs.writeFileSync(datei + ".neu", JSON.stringify(merk, null, 1) + "\n", { mode: 0o600 });
  fs.renameSync(datei + ".neu", datei);
}

// Die Sperre gehört einem lebenden Prozess. Eine verwaiste wird übernommen.
function sperre() {
  const datei = path.join(ABLAGE, "lauf.pid");
  try { fs.writeFileSync(datei, String(process.pid), { flag: "wx" }); }
  catch {
    const pid = Number(fs.readFileSync(datei, "utf8"));
    try { process.kill(pid, 0); return null; } catch { fs.writeFileSync(datei, String(process.pid)); }
  }
  return () => fs.rmSync(datei, { force: true });
}

// Eigene Kopie ohne Verbindung zum Hauptordner: Die KI erreicht weder andere Branches noch dessen Git-Einstellungen.
function kopie(name, ref, branch) {
  const ordner = path.join(REPO, ".claude/worktrees", name);
  const g = (...args) => starte("git", ["-C", ordner, ...args], { timeout: 300000 }).status === 0;
  fs.mkdirSync(ordner, { recursive: true });
  const wert = schluessel => (git("config", schluessel).stdout || "").trim();
  return g("init", "-q") && g("fetch", "-q", "--no-tags", `file://${REPO}`, `${ref}:refs/remotes/origin/${branch}`,
    "refs/remotes/origin/main:refs/remotes/origin/main") && g("checkout", "-q", "-b", branch, `refs/remotes/origin/${branch}`)
    && g("config", "user.name", wert("user.name") || "Motor-Waechter") && g("config", "user.email", wert("user.email") || "waechter@localhost")
    ? ordner : null;
}

// Eine Kopie, in der die KI geschrieben hat, bleibt nie liegen: Darin versteckte Git-Einstellungen würden beim Ansehen Befehle
// ausführen. Auch Reste eines abgestürzten Laufs verschwinden. Erhalten bleibt nur, was committet und ins Hauptrepository geholt ist.
function entferneKopien() {
  const basis = path.join(REPO, ".claude/worktrees");
  if (!fs.existsSync(basis)) return;
  for (const name of fs.readdirSync(basis)) if (KOPIE.test(name)) fs.rmSync(path.join(basis, name), { recursive: true, force: true });
}

function claude(ordner, auftrag, { schreiben, zeitgrenze, protokoll }) {
  const temp = fs.mkdtempSync("/private/tmp/hw-");
  const regeln = JSON.stringify(sperrregeln.einstellungen({ ordner, repo: REPO, temp, schreiben }));
  // Ohne persönliche Einstellungen: Dort sind alle Befehle erlaubt. Ohne geerbte Umgebung: keine Zugangsdaten.
  const lauf = starte("claude", ["-p", "--model", MODELL, "--effort", DENKSTUFE, "--permission-mode", "dontAsk", "--setting-sources", "",
    "--settings", regeln, "--tools", schreiben ? "Bash,Read,Edit,Write,Grep,Glob" : "Bash,Read,Grep,Glob", "--output-format", "json"],
  { cwd: ordner, input: auftrag, timeout: zeitgrenze,
    env: { HOME: process.env.HOME, USER: process.env.USER || "", PATH: process.env.PATH, LANG: "de_DE.UTF-8", GIT_CONFIG_GLOBAL: "/dev/null",
      CLAUDE_CODE_TMPDIR: temp } });
  fs.rmSync(temp, { recursive: true, force: true });
  fs.writeFileSync(path.join(ABLAGE, "laeufe", protokoll + ".json"), lauf.stdout || String(lauf.error || lauf.stderr), { mode: 0o600 });
  try { return JSON.parse(lauf.stdout).result; } catch { return ""; } // Ohne Abschluss gilt der Lauf als nicht gelöst.
}

const vorlage = (datei, werte) => fs.readFileSync(path.join(__dirname, datei), "utf8")
  .replace(/\{\{([A-Z_]+)\}\}/g, (_, name) => werte[name]);

function offenePullRequests() {
  const lauf = starte("gh", ["pr", "list", "--limit", "40", "--json", "number,isCrossRepository,files"], { cwd: REPO });
  // Fremde Pull Requests eines öffentlichen Repositorys gehören nicht in den Auftrag.
  try { return JSON.parse(lauf.stdout).filter(p => !p.isCrossRepository).map(p => ({ nummer: p.number, dateien: p.files.map(f => f.path).slice(0, 30) })); }
  catch { return null; }
}

function kiLauf(anlass, stand) {
  const angemeldet = starte("claude", ["auth", "status"]);
  if (!/"loggedIn":\s*true/.test(angemeldet.stdout || "")) return { gestartet: false, grund: "Claude ist im Terminal nicht angemeldet." };
  const pullrequests = offenePullRequests();
  if (!pullrequests || git("fetch", "origin").status !== 0) return { gestartet: false, grund: "GitHub ist nicht erreichbar." };
  const name = `waechter-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "")}`, branch = `claude/${name}`;
  const basis = git("rev-parse", "refs/remotes/origin/main").stdout.trim();
  const ordner = kopie(name, "refs/remotes/origin/main", branch);
  if (!ordner) return { gestartet: false, grund: "Arbeitskopie ließ sich nicht anlegen." };

  const r = { gestartet: true, name, ...leseErgebnis(claude(ordner, vorlage("motor-waechter-auftrag.md", {
    ANLASS: anlass, STAND: JSON.stringify(stand), PULLREQUESTS: JSON.stringify(pullrequests), SQL_WERKZEUG: sperrregeln.SQL_WERKZEUG,
    PROJEKT: sperrregeln.PROJEKT, ABFRAGEN: Object.entries(sperrregeln.ABFRAGEN).map(([was, sql]) => `- ${was}:\n\n      ${sql}`).join("\n")
  }), { schreiben: true, zeitgrenze: ZEITGRENZE_MS, protokoll: name })) };
  // In der Kopie der KI läuft kein Git mehr. Der Hauptordner holt den Stand unter refs/waechter: nie als Branch, den jemand
  // versehentlich auscheckt, denn ein gescheiterter Versuch ist ungeprüft.
  const ref = `refs/waechter/${name}`;
  const geholt = git("fetch", "-q", "--no-tags", `file://${ordner}`, `refs/heads/${branch}:${ref}`).status === 0;
  if (geholt && git("rev-parse", ref).stdout.trim() === basis) git("update-ref", "-d", ref);
  fs.rmSync(ordner, { recursive: true, force: true });
  if (r.ergebnis !== "korrektur-bereit") return r;

  const nein = meldung => ({ ...r, ergebnis: "nicht-geloest", meldung });
  if (!geholt) return nein("Die Korrektur ließ sich nicht übernehmen.");
  const dateien = git("diff", "--name-only", "--no-renames", "-z", `${basis}...${ref}`).stdout.split("\0").filter(Boolean);
  if (!dateien.length) return nein("Die KI meldete eine Korrektur, hat aber nichts geändert.");
  const verboten = gesperrteDateien(dateien);
  if (verboten.length) return nein(`Die Korrektur ändert gesperrte Dateien: ${verboten.slice(0, 5).join(", ")}`);

  const pruefordner = kopie(name + "-abnahme", ref, branch);
  if (!pruefordner) return nein("Die unabhängige Abnahme ließ sich nicht starten.");
  const abnahme = leseAbnahme(claude(pruefordner, vorlage("motor-waechter-abnahme.md", { BASIS: basis, ANLASS: anlass }),
    { schreiben: false, zeitgrenze: ABNAHME_ZEITGRENZE_MS, protokoll: name + "-abnahme" }));
  fs.rmSync(pruefordner, { recursive: true, force: true });
  if (!abnahme.ja) return nein(`Die unabhängige Abnahme hat die Korrektur abgelehnt: ${abnahme.grund}`);

  if (git("push", "origin", `${ref}:refs/heads/${branch}`).status !== 0) return nein("Die Korrektur ließ sich nicht hochladen.");
  const pr = starte("gh", ["pr", "create", "--base", "main", "--head", branch, "--title", `Motor-Wächter: ${anlass}`.slice(0, 120), "--body",
    `${r.meldung}\n\n**Anlass:** ${anlass}\n**Dateien:** ${dateien.join(", ")}\n**Unabhängige Abnahme (zweiter KI-Lauf, nur lesend):** ${abnahme.grund}\n\n`
    + "Automatisch erstellt, nicht gemergt. Vor dem Merge: beide Pflichtchecks am exakten Kopf und Zustimmung des Betreibers.\n**Rückweg:** Revert des Merges.\n\n"
    + "🤖 Generated with [Claude Code](https://claude.com/claude-code)"], { cwd: REPO });
  const nummer = /\/pull\/(\d+)\s*$/.exec(pr.stdout || "")?.[1];
  if (!nummer) return nein("Die Korrektur ist hochgeladen, der Pull Request fehlt.");
  return { ...r, nummer };
}

function main(probe) {
  fs.mkdirSync(path.join(ABLAGE, "laeufe"), { recursive: true, mode: 0o700 });
  const frei = sperre();
  if (!frei) return console.log("Ein Lauf ist noch aktiv.");
  try {
    const merk = { ...leererMerkstand(), ...ladeMerkstand() }, stand = leseStand(), jetztMs = Date.now(), jetzt = new Date(jetztMs).toISOString();
    const e = entscheide({ stand, merk, jetztMs });
    if (!probe) entferneKopien();
    if (probe) return console.log(JSON.stringify({ probe: true, stand, entscheidung: e }, null, 1));
    const melde = (art, titel, text, nummer) => { mitteilung(titel, text); merk.meldungen.push(nummer ? `${art} ${nummer}` : art); };

    if (!e.blind) {
      merk.blindSeit = merk.blindGemeldet = null;
      merk.gestartet ||= jetzt;
      // Ein Befund, der zwischendurch weg war, ist beim nächsten Auftreten ein neuer Fall.
      for (const v of merk.versuche) v.erholt = [...new Set([...(v.erholt || []), ...v.codes.filter(c => istSicherWeg(stand, c))])];
    } else if (!merk.blindSeit) merk.blindSeit = jetzt; // Ein einzelner Aussetzer ist noch keine Meldung.
    else if (merk.blindGemeldet !== e.tag) {
      melde("pruefung-gestoert", "Helmut: Prüfung gestört", `Der Zustand des Quellenmotors ist nicht sicher lesbar (${e.blind}).`);
      merk.blindGemeldet = e.tag;
    }
    if (e.melden.length) melde("braucht-dich", "Helmut: Problem weiter offen", e.melden.map(f => f.code).join(", ") + ". Bitte in Claude öffnen.");
    if (e.widerspruch.length) {
      melde("braucht-dich", "Helmut: Problem weiter offen", `Der letzte KI-Lauf brachte keine Lösung, der Befund besteht weiter: ${e.widerspruch.join(", ")}.`);
      for (const v of merk.versuche) if (v.codes.some(c => e.widerspruch.includes(c))) v.nachgemeldet = jetzt;
    }
    if (e.tageslimit) melde("braucht-dich", "Helmut: Tageslimit erreicht", `Heute gab es schon ${REPARATUREN_JE_TAG} Reparaturversuche. Neu: ${e.reparieren.map(f => f.code).join(", ")}`);
    for (const f of [...e.melden, ...e.erledigt, ...(e.tageslimit ? e.reparieren : [])]) merk.gesehen[f.schluessel] = jetzt;
    for (const [s, z] of Object.entries(merk.gesehen)) if (jetztMs - Date.parse(z) > 30 * TAG_MS) delete merk.gesehen[s];
    merk.versuche = merk.versuche.filter(v => jetztMs - Date.parse(v.zeit) < 30 * TAG_MS);

    if (e.ki) {
      const codes = e.tagespruefung ? [] : [...new Set(e.reparieren.map(f => f.code))];
      const versuch = { zeit: jetzt, codes, erholt: [], ergebnis: "abgebrochen" };
      const vorher = structuredClone(merk);
      // Vor dem Start gespeichert: Ein Absturz löst keinen zweiten Versuch aus.
      if (e.tagespruefung) merk.tagespruefung = e.tag;
      else {
        merk.versuche.push(versuch);
        for (const f of e.reparieren) merk.gesehen[f.schluessel] = jetzt;
      }
      speichereMerkstand(merk);
      const r = kiLauf(e.tagespruefung ? "Tagesprüfung" : codes.join(", "), stand);
      if (!r.gestartet) {
        // Nichts gelaufen, also kein verbrauchter Versuch. Aufs Handy höchstens einmal am Tag.
        Object.assign(merk, vorher);
        if (merk.startfehler !== e.tag) melde("ki-nicht-gestartet", "Helmut: KI nicht gestartet", r.grund);
        merk.startfehler = e.tag;
      } else {
        Object.assign(versuch, { ergebnis: r.ergebnis, ende: new Date().toISOString() });
        if (r.ergebnis === "nichts-gefunden") mitteilung("Helmut: nichts Neues gefunden", r.meldung
          + (stand.betrieb.offen.length ? ` Weiter offen: ${stand.betrieb.offen.join(", ")}.` : ""));
        else if (r.nummer) melde("bereit", "Helmut: Korrektur liegt bereit", `${r.meldung} (Pull Request ${r.nummer})`, r.nummer);
        else melde("braucht-dich", "Helmut: braucht dich", r.meldung);
      }
    } else console.log(`${jetzt} ${e.blind ? "nicht lesbar: " + e.blind : e.ersterStart ? "erster Start, Altes vermerkt" : "nichts Neues"}, keine KI.`);
    speichereMerkstand(merk);
    sendeMeldungen(merk);
    speichereMerkstand(merk);
  } finally { frei(); }
}

module.exports = { entscheide, leererMerkstand, leseErgebnis, leseAbnahme, gesperrteDateien };
if (require.main === module) main(process.argv[2] === "--probe");
