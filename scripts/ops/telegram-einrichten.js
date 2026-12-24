"use strict";

// Trägt den Telegram-Bot des Betreibers als Alarmempfänger ein. Sendet keine Nachricht und startet nichts neu.
// Der Schlüssel wird verdeckt eingegeben und nie angezeigt. Er geht nur an Telegram und in die geschützte Datei.
// Aufruf vom Mac: ssh -t <server> 'sudo node /opt/helmut/app/scripts/ops/telegram-einrichten.js'
const fs = require("node:fs");
const readline = require("node:readline");
const NAME = "HELMUT_MONITORING_WEBHOOK_URL";
const ZEILE = new RegExp(`^\\s*(export\\s+)?${NAME}\\s*=`);
const SCHLUESSEL = /^\d{6,}:[A-Za-z0-9_-]{30,}$/;

// Nur private Chats, in denen jemand den Bot gestartet hat.
function chats(updates) {
  const gefunden = new Map();
  for (const u of Array.isArray(updates) ? updates : []) {
    const m = u?.message;
    if (m?.chat?.type === "private" && Number.isSafeInteger(m.chat.id) && m.chat.id > 0 && /^\/start\b/.test(m.text || ""))
      gefunden.set(m.chat.id, String(m.chat.first_name || "ohne Namen").replace(/[^\p{L}\p{N} .-]/gu, "").slice(0, 40));
  }
  return [...gefunden].map(([id, name]) => ({ id, name }));
}

function setzeZeile(inhalt, wert) {
  const zeilen = inhalt.split("\n"), treffer = zeilen.filter(z => ZEILE.test(z)).length;
  if (treffer > 1) throw Error("Der Empfänger steht mehrfach in der Datei. Bitte zuerst bereinigen.");
  if (treffer) return zeilen.map(z => ZEILE.test(z) ? `${NAME}=${wert}` : z).join("\n");
  return inhalt + (inhalt && !inhalt.endsWith("\n") ? "\n" : "") + `${NAME}=${wert}\n`;
}

// Gleiche Rechte und gleicher Besitzer. Hat sich die Datei inzwischen geändert, wird nichts geschrieben.
function schreibe(datei, vorher, nachher) {
  const st = fs.statSync(datei), neu = `${datei}.neu-${process.pid}`, sicherung = `${datei}.vor-telegram`;
  try {
    fs.writeFileSync(neu, nachher, { mode: 0o600, flag: "wx" });
    fs.chownSync(neu, st.uid, st.gid); fs.chmodSync(neu, st.mode & 0o777);
    if (fs.readFileSync(datei, "utf8") !== vorher) throw Error("Die Datei wurde gerade von jemand anderem geändert. Bitte erneut starten.");
    fs.writeFileSync(sicherung, vorher, { mode: 0o600 }); fs.chmodSync(sicherung, 0o600);
    fs.renameSync(neu, datei);
  } finally { fs.rmSync(neu, { force: true }); }
}

async function richteEin({ datei, frage, sage, fetch = globalThis.fetch }) {
  const vorher = fs.readFileSync(datei, "utf8");
  const schluessel = (await frage("Schlüssel von @BotFather einfügen und Enter drücken (bleibt unsichtbar): ", true)).trim();
  if (!SCHLUESSEL.test(schluessel)) throw Error("Das sieht nicht wie ein Telegram-Schlüssel aus.");
  const telegram = async methode => {
    let antwort;
    // Fehlertexte können die Adresse mit dem Schlüssel enthalten und bleiben deshalb draußen.
    try { antwort = await (await fetch(`https://api.telegram.org/bot${schluessel}/${methode}`, { redirect: "error", signal: AbortSignal.timeout(10000) })).json(); }
    catch { throw Error("Telegram ist vom Server aus nicht erreichbar."); }
    if (antwort?.ok !== true) throw Error(`Telegram lehnt den Schlüssel ab (${Number(antwort?.error_code) || "ohne Code"}).`);
    return antwort.result;
  };
  const bot = await telegram("getMe");
  sage(`Bot gefunden: @${String(bot?.username || "").replace(/\W/g, "")}`);
  const offen = chats(await telegram("getUpdates"));
  if (!offen.length) throw Error("Der Bot kennt Sie noch nicht. Bitte ihm in Telegram /start schreiben und dieses Programm erneut starten.");
  let ziel = null;
  for (const c of offen) if (/^j(a)?$/i.test((await frage(`Meldungen an „${c.name}“ schicken? (j/n) `, false)).trim())) { ziel = c; break; }
  if (!ziel) throw Error("Kein Empfänger gewählt. Es wurde nichts geändert.");
  const ersetzt = vorher.split("\n").some(z => ZEILE.test(z) && !/=\s*(""|'')?\s*$/.test(z));
  if (ersetzt && !/^j(a)?$/i.test((await frage("Es ist schon ein Empfänger eingetragen. Ersetzen? (j/n) ", false)).trim()))
    throw Error("Abgebrochen. Es wurde nichts geändert.");
  schreibe(datei, vorher, setzeZeile(vorher, `https://api.telegram.org/bot${schluessel}/sendMessage?chat_id=${ziel.id}`));
  sage("Eingetragen. Es wurde noch keine Nachricht gesendet.");
}

function frageAmTerminal(text, verdeckt) {
  return new Promise((fertig, abbruch) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true, historySize: 0 });
    let beantwortet = false;
    rl.question(text, antwort => { beantwortet = true; rl.close(); if (verdeckt) process.stdout.write("\n"); fertig(antwort); });
    // Erst nach der Frage stummschalten, damit nur die Eingabe unsichtbar bleibt.
    if (verdeckt) rl._writeToOutput = () => {};
    rl.on("close", () => { if (!beantwortet) abbruch(Error("Abgebrochen. Es wurde nichts geändert.")); });
  });
}

if (require.main === module) {
  if (!process.stdin.isTTY) { console.error("Bitte in einem Terminal starten (ssh -t)."); process.exit(1); }
  richteEin({ datei: "/etc/helmut/app.env", frage: frageAmTerminal, sage: t => console.log(t) })
    .catch(error => { console.error(error.code ? `Datei nicht nutzbar (${error.code}).` : error.message); process.exitCode = 1; });
}

module.exports = { chats, setzeZeile, richteEin };
