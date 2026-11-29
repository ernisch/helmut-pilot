"use strict";

// Bewusste Abschluesse (Relevanzfenster, Warteschlangen-Obergrenze, entfallener
// Quellenbedarf) sind keine Fehler. Echte Fehler bleiben sichtbar.
// Nur lokale Ersatzantworten; keine DB, kein Netz, keine Modellaufrufe.
const A = require("node:assert/strict");
const { istGewolltGeschlossen } = require("../lib/helmut/quellen-abschluss");
const P = require("../lib/helmut/scalable-pipeline");
const W = require("../lib/helmut/worker-betrieb");

async function ausgang(fehler) {
  return P.fuehreAuftragAus({
    auftrag: { id: "synthetisch", job_type: "document_understanding", attempts: 3, max_attempts: 3, payload: {} },
    besitzer: "synthetisch",
    deps: {
      env: {}, now: () => Date.now(),
      handler: { document_understanding: async () => { throw Error(fehler); } },
      finish: async () => ({ verfuegbar: true, uebernommen: true, neuerStatus: "fehlgeschlagen" })
    }
  });
}

(async () => {
  for (const [text, erwartet] of [
    ["nicht-mehr-relevant", true],
    ["nicht-mehr-relevant: ausserhalb-des-relevanzfensters", true],
    ["nicht-mehr-relevant: altbestand-vor-tagesbetrieb-20261129", true],
    [" NICHT-MEHR-RELEVANT: grossschreibung ", true],
    ["nicht-aufgenommen: warteschlangen-obergrenze", true],
    ["quellenbedarf-entfallen", false],
    ["quellenbedarf-entfallen: quelle-entfernt", false],
    [null, false],
    ["", false],
    ["nicht-mehr-relevant-aehnlich", false],
    ["nicht-aufgenommen: andere-ursache", false],
    ["nicht-aufgenommen: warteschlangen-obergrenzeX", false],
    ["payload-ungueltig", false],
    ["artikel-eingangsfehler: quellenstand-nicht-bestaetigt", false],
    ["verstehen-uebersprungen-dauerhaft: budget-nicht-verfuegbar seit 49 h", false],
    ["artikel-abseits: artikelbereich-mehrdeutig-oder-fehlend", false]
  ]) A.equal(istGewolltGeschlossen(text), erwartet, String(text));

  for (const [fehler, ausgangErwartet, gewollt, endgueltig] of [
    ["nicht-mehr-relevant", "gewollt-geschlossen", 1, 0],
    ["nicht-mehr-relevant: altbestand-vor-tagesbetrieb-20261129", "gewollt-geschlossen", 1, 0],
    ["nicht-aufgenommen: warteschlangen-obergrenze", "gewollt-geschlossen", 1, 0],
    ["payload-ungueltig", "endgueltig-fehlgeschlagen", 0, 1],
    ["artikel-eingangsfehler: quellenstand-nicht-bestaetigt", "endgueltig-fehlgeschlagen", 0, 1]
  ]) {
    const r = await ausgang(fehler);
    A.equal(r.ausgang, ausgangErwartet, fehler);
    A.equal(r.bilanz.gewolltGeschlossen, gewollt, fehler);
    A.equal(r.bilanz.endgueltigFehlgeschlagen, endgueltig, fehler);
    A.equal(r.bilanz.nachTyp.document_understanding.gewolltGeschlossen, gewollt, fehler);
  }

  const phase = (extra = {}) => ({ verfuegbar: true, reserviert: 3, erledigt: 1, wiederholt: 1,
    endgueltigFehlgeschlagen: 0, gewolltGeschlossen: 1, zurueckgestellt: 0,
    stapelrestZurueckgegeben: 0, leaseVerloren: 0, nichtUebernommen: 0,
    zurueckstellungNichtVerfuegbar: 0, stapelrestNichtZurueckgegeben: 0, ...extra });
  A.equal(W.phasenAusgangBestaetigt(phase()), true, "gewollte Schliessung schliesst die Reservation ab");
  A.equal(W.phasenAusgangBestaetigt(phase({ gewolltGeschlossen: 0 })), false, "unerklaerte Differenz bleibt offen");
  A.equal(W.phasenAusgangBestaetigt(phase({ endgueltigFehlgeschlagen: 1, erledigt: 0 })), true,
    "echter Fehler ist ebenfalls ein vollstaendiger Abschluss");
  A.equal(W.phasenAusgangBestaetigt({ verfuegbar: true, reserviert: 2, erledigt: 2, wiederholt: 0,
    endgueltigFehlgeschlagen: 0, zurueckgestellt: 0, stapelrestZurueckgegeben: 0, leaseVerloren: 0,
    nichtUebernommen: 0, zurueckstellungNichtVerfuegbar: 0, stapelrestNichtZurueckgegeben: 0 }), true,
  "aeltere Phase ohne Feld bleibt gueltig");

  console.log("PASS 5 Gewollt-Geschlossen-Faelle; 16 Klassifikationen; nur lokale Ersatzantworten");
})().catch(e => { console.error(e.stack); process.exitCode = 1; });
