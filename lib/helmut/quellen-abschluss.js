"use strict";

// ABSCHLUSSARTEN EINES AUFTRAGS — EINE WAHRHEIT FUER JS UND SQL.
//
// Der Motor beendet manche Auftraege bewusst und belegt, statt sie zu bearbeiten.
// Diese Abschluesse stehen technisch als `status = 'fehlgeschlagen'` in der
// Warteschlange (kein neuer Status, keine Statusmigration — der Vertrag der
// Synthetik-/Starttor-Kapseln bindet die vier Werte). Sie duerfen aber NICHT als
// Betriebsfehler zaehlen: sonst sperrt ein aufgeraeumter Altbestand die
// Laufquittung, die Automatik und die Betriebsanzeige (Befund F3, 02.12.2026).
//
// Drei Klassen, absichtlich getrennt:
//
//   1. `gewollt`  — der Auftrag ist planmaessig entfallen. Kein Fehler, keine
//                   Betriebsblockade, kein Qualitaetsbefund.
//                   * `nicht-mehr-relevant: …`  Artikel liegt bestaetigt ausserhalb
//                     des Relevanzfensters oder gehoert zum bewusst geschlossenen
//                     Altbestand.
//                   * `nicht-aufgenommen: warteschlangen-obergrenze`
//                     harte Warteschlangen-Obergrenze erreicht.
//
//   2. `abseits`  — der Auftrag ist belegt abgeschlossen, aber das Ergebnis ist
//                   ein QUALITAETSSIGNAL: der Artikel liess sich keinem bestaetigten
//                   Vorgang zuordnen (`artikel-abseits: …`). Er blockiert den
//                   Betrieb nicht, wird aber sichtbar gezaehlt — nicht als Fehler
//                   verstecken, nicht als gewollt verharmlosen.
//
//   3. `fehler`   — alles andere. Terminale Fehler und Quellenbefunde
//                   (`quellenbedarf-entfallen`, `artikel-eingangsfehler`,
//                   `payload-ungueltig`, `skipped-failed`, …) bleiben echte Fehler
//                   und duerfen die Automatik weiterhin anhalten.
//
// DIE GLEICHEN REGELN STEHEN IN SQL: `public.helmut_abschluss_klasse(text)` in
// supabase/migrations/20261202140000_ko_abschlussklassen.sql. Beide Fassungen werden
// geprueft: scripts/quellen-gewollt-geschlossen-test.js vergleicht die Muster, und
// scripts/jobqueue-alter-datenbank-test.js Abschnitt 6 prueft die SQL-Seite an einem
// echten PostgreSQL. Eine Divergenz faellt dort auf, bevor sie in Production wirkt.
const GEWOLLT = /^(nicht-mehr-relevant(?::|$)|nicht-aufgenommen: warteschlangen-obergrenze(?::|$))/i;
const ABSEITS = /^artikel-abseits(?::|$)/i;

function abschlussKlasse(fehlertext) {
  const text = String(fehlertext == null ? "" : fehlertext).trim();
  if (GEWOLLT.test(text)) return "gewollt";
  if (ABSEITS.test(text)) return "abseits";
  return "fehler";
}

function istGewolltGeschlossen(fehlertext) {
  return abschlussKlasse(fehlertext) === "gewollt";
}

module.exports = { abschlussKlasse, istGewolltGeschlossen };
