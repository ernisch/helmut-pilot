"use strict";

// GEWOLLTE ABSCHLUESSE SIND KEINE FEHLER.
//
// Der Motor beendet manche Auftraege bewusst und belegt, statt sie zu bearbeiten:
//   * `nicht-mehr-relevant: …`              Artikel liegt bestaetigt ausserhalb des Relevanzfensters
//                                          oder gehoert zum bewusst geschlossenen Altbestand.
//   * `nicht-aufgenommen: warteschlangen-obergrenze`
//                                          harte Warteschlangen-Obergrenze erreicht.
//
// NICHT hierher gehoeren echte Fehler und Quellenbefunde, etwa
// `quellenbedarf-entfallen`, `artikel-eingangsfehler` oder `payload-ungueltig`.
// Sie bleiben terminale Fehler und duerfen die Automatik weiterhin anhalten.
//
// Die Auftraege bleiben mit Status `fehlgeschlagen` und sprechendem `last_error`
// gespeichert (kein neuer Status, keine Migration). Sie duerfen aber weder die
// Laufquittung noch die Automatik sperren: sonst stoppt ein aufgeraeumter
// Altbestand den Tagesbetrieb.
const GEWOLLT = /^(nicht-mehr-relevant(?::|$)|nicht-aufgenommen: warteschlangen-obergrenze(?::|$))/i;

function istGewolltGeschlossen(fehlertext) {
  return GEWOLLT.test(String(fehlertext == null ? "" : fehlertext).trim());
}

module.exports = { istGewolltGeschlossen };
