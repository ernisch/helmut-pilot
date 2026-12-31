"use strict";

// Kontoschutz: Der letzte anmeldbare Administrator bleibt erhalten.
//
// Lebender Nachfolger der an einen festen Arbeitsbereich gebundenen Einmal-Belege
// vom 04.11.2026 (Sprint D/D2). Geprueft wird die Schranke in
// lib/helmut/accounts.js (updateUser) gegen den heutigen Code:
//  - Statusentzug, Aktiv-Entzug und Rollenwechsel des letzten anmeldbaren
//    Administrators werden mit 409 abgewiesen, der Kontostand bleibt unveraendert
//  - gesperrte oder nur eingeladene Administratoren zaehlen nicht als Ersatz
//  - mit einem zweiten anmeldbaren Administrator sind Entzug und Rollenwechsel erlaubt
//  - von zwei gleichzeitigen Entzugsversuchen gewinnt genau einer
//  - "deaktiviert" zusammen mit active:true gibt keinen Zugang frei (Befund D-01)
// Lokales Backend, Store-Hermetik wie admin-nutzer-loeschen-test.js. Kein Netz, keine KI.

const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");

process.env.HELMUT_AUTH_MODE = "accounts";
process.env.HELMUT_STORAGE_BACKEND = "local";
process.env.HELMUT_STORE_CACHE_MS = "0";
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.HELMUT_V3_STORE;

// Store-Hermetik: lokale Daten sichern und am Ende wiederherstellen.
const dataDir = path.join(root, ".helmut-data");
const authFile = path.join(dataDir, "auth.json");
const snapshots = new Map();
if (fs.existsSync(dataDir)) {
  for (const f of fs.readdirSync(dataDir)) snapshots.set(f, fs.readFileSync(path.join(dataDir, f)));
}
function restoreStore() {
  try {
    if (!fs.existsSync(dataDir)) return;
    for (const f of fs.readdirSync(dataDir)) { if (!snapshots.has(f)) fs.unlinkSync(path.join(dataDir, f)); }
    for (const [f, buf] of snapshots) fs.writeFileSync(path.join(dataDir, f), buf);
  } catch (_) { /* best effort */ }
}
process.on("exit", restoreStore);

const accounts = require("../lib/helmut/accounts");
const storage = require("../lib/helmut/storage");

let pass = 0, fail = 0;
function check(name, cond, detail = "") {
  if (cond) { pass += 1; console.log(`PASS  ${name}`); }
  else { fail += 1; console.log(`FAIL  ${name}${detail ? "  -- " + detail : ""}`); }
}

const PASSWORT = "Synthetischer-Schutz-2026!";
const SPERRTEXT = "Der letzte anmeldbare Administrator muss erhalten bleiben.";
let laufnummer = 0;

// Jede Gruppe beginnt mit einem leeren Kontenbestand, damit die Zahl der
// anmeldbaren Administratoren exakt ist.
function leererBestand() {
  try { fs.unlinkSync(authFile); } catch (_) { /* existierte nicht */ }
}
function admin(zusatz = {}) {
  laufnummer += 1;
  return accounts.createUser({
    name: `Synthetischer Admin ${laufnummer}`,
    email: `letzter-admin-${laufnummer}@example.invalid`,
    role: "admin", password: PASSWORT, ...zusatz
  });
}
const anmeldbar = (u) => u.role === "admin" && u.active !== false
  && !["deaktiviert", "gekuendigt"].includes(u.status) && Boolean(u.passwordHash && u.passwordSalt);
async function anmeldbareAdmins() {
  return ((await storage.readAuthStore()).users || []).filter(anmeldbar).length;
}
async function nutzer(id) {
  return ((await storage.readAuthStore()).users || []).find((u) => u.id === id);
}
async function versuch(id, patch) {
  try { return { ok: true, user: await accounts.updateUser(id, patch) }; }
  catch (error) { return { ok: false, status: error.statusCode || error.status, message: error.message }; }
}

