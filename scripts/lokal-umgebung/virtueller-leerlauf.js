"use strict";

const { setImmediate: naechsterUmlauf } = require("node:timers/promises");

// Parallele Leerlaufintervalle werden anhand ihrer absoluten Zielzeit vereinigt.
// Nach jedem Sprung liest der Worker den unveränderten Queue-/Leasezustand neu.
function virtuellerLeerlauf(uhr, messung) {
  return async ms => {
    const ziel = uhr.now() + ms;
    messung.leerlaufAnzahl++;
    await naechsterUmlauf();
    const sprung = ziel - uhr.now();
    if (sprung > 0) {
      uhr.setze(ziel);
      messung.virtuellerLeerlaufMs += sprung;
    }
  };
}

module.exports = { virtuellerLeerlauf };
