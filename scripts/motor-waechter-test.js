"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { entscheide, leererMerkstand, leseErgebnis } = require("../infra/mac/motor-waechter");
const { auszug } = require("../infra/hetzner/waechter-stand");
const WAECHTER = path.join(__dirname, "../infra/mac/motor-waechter.js");

const T = Date.parse("2026-12-30T13:20:00Z"); // 14:20 Uhr Berlin
const TAG = "2026-12-30";
const modus = (neu = [], x = {}) => ({ tag: TAG, neu, bekannt: neu, verpasst: {}, offen: neu, gelaufen: new Date(T - 8 * 60000).toISOString(), ...x });
const stand = (neu, x) => ({ version: 1, jetzt: new Date(T).toISOString(), betrieb: modus(neu, x), morgen: modus() });
const merk = (x = {}) => ({ ...leererMerkstand(), ...x });
const versuch = (ergebnis, vorStunden, code = "quellenlauf-fehlgeschlagen") =>
  ({ zeit: new Date(T - vorStunden * 3600000).toISOString(), codes: [code], ergebnis });

test("ruhiger Betrieb startet keine KI, auch nicht bei bekannten offenen Befunden", () => {
  assert.equal(entscheide({ stand: stand([]), merk: merk(), jetztMs: T }).ki, false);
  const bekannt = stand([], { bekannt: ["auftraege-terminal-offen"], offen: ["auftraege-terminal-offen"] });
  assert.equal(entscheide({ stand: bekannt, merk: merk(), jetztMs: T }).ki, false);
});

test("ein neuer Befund startet genau eine Reparatur", () => {
  const s = stand(["quellenlauf-fehlgeschlagen"]);
  const e = entscheide({ stand: s, merk: merk(), jetztMs: T });
  assert.equal(e.ki, true);
  assert.deepEqual(e.reparieren.map(f => f.code), ["quellenlauf-fehlgeschlagen"]);
  const gesehen = Object.fromEntries(e.reparieren.map(f => [f.schluessel, new Date(T).toISOString()]));
  assert.equal(entscheide({ stand: s, merk: merk({ gesehen }), jetztMs: T }).ki, false);
});

test("ein nicht zugestellter Alarm geht nicht verloren", () => {
  const s = stand([], { verpasst: { "serverfehler-im-letzten-stundenfenster": new Date(T).toISOString() } });
  assert.equal(entscheide({ stand: s, merk: merk(), jetztMs: T }).ki, true);
});

test("gescheiterte Reparatur wird gemeldet statt wiederholt", () => {
  for (const ergebnis of ["nicht-geloest", "braucht-betreiber", "abgebrochen"]) {
    const e = entscheide({ stand: stand(["quellenlauf-fehlgeschlagen"]), merk: merk({ versuche: [versuch(ergebnis, 30)] }), jetztMs: T });
    assert.equal(e.ki, false);
    assert.equal(e.melden.length, 1);
  }
});

test("als gelöst gemeldet und wieder da: ein zweiter Versuch, dann der Betreiber", () => {
  const s = stand(["quellenlauf-fehlgeschlagen"]);
  assert.equal(entscheide({ stand: s, merk: merk({ versuche: [versuch("geloest", 30)] }), jetztMs: T }).ki, true);
  const e = entscheide({ stand: s, merk: merk({ versuche: [versuch("geloest", 60), versuch("geloest", 30)] }), jetztMs: T });
  assert.equal(e.ki, false);
  assert.equal(e.melden.length, 1);
});

test("Tageslimit begrenzt Reparaturen", () => {
  const versuche = [1, 2, 3].map(h => versuch("geloest", h, "anderer-befund"));
  const e = entscheide({ stand: stand(["lease-abgelaufen"]), merk: merk({ versuche }), jetztMs: T });
  assert.equal(e.ki, false);
  assert.equal(e.tageslimit, true);
});

test("unlesbar, unvollständig oder veraltet ist nie in Ordnung", () => {
  const b = s => entscheide({ stand: s, merk: merk(), jetztMs: T }).blind;
  assert.equal(b(null), "zugang");
  assert.equal(b({ ...stand([]), morgen: null }), "stand-unvollstaendig");
  assert.equal(b(stand([], { offen: null })), "stand-unvollstaendig");
  assert.equal(b(stand([], { gelaufen: new Date(T - 80 * 60000).toISOString() })), "pruefung-steht");
  assert.equal(b(stand([], { gelaufen: "unsinn" })), "pruefung-steht");
  assert.equal(b(stand([])), null);
});