(async () => {
  // 1 · Einziger Administrator: jeder Entzugsweg wird abgewiesen.
  for (const [name, patch] of [
    ["Status deaktiviert", { status: "deaktiviert" }],
    ["Status gekuendigt", { status: "gekuendigt" }],
    ["Aktiv-Entzug", { active: false }],
    ["Rollenwechsel", { role: "referent" }]
  ]) {
    leererBestand();
    const a = await admin();
    const vorher = await nutzer(a.id);
    const r = await versuch(a.id, patch);
    const nachher = await nutzer(a.id);
    check(`1 · letzter Administrator: ${name} wird mit 409 abgewiesen`,
      !r.ok && r.status === 409 && r.message === SPERRTEXT, JSON.stringify(r));
    check(`1 · letzter Administrator: ${name} laesst den Kontostand unveraendert`,
      nachher.role === "admin" && nachher.active !== false && nachher.status === vorher.status
      && nachher.updatedAt === vorher.updatedAt && await anmeldbareAdmins() === 1,
      JSON.stringify({ role: nachher.role, active: nachher.active, status: nachher.status }));
  }

  // 2 · Gesperrte und nur eingeladene Administratoren sind kein Ersatz.
  leererBestand();
  {
    const a = await admin();
    await admin({ active: false });
    await accounts.createUser({ name: "Synthetisch eingeladener Admin", email: "letzter-admin-eingeladen@example.invalid", role: "admin" });
    const bestand = (await storage.readAuthStore()).users.filter((u) => u.role === "admin").length;
    check("2 · Ausgangslage: drei Administratorkonten, genau eines anmeldbar",
      bestand === 3 && await anmeldbareAdmins() === 1, `konten=${bestand}`);
    const r = await versuch(a.id, { status: "gekuendigt" });
    check("2 · gesperrte/eingeladene Administratoren ersetzen den letzten anmeldbaren nicht",
      !r.ok && r.status === 409 && r.message === SPERRTEXT && await anmeldbareAdmins() === 1, JSON.stringify(r));
  }

  // 3 · Mit zweitem anmeldbarem Administrator ist der Entzug erlaubt, danach wieder gesperrt.
  leererBestand();
  {
    const a = await admin();
    const b = await admin();
    const sperre = await versuch(b.id, { status: "deaktiviert" });
    const rolle = await versuch(b.id, { role: "referent" });
    check("3 · mit verbleibendem anmeldbarem Administrator sind Entzug und Rollenwechsel erlaubt",
      sperre.ok && rolle.ok && await anmeldbareAdmins() === 1, JSON.stringify({ sperre, rolle }));
    const letzter = await versuch(a.id, { status: "deaktiviert" });
    check("3 · danach ist der verbliebene Administrator wieder geschuetzt",
      !letzter.ok && letzter.status === 409 && await anmeldbareAdmins() === 1, JSON.stringify(letzter));
  }

  // 4 · Gleichzeitiger Entzug zweier Administratoren: genau einer gewinnt.
  for (const [name, patch] of [["Status", { status: "deaktiviert" }], ["Rolle", { role: "referent" }]]) {
    leererBestand();
    const a = await admin();
    const b = await admin();
    const ergebnisse = await Promise.all([versuch(a.id, patch), versuch(b.id, patch)]);
    const erfolge = ergebnisse.filter((r) => r.ok).length;
    const abgewiesen = ergebnisse.filter((r) => !r.ok && r.status === 409 && r.message === SPERRTEXT).length;
    check(`4 · gleichzeitiger Entzug (${name}): genau eine Aenderung gelingt, eine wird mit 409 abgewiesen`,
      erfolge === 1 && abgewiesen === 1, JSON.stringify(ergebnisse.map((r) => r.ok ? 200 : r.status)));
    check(`4 · gleichzeitiger Entzug (${name}): ein Administrator bleibt anmeldbar`,
      await anmeldbareAdmins() === 1);
  }

  // 5 · Unkritische Aenderungen am letzten Administrator bleiben moeglich.
  leererBestand();
  {
    const a = await admin();
    const r = await versuch(a.id, { name: "Synthetischer Admin umbenannt" });
    check("5 · Namensaenderung am letzten Administrator ist erlaubt",
      r.ok && r.user.name === "Synthetischer Admin umbenannt" && await anmeldbareAdmins() === 1, JSON.stringify(r));
  }

  // 6 · Widerspruechliche Angabe: "deaktiviert" und zugleich active:true gibt keinen Zugang frei.
  leererBestand();
  {
    await admin();
    const r0 = await accounts.createUser({ name: "Synthetischer Referent", email: "letzter-admin-referent@example.invalid", role: "referent", password: PASSWORT });
    const r = await versuch(r0.id, { status: "deaktiviert", active: true });
    const nachher = await nutzer(r0.id);
    check("6 · deaktiviert zusammen mit active:true wird mit 400 abgewiesen",
      !r.ok && r.status === 400, JSON.stringify(r));
    check("6 · der Widerspruch hinterlaesst kein deaktiviertes, aber aktives Konto",
      !(nachher.status === "deaktiviert" && nachher.active !== false),
      JSON.stringify({ status: nachher.status, active: nachher.active }));
    const sperre = await versuch(r0.id, { status: "deaktiviert" });
    const gesperrt = await nutzer(r0.id);
    check("6 · Status deaktiviert sperrt das Konto (active:false)",
      sperre.ok && gesperrt.status === "deaktiviert" && gesperrt.active === false, JSON.stringify(sperre));
    const frei = await versuch(r0.id, { active: true });
    check("6 · ein deaktiviertes Konto wird nicht ueber active:true freigegeben",
      !frei.ok && frei.status === 400 && (await nutzer(r0.id)).active === false, JSON.stringify(frei));
  }

  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
