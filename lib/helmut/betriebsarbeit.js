"use strict";

const { AsyncLocalStorage } = require("node:async_hooks");

const arbeit = new AsyncLocalStorage();
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

function unklar() {
  const lauf = arbeit.getStore();
  if (lauf) lauf.unklar = true;
}

function ausgabeAbschluss(result) {
  return (result?.ok === true && result.uebersprungen === true)
    || (result?.ausgabeAbgeschlossen === true && result.lauftelemetrie?.gespeichert === true);
}

function dienstAufruf(pfad, optionen) {
  // Ein Hosted-Büroauftrag behält seine Mandatsbindung. Nur die beiden
  // technischen Sperroperationen verlassen den Benutzerkontext.
  return require("./op03-runtime").withRequest(() => require("./storage").supabaseRequest(pfad, optionen));
}

function nichtBegonnen() {
  return Object.assign(new Error("Betriebsarbeit konnte nicht sicher reserviert werden."), {
    statusCode: 503,
    code: "betriebsarbeit-nicht-begonnen"
  });
}

function isolierterDateispeicher() {
  return process.env.HELMUT_LOKALER_SCHUTZ === "aktiv" && process.env.HELMUT_STORAGE_BACKEND === "local";
}

function verlangeAufnahme() {
  if (!arbeit.getStore() && !isolierterDateispeicher()) throw nichtBegonnen();
}

async function fuehreAus(weg, fn, { request, abschluss = () => true } = {}) {
  if (arbeit.getStore()) return fn();
  // Der bestehende Offline-Runner kann ausschließlich isolierte Ziele sehen.
  // Normale lokale Dateispeicher-Tests benötigen keinen PostgREST-Vertrag.
  if (!request && isolierterDateispeicher()) return fn();
  const rpc = (name, args) => (request || dienstAufruf)("/rest/v1/rpc/" + name, {
    method: "POST", body: JSON.stringify(args), timeoutMs: 2000, redirect: "error"
  });

  let antwort;
  try { antwort = await rpc("helmut_betriebsarbeit_beginne", { p_weg: weg }); }
  catch { throw nichtBegonnen(); }
  const marker = Array.isArray(antwort) && antwort.length === 1 ? antwort[0] : null;
  if (typeof marker?.kennung !== "string" || !UUID.test(marker.kennung)
      || typeof marker.token !== "string" || !UUID.test(marker.token)) throw nichtBegonnen();

  const lauf = { unklar: false };
  let geloest = false;
  try {
    const ergebnis = await arbeit.run(lauf, fn);
    if (!lauf.unklar && abschluss(ergebnis)) {
      // Bei Transportverlust kann die Rückgabe committed sein oder der Marker
      // bestehen bleiben. In beiden Fällen wird kein fremder Marker gelöst.
      geloest = await rpc("helmut_betriebsarbeit_beende", {
        p_weg: weg, p_kennung: marker.kennung, p_token: marker.token
      }).catch(() => false) === true;
    }
    return ergebnis;
  } finally {
    if (!geloest) console.warn(JSON.stringify({ ereignis: "betriebsarbeit-ende-unbestaetigt", weg }));
  }
}

module.exports = { fuehreAus, unklar, ausgabeAbschluss, verlangeAufnahme };
