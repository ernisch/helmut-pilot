"use strict";

// Messhilfe fuer den App-Start (08.12.2026): zaehlt Datenbankaufrufe und summiert Wartezeit auf die
// Anfragegrenze sowie Netz-/Lesezeit. Nur Zahlen, keine Pfade, Inhalte oder IDs. Ausserhalb eines
// Kontexts inert. Die Millisekunden sind SUMMEN ueber parallele Aufrufe, keine Wanduhrzeit.
const { AsyncLocalStorage } = require("node:async_hooks");
const kontexte = new AsyncLocalStorage();

const neu = () => ({ anzahl: 0, wartenMs: 0, netzMs: 0 });
const mitZaehler = (zaehler, aktion) => kontexte.run(zaehler, aktion);
const aktuell = () => kontexte.getStore() || null;
function buche(zaehler, wartenMs, netzMs) {
  if (!zaehler) return;
  zaehler.anzahl++; zaehler.wartenMs += Math.max(0, wartenMs); zaehler.netzMs += Math.max(0, netzMs);
}
function serverTiming(zaehler) {
  return [`db-anzahl;dur=${zaehler.anzahl}`, `db-warten;dur=${Math.round(zaehler.wartenMs)}`,
    `db-netz;dur=${Math.round(zaehler.netzMs)}`];
}
module.exports = { neu, mitZaehler, aktuell, buche, serverTiming };
