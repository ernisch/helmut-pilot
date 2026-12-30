# Lokale Push-Abnahme (30.12.2026)

Stand: 30.12.2026. Basis `origin/main 53042d977`, PR
[#1891](https://github.com/ernisch/helmut-pilot/pull/1891), Branch
`orchestrator/helmut-45/radar-push-quittung`.

## Änderungen

- `570fb8e5`: Ein bestehender Dedupe-Beleg mit Fehlversuch meldete
  `ok: true` und „Push wurde bereits versendet.“. Jetzt bleibt der Schutz vor
  einem zweiten Sendeversuch erhalten, die Antwort nennt den Fehlversuch
  ehrlich. Ein reiner Skip ohne Abo/Netzversuch blockiert keinen späteren
  ersten echten Versand und erzeugt keine doppelte Zeile.
- `5264227ca`/`947d661c`: Nur der Briefing-Push trägt das Klickziel
  `/?politicianId=<mandat>&view=helmut` (Mandatskennung per
  `URLSearchParams`). Lage-Push und generische Push-Ziele behalten das
  bisherige Verhalten (`url: "/"` bzw. Aufruferwert); der Client verspricht
  keine ignorierte Lage-Ansicht.
- `956a81b7d`: `client.js` wertet in `restorePersistedView()` ausschließlich
  den fachlichen Deep-Link `?view=helmut` (interner Briefing-Tab) aus; keine
  allgemeine View-Freischaltung. Die serverseitige Freigabe
  (`resolveAllowedActiveId`/Server-Autorisierung) bleibt unverändert führend;
  eine fremde Mandatskennung öffnet kein fremdes Profil.
- `033e98e7`: Atomare Push-Reservierung in `lib/helmut/storage.js`
  (`reservePushEvent`, `completePushEvent`): Ein Versuch wird vor dem
  Netzaufruf per CAS dauerhaft reserviert, ein alter Skip ohne Abo atomar im
  selben Beleg in einen Versuchsbeleg überführt und die Zustellquittung
  anschließend an diesem Beleg ergänzt. Scheitert der Abschluss nach
  angenommenem Transport, bleibt der Versuchsbeleg stehen; der nächste Aufruf
  oder Neustart sendet nicht erneut.
- `25154e99`: Auch der Kein-Abo-Beleg wird atomar per CAS geschrieben
  (`recordPushSkipEvent`). Vorhandene Versuche haben Vorrang vor jedem Skip,
  auch bei bestehenden Alt-Doppelbelegen; ein späterer Skip kann einen
  parallelen Versand daher weder verdecken noch einen erneuten Versuch
  auslösen.
- `2e36bdbe`/`894e6a39`: Ein Bereinigungsfehler beim Entfernen eines
  404/410-Abos (z. B. `STORE_WRITE_CONFLICT`) bricht die übrigen Abos nicht mehr
  ab; er wird am Ergebnis des betroffenen Abos als `cleanupError` festgehalten
  und der reservierte Versuch mit den tatsächlichen Transportergebnissen
  abgeschlossen. Die begleitenden `server.js`-Anpassungen (explizite
  Persistenzfehler-Auswertung im Morgen-Cron und kein HTTP-200-Erfolg bei
  fehlgeschlagenem/nicht quittiertem Test-Push) sind vorbereitet, wegen des
  laufenden `server.js`-Schreibslots bei #44 aber vorerst nicht Teil des
  Zweigs; der vorbereitete Patch liegt lokal außerhalb von Git
  (`.ao/attachments/push-server-slot-vorbereitet.patch`) und wird nach
  Slot-Übergabe erneut angewendet.
- `1410ddaa`/`ed0e73fe` (getrenntes Radar-Delta): Partei-Direktfeeds in der
  Radar-Ergänzung sowie der synthetische Frische-Nachweis „neues
  Verarbeitungsdatum, älteres Veröffentlichungsdatum bleibt stale“.

`server.js` und `client.js` sind bis zur Slot-Übergabe nur lesend verwendet. Keine
Änderung an Quellenmotor, Briefing-/Lage-Erzeugung, Workflow/Prüfplan oder
`docs/WEITERMACHEN.md` (der Radar-Eintrag stammt aus dem gemergten PR #1894).
Kein echter Versand, keine Produktionsschreibung, keine
Konto-/Flag-/Secret-Änderung, kein Modellaufruf.

## Lokale Ausführung

Alle Läufe über den Schutzstarter:

```sh
node scripts/lokal.js -- node scripts/push-abnahme-lokal-ui-test.js
node scripts/lokal.js -- node scripts/push-quittung-idempotenz-ui-test.js
node scripts/lokal.js -- node scripts/push-reservierung-ui-test.js
node scripts/lokal.js -- node scripts/radar-parteidirektfeeds-test.js
node scripts/lokal.js -- node scripts/stoerungswahrheit-test.js
```

Der Abnahmetest `push-abnahme-lokal-ui-test.js` nutzt ausschließlich
synthetische Daten und lokale Doubles:

- **Transport:** echter `lib/helmut/push.js` mit synthetischem Mandat, echter
  Web-Push-Verschlüsselung und `fetch`-Stub. Der Test entschlüsselt den
  gesendeten Body mit dem Geräteschlüssel und prüft Typ, Titel, Text, Tag,
  Ziel-URL (`politicianId` + `view=helmut`) sowie genau einen Netzaufruf.
  Wiederholung derselben Meldung sendet nicht erneut.
- **Service Worker:** echte `sw.js` in einem Browser-Double. Simulierter
  `push` zeigt die Notification mit demselben Ziel; `notificationclick`
  schließt sie, setzt den Badge zurück und navigiert ein offenes Fenster
  exakt auf `https://app.example.test/?politicianId=…&view=helmut` bzw.
  öffnet ohne Fenster genau diese URL.
- **Gerät/Permission/Abo:** echte `client.js`-Funktionen in einem
  Browser-Double mit `Notification`, `PushManager` und ServiceWorker-Stub.
  Geprüft werden Registrierung `/sw.js`, Abo mit `userVisibleOnly` und
  aktuellem VAPID-Schlüssel, CSRF-geschützter
  `POST /api/push/subscribe?politicianId=…` und gespeicherter Schalter.
  Verweigerte/blockierte Permission erzeugt kein Abo und keinen
  Subscribe-Aufruf.
- **Regulärer Morgenlauf:** Code-Ausschnitt des echten `server.js`-Handlers
  mit realem `push.js` und Speicher-/Transport-Attrappen. Ein vollständiges,
  gültig gebundenes Briefing erzeugt genau einen Push (`delivered: 1`, eine
  Event-Zeile); ein zweiter Lauf desselben Tages sendet keinen zweiten Push.
  Ein Teilstand ohne Lage speichert das Paket, überspringt den Push mit
  `morgenpaket-unvollstaendig` und erzeugt weder Event noch Netzaufruf.
- **Reservierung/Neustart:** `push-reservierung-ui-test.js` nutzt den echten
  lokalen CAS-Speicher (`.helmut-data`, synthetische Mandanten, danach
  aufgeräumt). Geprüft werden zwei gleichzeitige Reservierungen (genau ein
  Versuchsbeleg), Skip-Upgrade mit identischer Beleg-ID, Abschlussquittung am
  selben Beleg sowie Transport-Erfolg mit fehlgeschlagener Abschlussquittung
  und anschließendem Neustart (frische Module, gleicher persistenter Speicher):
  kein zweiter Netzaufruf, der Versuchsbeleg bleibt erhalten.
- **Kein-Abo-Race und Alt-Duplikate:** Derselbe Test stellt nach, dass A ohne
  Abo keinen Skip vor den parallelen Versuch von B schreibt (B reserviert und
  sendet einmal; A meldet den vorhandenen Versand, kein neuer Netzaufruf, eine
  Event-Zeile) und dass bei gespeicherten Alt-Doppelbelegen der Versuch
  gegenüber einem späteren Skip autoritativ bleibt (kein neuer Skip).
- **Klickpfad:** Der Service-Worker-Test prüft den Klick aus einem geöffneten
  Tab (`focus` + `navigate`) und den Kaltstart ohne Fenster (`openWindow`)
  jeweils exakt auf `?politicianId=<mandat>&view=helmut`. Der Client-Boot-Test
  prüft zusätzlich ohne Sitzung (Loginansicht, kein App-Start, kein Briefing),
  mit nicht freigegebenem/fremdem Mandat (Start nur für erlaubtes Mandat,
  Briefing-Tab) sowie dass `?view=admin`/`?view=radar` nicht freigeschaltet
  werden.
- **Nur Briefing-Ziel:** Ein eigener Test belegt, dass `sendLageChangePush`
  und generische Push-Ziele ihr bisheriges Ziel (`/` bzw. Aufruferwert)
  behalten.
- **Bereinigungsfehler:** `push-quittung-idempotenz-ui-test.js` stellt zwei
  Abos nach (erstes 410, zweites 201), deren Abo-Entfernen mit
  `STORE_WRITE_CONFLICT` scheitert: beide Abos werden abgefragt, das gültige
  zugestellt, der Versuch mit `delivered:1`/`failed:1` und `cleanupError`
  abgeschlossen; der nächste Aufruf sendet nicht erneut.
- **Persistenzfehler im Morgen-Cron/Test-Push (vorbereitet):** Die Nachweise in
  `morgen-paketnachweis-test.js` (Persistenzfehler → `ok:false`,
  `bounded:true`, `ausgabeAbgeschlossen:false`) und die Route-Gegenprobe in
  `push-abnahme-lokal-ui-test.js` (`/api/push/test` bei fehlender Quittung
  HTTP 502) liegen im gesicherten Patch für die `server.js`-Slot-Übergabe
  bereit und sind noch nicht im Zweig angewendet.
- **Grenzen:** Kein Playwright/Chromium im Worktree; kein echter Browser-
  Push-Dienst, kein echtes Gerät und keine Produktionskonfiguration. Der
  Browser-Smoke bleibt der CI-Pflichtprüfung vorbehalten.

## Versandpfad und Guards (statisch bis zur Netzgrenze)

1. **Morgenroute** (`server.js`, `/api/cron/morning-briefing`): Nur aktive
   Mandate; Bau, `morgenversorgung.speicherePaket` und Rücklesung müssen
   verifiziert sein. `laufErfolg` verlangt `!buildFehler`, kein Paketfehler
   und `paket.beleg.vollstaendig === true`. `paketVollstaendig` ist false bei
   offenem Quellenrückstand, strukturell unvollständigem Inhalt oder
   ungültigem Lagebeleg. Dann bleibt es bei
   `push: {skipped:true, reason:"morgenpaket-unvollstaendig"}`. Weitere
   Sperren vor dem Aufruf: offener Lage-Leseausgang, nicht verifizierte
   Frischequittung (bei aktivem Frischevertrag) und
   `pushWiederholung`/`wiederholung` mit unverändertem Inhalt.
2. **Briefing-Push** (`lib/helmut/push.js`, `sendBriefingReadyPush` →
   `sendSmartBriefingPush`): ohne echte Mandatskennung übersprungen; ohne
   inhaltliches Briefing übersprungen; deaktivierte Kategorie `briefing`
   übersprungen; Dedupe-Schlüssel
   `briefing-push:<mandat>:<berlinerTag>:<typ>:<inhaltsschlüssel>`; Ziel-URL
   mit Mandat und `view=helmut`. Lage- und generische Push-Ziele werden nicht
   umgeschrieben.
3. **Zentrale Sendung** (`sendPushToPolitician`): Kommunikationsriegel vor
   jeder Konfigurationsprüfung (`kanal:"push"`, Mandatskennung);
   `isPushConfigured()` verlangt gültige VAPID-Public-/Private-Keys und
   Subject; ein vorhandener Dedupe-Beleg wird nur als „versendet“ gemeldet,
   wenn `delivered > 0`, Fehlversuche bleiben `ok:false`; reine Skips ohne
   Versuch werden nicht doppelt gespeichert. Vor dem Netzaufruf wird der
   Versuch atomar reserviert (`reservePushEvent`, CAS/Retry bei
   `STORE_WRITE_CONFLICT`), ein Skip ohne Abo dabei im selben Beleg
   aktualisiert; die Quittung folgt am selben Beleg (`completePushEvent`).
   Ohne Abo wird der Skip atomar über `recordPushSkipEvent` geschrieben; ein
   vorhandener Versuch hat Vorrang, sonst endet der Weg als ehrlicher Skip mit
   Event `skipped:true`.
   Für jedes Abo folgt `sendPush`:
   erneuter Riegel mit Kennung **und** Endpunktziel, danach Verschlüsselung
   und genau ein `fetch`; 404/410 entfernt das Abo. Der Abschlussbeleg trennt
  `delivered`/`failed` und nennt einen Persistenzfehler ausdrücklich, statt
   Erfolg zu behaupten. Ein Bereinigungsfehler beim Abo-Entfernen bleibt auf
   das betroffene Abo begrenzt (`cleanupError`), die übrigen Abos werden
   weiter verarbeitet und der Versuch wird anschließend abgeschlossen.
   Die Auswertung der neuen Persistenzfehler als Fehlschlag in Morgen-Cron und
   Test-Push ist in `server.js` vorbereitet und wird erst nach Übergabe des
   Schreibslots angewendet.
4. **Klick** (`sw.js`, `client.js`): `notificationclick` nutzt ausschließlich
   `notification.data.url` relativ zur App-Origin; die App wertet
   `politicianId` über die bestehende Server-/Profilfreigabe aus und `view`
   nur aus sicheren Ansichten/Rollen.
5. **Nicht in diesem Pfad:** SMTP/E-Mail (nur Zugangs-/Resetmails),
   `HELMUT_JOB_DISPATCH_MODE=shadow` (OP-30-Job-/Outbox-/Wecktransport). Ein
   Schatten-Jobtransport ist kein Briefing-Zustellweg und kein Ersatz für
   VAPID, Geräte-Abo oder Empfangsquittung.

## Kurze Abnahmeschritte (nach ausdrücklicher Freigabe, ohne echten Lauf hier)

1. **Konfiguration lesend prüfen (ohne Secrets):** VAPID-Public-/Private-Key
   und Subject sind in der aktiven Hetzner-Dienstumgebung gesetzt; die App
   läuft unter HTTPS; `HELMUT_TESTLAUF_KOMMUNIKATION` ist nicht `gesperrt`;
   das freigegebene Testmandat hat keine synthetische Kennungsfamilie
   (`test-kohorte-*`, `test-mdb-*`, `synth-mandat-*`, `stapel-*`), und
   Benachrichtigungen für `briefing` sind aktiv.
2. **Gerät anmelden:** Am freigegebenen Testmandat in der geöffneten App/PWA
   Benachrichtigungen erlauben; Schalter „Push-Benachrichtigungen“ aktivieren
   bzw. Auto-Sync abwarten. Im Admin/Profil die aktive Abo-Zeile und den
   gestiegenen Abo-Zähler prüfen; keine doppelten Abos.
3. **Reguläres fertiges Briefing:** Den regulären Morgenlauf mit vollständig
   gespeichertem, freigegebenem Paket abwarten. Im Push-Protokoll genau eine
   Event-Zeile mit `delivered >= 1` und `failed = 0` für diesen Berliner Tag
   prüfen; ein zweiter Lauf mit unverändertem Inhalt darf kein weiteres
   Event und keinen zweiten Netzaufruf erzeugen. Ein Teilstand/Lauf mit
   fehlender Lage darf `pushSkipped: true` mit
   `morgenpaket-unvollstaendig` melden und kein Event erzeugen.
4. **Klick prüfen:** Notification antippen. Erwartet wird
   `https://<app>/?politicianId=<testmandat>&view=helmut`; die App zeigt
   genau das Briefing des Testmandats, nicht das zuletzt gemerkte andere
   Mandat oder eine andere Ansicht. Bei bereits offener App wird das Fenster
   fokussiert und auf dieses Ziel navigiert; ohne Fenster wird es neu
   geöffnet. Der App-Icon-Badge ist zurückgesetzt.
5. **Gegenproben:** Verweigerte/blockierte Permission oder deaktivierte
   Kategorie `briefing` → kein Abo/Netzaufruf; synthetische Kennung oder
   Testfenster-Riegel → kein Netzaufruf; fremde `politicianId` im Link →
   bestehende Profilfreigabe greift, kein fremdes Mandat.

## Fehlende Produktionskonfiguration / Laufzeitbelege

- Der lesende VAPID-Statuspfad antwortet anonym mit 401; produktsicher ist
  der Status nur über einen freigegebenen authentifizierten Verwaltungs-/
  Betriebsleser oder eine secret-freie Statusausgabe zu belegen. Ob
  `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/`VAPID_SUBJECT` gesetzt sind und ob
  der Kommunikationsriegel im Betrieb offen ist, bleibt als Betreiberbeleg
  offen.
- Ein aktives Geräte-/Browser-Abo am freigegebenen Testmandat, ein
  tatsächlich angenommener Push-Dienst (HTTP 2xx) und der Empfang/Klick am
  Endgerät sind nicht lokal ersetzt und nicht produktiv geprüft.
- Für den Testlauf nicht erforderlich: SMTP-/Mailkonfiguration und ein
  Queue-/Shadow-Transport. E-Mail ist für diesen Abnahmetest kein Ziel.
- Fehlende Laufzeitbelege werden nicht als grün gemeldet; der lokale Beleg
  belegt nur die Produktkette bis zur Transport- und Browser-Grenze.
