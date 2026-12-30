"use strict";

// HELMUT Motor-Wächter auf dem Mac mini. launchd startet ihn halbstündlich.
// Ohne KI: Er liest über einen eingeschränkten SSH-Schlüssel nur Befundcodes und Zeitpunkte des Health Watch.
// Eine KI startet nur bei einem neuen Befund. Die tägliche gründliche Prüfung ist eine geplante Aufgabe der Claude-App.
// Betrieb, Grenzen und Rückweg: docs/betrieb/motor-waechter-20261230.md
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const REPO = process.env.HELMUT_WAECHTER_REPO || "/Volumes/External/Helmut";
const ABLAGE = path.join(process.env.HOME || "", "Library/Application Support/Helmut-Waechter");
const MODELL = "claude-opus-5-6";
const DENKSTUFE = "high";
const TAG_MS = 24 * 3600000;
const PRUEFUNG_MAX_ALTER_MS = 75 * 60000;
const REPARATUREN_JE_TAG = 3;
// Als gelöst gemeldet und trotzdem wieder da: ein zweiter Versuch, danach der Betreiber.
const VERSUCHE_JE_BEFUND = 2;
const VERSUCHSFENSTER_MS = 7 * TAG_MS;
const ZEITGRENZE_MS = 2 * 3600000;
const ERGEBNISSE = ["geloest", "nichts-gefunden", "nicht-geloest", "braucht-betreiber"];

const leererMerkstand = () => ({ version: 1, gesehen: {}, versuche: [], blindSeit: null, blindGemeldet: null });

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

function neueFaelle(stand, gesehen) {
  const faelle = new Map();
  for (const modus of ["betrieb", "morgen"]) {
    const s = stand?.[modus];
    if (!s) continue;
    for (const code of s.neu) if (s.tag) faelle.set(`${s.tag}|${code}`, code);
    for (const [code, zeit] of Object.entries(s.verpasst)) if (zeit) faelle.set(`${berlinTag(Date.parse(zeit))}|${code}`, code);
  }
  return [...faelle].filter(([schluessel]) => !Object.hasOwn(gesehen, schluessel)).map(([schluessel, code]) => ({ schluessel, code }));
}

// Reine Entscheidung ohne Nebenwirkung.
function entscheide({ stand, merk, jetztMs }) {
  const tag = berlinTag(jetztMs);
  const blind = blindGrund(stand, jetztMs);
  const faelle = neueFaelle(stand, merk.gesehen);
  const versuche = merk.versuche.filter(v => jetztMs - Date.parse(v.zeit) < VERSUCHSFENSTER_MS);
  const gesperrt = code => {
    const eigene = versuche.filter(v => v.codes.includes(code));
    return eigene.length >= VERSUCHE_JE_BEFUND || eigene.some(v => v.ergebnis !== "geloest");
  };
  const reparieren = faelle.filter(f => !gesperrt(f.code));
  const melden = faelle.filter(f => gesperrt(f.code));
  const heute = versuche.filter(v => berlinTag(Date.parse(v.zeit)) === tag).length;
  const tageslimit = reparieren.length > 0 && heute >= REPARATUREN_JE_TAG;
  return { tag, blind, reparieren, melden, tageslimit, ki: reparieren.length > 0 && !tageslimit };
}

function leseErgebnis(text) {
  const status = /^ERGEBNIS=([a-z-]+)\s*$/m.exec(text || "")?.[1];
  const meldung = /^MELDUNG=(.{1,300})$/m.exec(text || "")?.[1]?.trim();
  return ERGEBNISSE.includes(status) ? { ergebnis: status, meldung: meldung || "Ohne Beschreibung." }
    : { ergebnis: "nicht-geloest", meldung: "Der KI-Lauf endete ohne klares Ergebnis." };
}

// ---- Ausführung ----

const starte = (befehl, args, opt = {}) => spawnSync(befehl, args, { encoding: "utf8", maxBuffer: 32 << 20, timeout: 60000, ...opt });
const git = (...args) => starte("git", ["-C", REPO, ...args], { timeout: 180000 });

function leseStand() {
  const lauf = starte("ssh", ["-T", "-F", "/dev/null", "-i", path.join(process.env.HOME, ".ssh/helmut_waechter"),
    "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "UpdateHostKeys=no",
    "-o", "ConnectTimeout=15", "-o", "ClearAllForwardings=yes", "root@188.245.70.6"], { input: "" });
  try { return lauf.status === 0 ? JSON.parse(lauf.stdout) : null; } catch { return null; }
}

