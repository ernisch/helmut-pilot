"use strict";

// Helmut — Quellenarchitektur · Sprint 9/9B: Reparaturwege für als DEFEKT markierte direkte
// Bundes-Abrufwege. Die drei Google-News-Ersatzwege (die-linke, ausschuss-arbeit-soziales,
// dgb) sind seit 01.01.2027 entfernt (Abbauplan, Schritt B).
//
// REINE DATEN + REINE HELFER. WENDET NICHTS AN: kein Crawl, keine Statusänderung, keine
// Aktivierung. Die 3 KRITISCHEN Wege dürfen NICHT still archiviert werden (Auftrag §30).
//
// SPRINT 9B (2026-07-14): Der echte Abruf+Parser-Test wurde auf einem GitHub-Actions-Runner
// mit OFFENEM Egress durchgeführt (finaler Run 29297142235, PR #72, Runde 3). Jeder Weg trägt
// das ECHTE Ergebnis (`liveVerdict`/`liveHttp`), `verifiziert: true` nur bei bestandenem Test.
// ENDSTAND R3: bundestag/linksfraktion real geeignet -> repariert, beide als Direktfeed.
//26.09.2026: Bundesregierung nach neuem amtlichen Linkbeleg auf Direktfeed korrigiert.
//
// bewertung (post-9B):
//   "repariert"            — echter Abruf+Parser bestanden (liveVerdict geeignet).
//   "reparatur_url_falsch" — echter Abruf widerlegt die URL (404/HTML-Fehlerseite).
//   "bot_gesperrt"         — 429/403: Pfad plausibel, Inhalt server-seitig nicht abrufbar.
//   "dauerhaft_defekt"     — kein Weg gefunden.
// Nur `repariert` heißt repariert. `verifyBeforeActivation` bleibt true (Re-Check vor Live-Gang).

const BUNDESWEG_REPARATUREN = [
  {
    legacy_source_id: "bundestag", kritisch: true, altUrl: "https://www.bundestag.de/rss", altMethod: "rss",
    diagnose: "URL-Struktur umgezogen: RSS-Übersicht jetzt /services/rss/, XML-Dateien unter /static/appdata/includes/rss/. Kurzpfad /rss liefert nur Landing/Redirect + Bot-403.",
    reparaturUrl: "https://www.bundestag.de/static/appdata/includes/rss/hib.rss", reparaturMethod: "rss",
    ergaenzung: "DIP-API (search.dip.bundestag.de/api/v1, bereits als eigener Abrufweg aktiv) + hib-Presse /presse/hib.",
    bewertung: "repariert", liveVerdict: "geeignet", liveHttp: 200, verifiziert: true, verifyBeforeActivation: true,
    note: "26.09.2026 REAL: amtlich verlinkter hib.rss HTTP200,15 Items;14 mit vollständigem Satzpräfix. Jüngste Publikation25.09.,13:16UTC, außerhalb des heutigen Vorabendfensters. Kein heutiger Versorgungsnachweis. Production-Abrufweg separat prüfen; Seed ist kein Datenbankbeleg."
  },
  {
    legacy_source_id: "bundesregierung", kritisch: true, altUrl: "https://www.bundesregierung.de/breg-de/service/rss", altMethod: "rss",
    diagnose: "Der alte Kurzpfad ist kein Nachrichtenfeed. Die amtliche RSS-Seite verlinkt den funktionierenden Gesamtfeed unter /service/rss/breg-de/1151242/feed.xml.",
    reparaturUrl: "https://www.bundesregierung.de/service/rss/breg-de/1151242/feed.xml", reparaturMethod: "rss",
    ergaenzung: "Amtlicher Linkbeleg: https://www.bundesregierung.de/breg-de/service/newsletter-und-abos/rss-newsfeed",
    bewertung: "repariert", liveVerdict: "geeignet", liveHttp: 200, verifiziert: true, verifyBeforeActivation: true,
    note: "26.09.2026 REAL: HTTP200,16 vom bestehenden Parser gelesene Meldungen;7 mit vollständigem Auszug innerhalb48h, davon4 im aktuellen Vorabendfenster. Kein Import oder500er Versorgungsnachweis. Relationaler Production-Abrufweg separat korrigieren; Seed ist kein Datenbankbeleg."
  },
  {
    legacy_source_id: "linksfraktion", kritisch: true, altUrl: "https://www.dielinkebt.de/presse/pressemitteilungen/rss.xml", altMethod: "rss",
    diagnose: "Domain dielinkebt.de korrekt und aktiv (Die Linke im Bundestag, seit 25.02.2025 wieder FRAKTION, 21. WP). Alter Pfad rss.xml -> 404 (gleiche CMS-Logik wie die-linke.de). Historische Domain linksfraktion.de ist veraltet — NICHT verwenden.",
    reparaturUrl: "https://www.dielinkebt.de/presse/pressemitteilungen/feed.rss", reparaturMethod: "rss",
    ergaenzung: null,
    bewertung: "repariert", liveVerdict: "geeignet", liveHttp: 200, verifiziert: true, verifyBeforeActivation: true,
    note: "9B REAL: geeignet — HTTP 200, 15 Items, jüngstes 0 Tage alt. dielinkebt.de/presse/pressemitteilungen/feed.rss byte-bestätigt (aktuell) -> repariert."
  },

];

function reparaturSummary() {
  const by = (b) => BUNDESWEG_REPARATUREN.filter((r) => r.bewertung === b).length;
  const total = BUNDESWEG_REPARATUREN.length;
  const repariert = by("repariert");
  const reparaturUrlFalsch = by("reparatur_url_falsch");
  const botGesperrt = by("bot_gesperrt");
  const dauerhaftDefekt = by("dauerhaft_defekt");
  const kritisch = BUNDESWEG_REPARATUREN.filter((r) => r.kritisch);
  const kritischGesamt = kritisch.length;
  const kritischRepariert = kritisch.filter((r) => r.verifiziert).length;
  const kritischOffen = kritischGesamt - kritischRepariert;
  return {
    total, repariert, reparaturUrlFalsch, botGesperrt, dauerhaftDefekt,
    verifiziert: BUNDESWEG_REPARATUREN.filter((r) => r.verifiziert).length,
    kritischGesamt, kritischRepariert, kritischOffen,
    // EHRLICH: nach echtem Test sind NICHT alle kritischen Wege gelöst (bundesregierung URL falsch,
    // die-linke bot-gesperrt) -> false. Kein Schönen der Reparaturlage.
    alleKritischGeloest: kritischOffen === 0,
    // NICHTS angewendet: reine Dokumentation.
    angewendet: 0
  };
}

module.exports = { BUNDESWEG_REPARATUREN, reparaturSummary };