test("ein Abschluss ohne klares Ergebnis gilt nicht als gelöst", () => {
  assert.equal(leseErgebnis("Alles prima gelöst.").ergebnis, "nicht-geloest");
  assert.equal(leseErgebnis("ERGEBNIS=super\nMELDUNG=x").ergebnis, "nicht-geloest");
  assert.deepEqual(leseErgebnis("Text\nERGEBNIS=geloest\nMELDUNG=Der Abruf läuft wieder."), { ergebnis: "geloest", meldung: "Der Abruf läuft wieder." });
});

test("der Server gibt nur Codes und Zeitpunkte heraus", () => {
  const a = auszug({ gemeldet: { tag: TAG, codes: ["lease-abgelaufen", "Max Muster <a@b.de>"] }, bekannt: { "https://geheim": TAG },
    verpasst: { "lease-abgelaufen": "2026-12-30T10:00:00Z" }, zustellung: { reason: "geheim" } });
  assert.deepEqual(a, { tag: TAG, neu: ["lease-abgelaufen"], bekannt: [], verpasst: { "lease-abgelaufen": "2026-12-30T10:00:00.000Z" } });
});

// Ganzer Ablauf mit nachgestellten Programmen: kein Server, keine KI, kein GitHub.
function ablauf({ codes, ergebnis = "ERGEBNIS=geloest\nMELDUNG=Behoben.", angemeldet = true }) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "waechter-"));
  const bin = path.join(home, "bin"), ablage = path.join(home, "Library/Application Support/Helmut-Waechter");
  fs.mkdirSync(bin); fs.mkdirSync(ablage, { recursive: true });
  const jetzt = new Date();
  const tag = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(jetzt);
  const m = neu => ({ tag, neu, bekannt: neu, verpasst: {}, offen: neu, gelaufen: jetzt.toISOString() });
  const programm = (name, js) => fs.writeFileSync(path.join(bin, name), `#!${process.execPath}\nconst a=process.argv.slice(2),fs=require("fs");` +
    `fs.appendFileSync(${JSON.stringify(path.join(home, "aufrufe"))},${JSON.stringify(name)}+" "+a.join(" ")+"\\n");${js}`, { mode: 0o755 });
  programm("ssh", `console.log(${JSON.stringify(JSON.stringify({ version: 1, betrieb: m(codes), morgen: m([]) }))})`);
  programm("git", `if(a[2]==="worktree"&&a[3]==="add")fs.mkdirSync(a[6],{recursive:true})`); programm("osascript", "");
  programm("claude", `if(a[0]==="auth")console.log('{"loggedIn": ${angemeldet}}');else console.log(${JSON.stringify(JSON.stringify({ result: ergebnis }))})`);
  fs.writeFileSync(path.join(ablage, "merkstand.json"), JSON.stringify(leererMerkstand()));
  const laufe = () => {
    fs.rmSync(path.join(home, "aufrufe"), { force: true });
    const r = spawnSync(process.execPath, [WAECHTER], { env: { HOME: home, PATH: bin, HELMUT_WAECHTER_REPO: path.join(home, "repo") }, cwd: home, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const aufrufe = fs.readFileSync(path.join(home, "aufrufe"), "utf8");
    return { ki: aufrufe.split("\n").filter(z => z.startsWith("claude -p")).length, aufrufe,
      merk: JSON.parse(fs.readFileSync(path.join(ablage, "merkstand.json"), "utf8")) };
  };
  return { laufe, ende: () => fs.rmSync(home, { recursive: true, force: true }) };
}

test("Ablauf: Befund startet die KI einmal, der nächste Lauf nicht mehr", () => {
  const a = ablauf({ codes: ["quellenlauf-fehlgeschlagen"] });
  try {
    const erster = a.laufe();
    assert.equal(erster.ki, 1);
    assert.equal(erster.merk.versuche[0].ergebnis, "geloest");
    assert.match(erster.aufrufe, /osascript.*Behoben\./);
    assert.equal(a.laufe().ki, 0);
  } finally { a.ende(); }
});

test("Ablauf: ruhiger Lauf ruft Claude gar nicht auf", () => {
  const a = ablauf({ codes: [] });
  try { assert.doesNotMatch(a.laufe().aufrufe, /^claude/m); } finally { a.ende(); }
});

test("Ablauf: fehlende Anmeldung verbraucht keinen Versuch", () => {
  const a = ablauf({ codes: ["quellenlauf-fehlgeschlagen"], angemeldet: false });
  try {
    const r = a.laufe();
    assert.equal(r.ki, 0);
    assert.equal(r.merk.versuche.length, 0);
    assert.deepEqual(r.merk.gesehen, {});
    assert.match(r.aufrufe, /osascript.*nicht angemeldet/);
  } finally { a.ende(); }
});
