"use strict";

const { istDauerhafteInhaltsluecke } = require("./quellen-inhaltstyp");

// ABSCHLUSSARTEN EINES AUFTRAGS — EINE WAHRHEIT FUER JS UND SQL.
//
// Der Motor beendet manche Auftraege bewusst und belegt, statt sie zu bearbeiten.
// Diese Abschluesse stehen technisch als `status = 'fehlgeschlagen'` in der
// Warteschlange (kein neuer Status, keine Statusmigration — der Vertrag der
// Synthetik-/Starttor-Kapseln bindet die vier Werte). Sie duerfen aber NICHT als
// Betriebsfehler zaehlen: sonst sperrt ein aufgeraeumter Altbestand die
// Laufquittung, die Automatik und die Betriebsanzeige (Befund F3, 02.12.2026).
//
// Vier Abschlussklassen; belegte Inhaltsluecken bleiben gesondert sichtbar:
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
//                   * `titel-only: mandatsthema-nicht-erkannt`  Bundestagsvorgang ohne
//                     erkennbares Thema eines aktiven Mandats; Nachschau statt Abschluss.
//
//   3. `abseits`  — der Auftrag ist belegt abgeschlossen, aber das Ergebnis ist
//                   ein QUALITAETSSIGNAL: der Artikel liess sich keinem bestaetigten
//                   Vorgang zuordnen (`artikel-abseits: …`). Er blockiert den
//                   Betrieb nicht und bleibt sichtbar. Ein hier abgeschlossener
//                   Rechte- oder Textbefund ist bei Pflichtartikeln eine Luecke.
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
const ARTIKEL_OFFEN = "artikelkontext-offen: ";
const ARTIKEL_ABSEITS = "artikel-abseits: ";
const TITEL_GRUND = "titel-only: ";
const THEMA_OFFEN = TITEL_GRUND + "mandatsthema-nicht-erkannt";
// Eine GDELT-Fundstelle ist ein Hinweis mit Link, kein Artikel, den HELMUT lesen darf. Der Auftrag endet in der
// vorhandenen Titel-Klasse. Ob er eine Lücke ist, entscheidet der Abrufweg (quellen-versorgungsstand.js):
// Liefert auch eine andere Quelle den Artikel, bleibt er dort eine Artikellücke.
const PRESSE_HINWEIS = TITEL_GRUND + "presse-hinweis";
// Frühere und regulär vertagte Formen desselben Befunds. Der Grund allein genügt nicht: Der Leser belegt zusätzlich,
// dass der Fund nur aus GDELT stammt und der Herausgeber nicht freigegeben ist.
const PRESSE_RECHTEBEFUND = /^(?:zurueckgestellt: artikelkontext-offen|artikel-abseits): (?:herausgeber-nicht-freigegeben|pdf-ohne-freigabe|inhalt-transkript|dateiformat-nicht-unterstuetzt)$/;
// Der Auftrag hat keinen erlaubten Weg zu seinem Text mehr, weil die Rechteliste den Herausgeber sperrt. Der Betrieb ist
// damit fertig, der Artikel aber nicht gelesen: In der Versorgungsabdeckung bleibt er eine Artikellücke. Eine Quelle, von
// der nur Überschriften erlaubt sind, endet in der Titel-Klasse. Den Rechtegrund trägt dort der Wartebeleg der Jobzeile.
const QUELLE_GESPERRT = "nicht-mehr-relevant: quelle-gesperrt";
function istRechteAbschluss(row) {
  const beleg = row?.payload?.artikelWartebeleg;
  return row?.status === "fehlgeschlagen" && ["nein", "titel"].includes(beleg?.rechte) && beleg.grund === row.last_error;
}
const istPresseHinweisGrund = text => text === PRESSE_HINWEIS || PRESSE_RECHTEBEFUND.test(String(text == null ? "" : text));
const NUR_TITEL_FORMATE = new Set([
  "inhalt-video", "inhalt-audio", "inhalt-podcast", "inhalt-bild", "inhalt-bildergalerie", "inhalt-werbung"
]);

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

function grundFuerInhaltsbefund(befund) {
  if (NUR_TITEL_FORMATE.has(befund)) return TITEL_GRUND + befund;
  return istDauerhafteInhaltsluecke(befund) ? ARTIKEL_OFFEN + befund : null;
}

function nachschauAbschluss(grund) {
  if (typeof grund !== "string") return null;
  if (grund === THEMA_OFFEN) return grund;
  if (grund.startsWith(TITEL_GRUND) && NUR_TITEL_FORMATE.has(grund.slice(TITEL_GRUND.length))) return grund;
  if (!grund.startsWith(ARTIKEL_OFFEN)) return null;
  const befund = grund.slice(ARTIKEL_OFFEN.length);
  return grundFuerInhaltsbefund(befund) === grund ? ARTIKEL_ABSEITS + befund : null;
}

function zaehltAlsArtikelLuecke(fehlertext) {
  if (abschlussKlasse(fehlertext) === "fehler") return true;
  const text = String(fehlertext || "").trim();
  if (text === QUELLE_GESPERRT) return true;
  if (!text.startsWith(ARTIKEL_ABSEITS)) return false;
  return grundFuerInhaltsbefund(text.slice(ARTIKEL_ABSEITS.length))?.startsWith(ARTIKEL_OFFEN) === true;
}

// EINZELN GESPERRTER ARTIKEL (22.12.2026): Der Abruf und die Verarbeitung haben funktioniert,
// nur fuer DIESEN Artikel wurde die KI-Antwort belegt verworfen. Der Artikel bleibt gesperrt
// und als Artikelluecke gezaehlt. Alles andere (Fassungs- und Speicherfehler, Rechte, Budget,
// haengende Auftraege) ist KEIN Einzelfall und haelt den Informationsbereich weiterhin offen.
// Auch `modellausgang-unbekannt` gehoert dazu: Dahinter kann ein Speicher- oder Fassungsfehler
// stehen, der alle neuen Artikel trifft. Der Auftrag nennt die Ursache nicht; nur der Sperreintrag
// des Vorgangs kann eine verworfene Antwort belegen (`belegtVerworfen` im Versorgungsstand).
const EINZELN_GESPERRT = /^(?:artikel-pruefung-fehlgeschlagen: (?:modellantwort-verworfen|vorgang-gesperrt|skipped-invalid|skipped-failed))(?=[ |[]|$)/;
function istEinzelnGesperrt(fehlertext) {
  const text = String(fehlertext == null ? "" : fehlertext).trim();
  return EINZELN_GESPERRT.test(text) && !text.includes("modellausgang-unbekannt");
}

// Gruende im Sperreintrag, die eine empfangene und verworfene Antwort belegen.
const VERWORFENE_ANTWORT = Object.freeze(["validierung-fehlgeschlagen", "ki-antwort-nicht-verwertbar", "aktualisierung-ungueltig"]);

module.exports = {
  VERWORFENE_ANTWORT, THEMA_OFFEN, PRESSE_HINWEIS, QUELLE_GESPERRT, istRechteAbschluss, istPresseHinweisGrund, istEinzelnGesperrt, abschlussKlasse, istTitelOnly, istGewolltGeschlossen, grundFuerInhaltsbefund, nachschauAbschluss, zaehltAlsArtikelLuecke
};
