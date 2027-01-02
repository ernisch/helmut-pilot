"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { AsyncLocalStorage } = require("node:async_hooks");

const HOST_PFAD = "/var/lib/helmut-release";
const PROTOKOLL = "1";
const kontext = new AsyncLocalStorage();

class Gesperrt extends Error {
  constructor() { super("release-wartung"); }
}

function pfad(env = process.env) {
  return env.HELMUT_RELEASE_WARTUNG || (fs.existsSync(HOST_PFAD) ? HOST_PFAD : null);
}

function pruefe(env = process.env) {
  const basis = pfad(env);
  if (!basis) return null;
  try {
    if (fs.readFileSync(path.join(basis, "protokoll"), "utf8") === PROTOKOLL + "\n"
        && fs.lstatSync(path.join(basis, "arbeit", String(process.getuid()))).isDirectory()) return basis;
  } catch { /* Ohne lesbaren gemeinsamen Zustand keine Zulassung. */ }
  throw Error("release-wartung-protokoll-fehlt");
}

function istGesperrt(basis = pruefe()) {
  if (!basis) return false;
  try { fs.lstatSync(path.join(basis, "gesperrt")); return true; }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  // Ohne gebundene Bestätigung des Erstpaars bleibt die Zulassung auch dann
  // geschlossen, wenn der Updater das explizite Tor noch nicht angelegt hat.
  try { return !fs.lstatSync(path.join(basis, "erststart-bestaetigt")).isDirectory(); }
  catch (error) { if (error.code === "ENOENT") return true; throw error; }
}

function syncVerzeichnis(dir) {
  const fd = fs.openSync(dir, "r");
  try { fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
}

function verfolge(promise) {
  const lauf = kontext.getStore();
  if (!lauf) return promise;
  const ende = Promise.resolve(promise).then(() => {}, () => {});
  lauf.offen.add(ende);
  ende.then(() => lauf.offen.delete(ende));
  return promise;
}

function wirkungUnklar(grund, schreibversuch = grund) {
  const lauf = kontext.getStore();
  if (lauf) lauf.unklar.set(schreibversuch, grund);
}

function wirkungBestaetigt(schreibversuch) {
  if (typeof schreibversuch === "symbol") kontext.getStore()?.unklar.delete(schreibversuch);
}

// Ein Marker ohne laufende Arbeit hält jeden Release auf, bis ihn ein Mensch klärt. Keine Arbeit dauert annähernd eine Stunde.
// Gelesen wird nur das eigene Verzeichnis. Zurück geht nur der Zeitpunkt, kein Name.
const ALT_NACH_MS = 60 * 60000;
function alterMarkerSeit(jetztMs, env = process.env) {
  const basis = pruefe(env);
  if (!basis) return null;
  const dir = path.join(basis, "arbeit", String(process.getuid()));
  const zeiten = fs.readdirSync(dir).map(name => {
    try { return fs.lstatSync(path.join(dir, name)).mtimeMs; }
    catch (error) { if (error.code === "ENOENT") return Infinity; throw error; }
  });
  const seit = Math.min(...zeiten);
  return jetztMs - seit > ALT_NACH_MS ? seit : null;
}

// Bleibt das Tor nach einem abgebrochenen Release zu, vertagt sich auch die Überwachung selbst.
function torSeitLangemZu(jetztMs, env = process.env) {
  const basis = pfad(env);
  try { return Boolean(basis) && jetztMs - fs.lstatSync(path.join(basis, "gesperrt")).mtimeMs > ALT_NACH_MS; }
  catch { return false; }
}

async function arbeiten(art, ausfuehren) {
  if (kontext.getStore()) return ausfuehren();
  let basis;
  try { basis = pruefe(); }
  catch { throw new Gesperrt(); }
  if (!basis) return ausfuehren();
  let dir, marker;
  try {
    if (istGesperrt(basis)) throw new Gesperrt();
    dir = path.join(basis, "arbeit", String(process.getuid()));
    marker = path.join(dir, `${art}-${process.pid}-${randomUUID()}`);
    fs.closeSync(fs.openSync(marker, "wx", 0o600));
    syncVerzeichnis(dir);
    // Veröffentlichung vor der zweiten Sperrprüfung. Jeder zugelassene
    // Schreiber ist deshalb schon sichtbar, wenn der Updater das Tor schließt.
    if (istGesperrt(basis)) {
      fs.unlinkSync(marker);
      syncVerzeichnis(dir);
      throw new Gesperrt();
    }
  } catch {
    // Ein möglicherweise schon angelegter Marker ohne bestätigte Freigabe
    // bleibt im Zweifelsfall für die read-only Klärung erhalten.
    throw new Gesperrt();
  }

  const lauf = { offen: new Set(), unklar: new Map() };
  try { return await kontext.run(lauf, ausfuehren); }
  finally {
    while (lauf.offen.size) await Promise.all(lauf.offen);
    if (lauf.unklar.size) {
      console.error(JSON.stringify({ ereignis: "release-wartung-wirkung-unklar",
        marker: path.basename(marker), gruende: [...new Set(lauf.unklar.values())] }));
    } else {
      fs.unlinkSync(marker);
      syncVerzeichnis(dir);
    }
  }
}

module.exports = { Gesperrt, PROTOKOLL, pruefe, istGesperrt, arbeiten, alterMarkerSeit, torSeitLangemZu, verfolge, wirkungUnklar, wirkungBestaetigt };
