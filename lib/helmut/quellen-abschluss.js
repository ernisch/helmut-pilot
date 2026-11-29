"use strict";

// GEWOLLTE ABSCHLUESSE SIND KEINE FEHLER.
//
// Der Motor beendet manche Auftraege bewusst und belegt, statt sie zu bearbeiten:
//   * `nicht-mehr-relevant: …`              Artikel liegt bestaetigt ausserhalb des Relevanzfensters
//                                          oder gehoert zum bewusst geschlossenen Altbestand.
//   * `nicht-aufgenommen: warteschlangen-obergrenze`
//                                          harte Warteschlangen-Obergrenze erreicht.
//   * `quellenbedarf-entfallen: …`          Quellenbedarf ist bestaetigt entfallen.
//
// Diese Auftraege bleiben aus Gruenden der Nachvollziehbarkeit mit Status
// `fehlgeschlagen` und sprechendem `last_error` gespeichert (kein neuer Status, keine
// Migration). Sie duerfen aber weder die Laufquittung noch die Automatik sperren:
// sonst stoppt ein aufgeraeumter Altbestand den Tagesbetrieb.
//
// Echte Fehler (z. B. `artikel-eingangsfehler`, `payload-ungueltig`,
// `verstehen-uebersprungen-dauerhaft`) bleiben ausdruecklich sichtbar und blockieren.
const GEWOLLT = /^(nicht-mehr-relevant(?::|$)|nicht-aufgenommen: warteschlangen-obergrenze(?::|$)|quellenbedarf-entfallen(?::|$))/i;

function istGewolltGeschlossen(fehlertext) {
  return GEWOLLT.test(String(fehlertext == null ? "" : fehlertext).trim());
}

module.exports = { istGewolltGeschlossen };
