# Komplettabnahme HELMUT, Phase 1 (nur Prüfung)

**Stand:** 30.12.2026, Prüfung 19:10 bis 19:45 Uhr Berlin. Prüfer: Claude Fable 5.2 (`claude-fable-5-2`), unabhängig von den Entwicklungssitzungen des Tages.
**Geprüfter Stand:** `origin/main 2ac0097cb` (#1900). Am Ende erneut abgeglichen: unverändert.
**Grenzen eingehalten:** keine Codeänderung, kein Merge, kein Deployment, keine Schreibzugriffe auf Produktion, keine bezahlten Läufe, keine Nachrichten, kein SSH. Datenbank nur `BEGIN READ ONLY … ROLLBACK`, nur Anzahlen, Statusfelder, Fehlerklassen und Zeitpunkte. Mandate sind hier nummeriert (Mandat 1 = erster Kunde, Mandat 2 = Testmandat Brandenburg).

Alle Zeiten sind Berliner Zeit.

## 1. Alarmfrage: fehlender Artikeltext und fehlende Herausgeber-Freigabe

**Ergebnis:** Für `auftraege-terminal-offen` zählen beide Klassen nicht. Für `warteschlange-kritisch` gibt es eine Lücke: wartende Freigabe-Fälle zählen dort als „neu“.

Code:

- `lib/helmut/quellen-abschluss.js`, `abschlussKlasse`: `titel-only: …` ist Klasse `titel`, `artikel-abseits: …` ist Klasse `abseits`. Nur Klasse `fehler` ist ein Betriebsfehler.
- `lib/helmut/storage.js`, `jobQueueMetrics` und `jobQueueBlockiert`: „aktuell“ zählt nur Klasse `fehler` mit aufgebrauchten Versuchen, abzüglich extern blockiert und gesperrt (`lib/helmut/befundklassen.js`).
- `lib/helmut/betriebsalarm.js`, `zaehleNeue`: `auftraege-terminal-offen` ist nur „neu“, wenn neue Zeilen der Klasse `fehler` dazukommen.

Produktion, endgültig beendete Aufträge seit dem Stichtag 24.12. 22:40 Uhr:

| Klasse | Anzahl | Zählt als Alarm |
| --- | --- | --- |
| alle `fehlgeschlagen` | 897 | |
| `abseits` (davon 483 `herausgeber-nicht-freigegeben`) | 524 | nein |
| `titel` (davon 354 `artikeltext-fehlt`) | 357 | nein |
| `gewollt` | 10 | nein |
| `fehler`, Versuche aufgebraucht | 6 | |
| davon gesperrt (`vorgang-gesperrt`, `modellausgang-unbekannt`) | 2 | nein |
| davon „noch zu prüfen“ | **4** | **ja** |

Die vier echten Fälle: 2 × `artikel-eingangsfehler: quellenstand-nicht-bestaetigt` (zuletzt 30.12. 10:00, also vor dem Release der Korrektur #1890 um 11:30) und 2 × `artikel-pruefung-fehlgeschlagen: modellantwort-verworfen` (26.12. 10:15 und 30.12. 17:15). In den letzten 24 Stunden: 2.

Drei Schwächen:

- **A1 (Fehler, belegt):** `zaehleNeue` zählt für `warteschlange-kritisch` neu überfällige wartende Aufträge und schließt nur `titel` aus, nicht die extern blockierten. `betriebsstatus` in `scalable-pipeline.js` schließt sie für das Alter dagegen aus (`istExternBlockiert`). In Produktion warten 5 Aufträge mit `zurueckgestellt: artikelkontext-offen: herausgeber-nicht-freigegeben` seit 29.12. 01:15 bis 01:18. Sie überschritten am 30.12. gegen 01:15 die 24-Stunden-Marke und zählen damit als „neu“. Ob genau das die Meldung auslöste, steht nur im Serverjournal (siehe Abschnitt 9).
- **A2 (Bauart):** Die vier echten Fälle verlassen die Zählung nie. `helmut_job_metrics` zählt `endgueltig_fehler` ohne Zeitfenster. Dadurch bleibt `warteschlange-kritisch` dauerhaft im Zustand „kritisch“ und beide Befunde stehen dauerhaft als „schon bekannt“ in der Tagesmeldung.
- **A3 (Entscheidung nötig):** Eine einzelne verworfene KI-Antwort zu einem Artikel (`modellantwort-verworfen`) gilt als neuer kritischer Befund. Laut Kommentar in `quellen-abschluss.js` ist das ein Einzelfall, bei dem Abruf und Verarbeitung funktioniert haben. Der Motor-Wächter würde dafür einen Reparaturlauf starten.

## 2. Quellenmotor

- Letzter Lauf `warteschlange-crawl`: 30.12. 19:00, `success`, Stand `2ac0097cb` (= `main`). Letzte 24 Stunden: 83 Läufe `success`, 4 `partial` (je 1 endgültig beendeter Auftrag).
- Abrufe 24 Stunden (`source_crawl_telemetry`): 190 `ok` über 168 Quellen, 61 `provider-deferred` über 47 Quellen (Google-News-Grenze), 8 `error` über 8 Quellen (Code `unknown`, zuletzt 14:01), 1 `empty`.
- Sieben Tage, 188 Quellen: keine Quelle ohne erfolgreichen Abruf in den letzten 48 Stunden. 22 Quellen wurden erfolgreich gelesen, lieferten aber sieben Tage nichts Neues (17 offiziell, 4 Medien, 1 Partei). 2 Quellen mit mindestens drei Fehlern. 1 Profilquelle ohne jeden Erfolg.
- Warteschlange: 22 `source_fetch` wartend (2 fällig), 11 `document_understanding` wartend (10 älter als 24 Stunden: 5 Freigabe, 4 Nur-Titel, 1 `quelle-nicht-gebunden`), keine abgelaufene Lease.
- Abdeckungsprüfung (`quellen-abdeckung`, 19:00): `partial`/`eingeschraenkt`. 2 Fehler, 153 Warnungen, 7 fehlende Sollpakete, 2 fehlende Bedarfszuordnungen, 9 × Zugriffsrechte ungeklärt, 9 × Pflichtrolle unbestätigt, 6 × Abruf gestört. Von 13:01 bis 14:15 sieben Läufe `blocked` (Fehler aus #1892, behoben mit #1897).
- **Q1:** `retrieval_paths.last_success_at` ist bei allen 266 Wegen leer, `error_streak` überall 0. Die Spalten werden nicht gepflegt und taugen nicht als Gesundheitsanzeige.

## 3. Lage, Radar, Briefing

- Zeitplan stimmt: Redaktionsschluss 06:45, Lage 06:45/06:55, Paket 07:10/07:20, Frist 07:30, Morgenprüfung 07:36 und 08:36. Am 30.12. liefen alle vier Läufe pünktlich.
- **Kein Tagespaket hat seit mindestens 15.12. die eigene Prüfung bestanden** (`pruefung.bestanden`, 16 Tage, 0 von 16). Jeden Tag steht `quellenversorgung-unvollstaendig`, dazu wechselnd `briefing-ohne-tagesanlass`, `lage-teilstand`, `lage-text-fehlt`, `lage-quellenpruefung-fehlt`. Die Morgenquittung ist an allen geprüften Tagen (27. bis 30.12.) `incomplete`/`morgenpaket-unvollstaendig`.
- Die Dauerlücke ist baulich: Die Abdeckungsprüfung verlangt Pakete und Rechte, die nicht aktiv sind (Abschnitt 2). Software allein macht das Paket nicht „vollständig“.
- Mandat 1 am 30.12.: Lage von 06:45 mit 2 Absätzen und 60 Wörtern (1 Absatz zurückgehalten, `vollstaendigeFaktenpruefung: false`). Briefing 55 Punkte, davon 1 mit aktuellem Beleg, alle 55 mit Quellenadresse, 10 Artikellücken, benannte Informationslücken. Radar `stale`, Inhaltsstand 27.12. 11:18.
- Mandat 2 am 30.12.: Briefing Leerstand `gap`, Versorgung `unbekannt` (Brandenburg-Pakete nicht aktiv), Radar leer.
- Sicht in der App (Mandat 1, 18:31): Die Mindestlohn-Meldung steht im Morgenbriefing (#1899 wirkt). Im Radar steht eine Fraktionsmeldung vom 30.12. (#1894 wirkt). Unter „Ihre Vorgänge“ stehen weiter drei Punkte vom 17./18.12. über der neuen Meldung.
- Nicht geprüft: Abgleich einzelner Aussagen mit den Originalquellen. Geprüft ist nur, dass jeder Briefingpunkt eine Quellenadresse trägt.

## 4. App und Website

- Website `www.mithelmut.de`: 200 in 0,16 s, Weiterleitungen von `http` und ohne `www` stimmen, Handyansicht ohne seitliches Scrollen, kleinste Schrift 11 px, Texte verständlich.
- App `app.mithelmut.de`: Handyansicht von Briefing, Lage und Radar in Ordnung. `/api/app/start` 3,4 s (Serverzeit 3,1 s, 24 Datenbankabrufe, `db-warten` 5,2 s summiert). Inhalt nach rund 4,6 s sichtbar.
- **P1:** `client.js` (718 KB, 200 KB komprimiert) und `styles.css` tragen `Cache-Control: no-store`, obwohl ihre Adresse die Release-Kennung enthält. Jeder Start lädt sie neu.
- **P2:** Mit Admin-Konto starten beim App-Start sieben Verwaltungsabrufe mit (bis 3,2 s), auch ohne geöffnete Verwaltung.
- **P3:** Die Mandatsauswahl im Profil führt rund 500 Einträge (996 Auswahloptionen in der Seite gezählt), fast alle sind Testmandate „Test Kohorte …“. In der Datenbank sind 500 Testmandate als gelöscht markiert (`geloescht_at` gesetzt), aktiv sind 2.
- Service Worker: In der eingebetteten Vorschau scheitert die Registrierung, `sw.js` selbst liefert 200. Auf einem echten Handy nicht geprüft.

## 5. Anmeldung, Mandantentrennung, Sicherheit

- Ohne Anmeldung: `/api/app/start`, `/api/health`, `/api/admin/sources-status` liefern 401. `.env`, `.git/config`, `package.json`, `helmut-flags.json` liefern 404.
- App-Kopfzeilen: CSP, HSTS, `X-Frame-Options: DENY`, `nosniff` vorhanden. **S1:** Der Website fehlen HSTS und CSP. Beide Seiten nennen die Apache-Version.
- Datenbank: RLS ist auf allen 53 Tabellen in `public` aktiv. Supabase-Sicherheitshinweise ohne Fehlerstufe: 34 × RLS ohne Policy (gewollt, Zugriff nur über `service_role`), 9 OP-03-Funktionen für angemeldete Nutzer aufrufbar (gewollt), Erweiterung `vector` im Schema `public`.
- Neue Anmeldung (OP-03) ist nicht eingeschaltet: `helmut_authz.accounts` 0, `auth.users` 0. Der Zugang läuft über die alte App-Anmeldung.
- Mandantentrennung: durch die Pflicht-CI am Stand `2ac0097cb` belegt (beide Checks grün). **Nicht live geprüft**, dafür fehlt ein zweites Kundenkonto.

## 6. Verwaltung

„Auf einen Blick“ nennt drei Punkte in einfacher Sprache: ein Kunde braucht eine Prüfung, der Stand der Quellen ist nicht bestätigt, einem Kunden fehlt heute etwas im Briefing. Das deckt sich mit den Daten. Ladezeit 6 bis 13 s (`/api/admin/overview` 5,2 s, `/api/admin/sources-status` 8,8 s).

## 7. Betrieb

- Pflicht-CI an `2ac0097cb`: `Syntax + Offline-Suiten` und `Browser-/Mobile-Smoke (Chromium)` grün.
- **B1:** Am 30.12. wechselte der Quellenworker zehnmal den Stand (04:15, 11:30, 12:15, 12:45, 13:00, 13:30, 14:00, 14:30, 18:30, 19:00). Der Stand von 12:45 (#1892) brachte einen Fehler in Produktion, den die CI nicht fing.
- KI-Aufrufe: 47 am 30.12., 49 am 29.12., Grenze 300 je Tag.
- Datenbank 968 MB, 10 von 90 Verbindungen.
- Überwachung von außen (GitHub, `Health Watch`): sechs Läufe in 37 Stunden, alle grün.
- **B2:** 26 GitHub-Workflows sind aktiv, regelmäßig gebraucht werden zwei (CI, Health Watch). Sieben tragen „einmalig“ im Namen (u. a. „Z3b Supabase Lauf 500 einmalig“).
- Nicht prüfbar ohne Server oder Konsole: Timer, Platte, Telegram-Zustellung, Sicherungen, Spend Cap (Abschnitt 9).

## 8. Motor-Wächter (#1901, Kopf `3354cb3e7`)

Tests in einer Kopie nachgefahren: `node scripts/lokal.js -- node --test scripts/motor-waechter-test.js` 12/12. Zusätzlich fünf eigene Grenzfälle gegen `entscheide` gefahren.

**Urteil: so nicht einschalten.** Die Entscheidungslogik ist sauber und vorsichtig. Die Grenzen des KI-Laufs stehen aber nur im Auftragstext.

| Nr. | Befund | Beleg |
| --- | --- | --- |
| W1 | **Unbeaufsichtigter Merge.** Der Auftrag erlaubt Merge und damit Release, wenn die KI selbst meint, es brauche keine unabhängige Abnahme. `CLAUDE.md` §6: Wer ändert, nimmt nicht ab. | `motor-waechter-auftrag.md`, Ablauf 6 |
| W2 | **Schreibzugang zur Produktionsdatenbank.** Der Supabase-Connector ist im Lauf verfügbar, gesperrt sind nur `ssh`, `scp` und `git push --force`. „Nur lesend“ steht allein im Auftrag. | `motor-waechter.js`, `kiLauf`; Betriebsdoku „Supabase-Connector verfügbar“ |
| W3 | **SSH-Sperre umgehbar.** Gesperrt ist das Befehlsmuster `ssh`/`scp`. Der Vollschlüssel für Hetzner liegt im selben Benutzerkonto, das Passwort im Schlüsselbund. Git selbst nutzt SSH. | `motor-waechter.js`; Betriebsdoku „Hetzner-Vollzugang“ |
| W4 | **Erststart repariert Altes.** Leerer Merkstand plus Befunde vom 26.12.: KI startet für alle. | Eigener Grenzfall 1 |
| W5 | **Start auf veraltetem Stand.** Stand über 75 Minuten alt oder `morgen` fehlt: Der Stand gilt als nicht lesbar, die KI startet trotzdem. | Eigene Grenzfälle 2 und 5 |
| W6 | **Meldungen nur auf dem Mac.** „Braucht dich“ und „Problem weiter offen“ erreichen das Handy nicht. Nach einem Versuch ohne Lösung ist der Befund sieben Tage für Reparaturen gesperrt, auch bei neuer Ursache. | `mitteilung`; Grenzfälle 3 und 4 |
| W7 | **Tagesbefunde kommen täglich neu.** `radar-veraltet` und ähnliche sind an jedem Tag ein neuer Fall. An ruhigen Tagen ist „veraltet“ fachlich richtig (#1894). Kosten sind begrenzt (2 Versuche je Befund in 7 Tagen, 3 Läufe je Tag). | `betriebsalarm.js`, `TAGESAUSFALL` |
| W8 | **Serveränderung vor Abnahme.** Laut Betriebsdoku sind Lesebefehl und Schlüsselzeile schon auf Hetzner, der Eintrag steht mehrfach in `authorized_keys`, der Befehl läuft als `root`. Nicht nachprüfbar ohne Server. | `motor-waechter-20261230.md`, „Einrichtung“ |
| W9 | `offen` aus dem Journal nimmt die letzte passende Zeile. Bei gescheiterter Zustellung ist das `alarm-nicht-zugestellt` statt der Befunde. Ohne Wirkung auf die Entscheidung. | `waechter-stand.js`, `health-watch-check.js` Zeile 144 |

In Ordnung: Nur Codes und Zeitpunkte verlassen den Server, Eingaben des Aufrufers werden nicht ausgewertet, der Stand im Auftrag ist gegen eingeschleusten Text gefiltert. Ein Absturz verbraucht den Versuch, eine fehlende Anmeldung nicht. Unlesbar gilt nie als in Ordnung.

## 9. Nicht geprüft, mit genauem Bedarf

Vom Server (lesend):

1. `journalctl -u helmut-health-watch@betrieb.service --since "2026-12-30 00:00" -o cat`, nur Zeilen mit `neu:`. Klärt, wann und wodurch `warteschlange-kritisch` neu gemeldet wurde (A1).
2. `systemctl list-timers 'helmut-*'` und `systemctl is-failed 'helmut-*'`.
3. `df -h /` und `free -m`.
4. Inhalt von `/var/lib/helmut-health-watch/alarm-betrieb.json` und `alarm-morgen.json`, nur die Felder `gemeldet`, `bekannt`, `verpasst`, `seit`.
5. Zeilenzahl und Optionen der Wächter-Zeilen in `/root/.ssh/authorized_keys` (ohne Schlüsselmaterial) und Prüfsumme von `/usr/local/lib/helmut-waechter/waechter-stand.js` (W8).

Vom Betreiber:

6. Supabase-Konsole: letzte tägliche Sicherung und Spend Cap.
7. Azure-Konsole: Kostengrenze und Verbrauch des Monats.
8. Zweites Kundenkonto für einen Live-Test der Mandantentrennung, dazu Anmeldung, Passwort zurücksetzen, Abmelden und Push auf einem echten Handy.

Erst am 31.12. belegbar (Morgenprüfung 07:36 und 08:36): Wirkung von #1890, #1893, #1894, #1897, #1899 auf das Morgenpaket.

## 10. Phase 2 (Freigabe des Betreibers 30.12., abends)

Stand `origin/main f18d1b4a2` (#1902). Branch `claude/alarm-freigabefaelle-20261230`.

**Behoben, A1:** `betriebsalarm.zaehleNeue` nimmt für `warteschlange-kritisch` jetzt auch extern blockierte Wartende aus (`befundklassen.istExternBlockiert`), wie der Betriebsstatus. Regression „Wartende Freigabe-Fälle sind keine neue kritische Warteschlange“ in `scripts/health-watch-alarm-test.js` mit der Bedingung des Vorfalls (fünf wartende Freigabe-Fälle, 24-Stunden-Marke am 30.12.). Vor der Korrektur rot (25 von 26), danach 26/26. Dazu `health-watch-test` 33/33 und Bereichsregression `--aendert` 124/124 Suiten. Echte Rückstände (unbekannter Grund, fehlende Quellenbindung, Budget, kein Grund) zählen im Test weiter als neu. Wirkung in Produktion erst nach Release belegbar: Die fünf Aufträge dürfen im Techniklauf nicht mehr als „neu“ erscheinen.

**Zwei Befunde aus Phase 1 korrigiert:**

- **P1 zurückgenommen.** Der Service Worker (`sw.js`) hält `client.js` und `styles.css` bereits im Gerätespeicher und antwortet daraus, das Netz läuft nur nebenher. Meine Messung lief in einer Vorschau, in der der Service Worker nicht startete. Der sichtbare Gewinn einer zusätzlichen Zwischenspeicherung wäre klein, das Risiko veralteter Dateien nicht. Nicht umgesetzt. Die Ladezeit hängt an `/api/app/start` (3,1 s Serverzeit, 24 Abrufe auf zwei Datenbankplätzen).
- **Briefing-Reihenfolge ist eine bewusste Regel, kein Fehler.** `hstandStandAuswahl` in `client.js` ordnet „Ihre Vorgänge“ nach Bewertung, neue Meldungen stehen im Morgenbriefing darunter. Es gibt keine Altersgrenze, deshalb stehen Vorgänge vom 17./18.12. oben. Ob und ab wann ein Vorgang nach unten rückt, ist eine Produktentscheidung des Betreibers.

**Nicht umgesetzt, braucht eine eigene Entscheidung oder einen Zugang:**

- P3, Testmandate in der Auswahl: Die 500 Einträge kommen aus dem alten Profilbestand, den `mergeProfileLists` (`storage.js`) im Doppelbetrieb mit den relationalen Zeilen vereint. Sauber löst das nur das Löschen der Testprofile (Produktionsdaten) oder der Wechsel in den Exklusivbetrieb (Schalter).
- A2 und A3 (alte Fälle abschließen, einzelne verworfene KI-Antwort): ändern Alarmregeln.
- B1 (ein Release-Fenster je Tag): Zeitplan.
- B2 (einmalige GitHub-Abläufe abschalten): Einstellung in GitHub.
- S1 (HSTS und CSP der Website): Die Kopfzeilen stehen in der Apache-Einstellung auf dem Server, nicht im Repository.
- Motor-Wächter W1 bis W9: bearbeitet die Ausgangssitzung.

