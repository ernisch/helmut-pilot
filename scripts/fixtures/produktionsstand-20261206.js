"use strict";

// Belegter Produktionsstand der Systemabnahme am 06.12.2026 (Berlin: 07.12., ~00:30).
// REIN LESEND aus `public.process_runs` und `public.helmut_anbieter_fenster`
// aggregiert (Supabase, Rolle `supabase_read_only_user`). Enthaelt bewusst NUR
// Zaehler, Status und zwei echte Zeitstempel-Kanten.
//
// NICHT enthalten: Artikelinhalte, Quelltexte, URLs, Personen-, Mandanten- oder
// Zugangsdaten, Secrets. Damit ist der Stand ohne Datenschutzrisiko versionierbar.
//
// Zweck: die tatsaechlichen Quellenquittungen des Tages durch die reparierte
// Automatik-Entscheidung (`lib/helmut/quellen-automatik.pruefe`) mit virtueller
// Uhr replayen — isoliert, ohne Netz, Datenbank oder Modell. Die Slot-Beschriftungen
// gehen nicht in die Entscheidung ein (nur ihre Anzahl), deshalb ist die Anzahl
// belegt und nicht die einzelnen Labels.
module.exports = Object.freeze({
  tag: "2026-12-06",
  belegtAmUtc: "2026-12-06T22:30:00Z",
  quelle: "read-only SQL-Aggregat: process_runs (process in warteschlange-*), "
    + "helmut_anbieter_fenster (fensterart=tag), helmut_store main-quellenplan-2026-12-06",
  fenster: Object.freeze({ verbraucht: 75, slotmarker: 75 }),
  // 64 success + 10 partial + 1 running = 75 Tageslaeufe; die 75 passen exakt zu den
  // 75 verbrauchten Fenstern und Slotmarkern. Letzter terminaler Start 19:45:01 UTC.
  laeufe: Object.freeze({
    gesamt: 75,
    success: 64,
    partial: 10,
    running: 1,
    ersterStart: "2026-12-06T00:00:01.178Z",
    letzterTerminalerStart: "2026-12-06T19:45:01.157Z",
    // Die eine verwaiste Zeile: der DB-Neustart (FATAL 57P03 ab ~19:40, neuer
    // Postmaster 21:05 UTC) brach den Lauf ab; `finished_at` blieb NULL.
    letzter: Object.freeze({
      runId: "cron-crawl-20261206200003-65atg",
      process: "warteschlange-crawl",
      status: "running",
      startedAt: "2026-12-06T20:00:03.705Z",
      finishedAt: null
    })
  }),
  plan: Object.freeze({ zustand: "fertig", cursor: 196, auftraege: 196 }),
  offeneAltplaene: 0
});