function mitteilung(titel, text) {
  console.log(`${new Date().toISOString()} ${titel}: ${text}`);
  starte("osascript", ["-e", "on run a", "-e", "display notification (item 2 of a) with title (item 1 of a)", "-e", "end run", titel, text]);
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

function kiLauf(codes, stand) {
  const angemeldet = starte("claude", ["auth", "status"]);
  if (!/"loggedIn":\s*true/.test(angemeldet.stdout || "")) return { gestartet: false, grund: "Claude ist im Terminal nicht angemeldet." };
  if (git("fetch", "origin").status !== 0) return { gestartet: false, grund: "GitHub ist nicht erreichbar." };
  const name = `waechter-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "")}`;
  const ordner = path.join(REPO, ".claude/worktrees", name);
  if (git("worktree", "add", "-b", `claude/${name}`, ordner, "origin/main").status !== 0) return { gestartet: false, grund: "Arbeitskopie ließ sich nicht anlegen." };
  const auftrag = fs.readFileSync(path.join(__dirname, "motor-waechter-auftrag.md"), "utf8")
    .replace("{{CODES}}", codes.join(", ")).replace("{{STAND}}", JSON.stringify(stand));
  const lauf = starte("claude", ["-p", "--model", MODELL, "--effort", DENKSTUFE, "--permission-mode", "auto",
    "--output-format", "json", "--disallowedTools", "Bash(ssh:*)", "Bash(scp:*)", "Bash(git push --force:*)"],
  { cwd: ordner, input: auftrag, timeout: ZEITGRENZE_MS });
  fs.writeFileSync(path.join(ABLAGE, "laeufe", name + ".json"), lauf.stdout || String(lauf.error || lauf.stderr), { mode: 0o600 });
  let text = "";
  try { text = JSON.parse(lauf.stdout).result; } catch { /* leseErgebnis meldet den fehlenden Abschluss */ }
  // Ohne --force: Git behält eine Arbeitskopie mit offenen Änderungen. Der Branch bleibt immer.
  git("worktree", "remove", ordner);
  return { gestartet: true, name, ...leseErgebnis(text) };
}

function main(probe) {
  fs.mkdirSync(path.join(ABLAGE, "laeufe"), { recursive: true, mode: 0o700 });
  const frei = sperre();
  if (!frei) return console.log("Ein Lauf ist noch aktiv.");
  try {
    const merk = ladeMerkstand(), stand = leseStand(), jetztMs = Date.now(), jetzt = new Date(jetztMs).toISOString();
    const e = entscheide({ stand, merk, jetztMs });
    if (probe) return console.log(JSON.stringify({ probe: true, stand, entscheidung: e }, null, 1));

    if (!e.blind) merk.blindSeit = merk.blindGemeldet = null;
    else if (!merk.blindSeit) merk.blindSeit = jetzt; // Ein einzelner Aussetzer ist noch keine Meldung.
    else if (merk.blindGemeldet !== e.tag) {
      mitteilung("Helmut: Prüfung gestört", `Der Zustand des Quellenmotors ist nicht sicher lesbar (${e.blind}).`);
      merk.blindGemeldet = e.tag;
    }
    if (e.melden.length) mitteilung("Helmut: Problem weiter offen", e.melden.map(f => f.code).join(", ") + ". Bitte in Claude öffnen.");
    if (e.tageslimit) mitteilung("Helmut: Tageslimit erreicht", `Heute gab es schon ${REPARATUREN_JE_TAG} Reparaturversuche. Neu: ${e.reparieren.map(f => f.code).join(", ")}`);
    for (const f of [...e.melden, ...(e.tageslimit ? e.reparieren : [])]) merk.gesehen[f.schluessel] = jetzt;
    for (const [s, z] of Object.entries(merk.gesehen)) if (jetztMs - Date.parse(z) > 30 * TAG_MS) delete merk.gesehen[s];
    merk.versuche = merk.versuche.filter(v => jetztMs - Date.parse(v.zeit) < 30 * TAG_MS);

    if (e.ki) {
      const codes = [...new Set(e.reparieren.map(f => f.code))];
      const versuch = { zeit: jetzt, codes, ergebnis: "abgebrochen" };
      const vorher = structuredClone(merk);
      // Vor dem Start gespeichert: Ein Absturz löst keinen zweiten Versuch aus.
      merk.versuche.push(versuch);
      for (const f of e.reparieren) merk.gesehen[f.schluessel] = jetzt;
      speichereMerkstand(merk);
      const r = kiLauf(codes, stand);
      if (!r.gestartet) {
        speichereMerkstand(vorher); // Nichts gelaufen, also kein verbrauchter Versuch.
        return mitteilung("Helmut: KI nicht gestartet", r.grund);
      }
      versuch.ergebnis = r.ergebnis;
      mitteilung(["geloest", "nichts-gefunden"].includes(r.ergebnis) ? "Helmut: erledigt" : "Helmut: braucht dich", r.meldung);
    } else console.log(`${jetzt} ${e.blind ? "nicht lesbar: " + e.blind : "nichts Neues"}, keine KI.`);
    speichereMerkstand(merk);
  } finally { frei(); }
}

module.exports = { entscheide, leererMerkstand, leseErgebnis };
if (require.main === module) main(process.argv[2] === "--probe");
