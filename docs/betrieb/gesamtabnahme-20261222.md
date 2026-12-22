# Lokale Gesamtabnahme 22.12.2026

Codestand `80d34736`. Datenstand der SSD-Kopie: 20.12.2026, 19:38 Uhr Berlin. Die Kopie stammt damit aus der Zeit vor der Luna-Umstellung. Keine Modellaufrufe, keine externen Abrufe, keine Änderung an Production.

## Neu belegt

| Bereich | Ergebnis |
| --- | --- |
| Datensicherung | Export erneut wiederhergestellt. Schema, Rechte und Zeilenzahlen stimmen überein. Nicht belegt: von Supabase verwaltete Komponenten. |
| Datenbank | 53 Tabellen, alle mit RLS, 25 Regeln. Keine ungültigen Indizes, keine unvalidierten Constraints, keine für `anon` oder `authenticated` ausführbare SECURITY-DEFINER-Funktion. |
| Mandantentrennung | 57 Relationen: `anon` liest keine Zeile. Ein fremdes Nutzertoken liest nur den bewusst gemeinsamen Quellenbestand. Zwei Konten erhielten über fünf HTTP-Routen und vier Parameter mit fremder Mandats-ID kein fremdes Profil. Ohne Sitzung und nach Widerruf 401. |
| Briefing, Lage, Radar | Tagesstand 20.12. über den Kundenpfad gelesen: 15 Karten mit Originalquelle, drei Lageabsätze, vier Radarentwicklungen, 14 Informations- und 17 Artikellücken. |
| Morgenlauf | Reguläre Routen mit der Uhr des 21.12. ohne Modellzugang und ohne neuen Quellenlauf: ehrlicher, quittierter Teilstand ohne Lagetext und ohne Push. Ein ärmerer Neubau für den 20.12. wurde abgewiesen, das vorhandene Briefing blieb erhalten. |

Luna, Quellenkorrekturen und #1803 sind durch die Abnahmen vom 21.12. belegt und wurden nicht wiederholt.

## Behobene Fehler

Seit #1803 darf eine vollständige Informationsausgabe ohne persönlichen Arbeitsauftrag erscheinen. Zwei Stellen kannten diesen Zustand nicht:

- `betriebsmonitor.js` meldete eine solche Ausgabe als `briefing-fachlich-unbrauchbar`.
- `briefing-lauf.js` ließ das Frischefenster offen. Dieselben Meldungen konnten am Folgetag erneut als neu gelten.

Beide Fehler treten erst bei vollständiger Quellenversorgung auf. Der belegte Stand mit offenen Lücken war nicht betroffen.

## Offene Befunde der Überwachung

- **Daueralarm:** Die technische Probe meldet am Datenstand immer `analyse-ausgang-ungeklaert`, `auftraege-terminal-offen` und `warteschlange-kritisch`. Ursache ist überwiegend Altbestand: 330 unklare Analyseausgänge und 2.541 endgültige Fehler. Eine neue Störung derselben Art ist daran nicht erkennbar. Die Einträge wurden nicht freigegeben oder ausgeblendet.
- **Zustellung:** Die Hetzner-Prüfungen schreiben nur in das private Journal. Für `/api/cron/health-report` liegt im Repository kein Hetzner-Timer. Die letzte gespeicherte Webhook-Zustellung stammt vom 05.09.2026. Der externe GitHub-Takt wird übersprungen.

## Nur im regulären Betrieb nachweisbar

1. Quellenabruf und Morgenausgabe des 22.12. mit neuen Lückenzahlen.
2. Luna-Lagetext mit Prüfung, Buchung und Tagesbudget im regulären Fenster.
3. Timer und Fristen auf Hetzner sowie die Folge aus Lage 06:45/06:55 und Morgen 07:10/07:20 Uhr.
4. Tatsächliche Kundenansicht nach der Ausgabe.
5. Laufende Health-Watch-Timer und ein beim Empfänger angekommener Alarm.
6. Stabilität über mehrere aufeinanderfolgende Morgen.
7. Aktueller Production-Export sowie die von Supabase verwalteten Komponenten.
