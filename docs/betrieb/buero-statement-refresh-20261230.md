# Büro-Statement: Entwurf über Briefing-Refresh erhalten

Stand: 30.12.2026. Branch `orchestrator/office-statement-fix/refresh-fix`,
PR [#1898](https://github.com/ernisch/helmut-pilot/pull/1898), Code-Commits
`30c6c348338cf3094a5afdb97f8aee07d11d5619` und
`c446ffbb935228144eed67f12eaba110a3de7b51` sowie
`7c82852b8f9f12838bba2828e6199689054d6b80`,
`db13f542574dae784a53cd43efd35d7477e357bc`,
`9cccf53f81a38cdd6f5bc5730146fb2d6e6f3071` und
`26b81691896dff6a92a9a6096011251a1ea6089d`, Basis `origin/main 3c0731b6f`.
Rein lokale, synthetische Prüfung; keine Produktionsdaten, keine echten
Konten, keine Modellaufrufe, kein Deploy.

## Ursache

Ein Briefing-Refresh (`loadBriefing()`), der während einer laufenden
Büro-Erzeugung lief, erhöhte `privateAccessGeneration` und setzte
`officeDraftsGenerating = false`. Die bereits autorisierte Antwort scheiterte
danach an `stillAssigned()`, wurde ohne Fehlermeldung verworfen und
`restorePersistedView()` setzte die Entwurfsansicht auf die Übersicht
`office` zurück. Weil der Generierungszustand vorzeitig fiel, war zudem ein
zweiter ausdrücklicher POST möglich, obwohl der erste noch lief. Auf Android
ist ein solcher Refresh durch Tab-Rückkehr oder manuellen Abruf erreichbar.

Zusätzlich hatte der CSRF-Abruf vor dem POST keine Frist; ein hängender Abruf
konnte den Ladezustand dauerhaft ohne Fehlermeldung stehen lassen. Ein beim
Statement-Tap nicht mehr ausreichender Quellenanlass (etwa zwischen Anzeige
und Auswahl geänderter Stand) kehrte ohne sichtbare Rückmeldung zurück.

Der bereinigte Zeitfenster-Hinweis (weder erreichter Modellaufruf noch
protokollierter Budget-Skip) ist mit den Pfaden vor dem Modellaufruf vereinbar:
Ein Refresh vor dem POST-Dispatch brach den Auftrag vor CSRF/POST ab. Eine
zwischen Anzeige und Tap entfernte Auswahl oder ein nicht mehr zulässiges
Format kehrte in der Formatwahl stumm zurück. Beide Fälle erreichten weder
POST noch Modell noch Budget-Skip; sie sind nun mit genau einem POST bzw.
eindeutiger Meldung ohne POST abgesichert.

## Änderung

- `client.js`: Während `officeDraftsGenerating` bleibt die Zugriffsgeneration
  erhalten; ein eigener Ladetoken schützt den Refresh vor überholenden
  Parallelläufen. Der Generierungszustand wird nicht mehr zurückgesetzt; eine
  geöffnete Entwurfsansicht bleibt über den Refresh erhalten.
- `client.js`: Ein laufender Briefing-Refresh wird vor der Entwurfsfreigabe
  abgewartet; der Entwurf wird erst nach bestätigtem Konto, bestätigter Rolle
  und bestätigtem Mandat in Anzeige und Cache freigegeben. Ein Logout, Konto-
  oder Rollenwechsel im Refresh gibt die alte Antwort daher nicht mehr vor
  Abschluss der Sitzungsprüfung frei.
- `client.js`: Der CSRF-Abruf hält einen `AbortController` mit 12-s-Frist bis
  nach der JSON-Auswertung aktiv, wie `fetchAuthState()`. Auch ein hängender
  Antwortkörper endet so in einem sichtbaren Fehler mit erneutem Versuch statt
  den Büroauftrag dauerhaft blockiert zu lassen.
- `client.js`: Die 25-s-Frist des `/api/app/start`-Abrufs in `loadBriefing()`
  hält einen `AbortController` bis zum Abschluss der JSON-Auswertung aktiv.
  Ein hängender Antwortkörper lässt den bezahlten Entwurf nicht mehr in der
  Warteschleife und die Formatwahl nicht dauerhaft blockiert.
- `client.js`: Übernimmt ein Refresh während eines laufenden Büroauftrags nach
  Zuweisungswechsel ein anderes Mandat, wird der mandatsgebundene Zustand wie
  beim expliziten Mandatswechsel geräumt (`clearPrivateMandateState()`,
  `csrfTokenPromise = null`, neue Zugriffsgeneration, Entwurfsansicht auf die
  Übersicht). Das alte Mandat kann den Generierungszustand nicht mehr sperren;
  gültige Formate des neuen Mandats sind sofort nutzbar.
- `client.js`: Fehlt der gewählte Anlass nach einem regulären Briefing-Refresh
  im `officeTopicPool`, wird der Status `anlass-nicht-verfuegbar` gesetzt. Der
  Detailrenderer zeigt für diesen Fall nur den Verfügbarkeitshinweis und den
  Rückweg, ohne entfernte Quellen, Formatwahl oder wirkungslosen
  Wiederholungsbutton.
- `client.js`: Die Bindung des Eintrags wird je Entwurfsfehler festgehalten.
  Eine serverseitige Ablehnung (`anlass-nicht-verfuegbar`) bleibt für die
  aktuell angezeigte Quellenfassung erhalten, auch wenn der Eintrag noch in
  `officeTopicPool` steht. Der Renderer löscht den Fehler erst bei gültigem
  Entwurf oder nach bestätigter Aktualisierung des Eintrags (geänderte Bindung);
  ein weiterer POST für dieselbe veraltete Fassung wird verhindert.
- `client.js`: Die Fehlerbindung nutzt eine eigene bestätigte Eintragsfassung
  (`officeDraftEntryBinding`) ohne lokales Nutzungsdatum `useDay`. Ein Berliner
  Tageswechsel mit `updateBerlinClock()`-Render ohne Briefing-Abruf löscht die
  Ablehnung daher nicht mehr; `useDay` bleibt ausschließlich in der
  Cache-Gültigkeit von `officeDraftBinding()`/`officeDraftEntry()`.
- `client.js`: Die Formatwahl löst auch bei inzwischen fehlender Quellenbasis
  die gewählte Auswahl auf und zeigt die eindeutige Meldung „Zu diesem Thema
  gibt es noch zu wenig Quellentext für einen Entwurf.“ (oder „nicht mehr
  verfügbar“) ohne POST und ohne Modellaufruf.
- `client.js`: Die Formatwahl führt einen gebundenen Auswahl-Snapshot und einen
  Formatfallback. Eine entfernte Auswahl meldet „Dieses Thema ist nicht mehr
  verfügbar…“, ein nicht mehr zulässiges Format „Dieses Format ist derzeit
  nicht verfügbar.“ — jeweils ohne POST und ohne Modellaufruf.
- Regressionen in `scripts/office-antwortzeit-ui-test.js` und
  `scripts/ui-office-binding-browser-cases.js` für Desktop, Mobil 390 und
  Mobil 360.

## Belege

Rot vor Fix (unveränderter Ausgangsclient `3c0731b6f` mit den neuen Tests):

- `node scripts/lokal.js -- node scripts/office-antwortzeit-ui-test.js`
  scheitert an „Briefing-Refresh während laufender Büroerzeugung verwirft den
  Entwurf nicht“ (Zeile 201, `false !== true`).
- Mobiler Chromiumfall `ui-office-binding-browser-cases.js` scheitert an
  „refresh before dispatch keeps loading and selection“ (Abbruch vor dem POST)
  und „mid-generation refresh keeps visible loading and resolved selection“.
- Auf dem ersten PR-Kopf `68ac5252` scheitert zusätzlich „removed selection at
  Statement tap gives clear feedback without model call“ (stumme Format-Sperre
  nach entferntem Pool-Eintrag); mit `c446ffbb9` geschlossen.
- Auf dem vorherigen PR-Kopf `a4b3a5cec` scheitert der neue Offlinefall
  „Refresh mit Logout im zweiten Tab gibt laufenden Entwurf erst nach
  Sitzungsprüfung frei“ (`saved.length` 1 statt 0, Zeile 236); im mobilen
  Chromiumlauf scheitert „draft is not released while logout refresh is still
  checking“. Der neue Offlinefall „Hängender CSRF-Antwortkörper wird nach Frist
  abgebrochen und erneut versucht“ scheitert auf `a4b3a5cec` an
  „CSRF-Antwortkörper muss nach Ablauf der Frist abbrechen“ (`false !== true`).
- Auf dem vorherigen PR-Kopf `98b11cb5f` scheitern die neuen Regressionen:
  „Refresh waehrend Bueroauftrags A uebernimmt Mandat B und gibt B frei“
  (`officeDraftsGenerating` bleibt `true`), „Hängender App-Start-Antwortkörper
  blockiert den bezahlten Entwurf nicht dauerhaft“ (`false !== true` nach
  25 s), der mobile Chromiumfall „removed occasion after error shows only
  availability hint and back path“ sowie der Desktopfall „refresh adopts
  mandate B and clears running office state“.
- Auf dem vorherigen PR-Kopf `1d93788e1` scheitert der neue Browserfall
  „server rejection for displayed source state stays visible without retry“:
  Der Renderer löscht die Ablehnung beim Treffer in `allCards`, die Meldung
  verschwindet und „Statement erstellen“ bietet einen weiteren POST an.
- Auf dem vorherigen PR-Kopf `369bb6e7c` scheitert der neue Browserfall
  „Berlin day rollover keeps server rejection without another POST“: Der
  Tageswechsel ändert `useDay`, der Render löscht die Ablehnung und bietet
  erneut einen POST für dieselbe veraltete Quellenbindung an.

Grün nach Fix:

- Büro-Antwortzeit: 36/36 Gruppen (virtuelle Zeit, synthetische Fetch-Antworten).
- Büro-Browserbindung: 395 PASS, 0 FAIL über Desktop 1440, Mobil 390 und
  Mobil 360, einschließlich Refresh vor dem Dispatch und während des POST,
  vor dem Tap gestartetem Refresh, gültigem Entwurf über Refresh,
  unzureichender Quelle, entfernter Auswahl, Formatverlust, abgelaufener
  Sitzung, Logout im zweiten Tab während laufendem POST (keine Freigabe vor
  Sitzungsprüfung), entferntem Anlass nach Fehler (nur Hinweis und Rückweg),
  Mandatswechsel während laufendem POST (Mandat B sofort nutzbar), genau einem
  POST für den geeigneten Anlass, erhaltener serverseitiger Ablehnung bei
  unverändertem Pool-Eintrag ohne zweiten POST, Freigabe erst nach bestätigter
  Aktualisierung, Erhalt der Ablehnung über den Berliner Tageswechsel ohne
  weiteren POST und null zusätzlichen Modellaufrufen bei gesperrten oder
  abgelaufenen Fällen.
- Angrenzend: Büro-Ehrlichkeit 88/88, Kosten-Limits 20/20,
  Hintergrund-Refresh-Ehrlichkeit 16/16 (VM-Fixture um Standard-Web-API
  `AbortController` ergänzt), OP-03-Bürobeleg grün; die 25 VM-/Client-Suiten
  mit `loadBriefing`-Bezug (u. a. Helmut-Tab 146/146, Ehrlichkeit-UI 37/37,
  Briefing-Frische 40/40 und 70/70, Admin 104/104, Quellen-UI 67/67,
  Quellenpflicht 28/28 und 60/60, Radar-UI 85/85) grün.

Lokaler Browserlauf auf macOS über den vorhandenen Chromium-/CDP-Runner unter
`sandbox-exec` mit lokalem Profil (nur lokale Unix-Sockets für Chrome;
externe Verbindung per echtem Probe mit EPERM bestätigt), alle App-Antworten
in-memory gestubbt, keine externen Anfragen. Der Linux-Netzraumlauf
`scripts/ui-preview-isolated.py` bleibt der Pflicht-CI-Pfad. Die angrenzende
Integrationsvertragssuite bricht lokal auf Ausgangsstand und Fix identisch an
einem bestehenden Lage-Teilstand-Fall (Zeile 200) und wurde nicht als
Regressionsbeleg gewertet.

## Risiko und Rückweg

Geringes Risiko: nur Client-Zustandsübergänge rund um Büroentwürfe und
CSRF-Frist; keine Migration, keine Daten-, Kosten-, Budget- oder
Rechteänderung. Rückweg: gezielter Revert des Code-Commits und regulärer
Rollout. Unabhängige Abnahme (Sol 6.2, Denkstufe hoch) steht aus; kein Merge
durch den Worker.
