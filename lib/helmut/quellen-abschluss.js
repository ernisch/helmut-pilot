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
//   2. `titel`   — der Auftrag traegt nur die Ueberschrift (kein Text, kein
//                   Versorgungsweg). NICHT als Betriebsfehler und NICHT als offene
//                   Analysearbeit zaehlen: der Artikel bleibt im Radar sichtbar
//                   (Titel/Quelle/Link) und wird nach sieben Tagen nachgeschaut.
//                   * `titel-only: …`  (02.12.2026, Nur-Titel-Kategorie)
//
//   3. `abseits`  — der Auftrag ist belegt abgeschlossen, aber das Ergebnis ist
//                   ein QUALITAETSSIGNAL: der Artikel liess sich keinem bestaetigten
//                   Vorgang zuordnen (`artikel-abseits: …`). Er blockiert den
//                   Betrieb nicht, wird aber sichtbar gezaehlt — nicht als Fehler
//                   verstecken, nicht als gewollt verharmlosen.
//
//   4. `fehler`   — alles andere. Terminale Fehler und Quellenbefunde bleiben hier
//                   echte Fehler (unveraendert `fehler`). WELCHE davon den TAGES-Stopp
//                   der Automatik ausloesen, entscheidet allein das Gate in
//                   `quellen-automatik.js`: artikelbezogene Einzelfehler
//                   (`artikel-eingangsfehler`, `quellenstand-metadatenabweichung`,
//                   `artikel-pruefung-fehlgeschlagen`) sperren den Resttag NICHT mehr,
//                   waehrend strukturelle/Quellenbefunde (`quellenbedarf-entfallen`,
//                   `payload-ungueltig`, NULL) weiter fail-closed anhalten. Als
//                   Versorgungsluecke zaehlen artikelbezogene Fehler unveraendert
//                   (`quellen-versorgungsstand.js`: `fehlgeschlagen > 0` -> `offen`).
//
// DIE GLEICHEN REGELN STEHEN IN SQL: `public.helmut_abschluss_klasse(text)` in
// supabase/migrations/20261202140000_ko_abschlussklassen.sql. Beide Fassungen werden
// geprueft: scripts/quellen-gewollt-geschlossen-test.js vergleicht die Muster, und
// scripts/jobqueue-alter-datenbank-test.js Abschnitt 6 prueft die SQL-Seite an einem
// echten PostgreSQL. Eine Divergenz faellt dort auf, bevor sie in Production wirkt.
const GEWOLLT = /^(nicht-mehr-relevant(?::|$)|nicht-aufgenommen: warteschlangen-obergrenze(?::|$))/i;
// Beim Zurueckstellen speichert die Warteschlange `last_error = "zurueckgestellt: " + grund`
// (storage.js). Deshalb ist das Praefix optional: dieselbe Regel gilt fuer die rohe
// Fehlerform und die real gespeicherte Zurueckstellungsform.
const TITEL = /^(?:zurueckgestellt:\s*)?titel-only(?::|$)/i;
const ABSEITS = /^artikel-abseits(?::|$)/i;

function abschlussKlasse(fehlertext) {
  const text = String(fehlertext == null ? "" : fehlertext).trim();
  if (GEWOLLT.test(text)) return "gewollt";
  if (TITEL.test(text)) return "titel";
  if (ABSEITS.test(text)) return "abseits";
  return "fehler";
}

function istTitelOnly(fehlertext) {
  return TITEL.test(String(fehlertext == null ? "" : fehlertext).trim());
}

function istGewolltGeschlossen(fehlertext) {
  return abschlussKlasse(fehlertext) === "gewollt";
}

module.exports = { abschlussKlasse, istTitelOnly, istGewolltGeschlossen };
