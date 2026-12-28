# ARCHITECTURE — Systemkarte Helmut

> **Aktuelle Betriebsarchitektur seit 14.12.2026:** Hetzner betreibt öffentliche Website (`https://www.mithelmut.de`), Webapp/API (`https://app.mithelmut.de`), den Docker-Quellenworker und getrennte private Lage-/Morgenbriefingdienste. Supabase führt PostgreSQL, Auth, `helmut_jobs`, `process_runs`, `helmut_store`, Quarantäne `helmut_quellen_dlq` und Datensicherung; Azure OpenAI bleibt Modellanbieter. Dogado verwaltet Domains und DNS, GitHub Code und CI. Vercel ist außer Betrieb und kein regulärer Rückweg. Kein paralleler Quellen- oder Ausgabeexecutor.
>
> [Hostingwechsel #1685](https://github.com/ernisch/helmut-pilot/pull/1685), Merge `35783005`, Pflicht-CI grün. DNS/TLS und technische Triggerabnahme laut Umschaltbericht bestätigt. Aktueller Live-Stand und offene Freigaben stehen in [CURRENT_STATE.md](CURRENT_STATE.md) und [WEITERMACHEN.md](WEITERMACHEN.md). Der [Hetzner-Rückweg](betrieb/deploy-rollback.md) ist maßgeblich. Alle älteren datierten Abschnitte und Diagramme beschreiben ihren historischen Stand und sind keine aktuellen Anbieteranweisungen.

Die [Worker-Updateautomatik](betrieb/hetzner-quellenworker.md#automatische-worker-updates) bleibt auf Hetzner. App und private Ausgabedienste haben getrennte Laufzeitidentitäten und geschützte Umgebungen. Die öffentliche Website wird statisch ausgeliefert.

**Letzte Aktualisierung:** 2026-12-28 (Produktionsstand der drei SQL-Stufen; Kundenaufnahme, Pakettypen, Ersatzwege, Regionengrenzen und Code→Test; Storage-Einstiegskarte; Live-Bezug, Migrations- und Kostenverweis vom 2026-12-26); Hostingwechsel 14.12. und Verarbeitungskern vom 13.11. bleiben historisch dokumentiert.

**Unveraenderter vorheriger Architekturstand:** 2026-08-15 (Korrekturlauf zum CAS-Vertrag: EIN atomarer Schreibweg `helmut_verstehen_speichere` prueft Besitzer, Reservierung, Fencing-Wert, Zustand und Lease gemeinsam und schreibt Ergebnis + Abschluss in einer Transaktion; nach dem Modellstart fuehrt kein automatischer Weg zurueck nach `offen`); davor 2026-08-14/6 (§7f: **atomarer Verstehensvertrag (CAS)** — eine Zeile je Vorgang mit Besitzer, Lease und monotonem, per Trigger ERZWUNGENEM Fencing-Wert; loest den Karten-Store der Update-Vormerkungen ab und macht Verstehensparallelitaet ueberhaupt erst sicher moeglich; Default AUS, Migration `20260814180000` NICHT angewendet, kanonisch [`betrieb/op30-verstehen-cas-2026-08-14.md`](betrieb/op30-verstehen-cas-2026-08-14.md)); davor 2026-08-14/5 (§7f.1: Outbox-Relay als Antrieb, SSM-Startweg, zwei KMS-Schluessel, Verkabelung aus der echten Vorlage, erstbereitstellbarer azyklischer Graph und Regionsbedingung an jeder Ressource — nicht ausgerollt; §7f: OP-30-Zielarchitektur — transaktionale
Outbox, austauschbarer Transport, verteilte Klassengrenzen, Vorgangswache; alles gebaut,
lokal nachgewiesen, Default-AUS, Migrationen `20260813` NICHT angewendet; kanonisch
[`betrieb/op30-zielarchitektur-2026-08-13.md`](betrieb/op30-zielarchitektur-2026-08-13.md));
davor 2026-08-11 (§7e: die sechs OP-30-Migrationen sind auf Production
**angewendet** — Schema vorhanden, fünfter Auftragstyp `tenant_narrative`, alle Flags weiter
AUS, Pfad im Betrieb wirkungslos); davor 2026-08-08/3 (§7e: V3-Anbindung des Warteschlangenpfads und
KI-Budgetschicht, beide lokal und DEFAULT AUS); davor 2026-08-08/2 (§7e: Phasenfenster für Projektion und Briefing;
zuvor am selben Tag §7e ergänzt: skalierbarer Pfad über eine dauerhafte
Arbeitswarteschlange, OP-30) · davor 2026-07-28 (§7d ergänzt: Matching-Auditpersistenz,
Roadmap-Punkt 23; Migrationsstand nach Production-Anwendung von
`20260728_matching_audit` nachgezogen) · **verankert auf `main` @ `b1d450c`**

> **Zweck:** Orientierung, welche Datei für welche Aufgabe zuständig ist. **Keine**
> Erklärung jeder Datei. Diese Datei wird nur aktualisiert, wenn sich die Architektur
> **tatsächlich** ändert — nicht bei jedem Sprint.
>
> **Verbindlich bei Widerspruch:** Sicherheit/Mandantentrennung →
> [`quellenarchitektur/05-sicherheitsmodell-rls.md`](quellenarchitektur/05-sicherheitsmodell-rls.md) ·
> Quellenmodell → [`quellenarchitektur/02-zielarchitektur.md`](quellenarchitektur/02-zielarchitektur.md) ·
> Status → [`CURRENT_STATE.md`](CURRENT_STATE.md).

---

## Gezielter Verarbeitungskern fuer 100 aktive Kunden (13.11.2026)

Entwicklungsstand: Quellenplan → einzelne unveraenderliche Artikelversionen →
gepruefte Sachstaende → individuelle gespeicherte Tagespakete → App.
Die damals bestehende Hosting-/Supabase-Infrastruktur und Fachprüfer blieben unverändert; aktuelle Rollenverteilung siehe Kopf dieser Datei.
`scalable-pipeline.js` orchestriert einzelne Jobs und mandatsgebundene Reihenfolge;
`storage.js` bindet Artikelarchive und relationale Tagesclaims. Eine skalare
Wiederbeobachtung markiert erneut relevante Artikel, ohne ihren Ursprung oder
Verarbeitungsfortschritt umzuschreiben. `lage-verarbeitungsbeleg.js` sichert
bezahlte Phasen in kleinen bestehenden Briefingzeilen;
`modell-arbeitsgrenze.js` begrenzt den gesamten normalen Modellzugang verteilt.
`briefing-speicher.js` speichert das gebundene Ergebnis einschliesslich Lage/Radar;
`tagespaket-auslieferung.js` liefert dieses im normalen Appstart, Briefing und
Lage-GET ohne fachlichen Neubau oder Modell aus. Quellen-/Profil-/Tenantpruefungen
bleiben verbindlich. Historische ausdrueckliche Leser bleiben getrennt erreichbar.

Keine neue Infrastruktur und kein Production-Rollout durch diese Dokumentation.
[Entscheidung, Umsetzung, gezielte Tests und offene Dimensionierung](betrieb/verarbeitungskern-100-20261113.md).

## 1 · Zentrale Komponenten

**Isolierte native Testumgebung (26.10.2026):** Die begrenzte Hetzner-Steuerung
laeuft ueber GitHub Actions/Tailscale und einen fest gebundenen Root-Controller.
`hetzner-native-setup-coordinator.py` ordnet Recovery, oeffentlichen Checkout,
Pfadsicht und Imageimport; `hetzner-native-setup-driver.py` fuehrt genau eine
Phase aus. `hetzner-native-setup-service.py` bindet diese an einen begrenzten
eigenen systemd-Service und prueft Prozessabschluss/ACK vor ACCEPTED. Diese
Setupquittung erteilt keine native Testfreigabe. Stand und Belege:
[`Hetzner-Automation`](betrieb/hetzner-native-automation-20261026.md).

| Komponente | Datei | Größe | Rolle |
|---|---|---|---|
| HTTP-Server + alle Routen | `server.js` | ~6.700 Z. | Node-`http`-Server, ohne Framework; rendert auch die SPA-Shell (`indexHtml()`) und die servergerenderten Auth-Seiten |
| Historischer Einstieg | `api/index.js` | 1 Z. | Altpfad, nicht Teil des Hetzner-Betriebs |
| SPA-Client | `client.js` | ~13.000 Z. | Vanilla-JS Single-Page-App, `innerHTML`-Rendering, eine `render…View()`-Funktion je Bereich |
| Styles | `styles.css` | ~12.000 Z. | CSS-Variablen-Tokens in `:root`, Light-Mode-Overrides unter `:root[data-theme="light"]` |
| Persistenz | `lib/helmut/storage.js` | ~12.900 Z. | **einziger** DB-Zugriffspfad (Supabase/PostgREST + Blob-Store); Einstiegskarte nach Verantwortung unten |
| Fachlogik | `lib/helmut/*.js` | ~50 Module | Crawler, Understanding, Lage, Radar, Büro, Budget, Auth, Provisionierung |
| Quellenarchitektur | `lib/helmut/quellenarchitektur/*.js` | — | relationales Quellenmodell, Seeds, Gate, PARDOK |
| Service Worker | `sw.js` | — | stale-while-revalidate für Assets |

**Einstiegskarte `lib/helmut/storage.js` (Stand 27.12.2026):**

| Verantwortung | Zwei Einstiege | Aufrufer | Tests |
|---|---|---|---|
| Verbindung | `supabaseRequest`, `getStorageStatus` | [`server.js`](../server.js), [`worker.js`](../worker.js) | [`supabase-request-limit-test.js`](../scripts/supabase-request-limit-test.js), [`app-start-ausfall-test.js`](../scripts/app-start-ausfall-test.js) |
| Mandat/Auth | `assertTenant`, `deleteProfileData` | [`server.js`](../server.js), [`accounts.js`](../lib/helmut/accounts.js) | [`tenant-guard-test.js`](../scripts/tenant-guard-test.js), [`profile-delete-blob-test.js`](../scripts/profile-delete-blob-test.js) |
| Quellen | `persistRawDocumentsDeduped`, `listSourceCrawlTelemetry` | [`scheduler.js`](../lib/helmut/scheduler.js), [`cron-abdeckung.js`](../lib/helmut/quellenarchitektur/cron-abdeckung.js) | [`dedup-quellenkontext-test.js`](../scripts/dedup-quellenkontext-test.js), [`cron-abdeckung-test.js`](../scripts/cron-abdeckung-test.js) |
| Lage/Radar/Briefing | `saveRenderedBriefingV3`, `getGebundeneRadarQuellen` | [`briefing-lauf.js`](../lib/helmut/briefing-lauf.js), [`tagespaket-auslieferung.js`](../lib/helmut/tagespaket-auslieferung.js) | [`briefing-frische-e2e-test.js`](../scripts/briefing-frische-e2e-test.js), [`tagespaket-auslieferung-test.js`](../scripts/tagespaket-auslieferung-test.js) |
| Queue | `jobQueueEnqueue`, `jobQueueClaimPlanfenster` | [`scalable-pipeline.js`](../lib/helmut/scalable-pipeline.js), [`worker-betrieb.js`](../lib/helmut/worker-betrieb.js) | [`artikel-warteschlange-datenbank-test.js`](../scripts/artikel-warteschlange-datenbank-test.js), [`quellen-claimplanfenster-test.js`](../scripts/quellen-claimplanfenster-test.js) |
| Kosten | `recordLlmUsage`, `getRunCostReport` | [`ai.js`](../lib/helmut/ai.js), [`server.js`](../server.js) | [`kostenmessung-test.js`](../scripts/kostenmessung-test.js), [`betriebskosten-budget-test.js`](../scripts/betriebskosten-budget-test.js) |
| Retention | `helmutRetentionBereinigen`, `schliesseVorgangAb` | [`retention-lauf.js`](../lib/helmut/retention-lauf.js), [`server.js`](../server.js) | [`retention-lauf-test.js`](../scripts/retention-lauf-test.js), [`retention-metadaten-test.js`](../scripts/retention-metadaten-test.js) |

**Büro:** Mandantengetrennte Bürodaten laufen über `saveTask`/`getTasks` (Aufrufer [`server.js`](../server.js); Tests [`mandantentrennung-test.js`](../scripts/mandantentrennung-test.js) und [`cross-tenant-security-test.js`](../scripts/cross-tenant-security-test.js)); die Oberfläche steht in Abschnitt 8.

**App-Bereitschaft ≠ echte DB:** Öffentliche Shell und Appstart können auch bei Datenbankausfall erreichbar bleiben. `getStorageStatus()` und `v3StoreReady()` sind Status-/Konfigurationsprüfungen, kein Datenbank-Roundtrip; echte Datenzugriffe laufen über `supabaseRequest` (Belege: [`app-start-ausfall-test.js`](../scripts/app-start-ausfall-test.js), [`supabase-request-limit-test.js`](../scripts/supabase-request-limit-test.js)).

**Wichtig:** `server.js`, `client.js` und `styles.css` sind sehr groß. Immer gezielt
suchen (`Grep`) und **abschnittsweise** lesen — nie vollständig öffnen.

## 2 · Historischer Datenfluss vor der Hetzner Umschaltung

```
Vercel Cron ──► /api/cron/crawl ──► scheduler.runSourceCrawl
                                      │  Quellenplan (relational, SOURCE_MODE=on)
                                      ▼
                                    crawler.js ──► raw_documents
                                      │
                                      ▼
              /api/cron/understanding ──► understanding.js (LLM, budget-gated, gelockt)
                                      │
                                      ▼
                                  knowledge_objects (+ document_findings)
                                      │
        ┌─────────────────────────────┼─────────────────────────────┐
        ▼                             ▼                             ▼
   matching/decisions            radarState.js                  lage.js
        │                             │                             │
        └──────────► /api/app/start ──┴──► client.js (Heute · Lage · Radar · Büro)
```

Ergänzend: `/api/cron/morning-briefing` und `/api/cron/lage-briefing` erzeugen das
Briefing, `/api/cron/health-report` den Betriebsbericht (Watchdog + Alarmpfad).

**Appstart bei Datenbankausfall:** Die öffentliche Shell und die bestehende Liste öffentlicher
Dateien werden bei GET und HEAD vor der Konten und Mandatsauflösung ausgeliefert. Der frühere
Pilotzugang bleibt davor wirksam. Alle Fachrouten behalten ihre Identitäts und Mandatsprüfung.
Die Adminvorbereitung läuft erst beim begrenzten Anmeldeauftrag. Ein nicht prüfbares Sessioncookie
liefert 503 ohne Cookieänderung; die Oberfläche zeigt eine Störung und gibt keinen Cache für eine
unbekannte Identität frei. Der Sessionabruf wird einschließlich Antwortinhalt nach sechs Sekunden
abgebrochen. Aktueller Übernahmestand und Grenzen: `CURRENT_STATE.md`, Sicherheitsrahmen §51.

**Getrennte Prosa, interne Vorschau (21.09.2026).**
`prosa-einordnung.js` bindet unveraenderte freigegebene Faktensaetze und
separat gepruefte, sichtbar fehlbare Einordnung. `prosa-einordnung-ai.js`
ist der vorbereitete zweistufige Adapter durch den vorhandenen Kostenriegel,
ohne automatischen Aufrufer. `prosa-vorschau.js` liefert nur einen
prozesslokalen Zugang fuer die internen Optionen von `buildV3Briefing` und
`buildLageBriefing`; kein HTTP Parameter oder Flag aktiviert ihn. Beide
Client Ansichten rendern denselben getrennten Vertrag. Der regulaere
Briefingspeicher lehnt Vorschauen ab. Bestehende Generatoren, Nachlauf und
Qualitaetstore bleiben erhalten; kein regulaerer Produktnachweis.
[Vertrag und Grenzen](betrieb/prosa-belegplan-2026-09-20.md#freigegebene-trennung-von-tatsachen-und-einordnung).

## 3 · Quellenarchitektur

Drei sauber getrennte Ebenen (Details:
[`quellenarchitektur/02-zielarchitektur.md`](quellenarchitektur/02-zielarchitektur.md)):

- **Herausgeber** (`publishers`) — wer veröffentlicht; einmal je Domain; trägt eine
  Belegfunktion (`official_primary`, `direct_interest`, `journalistic`,
  `data_source`, `aggregator`).
- **Abrufweg** (`retrieval_paths`) — wie abgerufen wird (RSS, API, HTML, Google News);
  mit Status und Aktivierungsmodus.
- **Paket** (`packages`) — wofür gebündelt wird; Profile bekommen Pakete über den
  Resolver, nicht einzelne Quellen.

**Kundenaufnahme und Pakettypen (synthetisch belegt).** Das Verwaltungsformular
„Kunde anlegen“ (`verwaltung/einfach/api.mjs`; Auswahllisten aus `client.js` und dem
generierten `verwaltung/einfach/profil-auswahl.mjs`) legt im bestehenden Weg ein
gesperrtes Konto und ein inaktives Profil an; es sendet keine Einladung. Aktivierung,
Zugangsfreigabe und erst danach der Einmalzugangslink bleiben getrennte
Betreiberhandlungen. Ein belegter synthetischer Fall ist das Listenmandat WK063 der
Grünen über das Formular ([Paket 3](betrieb/mandatsstart-paket-3-20261226.md));
vorhandene Tests belegen daneben drei Admin-Mandatsstarts und zehn synthetische
Bundestags-, Berlin- und Brandenburg-Profile. Der Resolver leitet aus dem Profil
Pflicht- und optionale Pakete ab: `bund-basis` (Bundestag) bzw. `bund-basis` plus
`<land>-basis` (Landtag), dazu nach belegtem Bedarf Landespartei-, Fach-, Regional-
und das personenbezogene Paket `profil-<mandats-id>` (nur wirksam, wenn eine DB-Zeile
existiert). Vorbereitete Pakete werden nie automatisch aktiviert;
`HELMUT_LANDESMODULE` gilt je Land, manuelle Wege laufen nie automatisch. Die
öffentliche Bundestagsdefinition wird im gemeinsamen Compiler als genau ein geteilter
`source_fetch`-Auftrag mit `tenantId=null` geplant; Personensuchen bleiben je Mandat
getrennt.

**Gültige Formularprofile und offene Parteiregistry.** Die vorhandenen
Formularoptionen bleiben vollständig erhalten (`profilePartyOptions`/
`profileFactionOptions` in `client.js` und im generierten `profil-auswahl.mjs`). Fehlt
für eine wählbare Partei die Registry, bleibt das eine sichtbare Konfigurationslücke:
Im Formular stehen sechs wählbare Parteien ohne Parteipaket (`BVB / FREIE WÄHLER`,
`Bündnis Deutschland`, `Die PARTEI`, `ÖDP`, `Piratenpartei`, `Volt`; `parteilos` braucht
keines). Für ein synthetisches Bundestagsmandat mit `Volt` in Niedersachsen werden `bund-basis`,
`fach-verkehr`, `regional-niedersachsen` und das Personenpaket aufgelöst (Code-Seed;
der lesende Produktionsstand 26.12. führt Niedersachsen ohne aktives Paket);
`optionalMissing` meldet `partei:volt`, der Abdeckungsbericht den Fehler
`bedarfszuordnung_fehlt` („Benötigtes Quellenpaket partei:volt fehlt“). Das darf weder
durch ein leeres Paket kaschiert noch durch Entfernen vorhandener Optionen oder
Aktivieren rechteungeklärter Quellen „gelöst“ werden. Ein belastbarer Abschluss braucht
belegte Paket-, Entitäts- und Quellenangaben ohne Aktivierungsbehauptung.
[Fach-/Parteitest](../scripts/fach-parteiquellen-test.js) hält Volt und Bündnis
Deutschland als unaufgelöst fest; [Paketzuweisungstest](../scripts/paketzuweisung-nachweis-test.js)
prüft die automatische Zuordnung ohne Kernänderung.

**Ersatzwege und Quellenzustände.** Freigegebene Ersatzwege bleiben explizit und
belegt: reparierte, verifizierte Feed-URLs ersetzen früher defekte Wege; Google News
bleibt als `googlenews_search`-Suchweg mit echtem Herausgeberbezug sichtbar und wird
nie als Herausgeber ausgegeben. `HELMUT_SOURCE_MODE=on` liest relational; der
Altkatalog `lib/helmut/sources.js` ist nur Fallback bei leerem oder nicht ladbarem Plan
(bytegleich getestet, Rechtepause und Landesmodule beachtet). Der Abdeckungsbericht
(`quellenarchitektur/abdeckungspruefung.js`) markiert `abruf_gestoert`,
`inhalt_veraltet` und `zugriffsrechte_ungeklaert` und verweist auf die Prüfung eines
direkten Ersatzwegs; `source-failure.js` erkennt Alternativen nur innerhalb desselben
Pakets. Pausierte/`manual`-Wege und rechteungeklärte Quellen bleiben inaktiv;
`pardok-dokumentklassen.js` führt dokumentierte `ersatzweg`-Angaben für
Berlin/Brandenburg. Keine automatische Rechtefreigabe oder Aktivierung.

**Zuständigkeit und offene Regionen.** Alle 16 Länder sind in
`seeds/landesmodule-deutschland.js` strukturell mit `*-basis` (Status `prepared`)
angelegt; Parser-belegte `LANDESQUELLEN` gibt es für neun Länder (BW, BY, BE, BB, NI,
NW, HE, SH, SN), für sieben (HB, HH, MV, RP, SL, ST, TH) fehlen sie. Alle Landesquellen
sind vorbereitet und inaktiv. Regionalpakete: `regional-niedersachsen` ist im Code-Seed
formal `active`, seine sieben benannten Wege stehen aber auf `paused/manual` und die
vier Themensuchen auf `needs_review`; der lesende Produktionsstand 26.12. führt
Niedersachsen ohne aktives Paket. `regional-berlin`/`regional-brandenburg` sind
vorbereitet, übrige Länder ohne Regionalpaket.
Der Importvertrag (`lib/helmut/profil-import.js`,
`schemas/mandatsprofil-import.schema.json`) unterstützt nur `bundestag`,
`landtag-berlin`, `landtag-brandenburg`; `regionaler-profilbezug.js` löst
Wahlkreisoriginale nur für Bundestag/Berlin/Brandenburg auf (für übrige Landtage bleibt
ein gültiger Formularwahlkreis `wahlkreis_offen` ohne Original). `seeds/entities.js`
führt vier Parlamente und drei Regierungen; viele Landes-Herausgeber haben keinen
Entitätsbezug. Freigabe, Rechte und Aktivierung je Land bleiben Betreiberzuständigkeit;
keine automatische Vollversorgungszusage.

Amtliche Landesfakten können über denselben `source_fetch`-Auftrag wie andere
Quellen eingehen. Der Katalog bindet Herausgeber, Originaladresse und Faktenleser.
Der Worker prüft die Abruffreigabe, die aktiven Mandate und den aktuellen
Zugriffshinweis des Herausgebers. Nach bestätigter Ablage im Rohdokumentspeicher
schreibt er eine auftragsgebundene Quittung. Kalender- und Verzeichnisfassungen
erzeugen dabei keine Analysejobs. Der
[Mandatsnachweis](quellenarchitektur/mandatsmatrix-bund-berlin-brandenburg-20261212.md#regulärer-abruf-und-kundenausgabe) führt die vorbereiteten Wege und ihre Abrufgrenzen.

DIP-Drucksachen geben die im amtlichen Urheberfeld bestätigte Fraktionsaktivität
mit Originalverweis aus. Der OP-03-Leser liefert die Metadaten anhand der
Entscheidungs- und Dokumentbindung des angemeldeten Mandats. Eine fehlende oder
abweichende Originalfassung lässt die Ergänzung geschlossen.

**Quellenfälligkeiten nach [#1266](https://github.com/ernisch/helmut-pilot/issues/1266#issuecomment-7004523155).**
Der vorhandene Manifest-Cursor setzt frühere Pläne im regulären Quellenfenster fort.
Die Queue bewahrt die ursprüngliche Fälligkeit, der Manifestauftrag die fachliche
Frist. `due_at` hält die Wiedervorlage. Fällige Morgenpflichten erhalten in
allen Fenstern Vorrang. Um 03:30 und 04:30 UTC folgt jeweils eine fällige
Altaufgabe vor der übrigen Tagesarbeit. Der service-only Claim
verwendet die bestehenden Queue-Leases. Bei fehlendem RPC greift der bisherige
Claim. Die Migration `20261119091317_quellenfaelligkeit_claim.sql` ist in
Production aktiv. Den geprüften Rückweg und den Datenbankbeleg führt der
[Betriebsbericht](betrieb/quellenfaelligkeit-20261119.md).

DIP bündelt die neutrale HTTP-Abfrage pro Tagesfenster. Die bestehende
Profilauswahl und die Prüfung von Mandatsbezug und Fundstelle gelten bei der
Ausgabe. PDF und ICS speichern zulässige Fakten je bestätigtem Originalteil mit
Fassungsfingerabdruck. Ein Retry prüft Katalog, Rechte, Zugriff und Dokumentliste
erneut. Identische geprüfte Teile desselben Auftrags brauchen keine weitere
Originalreservierung. Öffentliche Google-Suchen verwenden bestätigte
Originaladressen auch über Slots hinweg, wenn Abrufweg-ID, Fund-URL, Titel,
Publikationszeit und Herausgeberhost belegt passen. Für die aktiven
Katalog-Einzelabfragen zählt die bestätigte Feed-URL. Personensuchen prüfen
vor der Linkauflösung den gespeicherten Profilbezug und den zugehörigen
Tages- oder Archiv-Feed. Sie übernehmen keine gemeinsam gespeicherten Suchbelege.

Der Abdeckungsbericht vergleicht aktive Abrufwege und Paketbedarf mit Tagesmanifest,
Queue und Ergebnisbelegen. Wiederkehrende Archivschlüssel behalten die Fälligkeit
ihres ersten Manifests. Analyse, Lage und die quittierte Fassung der Morgenausgabe
werden separat geprüft. Bei übrigen Tagesquellen kann auch ein späteres Paket
die Verarbeitung belegen. Abschluss ohne Ergebnisbeleg, abweichende Abrufdefinition,
Wiedervorlage und verspätete Ausgabe sind sichtbare Befunde. Die lesende
Produktionsbilanz und die Kapazitätsrechnung stehen im [Betriebsbeleg](betrieb/quellenfaelligkeit-20261119.md).

**DIP Dokumentangaben (20.09.2026).** Der bestehende Drucksachenadapter
bewahrt Originaltitel, expliziten Dokumenttyp, oeffentliche Urheber und
Ressortlabels getrennt in `raw.helmutDipQuellfelder`. Der begrenzte Vertrag
`dip-quellfelder.js` bindet diese Felder an Titel, URL, Publikation und Typ;
Leser projizieren nur diesen Teilbaum. Beide Fachpfade und die getrennte
Briefingpruefeingabe erhalten dieselben Dokumentangaben. Fehlendes bleibt
unbekannt; ein Fallbacktyp ist kein amtlich gelieferter Typ. Der Hash belegt
Datenkonsistenz, weder eine Signatur des Herausgebers noch Inhaltswahrheit.
Keine neue Tabelle, kein Bestandsbackfill und kein Ersatz fuer die offene
allgemeine Faktenpruefung.

Bei gueltig gebundenen DIP Angaben benutzt die globale Deduplizierung die
API Dokumentkennung als Fingerabdruck. Gleicher Titel und gleicher Urheber
duerfen verschiedene Drucksachen nicht zusammenlegen. Der kanonische
Adressabgleich zum alten Bestand bleibt erhalten; keine Umschreibung alter
Kennungen. Beide Schreibwege speichern einen Quellentitel nur vollstaendig
innerhalb der bisherigen300 Zeichen Grenze. Ein laengerer Titel bleibt
unbekannt, damit eine spaete Verneinung oder Bedingung nicht verlorengeht.
Der getrennte vorhandene Kontext bleibt erhalten.

**Landesmodule** (Berlin, Brandenburg) sind im Crawl-Plan gesperrt, bis ihr Land in
`HELMUT_LANDESMODULE` ausdrücklich genannt ist — **je Land getrennt**, Default leer,
fail-closed (kein Sammel-Schlüsselwort). Zusätzlich gilt: ein Abrufweg mit
`activation_mode='manual'` wird nie automatisch abgerufen. Beide Regeln stehen im
ausführenden Plan (`source-mode.buildRelationalCrawlPlan`), nicht in `model.isPathActive`.
Runbook: [`betrieb/berlin-aktivierung.md`](betrieb/berlin-aktivierung.md).

`HELMUT_SOURCE_MODE=on`: die relationale DB ist die aktive Wahrheit. Der hartkodierte
Katalog `lib/helmut/sources.js` ist **nur noch Fallback** (Ladefehler/leerer Plan).
Personenbezogene Quellen stehen **nicht** im geteilten Katalog, sondern entstehen zur
Laufzeit aus dem Profil (`scheduler.personNewsSource`, id `<mandats-id>-news`).

**Betriebssicht auf dieselben Daten** (abgeleitet, ohne eigene Speicherung):
`quellenarchitektur/paket-inventur.js` führt Bestand, Crawl-Plan, Referenzzählung und die
Punkt-16-Störungserkennung zu **einer Zeile je Paket** zusammen und leitet daraus genau
einen Zustand ab (gesund · eingeschränkt · ausgefallen · inaktiv · unbekannt). Ausführbar
über `scripts/paket-inventur.js`, sichtbar im Admin unter „Quellen & Watchdog". Kanonisch:
[`quellenarchitektur/30-paket-inventur-production.md`](quellenarchitektur/30-paket-inventur-production.md).

## 4 · Mandantenmodell

- Ein Mandant = ein Mandat = `politicianId` (= `user_id` in allen Tabellen).
- **Kein Mandant ist hartkodiert**, keiner ist Default oder Fallback (PR #97). Crons
  laufen über alle aktiven DB-Mandate, je Mandant isoliert.
- Cache-Schlüssel tragen die Mandanten-ID (`bf-<userId>-…`, `office-<user>-…`).
- Profile liegen relational (`mandate_profiles`, Exklusivmodus seit PR #113);
  Konten/Sessions liegen im Blob `main-auth` (dokumentierte Restlücke, → OP-03).
- Provisionierung/Teardown: `lib/helmut/provisioning.js`,
  Runbook [`betrieb/zweitmandant-provisionierung-runbook.md`](betrieb/zweitmandant-provisionierung-runbook.md).

## 5 · Authentifizierung

- `HELMUT_AUTH_MODE=accounts` schaltet den Kontomodus (`lib/helmut/auth.js`,
  `lib/helmut/accounts.js`). Identität wird **ausschließlich serverseitig** aus dem
  Session-Cookie `helmut_session` aufgelöst; `pickPoliticianId` validiert gegen die
  Session — eine `user_id` aus dem Request wird nie übernommen.
- Lokaler OP-03-Prüfstand (12.12.2026): GoTrue bestätigt Identität und Sitzung.
  PostgREST erhält das Sitzungstoken. Die aktiven Mandatsmitgliedschaften und
  Schreibrechte werden in PostgreSQL geprüft. Die Bindung, Widerrufe und
  Exportquittungen liegen in einem privaten Schema. Der Bestands- und Rückweg
  ist an denselben App-Auth-Store gebunden. Die bisherige Produktionsarchitektur
  gilt bis zur gesonderten Freigabe. [Aufbau und Abnahme](betrieb/op03-rls-umsetzungsplan-20261212.md)
- Rollen-Gate je Route: `requireRoleOr403(…, "admin")`.
- Globaler CSRF-Guard: HMAC-Token via `GET /api/security/csrf`, Header `X-CSRF-Token`.
- Getrennt davon: Pilot-Zugang über `POST /api/pilot/unlock` (Cookie `helmut_pilot`,
  `PILOT_SECRET`).
- Servergerenderte Seiten ohne SPA: `/passwort-setzen` (muss vor jeder Session laden).

## 6 · Datenbank

- `lib/helmut/storage.js` ist die öffentliche CommonJS-Fassade für App, Worker und
  Werkzeuge. Sie bindet die gemeinsamen Speicherhelfer beim Laden des Moduls.
- `lib/helmut/storage-quellen.js` bündelt den relationalen Quellenkatalog, die
  Abruftelemetrie, die Lesung der jüngsten Crawl-Quittung und die beiden allgemeinen
  Rohdokumentfenster. Es erhält Transport, Bereitschaftsprüfung und die gemeinsamen
  Lesehelfer aus der Fassade.
- `lib/helmut/storage-ausgaben.js` bündelt die mandatsgebundenen Leser für
  Briefing, Tagespaket und die gespeicherte Vorgängerkette. Paket und
  Quittungszeiger kommen aus einem gemeinsamen Snapshot. Die Fassade liefert
  Mandantenprüfung und Transport. Die Kurzzeilen-View bleibt der Dienstrolle
  vorbehalten, während OP-03 direkt die mandatsgebundene Projektion nutzt.
- `storage.supabaseRequest` bleibt der öffentliche Einstieg für PostgREST. Die
  Fassade bindet `lib/helmut/storage-transport.js` einmal pro Laden von `storage.js`.
  Auth-Store, alte Speicherpfade und Fachmodule teilen die FIFO mit zwei Plätzen
  und das beim Laden gelesene Zeitbudget. Wartezeit, Abruf und Antwortinhalt zählen
  gegen dieselbe Frist. Ein Platz wird erst nach Ende der Antwortverarbeitung
  freigegeben und dann auch für die DB-Laufzeit gezählt. Der Transport nutzt die
  vorhandene OP-03-Instanz für Sitzung und Header und sonst den bisherigen
  Dienstrollenpfad. Die Mandantenregeln liegen bei Fassade und OP-03.
- `service_role` hat **BYPASSRLS** → die vorhandenen 23 RLS-Policies sind angewendet,
  aber **funktional inert**. Durchsetzend sind `assertTenant`/`assertTenantRows`
  (`storage.js`) plus ein verpflichtender `user_id=eq.<tenant>`-Filter.
- Auth- und Blob-Schreibpfade koppeln gelesene Revision, bedingtes Schreiben und
  Quittung. Nur der bestätigte Konflikt erlaubt erneutes Lesen und Anwenden.
  Nach einem unklaren Schreibausgang muss der gespeicherte Stand geklärt werden.
- Bei der Queue bindet die Claim-Entscheidung den Auftrag an Eigentümer und Lease.
  Lease-Verlängerung und Finish prüfen denselben Eigentümer. Ein unklarer Claim
  kann bereits eine Lease halten. Auftragsanlage und Outbox-Absicht entstehen
  atomar zum Idempotenzschlüssel. Übergabe, Bestätigung und Abgleich bewahren
  diese Bindung auch bei unklarem Versand.
- Kostenreservierung und Abschluss verwenden denselben Ergebnisschlüssel.
  Freigabe setzt einen belegten Nichtaufruf voraus, damit ein unklarer Ausgang
  die Reserve nicht ein zweites Mal verfügbar macht.
- Retention und Löschung binden Freigabe, Klasse und Ausführungsmodus an begrenzte
  RPC-Batches. Die atomare Abhängigkeitsprüfung und der bestätigte Vollzug tragen
  die Löschmeldung. Fehlende oder gekappte Daten liefern keinen Löschbeleg.
- Zwei Speicherformen nebeneinander: relationale Tabellen **und** ein zentraler
  JSON-Blob (`helmut_store`, Zeilen `main`, `main-auth`, `main-p-<id>`; seit 2026-07-29
  zusätzlich die **kleine, eigenständige** Zeile `main-cron-fairness` mit dem
  Fairnesszustand der Crons — nur Scheduler-Metadaten, monotone Verschmelzung und seit
  2026-08-02 **bedingtes Schreiben** (Compare-and-Set über `data.rev`), deshalb **nicht**
  vom Last-Write-Wins-Risiko unten betroffen, §7. **Korrektur, in Production belegt
  (Befund F-CAS, 2026-08-02):** die frühere Angabe „genau ein Schreiber" war falsch —
  es ist ein Codepfad, aber mehrere gleichzeitig laufende Cron-Prozesse benutzen ihn, und
  ohne Bedingung verlor die Zeile dadurch nachweislich einen Abschluss. Monotone
  Verschmelzung allein schützt **nicht**; sie ist monoton gegenüber dem *gelesenen* Stand.
  Kanonisch: [`betrieb/cron-fairness.md`](betrieb/cron-fairness.md) §13).
  **Speicherschutz ab 06.09.2026:** Der Auth Blob schreibt mit CAS über `_authStoreRevision`.
  Main und Mandatsspeicher nutzen ebenfalls bedingte Writes über `_storeRevision`: INSERT nur
  nach belegter Abwesenheit, sonst PATCH mit der gelesenen Revision und eindeutiger Quittung.
  Veraltete Schreibstände werden verworfen; nach frischem Lesen muss die fachliche Änderung
  erneut angewendet werden. Cachekopien tragen eine unveränderliche Lesemarke. Kein Schutz
  gegen alte unbedingte Fremdschreiber und keine Transaktion über mehrere Zeilen. Der lokale
  Dateispeicher ist zwischen Prozessen weiterhin ungeschützt. Rolloutstand: `CURRENT_STATE.md`, SR §50.
  **Belegt am 2026-07-27 (Befund W-2):** parallele Auth-Store-Writer überschreiben
  einander die Prozess-Lauftelemetrie (`processRuns`). Deshalb ist die
  **kanonische Lauftelemetrie seit 2026-07-27 relational**: `public.process_runs`,
  atomarer Upsert je `(run_id, process)` (Migration angewendet 14:03 UTC,
  `HELMUT_PROCESS_RUNS_RELATIONAL=on` seit 14:23 UTC). Der Blob wird als
  Spiegel weitergeschrieben (idempotent, Fehler sichtbar), gelesen wird **dual**
  — relational hat Vorrang, der Blob-Altbestand bleibt ohne Datenmigration
  lesbar (`betrieb/befund-werkzeug-haertung-w1-w2.md` §14/§15).
- Lebenszyklus-Lesepfade (`listRawDocuments`, `listRecentRawDocuments`,
  `listKoDocumentLinks`, `listKnowledgeObjectStates`) werfen bei technischen
  Fehlern einen typisierten `StorageReadError` (Quelle + Fehlerklasse) statt
  still `[]`/Teilmengen zu liefern (Befund W-1). `[]` heißt ausschließlich
  „erfolgreich gelesen, null Zeilen".
- Migrationen: `supabase/migrations/`. **Jede Migration hat eine
  `…_rollback.sql`-Datei.** Welche Migrationen offen sind, führt ausschließlich
  [CURRENT_STATE.md](CURRENT_STATE.md); die frühere Liste „nur noch `20260720`“ ist
  historisch und nicht mehr maßgeblich. Jede Anwendung bleibt freigabepflichtig.

## 7 · Crawler und Verarbeitung

| Schritt | Modul |
|---|---|
| **Mandantenreihenfolge der Crons (fair, persistent)** | `cron-fairness.js` |
| Plan bauen (relational vs. Katalog) | `quellenarchitektur/source-mode.js` |
| Abruf, Feed-Parsing, Retry | `crawler.js`, `google-news-hardening.js` |
| Lauf-Orchestrierung, Locks, Telemetrie | `scheduler.js`, `source-telemetry.js`, `crawl-run-state.js` |
| Dedup + Fundstellen | `dedup.js`, `quellenarchitektur/dedup-global.js` |
| **Vorgangsidentität (Anker, Cluster, Kennung)** | `vorgang-identity.js` |
| **Herausgebererkennung (Herkunft ≠ Beleg)** | `herausgeber.js` |
| Verstehen (LLM) | `understanding.js`, `quellenarchitektur/understanding-gate.js`, `ai.js` |
| **Endzustand je Rohdokument + Watchdog** | `vorgangs-lebenszyklus.js` |
| Aufrufzaehler und Vorrangreserven | `llm-budget.js` |
| Atomarer Gelddeckel | Produktiver Betreibervertrag: `betriebskosten-budget.js` (vor HTTP in `ai.js`); Testpfad separat: `testkosten-budget.js`. Voller Betrag auch bei ungeklärtem Ausgang, bedingter Auth-Schreiber. Aktueller Betreiberdeckel: 2,00 USD je UTC-Tag, 60,00 USD gesamt, 300 Aufrufe/Tag ([Gelddeckel 29.11.2026](betrieb/gelddeckel-20261129.md)); Supabase-Spend-Cap aktiv, ca. 50 EUR brutto/Monat Betreiberziel, kein automatisches Limit genau in dieser Höhe. |
| Amtliche Vorgänge | `dip.js`, `quellenarchitektur/pardok-parser.js`, `pardok-dispatch.js` |

Alle Läufe sind über **atomare, fail-closed Locks** (`pipeline_locks`) gegen
Doppelstart geschützt. Ein bewusster Doppelstart in Production ist **verboten**.

**Artikelkontext (17.09.2026, regulaerer Anschluss vorbereitet, Default AUS).**
`buildUnderstandingPrompt` erlaubt fuer einen ausdruecklichen lokalen Versuch
genau einen gesonderten Originalabsatz mit maximal600 Zeichen. `artikelkontext.js`
bindet ihn an eine bereits ausgewaehlte Quelle und deren unveraenderten Eingabestand.
Der bisherige Auszug bleibt erhalten. Der Promptbau loest selbst keinen Abruf oder
Schreibvorgang aus und liest keine beliebigen Rohtextfelder implizit.
Erstverstehen und Aktualisierung reichen den ausdruecklichen Beleg weiter. Sie pruefen
ihn vor Reservierung und Budget, halten Prompt und Quelldokumente fuer diesen Versuch
fest und binden den genauen Prompt an den vorhandenen CAS Eingabehash. Ohne CAS kein
Versuch mit Zusatz. Ohne aktivierten Anschluss oder explizite Option bleiben Prompts und Reservierungskennungen unveraendert. Kein automatischer
Neuversuch durch einen neuen Beleg. Der Hash speichert den Quellentext nicht und ersetzt
keinen dauerhaften Herkunftsnachweis. [Vertrag und Nachweis](betrieb/gipfel-quellenluecke-2026-09-17.md#bindung-an-die-verstehenseingabe).

`artikelkontext-gewinnung.js` gewinnt aus einer expliziten HTML Antwort einen
Version2 Beleg: Artikelidentitaet, ganzer HTML Absatz und strukturierter Artikeltext
muessen zusammenpassen. Die eindeutige hoechste Zahl unterschiedlicher Titelwoerter
bestimmt die Auswahl; Gleichstand, fehlender Text und Ueberlaenge bleiben Luecken.
Antwortgrenze1MiB, Absatzgrenze600 Zeichen, keine Kuerzung. Antwort und Artikeltext
werden gehasht, Absatzposition und Auswahlverfahren festgehalten. Das ist eine
allgemeine Textauswahl, kein fachlicher Eignungsnachweis. Die Versorgung wird ausschliesslich durch die unten beschriebene Ausfuehrungsschicht angefordert. [Gewinnung und Grenzen](betrieb/gipfel-quellenluecke-2026-09-17.md#automatische-absatzgewinnung).

`artikelkontext-beschaffung.js` bereitet den ausdruecklichen Einzelabruf samt
bestaetigter Ablage vor. Der reine Adapter `artikelkontext-belegspeicher.js`
haelt den Speicher unabhaengig vom Crawler. Eine globale `helmut_store` Zeile je Dokument und
Quellenstand wird zuerst ausschliesslich eingefuegt und zurueckgelesen. Nur der
Gewinner ruft ueber `crawler.fetchUrl` ab. Abschluss per CAS auf Versuch und
reservierten Zustand, danach erneute Ruecklesung. Ein bestaetigter Version2 Beleg
bleibt unveraendert; Luecken und unklare Ausgaenge erlauben keinen neuen Abruf.
Der Sonderpfad verlangt bestehende Anbietersteuerung, maximal einen HTTPS Request,
20s und1MiB; Zieladressen werden am Socket DNS geprueft, nur oeffentliches IPv4.
Keine neue Tabelle oder Migration. Production Nutzung bleibt gesondert freizugeben.
[Speichervertrag und Grenzen](betrieb/gipfel-quellenluecke-2026-09-17.md#begrenzter-abruf-und-bestaetigte-belegablage).

`artikelkontext-lauf.js` verbindet die regulaeren Verstehenseinstiege in Server,
Scheduler und Warteschlangenworker mit der Beschaffung. Default AUS; nur exaktes
`HELMUT_ARTIKELKONTEXT=on` aktiviert den vorbereiteten Anschluss. Kein Datei Flag
und keine Umgebung gesetzt. Der Fachkern erhaelt eine injizierte Versorgung und
importiert weiterhin keinen Crawler. Er prueft nach Resolver und bestehenden
Kurzschluessen, vor CAS Reservierung und Modellbudget. Snapshot, genaue
Promptbindung, Quellenzahl und alle bestehenden Modellgrenzen bleiben erhalten.

Genau der erste direkte Medienartikel der unveraenderten Auswahl von maximal
zwoelf Dokumenten wird angefordert; keine Ersatzauswahl bei Fehlern. Pro Aufruf
einer bestehenden Verstehensschleife maximal ein neuer Abruf, unabhaengig von deren
Clusterparallelitaet. Bestaetigte Belege brauchen keinen neuen Abrufplatz. Der
Deckel ist keine globale Tages oder500er Kapazitaetszusage. Bestehende Anbietergrenzen
und globale Reservierung je Dokumentstand bleiben wirksam.

Die engere vorhandene absolute oder relative Laufzeit begrenzt bei aktivem
Anschluss sowohl Versorgung als auch Verstehensschleife und Modellstart. Die
relative Frist beginnt vor dem Vorlauf und wird danach nicht neu gestartet.
Ohne Frist kein Artikelkontextversuch. Vor Bestandslesung, neuem Abruf und nach
Beschaffung wird verbleibende Zeit einschliesslich Modellreserve geprueft.
Zeitvertagungen bleiben vorgemerkt und im Auftrag offen; die Bilanz ist blocked
oder bei Teilwirkung partial. Zeitbudgets und Reserven werden nicht erhoeht.
Fehlender Kontext liefert `skipped-artikelkontext`, keinen Modellaufruf mit altem
Auszug. Erstverstehen bleibt im vorhandenen Vormerkpfad, Aktualisierung im
bestehenden CAS Wiederaufnahmevertrag. Die Laufbilanz bleibt blocked oder partial;
der Warteschlangenhandler nutzt seine vorhandene begrenzte Vertagung.
Dauerhafte Belegluecken und unbekannte Abrufausgaenge werden nicht automatisch
freigegeben oder neu abgerufen. [Anschluss und Grenzen](betrieb/gipfel-quellenluecke-2026-09-17.md#regulaerer-anschluss-mit-begrenztem-abruf).

**Mandantenreihenfolge (seit 2026-07-29, OP-25).** Die mandantenbezogenen Crons verarbeiten die
aktiven Mandate **seriell** gegen ein hartes Zeitbudget — die Reihenfolge war deshalb
sicherheitsrelevant und ist es weiterhin. Sie folgt nicht mehr der Kennung (`ids.sort()`), sondern
dem **ältesten letzten Versuch** (`cron-fairness.js`): Mandate ohne Versuch zuerst, Losentscheid bei
Gleichstand, Kennung nur als letzter Entscheid. Der Versuch wird **vor** der Verarbeitung
persistiert, Erfolg/Fehler/Dauer danach — daraus folgt die Obergrenze **ceil(n/k)** reguläre Läufe,
solange ein Lauf mindestens **k ≥ 1** Mandate beginnen kann (bei `k = 0` gibt es für diesen Lauf
keine Fortschrittsgarantie; er wird als solcher ausgewiesen).
Zustandsablage ist eine **eigene** `helmut_store`-Zeile `main-cron-fairness` (§6), bewusst getrennt
vom Last-Write-Wins-Blob und ohne eigene Tabelle. Geschrieben wird sie seit 2026-08-02
**bedingt** (Compare-and-Set über `data.rev`): zwei überlappende Crons — etwa ein nach seinem
äußeren Zeitlimit intern weiterlaufender `crawl` und der nächste reguläre Cron — teilen sich diese
Zeile, und ohne Bedingung konnte der spätere Schreiber den Abschluss des früheren löschen (Befund
F-CAS, in Production belegt). Ergänzend prüft jeder Lauf am Ende, ob die Ablage trägt, was er
meldet. Kanonisch: [`betrieb/cron-fairness.md`](betrieb/cron-fairness.md) §13.

**Globale Erfassung vs. mandatsbezogene Projektion (OP-25 K1, gebaut 2026-07-31 — DORMANT).**
Der heute laufende Weg startet je Mandat einen **vollständigen** Ablauf, obwohl Abruf,
Rohdokumente und Verstehen mandantenneutral sind: der Rohkorpus (`raw_documents`) und die
Wissensobjekte tragen keinen Mandantenbezug, nur Matching und Entscheidungen sind Projektionen.
Der getrennte Weg — globale Erfassung **einmal** je Lauf, danach je Mandat nur die Projektion —
ist gebaut (`cron-globalphase.js`, `scheduler.runGlobaleErfassung` / `runMandatsProjektion`),
liegt aber hinter `HELMUT_CRON_GLOBALPHASE` und ist **Default AUS und in Production nicht
gesetzt**. **Die aktive Architektur ist damit unverändert `runSourceCrawl` je Mandat**; dieser
Abschnitt beschreibt nur, wo der dormante Weg liegt. Kanonisch:
[`betrieb/cron-globalphase.md`](betrieb/cron-globalphase.md).

**Kontextgebundene Vorgangsbildung (OP-25 K2.1, gebaut 2026-07-31 — DORMANT).** K1 hat den
Abruf global gemacht und damit unbeabsichtigt auch die **Vorgangsbildung**; K2 hat gemessen,
dass genau das nicht aktivierungsfähig ist (Befund K1-1). **K2.1 trennt beides:** der Abruf
bleibt global, das *lose* Clusterregime (§7a) wird an einen **Bündelungskontext** gebunden,
das *strenge* Regime bleibt global und unverändert. Der Kontext ist die
**Sichtbarkeitsmenge** — die Menge der Mandate, deren Quellenplan ein Dokument liefert;
bewusst **nicht** die Mandats-ID, damit Quellen, die alle Mandate erhalten, **einen** Kontext
bilden statt je Mandat dupliziert zu werden. Damit gilt strukturell: zwei Dokumente werden nur
dann lose gebündelt, wenn **dieselben** Mandate beide sehen. Gebaut in
`lib/helmut/vorgangskontext.js` (rein, IO-frei) plus der Option `buendelung` in
`scheduler.runGlobaleErfassung`; liegt hinter `HELMUT_CRON_GLOBALABRUF`, **Default AUS, in
Production nicht gesetzt**, und bei gleichzeitig gesetzten Flaggen gewinnt der **Altpfad**.
Kanonisch: [`betrieb/vorgangskontext.md`](betrieb/vorgangskontext.md).

### 7a · Vorgangsidentität (seit 2026-07-26, Betriebsbefund B4)

**Fachliche Identität und technische Eindeutigkeit sind getrennt.** Vorher war die
`vorgang_id` beides zugleich — ein einzelnes Titelwort, das gleichzeitig das Thema
benannte *und* als Idempotenzschlüssel diente. Traf dieses Wort einen älteren,
fachfremden Vorgang, galt ein neues Ereignis als „schon verstanden" und
verschwand ohne Spur ([`befund-csd-2026-vorgangsverlust.md`](befund-csd-2026-vorgangsverlust.md)).

| Baustein | Wo | Regel |
|---|---|---|
| **Kennung** `vg-<themenwurzel>-<ereignistag>-<prüfsumme>` | `vorgang-identity.js` | Ein **Vorschlag**, kein Urteil. Drei unabhängige Bestandteile → zwei verschiedene Ereignisse treffen sich praktisch nie |
| **Zugehörigkeit** | `understanding.js` → `resolveVorgang()` | Entscheidet am **Beleg** gegen Kandidaten unter den Themenwurzel-Präfixen — nicht am Zeichenkettenvergleich |
| **Vergleichsmaßstab** (seit 2026-07-27) | `vorgang-identity.js` → `sameVorgang()` | **Kern gegen Kern**, nicht Dokument gegen Dokument. Der Kern eines Vorgangs sind die Anker, die mindestens die Hälfte seiner Dokumente teilen. **Ein Vorgang ohne Kern nimmt nichts mehr auf** — damit kann ein thematisch gemischter Vorgang nicht weiter wachsen (Betriebsbefund B4-2). Zweiter, unabhängiger Riegel: ≥ 60 Dokumente = keine Aufnahme mehr |
| **Herkunft ist kein Beleg** (seit 2026-07-27) | `herausgeber.js` → `titelRumpf()`, `istHerausgeberAnker()` | Ein **Herausgebername** darf niemals Identität stiften. Zwei unabhängige Riegel: (1) strukturell — der **belegte** Titelsuffix (`… - Tagesspiegel`) wird vor der Ankerbildung entfernt, belegt durch die Herausgeberangaben **desselben** Dokuments oder eine erkennbare Herausgeberform; (2) aufgezählt — Medien-, Agentur-, Plattform- und Verlagsgattungsnamen sind überall nicht-spezifisch. Blindes Abschneiden des letzten Titelsegments wäre falsch (Dachzeilen), deshalb die Belegpflicht (Betriebsbefund B4-4) |
| **Altkennungen** | dasselbe Präfix | `vg-<wurzel>` fällt exakt auf das Präfix und wird **fortgeschrieben**, nicht dupliziert. Deshalb keine Migration |
| **Verknüpfungsinvariante** | `ko_document_links` | Jeder Ausgang, der einen Vorgang gefunden oder gebildet hat, schreibt die Verknüpfung. Damit ist der Endzustand jedes Rohdokuments **ableitbar** — ohne neue Tabelle |

**Zwei Regime, nicht eines** (präzisiert 2026-07-31, OP-25 K2 — keine Verhaltensänderung,
nur eine bisher undokumentierte Eigenschaft): Zugehörigkeit wird an **zwei** Stellen mit
**unterschiedlicher Strenge** entschieden. *Lose* **innerhalb eines Batches** —
`clusterRawDocuments` bildet Zusammenhangskomponenten über `docsShareEvent`, **eine einzige**
paarweise Kante genügt und wirkt **transitiv**. *Streng* **zwischen Batches und Läufen** — die
beiden oberen Tabellenzeilen (Themenwurzel-Präfix, danach Kern gegen Kern). Welches Regime
greift, hängt allein davon ab, ob zwei Dokumente **im selben Understanding-Batch** ankommen —
also an der Cron-Struktur, nicht an der Fachlichkeit. Genau daran hängt Befund **K1-1**:
[`betrieb/cron-globalphase.md`](betrieb/cron-globalphase.md) §8a. **OP-25 K2.1** macht diese
Batchgrenze erstmals zu einer *benannten und geprüften* Grenze statt zu einem Nebenprodukt der
Cron-Struktur — allerdings nur im dormanten Schattenpfad, nicht im aktiven Weg:
[`betrieb/vorgangskontext.md`](betrieb/vorgangskontext.md).

Ein Vorgang bildet **genau ein politisches Ereignis** ab. Ob er das noch tut, ist
messbar: seine Dokumente erneut clustern. Ein echter Vorgang bleibt **ein** Cluster
(Kohärenz ≥ 0,67 gemessen), ein „Magnet" zerfällt in viele (≤ 0,55). Diagnose:
`scripts/vorgangs-magnet-analyse.js` (rein lesend, bereinigt nichts).

Eine gleiche Kennung bedeutet **nie** „ignoriere das neue Rohdokument". Die
Ergebnisklassen sind `saved` · `updated` · `merged` · `duplicate` ·
`skipped-terminal` · `skipped-failed` · `skipped-budget` · `skipped-error` ·
`skipped-invalid` · `skipped-store`. Ein pauschales `skipped-exists` gibt es
nicht mehr.

### 7b · Politische Ebene: einmal ermitteln, dauerhaft wiederverwenden (seit 2026-07-27)

**Die politische Entscheidungsebene eines Vorgangs ist ein gespeicherter Zustand,
kein Rechenergebnis je Lauf.** Vorher leitete *jede* Assemblierung sie vollständig
neu ab — auch die Aktualisierung eines bereits verstandenen Vorgangs, die den
gespeicherten Wert nicht einmal las. Ein einmal belegt als `bund` erkannter Vorgang
konnte dadurch auf `unknown` zurückfallen, sobald die neue Dokumentmenge kein
Institutionssignal mehr trug.

| Baustein | Wo | Regel |
|---|---|---|
| **Gedächtnis** | `quellenarchitektur/ebenen-gedaechtnis.js` → `entscheideEbene()` | Rein und deterministisch. Ist eine Ebene ermittelt, wird sie **wiederverwendet**; neu berechnet wird nur, was noch nicht ermittelt ist |
| **Fail closed** | dieselbe Funktion | Eine ermittelte Ebene wird **nie** durch `unknown` ersetzt. `unknown` ist keine Ebene, sondern die ehrliche Aussage „nicht ermittelt" |
| **Monotonie** | Herkunftsrang `deriver` < `ki` | Nur eine **höherwertige** Herkunft darf eine ermittelte Ebene ersetzen. Damit ändert sich die Ebene höchstens **einmal** und flackert nie zwischen zwei Läufen |
| **Nachweis im Datensatz** | `classification_confidence` (jsonb) | `level_quelle` · `level_ermittelt_am` · `level_wiederverwendet`. **Keine neue Spalte, keine Migration** — Alt-Zeilen ohne diese Schlüssel gelten als Herkunft `deriver` |
| **Bestandszugang** | `storage.listKnowledgeObjectsByVorgangPrefix()` | Die Kandidatenprojektion liest `decision_level`/`political_level`/`classification_confidence` mit; ohne sie hätte der häufigste Aktualisierungspfad nichts zum Wiederverwenden |
| **Ehrliche Abdeckung** | `storage.getClassificationCoverage()` | Gezählt wird die **ermittelte** Ebene (ohne `unknown`). `decision_level` ist seit Sprint 2 nie `null`, die alte Zählung `not.is.null` meldete deshalb strukturell ~100 % — falsches Grün |

**Antwortkonsistenz (18.09.2026):** Nennt die neue Modellantwort eine gueltige
`decision_level`, die von der assemblierten Ebene abweicht, verwirft
`understanding.validateUnderstandingResult` die gesamte neue Antwort vor der
Inhaltsspeicherung. Die Herkunftsregeln bleiben unveraendert; Updates erhalten
den alten Inhalt und melden `skipped-invalid`. Fehlend/`unknown` ist kein solcher
Konflikt. Keine semantische Pruefung von Prosa oder Quellenwahrheit.

Kostenwirkung: **null zusätzliche KI-Aufrufe**. Der Deriver ist rein regelbasiert;
gespart wird nicht Rechenzeit, sondern die bereits bezahlte Ermittlung, die vorher
bei jeder Aktualisierung verworfen wurde.

### 7c · Geografie: eine eigene Frage, nicht die Kehrseite der Ebene (seit 2026-07-27)

**Die politische Ebene beantwortet, WER entscheidet. Die Geografie beantwortet, WO
es wirkt. Beides ist getrennt.** Ein Vorgang darf die Ebene `land` tragen und
geografisch unbekannt bleiben. Vorher erzeugte `classification.deriveAffected­Geographies(level, …)`
die betroffene Geografie **ausschließlich aus der Ebene**: `bund` → Deutschland,
`eu` → Europäische Union, `land` ohne erkanntes Bundesland → **ebenfalls
Deutschland**; eine bloße Ortsnennung galt als Betroffenheit, und mehr als eine
Region war strukturell ausgeschlossen.

**Drei fachliche Bedeutungen auf den vorhandenen Strukturen** — keine neue Tabelle,
keine neue Spalte, keine zweite Geografiestruktur:

| Bedeutung | Wo gespeichert | Regel |
|---|---|---|
| **betroffene** Geografie | `knowledge_objects.affected_geographies` (jsonb[]) | Nur aus Nachweisen. Mehrere Regionen sind zulässig |
| **erwähnte** Geografie | `knowledge_objects.mentioned_geographies` (jsonb[]) | Nennung im Text. Wird **nie** zur Betroffenheit befördert |
| **Quellen**geografie | bleibt kanonisch am Abrufweg (`source_packages.geography_id` / `path_expected_geographies`); am Vorgang nur als **Indiz** in `classification_confidence.geography_indizien` | Strukturell davon ausgeschlossen, eine betroffene Geografie zu werden |

| Baustein | Wo | Regel |
|---|---|---|
| **Gedächtnis** | `quellenarchitektur/geografie-gedaechtnis.js` → `entscheideGeografien()` | Rein und deterministisch. Der Resolver **kennt `decision_level` nicht** — aus der Ebene kann damit keine Geografie entstehen |
| **Herkunftsrang** | `parser` > `amtlich` > `inhalt` > `ki` > `erwaehnung` > `quelle` | Nur eine **höherwertige** Herkunft darf eine gespeicherte Region ersetzen; gleich starke Nachweise werden **vereinigt** (mehrere betroffene Regionen) |
| **Fail closed** | dieselbe Funktion | Eine ermittelte Region wird **nie** durch leer/unbekannt ersetzt |
| **Inhaltlicher Nachweis** | `classification.geografieAusInstitutionsnennung()` (strukturierte Felder) + `.geografienAusText()` (Fließtext) | Nur **subnationale** Entscheidungskörper stiften Geografie. **Bundesinstitutionen ausdrücklich nicht** — sonst wäre es wieder die Ableitung aus der Ebene |
| **Zweite Schranke** | `classification.bezeichnungNenntGeografie()` | Die gefundene **Bezeichnung** muss die Region selbst nennen: „Abgeordnetenhaus von Berlin" ✓, „Berliner Senat" ✓, „Landtag Brandenburg" ✓ — ein regionloses „Senatskanzlei" ✗. Ohne sie verschöbe ein an Berlin gebundener Alias eine Hamburger Meldung nach Berlin (erfundene Zuordnung) |
| **Nachweis im Datensatz** | `classification_confidence` (jsonb) | `geography_quelle` · `geography_ermittelt_am` · `geography_wiederverwendet` · `geography_indizien`; je Eintrag zusätzlich `herkunft`. Alt-Zeilen ohne Herkunft gelten als `bestand-alt` |
| **Bestandszugang** | `storage.listKnowledgeObjectsByVorgangPrefix()` | Liest zusätzlich `affected_geographies`/`mentioned_geographies`; ohne sie könnte der häufigste Aktualisierungspfad nichts wiederverwenden |
| **Ehrliche Abdeckung** | `storage.getClassificationCoverage()` | `affectedGeographyCoverage` zählt die **nicht-leere** Zuordnung (`neq.[]`); die Spalte hat Default `'[]'` und ist nie `null` |
| **Trennung im Matching** | `geografie-gedaechtnis.betroffeneRegionen()` / `.erwaehnteRegionen()` | Lesehilfen. Gewichtungen und Scoring bleiben **unverändert** |

Kostenwirkung: **null zusätzliche KI-Aufrufe**. `affected_geographies` steht seit
Sprint 2 im Antwortschema des ohnehin stattfindenden Understanding-Calls und wurde
bisher schlicht verworfen.

### 7d · Matching: Ergebnis und Herleitung sind getrennt (seit 2026-07-28, Roadmap-Punkt 23)

**Ein Matching-Ergebnis beantwortet „was gilt jetzt". Ein Matching-Lauf beantwortet
„wie kam es dazu". Beides steht in getrennten Tabellen.** Vorher gab es nur die
erste Frage: `matching_results` wurde bei jedem Lauf überschrieben, ohne Lauf-ID,
ohne Profil- oder Vorgangsstand, ohne Rezeptversion und ohne Berechnungszeitpunkt —
ein Ergebnis von gestern war weder erklärbar noch reproduzierbar
([`matching-nachvollziehbarkeit.md`](matching-nachvollziehbarkeit.md)).

| Baustein | Wo | Regel |
|---|---|---|
| **Operative Projektion** | `matching_results` | Unverändert der einzige Lesepfad des Produkts (`lage.js`). Bestehende Spalten, Kennung `mr-<mandant>-<vorgang>` und Schreibpfad sind **nicht** angetastet; ergänzt sind nur additive Auditspalten. Aus der Trefferliste gefallene Zeilen werden `aktuell=false` statt gelöscht |
| **Auditprotokoll** | `matching_runs` (neu) | Eine Zeile je **verändertem** Lauf, append-only. Nach `status='vollstaendig'` **fachlich unveränderlich** (Trigger `helmut_matching_run_immutable`). Von keinem Produktpfad gelesen |
| **Drei Versionsachsen** | `engine_version` · `rezept_version` · `vektor_version` | WER gerechnet hat · NACH WELCHER Regel · MIT WELCHER Vektordarstellung. Getrennt, damit ein späterer Algorithmuswechsel alte Ergebnisse nicht überschreibt und nicht mit ihnen verwechselt werden kann |
| **Datenvertrag** | `matching-contract.js` | Rein: kanonische Serialisierung, Eingabehash je Wissensobjekt, **Eingabefingerabdruck**, deterministische Rangliste. Kennt kein Matching-Verfahren |
| **Audit-Schnittstelle** | `matching-audit.js` | **Algorithmusunabhängig.** Nimmt eine fachliche Laufbeschreibung entgegen und erledigt Sperre, Idempotenz, Laufzeile, Veröffentlichung, Fehlerzustand. Eine künftige Matching-Engine benutzt dieselbe Schnittstelle |
| **Begründung** | `matching-begruendung.js` | Deterministisch, **ohne KI**, höchstens zwei Gründe, feste Priorität (Ausschuss → Thema → Wahlkreis → Partei). **Ohne Beleg kein Satz** (`null`). Wird gespeichert, aber noch nicht angezeigt |
| **Idempotenz** | Eingabefingerabdruck + Teilindex | Identischer fachlicher Eingang → **keine** neue Generation, **0** Schreibvorgänge auf der Projektion, genau **1** UPDATE am Lauf. Datenbankseitig erzwungen (`where status='vollstaendig'`) |
| **Atomizität** | `helmut_publish_matching_run` (`SECURITY INVOKER`) | Laufabschluss, Projektion und Ablösung sind **ein Aufruf und damit eine Transaktion** — entweder alles oder nichts. Eine bloße Schreibreihenfolge genügt **nicht**: `matching_results` wird in place überschrieben, ein Abbruch nach dem Upsert hätte den letzten vollständigen Stand bereits zerstört. Die Funktion validiert Mandant, Lauf und jede Zeile selbst und serialisiert je Mandant über einen Advisory-Lock |
| **Projektions-Riegel** | Trigger `matching_results_run_complete` | Eine Ergebniszeile mit `run_id` darf **nur** auf einen `vollstaendig`-Lauf verweisen — datenbankseitig erzwungen, nicht bloß im Code zugesichert. Ohne Auditpersistenz (`run_id` NULL) greift er nicht |
| **Sperre** | `pipeline_locks`, `matching-<mandant>` | Kein zweites Sperrsystem. Schließt die Lücke, dass der **Lage-Pfad** bisher ungesperrt matchte. Unterschiedliche Profile laufen weiter parallel |
| **Semantik-Trennung** | testgesichert | `knowledge_object_embeddings` wird **nicht** gelesen; `legacy_relevance_v2` ≠ `ko-kanon-1`; semantische Ähnlichkeit ist **kein** Relevanzsignal (Rezeptversion seit 2026-07-31 auf `v2`, Begründung: [`matching-nachvollziehbarkeit.md`](matching-nachvollziehbarkeit.md) §53) |

**Rollout-Grenze:** `HELMUT_MATCHING_AUDIT`, **Default AUS**. Ohne das Flag ist der
gesamte Auditpfad inert — keine Sperre, kein Lese- oder Schreibzugriff, keine neue
Fehlerquelle, byte-identische Ergebniszeilen. Migration `20260728_matching_audit.sql`
(+ Rollback) wurde am 2026-07-28, 20:20:57 UTC in Production angewendet und
vollständig verifiziert (287 Ergebniszeilen byte-identisch, `matching_runs` mit
0 Zeilen). **In Production steht das Flag seit 2026-07-28, ~20:55 UTC auf `on`**
(nur dort; Preview und Development bleiben aus) — die Auditpersistenz ist **aktiv**.
Erster Auditlauf 2026-07-29, 04:05 UTC; **Idempotenz in Production bewiesen** um
08:07:20 UTC (identischer Eingabefingerabdruck → keine neue Laufzeile,
`wiederholungen` 0 → 1, Projektion unverändert). Rückweg unverändert: Wert auf `off`
plus Redeploy. Details:
[`matching-nachvollziehbarkeit.md`](matching-nachvollziehbarkeit.md) §21.6 und §25.

Kostenwirkung: **null zusätzliche KI-Aufrufe.** Die Schreiblast **sinkt** — ein
identischer Zweitlauf schrieb bisher 20 wirkungslose UPDATEs, jetzt eines.

### 7e · Skalierbarer Pfad über eine dauerhafte Arbeitswarteschlange (OP-30, DEFAULT AUS)

> **Zustand (2026-08-11):** die sechs Migrationspaare sind auf Production **angewendet**
> (Schema vorhanden, Tabellen leer; Beleg
> [`betrieb/op30-aktivierung-5-mandate.md`](betrieb/op30-aktivierung-5-mandate.md) §12).
> Flag `HELMUT_SCALABLE_PIPELINE` **nirgends gesetzt**, Worker **nie gelaufen**. Solange das
> Flag aus ist, ist dieser gesamte Abschnitt für den Betrieb **wirkungslos** — §7a–§7d
> beschreiben unverändert, was tatsächlich läuft.
> Kanonisch: [`betrieb/skalierungsgrundlage-1000.md`](betrieb/skalierungsgrundlage-1000.md).

**Warum er existiert.** Der schwere Cron erledigt Planung **und** Verarbeitung in einem
300-s-Slot. Das begrenzt Helmut auf ~14–15 Mandate (Quellenabruf) bzw. ~16–17 Mandate je Lauf
(Projektionsbudget) — eine Eigenschaft des Slots, nicht des V3-Motors
([`betrieb/v3-skalierungspruefung-2026-08-08.md`](betrieb/v3-skalierungspruefung-2026-08-08.md)).

**Was sich ändert — und was ausdrücklich nicht.**

| | bisheriger Pfad | skalierbarer Pfad |
|---|---|---|
| Planung und Verarbeitung | in einem Slot | **getrennt** |
| Unerledigte Arbeit nach dem Slot | verloren, wird neu entdeckt | **bleibt in der Warteschlange** |
| Quellenmenge | Summe der Profilpläne (dedupliziert über `source.id`, die die Mandats-ID enthält) | **Menge der verschiedenen Abrufdefinitionen** |
| Verstehen | global, 1× je Vorgang | **unverändert** |
| Matching / Entscheidungen | deterministisch, 0 KI | **unverändert** |
| Briefingausgabe | `buildV3Briefing`, 0 KI | **unverändert** |

```
/api/cron/crawl · /api/cron/pipeline
  server.js cronSchwererPfad
    ├─ HELMUT_SCALABLE_PIPELINE aus  → unveränderter Bestandspfad (§7a–§7d)
    └─ HELMUT_SCALABLE_PIPELINE on   → runCronUeberWarteschlange
         1. scalable-pipeline.planeArbeit      (billig, KEIN externer Abruf)
              source-demand.kompiliereQuellenbedarf   ← scheduler.getSourcesForProfile
              source-demand.planeMandatsarbeit
              storage.jobQueueEnqueue                  ← helmut_enqueue_job (idempotent)
         2. scalable-pipeline.arbeite          (teuer, zeitbudgetiert)
              storage.jobQueueClaim                    ← helmut_claim_jobs
                                                         (for update skip locked)
              Handler → crawlAllSources · saveRawItems · persistRawDocumentsShadow
                        runUnderstandingShadow · runMatchingShadow · runDecisionShadow
                        buildV3Briefing            ← alles UNVERÄNDERTE Bestandsfunktionen
              storage.jobQueueFinish                   ← helmut_finish_job (halterge­bunden)
```

**Datenmodell.** Eine Tabelle, `public.helmut_jobs`, mit fünf Aufgabentypen (`source_fetch`,
`document_understanding`, `mandate_projection`, `briefing_materialization`,
`tenant_narrative` seit E1). Idempotenz über
`unique(idempotency_key)`; der Schlüssel enthält das **Aktualitätsfenster**, deshalb erzeugt
wiederholtes Planen im selben Fenster nie einen zweiten Auftrag, ein neues Fenster dagegen
schon. Reservierung, Lease, Wiederaufnahme, Wiederholungsgrenze und Kennzahlen liegen in
sechs SQL-Funktionen — die App hält keine Warteschlangenlogik.

**Sicherheit.** RLS aktiviert **und erzwungen**, `anon`/`authenticated`/`PUBLIC` alle Rechte
entzogen, **keine Policy** (zwei unabhängige Riegel). Keine SECURITY-DEFINER-Funktion;
`search_path` überall fest. Geteilte Aufträge tragen **keinen** Mandatsbezug (CLAUDE.md §4.2).

**Warum relational und nicht pgmq:** pgmq ist nirgends aktiviert, die Supabase-Version lokal
nicht feststellbar, und pgmq deckt nur 5 der 14 geforderten Eigenschaften ab (Priorität,
geplante Fälligkeit, Idempotenz, Rückstandsmessung und Auditierbarkeit fehlen). `for update
skip locked` ist Kern-Postgres — keine neue Abhängigkeit, kein neuer Dienst.

**Reihenfolge über Fälligkeit, nicht über Hoffnung.** Abruf, Projektion und Briefing sind
entkoppelt — also muss die Reihenfolge aus der Fälligkeit kommen. Projektion und
Briefingmaterialisierung liegen deshalb in **Phasenfenstern** des Aktualitätsfensters
(Projektion ab 50 %, Briefing ab 75 %), innerhalb ihres Abschnitts weiterhin deterministisch
gestreut. Anlass war ein gemessener Befund: bei Gleichverteilung lag das Briefing von 37 von
1 000 Mandaten **vor** den eigenen Abrufen.

**Die Kette ist geschlossen (2026-08-08/2).** `source_fetch` reiht nach erfolgreicher
Persistenz einen `document_understanding`-Auftrag ein — vorher tat das **niemand**, und der
Pfad endete faktisch beim Rohdokument. Der Auftragsschlüssel ist der **Inhaltsfingerabdruck**
der Dokumentmenge (`rd-<hash>`), nicht das Aktualitätsfenster: derselbe Artikel erzeugt nie
einen zweiten Verstehensauftrag. Der Auftrag trägt **nur Kennungen**, keine Inhalte; die
minimierten Zeilen holt der Handler aus `raw_documents`.

### 7f · Zielarchitektur: transaktionale Outbox + austauschbarer Transport (2026-08-13, DEFAULT AUS)

> **Zustand:** vollständig gebaut und lokal nachgewiesen, in Production **nirgends aktiv**.
> Die zwei neuen Migrationspaare (`20260813090000_jobqueue_outbox`, `20260813090100_verteilte_grenzen`)
> sind **nicht angewendet**; alle neuen Flags sind Default-AUS und fail closed. Kanonische
> Entscheidungs- und Belegdatei:
> [`betrieb/op30-zielarchitektur-2026-08-13.md`](betrieb/op30-zielarchitektur-2026-08-13.md).

**Warum sie existiert.** Der zweite Fünferlauf (Runbook §19) hat belegt: der Motor ist
fehlerfrei und fair, aber der **slotgebundene Abfluss** (~130–180 Aufträge/Tag) trägt die
eigene Ankunftsrate (~440–470/Tag bei n=5) nicht. Mehr Slots skalieren den Slot, nicht die
Architektur. Die Zielarchitektur löst die Rechenleistung vom Slottakt — **ereignisgesteuert,
ohne den Fachkern zu verändern**.

```
Einreihen (Planer/Handler, EINE Transaktion)
  helmut_enqueue_job_mit_outbox  → Auftrag (helmut_jobs) + Versandabsicht (helmut_job_outbox)
Dispatcher (Cron-Slots + Verbraucher-Laufende)
  helmut_outbox_naechste         → fällige Absichten atomar vergeben (skip locked, Backoff)
  Transport.sende({jobId, schemaVersion})       ← NIE mehr als diese zwei Felder
  helmut_outbox_bestaetige       → Versand bestätigt / Fehlversuch verbucht
Verbraucher  POST /api/cron/worker-weck  (CRON_SECRET; nur Antrieb 'ereignis'; Drain-Lease)
  helmut_claim_jobs              → atomare Beanspruchung — die EINZIGE Vergabewahrheit
  helmut_klasse_belege           → verteilte Anbietergrenze (z. B. quellenabruf max 5)
  unveränderte Fachhandler → Persistenz → helmut_finish_job → Folgeauftrag MIT neuer Absicht
Abgleich (Sicherheitsnetz, nicht Antrieb)
  helmut_outbox_abgleich         → fehlende/verwaiste Absichten, terminale schließen
```

**Verbindliche Regeln.** Supabase bleibt die einzige Wahrheit (kein Transportdienst kennt
oder entscheidet einen Auftragszustand); das Transport-Payload ist strukturell auf
`{jobId, schemaVersion}` begrenzt (die Outbox **hat keine Inhaltsspalte**; Laufzeit-Riegel
`pruefeTransportPayload`); mehrfache Zustellung ist wirkungslos (Claim-Atomarität); bei
Transportausfall bleibt jeder Auftrag vollständig erhalten; ein Transportwechsel
(Selbstweck ↔ Vercel Queues ↔ späterer externer Worker) ändert **keinen Fachhandler**
(testgesichert). Es gibt genau **einen** primären Antrieb (`bestand` · `cron-queue` ·
`ereignis`, `job-dispatch.waehleAntrieb`); widersprüchliche Konfiguration stoppt geschlossen.

**Verteilte Grenzen.** Prozesslokale Grenzen addieren sich über Instanzen — die neuen
Klassen-Semaphore (`helmut_klasse_belege`, Row-Lock auf der Ankerzeile, TTL-selbstheilend)
gelten systemweit: `quellenabruf` max 5, `verstehen` max 1 (die heutige Serialisierung,
ehrlich verteilt), `worker-drain` max 1. Das KI-Tagesbudget war bereits datenbank-atomar
(`helmut_reserve_llm_call` + `llm_reservations`) und bleibt unverändert. Das globale
Understanding-Schloss bekommt eine engere Nachfolgerin: die **Vorgangswache**
(`storage.vorgangsWache`, Klasse `verstehen-vorgang:<id>` max 1) schützt „ein KI-Aufruf je
neuem Vorgang" über Prozess- und Pfadgrenzen, statt alles zu serialisieren — Default inert
(`HELMUT_VERSTEHEN_KONKURRENZ`).

**Der atomare Verstehensvertrag (OP-30 CAS, Migration `20260814180000`, Default inert
via `HELMUT_VERSTEHEN_CAS`).** Die Klassengrenze `verstehen` stand auf 1, weil die
Vormerkungen gescheiterter Aktualisierungen in **einer Karte** lagen und mit Lesen →
Ändern → Schreiben zurückgeschrieben wurden (`CLAUDE.md` §4 Regel 10). Ersetzt durch
**eine Zeile je Vorgang** (`helmut_verstehen_reservierungen`) mit Besitzerkennung, Lease
und **monotonem Fencing-Wert**, plus eine Vormerkungszeile je Vorgang, die atomar erhöht
und bedingt gelöscht wird (`helmut_verstehen_vormerkungen`).

**Es gibt genau einen Weg, ein Verstehensergebnis zu schreiben** (Korrekturlauf
2026-08-15): `helmut_verstehen_speichere` prüft Besitzer, aktuelle Reservierung,
Fencing-Wert, Zustand **und ein noch gültiges Lease** gemeinsam unter dem Row-Lock der
Vorgangszeile und schreibt erst dann — Wissensobjekt **und** Abschluss der Reservierung in
**derselben Transaktion**. Damit gibt es kein Fenster mehr, in dem ein abgelöster oder
abgelaufener Arbeiter doch noch schreiben könnte, auch nicht mit demselben Fencing-Wert und
auch nicht, wenn noch kein Nachfolger übernommen hat. Der Trigger
`helmut_ko_fencing_wache` ist der zweite, unabhängige Riegel: er entscheidet an der
**Herkunft** statt am Wert (`before insert or update of verstehen_fencing`) — außerhalb des
geprüften Wegs darf die Spalte weder gesetzt noch geändert werden. Fremde Teil-Updates
(Anreicherung, Matching, Nachklassifikation) erwähnen sie nicht und bleiben unberührt.

**Der Zustandsvertrag um den Modellaufruf ist zweigeteilt.** Ein Modellaufruf wird **vor**
dem Absenden vermerkt. Davor ist jeder Fehler sicher wiederholbar; **danach** führt kein
automatischer Weg zurück nach `offen` — Zeitüberschreitung, Verbindungsabbruch, unklarer
Anbieterfehler, ungültige Antwort, Validierungs- oder Speicherfehler und Absturz enden
sichtbar in `zustand='unbekannt'` und werden **nie** automatisch wiederholt (at most once).
Die einzige Ausnahme braucht einen **Beleg**, dass nichts abgesendet wurde (Tagesbudget,
Anbietergrenze — an der KI-Engstelle vor dem HTTP-Aufruf markiert); sie läuft über einen
eigenen, eigens berechtigten Weg. Eine Exactly-once-Zusage für einen externen Aufruf ist
ohne gemeinsames Commit unmöglich — kanonisch:
[`betrieb/op30-verstehen-cas-2026-08-14.md`](betrieb/op30-verstehen-cas-2026-08-14.md) §3 und §10.
Die Parallelität ist über `HELMUT_VERSTEHEN_PARALLELITAET` (im Lauf) und
`HELMUT_KLASSE_VERSTEHEN_MAX` (systemweit) begrenzbar; **beide werden ohne den Vertrag
hart auf 1 geklemmt**, Obergrenze 8 = die lokal nachgewiesene Zahl.

**Vorbedingungen werden geprüft, nicht angenommen.** `helmut_jobs_offen` zählt offene
Vorbedingungen im selben Fenster; Projektion und Briefing werden über `helmut_defer_job`
**zurückgestellt** statt dünn gerechnet — und Zurückstellen nimmt den Versuch zurück, damit
reines Warten keinen gesunden Auftrag in den Fehlertod treibt. Ein **endgültig** gescheiterter
Abruf zählt nicht als offen: ein Briefing wartet nicht auf etwas, das nie gelingt.

**KI-Budget (`HELMUT_LLM_FAIRNESS`, DEFAULT AUS, zweite unabhängige Flaggrenze).** Ist es an,
wird vor jedem KI-Aufruf des Pfads eine Reservierung je **beabsichtigtem Ergebnis** gezogen
(`llm_reservations`, Migration `20260808_llm_budget_fairness.sql`): eine Wiederholung kostet
nichts, Mandantenanteil und globales Notfalllimit werden in **einem** atomaren Schritt
geprüft, und die Verteilung ist deterministisch fair (`lib/helmut/llm-budget-fair.js`:
notwendig vor optional, gleicher Anteil, Rotation ohne Verhungern). Der bestehende globale
Deckel bleibt unverändert das Notfalllimit — die Schicht kann nur **weniger** zulassen.

**Rückweg:** Flag auf `off`, Redeploy. Der bisherige Pfad läuft unverändert weiter; die
Tabelle darf stehen bleiben. Die Budgetschicht hat ihren eigenen Rückweg über das zweite Flag.

### 7f.1 Verwalteter Transport (Stand 2026-08-14, NICHT ausgerollt)

Der ereignisgesteuerte Antrieb hat seit dem Härtungssprint einen **verwalteten** Transport
statt des selbst gebauten Weckrufs:

```
Supabase (WAHRHEIT)                    AWS eu-central-1 (nur TRANSPORT)
┌────────────────────────┐             ┌──────────────────────────────┐
│ helmut_jobs            │   liest     │ Lambda helmut-outbox-relay   │
│ helmut_job_outbox      │◀────────────│  ← EventBridge rate(1 min)   │  Zeitgeber
│  (atomar mit dem Job)  │             │  ← Verbraucher (async Event) │  unmittelbar
│                        │             └──────────────┬───────────────┘
│                        │                            │ {jobId, schemaVersion}
│                        │                            ▼
│                        │             ┌──────────────────────────────┐
│                        │             │ SQS helmut-auftraege         │
│                        │             │  Sichtbarkeit 360 s          │
│                        │             │  maxReceiveCount 5           │
│                        │             │  KMS-verschlüsselt           │
│                        │             │        │                     │
│                        │             │        ▼ (nach 5 Versuchen)  │
│                        │             │ SQS …-quarantaene (DLQ)      │
└────────────────────────┘             └────────┬─────────────────────┘
        ▲                                       │ Stapel 5, Parallelität ≤ 4
        │                                       ▼
        │                              ┌──────────────────────────────┐
        └──atomare Beanspruchung───────│ Lambda helmut-…-verbraucher  │
           helmut_claim_job_by_id      │  → SSM-Startweg (Supabase)   │
           + derselbe Fachhandler      │  → queue-verbraucher.js      │
           (fuehreAuftragAus)          │  → fuehreAuftragAus (SHARED) │
                                       │  partielle Fehlerantwort     │
                                       └──────────────────────────────┘
```

**Der Antrieb (Korrekturlauf 2026-08-14/3).** Der Relay ist die einzige Stelle, die
Versandabsichten in die Queue trägt. Er läuft auf drei Wegen — unmittelbar nach einem
Abschluss (genau ein asynchroner Aufruf je Verbraucherlauf), minütlich über einen
EventBridge-Zeitgeber (**DISABLED** ausgeliefert), und der Zeitgeber führt zusätzlich das
Sicherheitsnetz `helmut_outbox_abgleich` aus. Er trägt **ausschließlich Signale**: kein
Handler, kein Modell, kein Quellenabruf. Keine Rekursion, keine Warteschleife, gedeckelt
durch Klassen-Lease, Stapelgröße und reservierte Parallelität. Ein wiederholter oder
zurückgestellter Auftrag wird über `helmut_outbox_erneut_vorlegen` **genau zu seiner neuen
Fälligkeit** erneut vorgelegt.

**Der Startweg.** Die Lambda-Funktionen bekommen aus der Vorlage nur **Parameternamen**.
`lib/helmut/lambda-konfiguration.js` holt URL und Dienstschlüssel über AWS Systems Manager
mit Entschlüsselung, hält sie ausschließlich im Prozessspeicher, protokolliert sie nie und
stoppt bei jedem Fehler **geschlossen** — ein stiller Rückfall auf den lokalen Speicher ist
strukturell ausgeschlossen.

**Zwei KMS-Schlüssel, nicht einer** (Verkabelungslauf 2026-08-14/4). Der Queue-Schlüssel
verschlüsselt die Wecksignale; ihn benutzt auch der Sender auf der Vercel-Seite. Ein
**eigener** Schlüssel verschlüsselt die beiden Supabase-SecureString-Parameter — sonst hätte
ein IAM-Benutzer mit Zugangsdaten außerhalb von AWS die kryptographische Fähigkeit, den
`service_role`-Schlüssel zu entschlüsseln. Jede KMS-Berechtigung zeigt auf eine
**Schlüssel-ARN**; eine Alias-ARN im `Resource`-Feld gewährt nach AWS-Dokumentation nichts
und ist per Test ausgeschlossen (Belegdatei §25).

**Erstbereitstellbarkeit und Datenresidenz** (CloudFormation-Korrektur 2026-08-14/5). Die
Schlüsselrichtlinien nennen **keine Rollen** als Principals — AWS verlangt, dass Principals
einer Schlüsselrichtlinie beim Setzen bereits existieren und sichtbar sind, und beim ersten
Ausrollen in einem leeren Konto gibt es die Rollen noch nicht (sie brauchen ihrerseits die
Schlüssel-ARN — ein Zyklus). Die Schlüssel tragen deshalb nur die **Konto-Anweisung**, den von
AWS dokumentierten Schalter, der die Rechtevergabe über IAM-Richtlinien einschaltet; die
Erlaubnis steht in den IAM-Richtlinien der beiden Rollen, auf die exakte Schlüssel-ARN und für
den Parameterschlüssel zusätzlich mit `kms:ViaService` auf SSM eingeengt. Der
Abhängigkeitsgraph ist testgesichert **azyklisch** (topologische Sortierung, 17/17).
Datenresidenz trägt **jede** echte Ressource selbst über `Condition: IstFrankfurt` —
CloudFormation wertet Bedingungen vor dem Anlegen aus, außerhalb `eu-central-1` entsteht
**keine einzige** Ressource. Belege (AWS-Primärquellen) und die fünf geforderten Nachweise:
Belegdatei §26.

**Die Verkabelung ist Teil des Nachweises.** `scripts/cfn-vorlage-lesen.js` löst die echte
CloudFormation-Vorlage auf; Ende-zu-Ende-Test und Infrastrukturtest beziehen daraus die
Umgebungsvariablen und die IAM-Rechte. Der Ende-zu-Ende-Test setzt **keinen** Relay-Auslöser
mehr ein — ersetzt ist nur die AWS-Netzgrenze. Eine fehlende Zeile in der Vorlage lässt
deshalb den Gesamtweg fallen, nicht bloß einen Textvergleich.

**Verbindlich:** Supabase bleibt die Wahrheit; SQS ist nur der austauschbare Transport,
Lambda nur der austauschbare Verbraucher. Über die Transportgrenze gehen ausschließlich
`{jobId, schemaVersion}`. Der Verbraucher benutzt denselben Fachhandler wie Cron und
Warteschlange — es gibt keine zweite Fachimplementierung. Cron bleibt Planer, Abgleich und
Rückfallweg, ist aber für den normalen Abfluss **nicht mehr erforderlich** — der
vollständige Abfluss ist ohne Vercel-Cron und ohne manuelle Testpumpe belegt
(`scripts/queue-ende-zu-ende-test.js` §11). Der Selbstweck ist auf einen ausdrücklich
freizuschaltenden Entwicklungs- und Notfallweg zurückgestuft — **für den siebentägigen
Nachweis mit den fünf bestehenden Mandaten ist er allerdings ausreichend und empfohlen; AWS
ist dafür nicht technisch notwendig** (Ergänzung 2026-08-24). Seit demselben Datum meldet
`/api/ops/jobqueue` im Feld `ereignisbetrieb`, ob der Ereignis-Antrieb **konfigurationsbereit**
ist (Transportkonfiguration vollständig, Klassengrenzen an) — `antrieb: "ereignis"` allein ist
kein Bereitschaftsbeleg, und `bereit: true` ist **kein Zustellnachweis**: die Prüfung macht
keinen Netzaufruf. Derselbe Vorlauf riegelt seit 2026-08-24/2 auch den Versandpfad ab: nicht
bereit ⇒ keine Outbox-Vergabe, kein Versuch, kein Weckruf. Details und Grenzen:
[`betrieb/op30-zielarchitektur-2026-08-13.md`](betrieb/op30-zielarchitektur-2026-08-13.md)
§18–§27.

## 8 · Briefing, Lage, Radar, Büro

| Bereich | Backend | Client |
|---|---|---|
| Briefing / Heute | `briefingContract.js`, `briefingLanguage.js`, `decisions.js` | `renderBriefingView()` |
| Lage | `lage.js` | `renderLageView()`, `renderLageFocus()`, `renderLageSnapshot()` |
| Radar | `radar.js`, `radarState.js` | Radar-View + `radarDisruption()` |
| Büro | `office.js`, `templates/office/` | Büro-View |
| Profil | `profile-validation.js`, `config.js` | Profil-View, `renderOnboarding()` |

Der Bereichsvertrag vom 24.09.2026 ergänzt `briefing-bereichsvertrag.js` als
geteilten rein lesenden Adapterfilter: Briefing braucht einen belegten
Tagesanlass; Radar einen Beobachtungsbeleg. Lage bleibt Sachstandsweg.
Die aktive Briefingansicht rendert `currentHelmutState` (`renderHelmutStandView`),
Radar rendert `currentRadarState.anzeige`. Interne Rohzuordnungen sind kein
zweiter sichtbarer Feed. Kein neuer Speicher, Prompt oder Modellaufruf.
Semantische Qualität bleibt separat zu prüfen; [Vertrag und Ausrollstatus](betrieb/lage-radar-briefing-abnahme-20260924.md).

### Geprüfte Publikationsauswahl (11.10.2026, Default leer)

`publication-eligibility.js` hält nach ausdrücklicher Betreiberkonfiguration
einzelne Publikationen bei ungeklärtem Ereigniskontext aus der aktuellen Auswahl.
Die generische Zulassung greift vor Rangfolge und Ausgabe, unabhängig vom
Understanding-Zustand. Ein vollständiger begrenzter Quellenidentitätsleser erfasst
weitere Dokumente; neue Kennungen derselben Publikation heben die Zurückhaltung
nicht auf. Native Quellen, Wissensobjekte und historische Ausgaben bleiben erhalten.
Ohne Konfiguration bleibt der bisherige Weg bestehen.

Briefing, Lage, Radar und Matching verwenden denselben Auswahlvertrag. Aktive
Policyhashes binden Eingaben und Cacheidentitäten. Aktuelle gespeicherte Ansichten
lesen die Zulassung erneut, mit rein lesendem Briefing-/Lage-`cacheOnly`-Rückfall.
Die Nurleseaufnahme bestätigt den erwarteten Policyumfang in beiden Identitäten
und jeder Eingabe. Aktivierung und neuer Production-Nachweis verlangen getrennt
von Code-/Testbereitschaft ein konkretes Betreiber-GO.
[Fachliche Grenzen und Aufnahmevertrag](betrieb/blocker2-publikationsauswahl-und-freigabegrenze-20261011.md).

## 9 · Admin-Bereich

View `"admin"` in `client.js` (`renderAdminView()` ab ~Z. 2580), erreichbar nur im
Kontomodus für die Rolle `admin`. Daten aus `/api/admin/overview`,
`/api/admin/data-status`, `/api/admin/recovery-status` und weiteren `/api/admin/*`-
Routen (alle `requireRoleOr403`). Aufbau, bewusste Entscheidungen und Risiken:
[`admin-neuaufbau-2026-07.md`](admin-neuaufbau-2026-07.md).

## 10 · Production-Infrastruktur

- **Hetzner**: bestehender Host, 2 vCPU/4 GB laut Betriebsbericht; Apache mit TLS, öffentliche statische Website aus `website/`, Node-22-App und separater privater Briefing-Listener auf Loopback. Quellenworker bleibt im bestehenden Docker-Compose-Betrieb. Gemeinsame Kapazität anhand tatsächlicher Betriebsbelege prüfen, kein automatisches Upgrade.
- Private Timer: Lage 06:45/06:55, Morgenbriefing 07:10/07:20 Uhr Berlin. Persistente gemeinsame Sperre bei unklarem Ausgang; keine öffentliche Cron-Route. Quellenworker prüft alle 15 Minuten zulässige Fenster.
- **Flags und Env:** geschützte dienstbezogene Hostkonfiguration und `helmut-flags.json` nach aktuellem Codevertrag. `HELMUT_ASSET_VERSION` bindet die Assets an das geprüfte Release. Keine alte Anbieterkennungen als aktive Konfiguration übernehmen.
- **GitHub Actions:** `ci.yml` prüft den Merge-Commit auf `main`. Die [Hetzner-Release-Automatik](betrieb/hetzner-release-automatik-20261214.md) übernimmt betroffene Komponenten im freien Updatefenster und hält den zuletzt funktionierenden Stand als Rückweg vor.
- [Env-Inventar](betrieb/env-inventar.md) · [Hetzner-Rückweg](betrieb/deploy-rollback.md) · [Umschaltbeleg #1685](https://github.com/ernisch/helmut-pilot/pull/1685).
- **Sicherung und Rückweg:** [Backup-/Restore-Runbook](betrieb/backup-restore-runbook.md) (verschlüsselte Nur-Lese-Sicherung und Offline-Restore der App-Daten samt Originalschutztriggern am 27.12. belegt. Produktiver Wiederanlauf offen. [#1774](https://github.com/ernisch/helmut-pilot/pull/1774) ist ein Härtungsentwurf), [Hetzner-Rückweg](betrieb/deploy-rollback.md), [Release-Automatik](betrieb/hetzner-release-automatik-20261214.md). Aktueller Live-Stand in [CURRENT_STATE.md](CURRENT_STATE.md).

- **Historischer Abhängigkeitsentscheid vom 02.08.2026:** das Repo war bis dahin **abhängigkeitsfrei**;
  CI und der Vercel-Build brauchten keinen Installationsschritt. Seit dem Sprint
  „Kalender Machbarkeit 1" führt `package.json` **genau eine** Laufzeitabhängigkeit:
  **`ical.js`** (MPL-2.0, RFC-5545-Parser, selbst **ohne** Transitivabhängigkeiten,
  ohne Netz-/Dateizugriff). `package-lock.json` ist getrackt, beide CI-Jobs laufen
  über `npm ci` — nicht `npm install`, damit ein Lauf nie still eine andere Version
  zieht als der geprüfte Lockfile-Stand. **Der Grund für die Ausnahme:** ein
  selbstgebauter ICS-Parser hätte Zeilenfaltung, Escaping, `VTIMEZONE`,
  `RECURRENCE-ID` und `RRULE` nur teilweise verstanden. Eine weitere Abhängigkeit
  ist eine **Freigabeentscheidung des Betreibers**, keine Code-Entscheidung
  (CLAUDE.md §5). Details: [`kalender-machbarkeit-1.md`](kalender-machbarkeit-1.md) §2.

## 11 · Wichtige Verzeichnisse

```
server.js  client.js  styles.css  sw.js      # Anwendung (groß — nur abschnittsweise lesen)
api/index.js                                  # historischer Einstieg, kein Betriebsziel
website/                                      # öffentliche statische Website
scripts/hetzner-app-direkt.js                 # App und privater Briefingpfad
lib/helmut/                                   # Fachlogik
lib/helmut/quellenarchitektur/                # Quellenmodell + Seeds
lib/helmut/kalender/                          # ICS-Einladungen (isoliert, KEIN aktiver Pfad)
supabase/migrations/                          # Migration + Rollback paarweise
scripts/                                      # ~180 Test-/Werkzeugskripte
scripts/run-offline-tests.js                  # kanonischer Testlauf
test/fixtures/                                # Gold-Fixtures (PARDOK, Gate)
.github/workflows/ci.yml                      # blockierendes Merge-Gate
docs/                                         # Doku (Einstieg: START_HERE, CURRENT_STATE)
audit/                                        # historische Auditberichte (kein Status)
```

## 12 · Welche Dateien für welchen Aufgabentyp

| Aufgabentyp | Zuerst öffnen |
|---|---|
| **Backend / API** | betroffene Route in `server.js` (per `Grep` auf den Pfad), zugehöriges `lib/helmut/*.js`, `storage.js` nur für den konkreten Zugriff |
| **Datenmodell / Migration** | `supabase/migrations/` (letzte Dateien), `storage.js`, zugehöriges Rollback-SQL |
| **Quellen** | [`quellenarchitektur/02-zielarchitektur.md`](quellenarchitektur/02-zielarchitektur.md), [`quellenarchitektur/07-paketaktivierung-profil-resolver.md`](quellenarchitektur/07-paketaktivierung-profil-resolver.md), `lib/helmut/quellenarchitektur/{source-mode,catalog,profile-packages}.js`, betroffene `seeds/*.js`, `scripts/source-architecture-test.js` |
| **„Läuft die Versorgung wirklich?"** | `node scripts/paket-inventur.js` (rein lesend, Ist-Zustand je Paket), [`quellenarchitektur/30-paket-inventur-production.md`](quellenarchitektur/30-paket-inventur-production.md), `lib/helmut/quellenarchitektur/{paket-inventur,source-failure}.js` |
| **UI** | betroffene `render…View()` in `client.js`, Token-/Light-Mode-Block in `styles.css`, `scripts/*-ui-test.js`, `scripts/browser-smoke-test.js`, [`admin-neuaufbau-2026-07.md`](admin-neuaufbau-2026-07.md) für Admin-Designentscheidungen |
| **Understanding / KI** | `understanding.js`, `ai.js`, `llm-budget.js`, `quellenarchitektur/understanding-gate.js` |
| **Sicherheit / Mandanten** | [`quellenarchitektur/05-sicherheitsmodell-rls.md`](quellenarchitektur/05-sicherheitsmodell-rls.md), [`sprint1-sicherheit/01-zugriffsmatrix.md`](sprint1-sicherheit/01-zugriffsmatrix.md), `tenant-context.js`, `auth.js`, `scripts/cross-tenant-security-test.js` |
| **Betrieb / Production** | [`betrieb/deploy-rollback.md`](betrieb/deploy-rollback.md), [`betrieb/env-inventar.md`](betrieb/env-inventar.md), [`betrieb/branch-protection.md`](betrieb/branch-protection.md), `helmut-flags.json`, `scripts/hetzner-app-direkt.js` |
| **Monitoring / Alarm** | `rolling-health.js`, `watchdog-state.js`, `motor-health.js` (Motor-Quittungen bei aktivem OP-30-Pfad), `monitoring-webhook.js`, `alarm-payload.js` |

### Code und kanonische Tests

| Code / Bereich | Zuerst prüfende vorhandene Suiten |
|---|---|
| Quellenmodell, Katalog, Seeds | `scripts/source-architecture-test.js`, `scripts/landesmodule-deutschland-test.js` |
| Profilpakete, Region, Abdeckung, Störung | `scripts/profile-packages-test.js`, `scripts/regionaler-profilbezug-test.js`, `scripts/abdeckungspruefung-test.js`, `scripts/source-failure-test.js` |
| Quellenplan, gemeinsamer Bedarf, Scheduler | `scripts/source-mode-test.js`, `scripts/quellen-mandatskonstellationen-test.js`, `scripts/source-demand-test.js` |
| Importvertrag, Aufnahmeformular, Admin-Mandatsstart | `scripts/profil-import-test.js`, `scripts/admin-einfach-test.js`, `scripts/profile-exclusive-store-test.js` |
| Parteien, Fachpakete, Entitäten, Paketzuweisung | `scripts/fach-parteiquellen-test.js`, `scripts/paketzuweisung-nachweis-test.js` |
| Storage-Fassade und Module | `scripts/profile-exclusive-store-test.js`, `scripts/profilhash-integration-test.js` |
| Zentrale Dokumentation und Prüfplan | `scripts/current-state-groesse-test.js`, `scripts/ci-pruefplan-test.js`, `scripts/bereichsauswahl-test.js` |


### Lokaler Kandidat der Wartbarkeits-Zusammenführung

Der Kandidat baut auf `b7977c91` auf und enthält die beiden lokalen UI-Beiträge.
Die Größen zählen gespeicherte Zeilen und UTF-8-Bytes. Der Vergleich zu
`54c7c69d` zeigt den zusätzlichen lokalen Umfang einschließlich des bereits
in der DB-Basis enthaltenen #1859-Deltas. Der Vergleich zu `main` umfasst
außerdem die in #1878 geprüften zwei entfernten Pipeline-Exportzeilen.

| Datei | main `eae46f32` Z./B | #1878 `54c7c69d` Z./B | Kandidat Z./B | Fachgrenze | Gezielte Einzelbelege |
|---|---:|---:|---:|---|---|
| `server.js` | 10.640 / 619.119 | 10.640 / 619.119 | 10.477 / 611.648 | Kompakte Ausgabe in reinem Helper (167 Z./7.615 B); Router und 23 Exporte bleiben beim Server. | Frische 70, Quellenparallelität 2, Büro 88, Quellenpflicht 28, Auslieferung 54, App-Ausfall 26 |
| `lib/helmut/storage.js` | 12.388 / 661.872 | 12.388 / 661.872 | 12.457 / 664.898 | Tarif-Override 2→1 Parse; vorhandene Quellen-, Ausgabe- und Transportgrenzen behalten. CAS, Rechte und Transportzustand bleiben zusammen. #1859 ergänzt KO-Funktion und Export. | 336 vorhandene Vertrags-Keys und Deskriptoren gleich, hinzu kommt der KO-Export; Preis-/Transport-/Auth-/Ausgabesuiten |
| `lib/helmut/scalable-pipeline.js` | 4.930 / 302.780 | 4.928 / 302.738 | 4.927 / 302.657 | Wirkungslose Endbedingung entfernt; Claim, Lease, Quittung und 67 Exporte bleiben zusammen. | Queue-Quittung 67, Zeitbudget 19 |
| `lib/helmut/understanding.js` | 3.953 / 252.237 | 3.953 / 252.237 | 3.946 / 251.684 | Ungenutzten Import und lokale Hash-Doppelung entfernt; Lektürebeleg gemeinsam gebunden, Analyseabschluss und CAS bleiben beim Handler. | Anbieter-Fachpfad 72 am integrierten Backend-Stand |
| `lib/helmut/scheduler.js` | 3.621 / 193.325 | 3.621 / 193.325 | 3.618 / 193.011 | Ungenutzte Helfer entfernt, gemeinsame feste Liste für zwei Relevanzchecks; Tagesplan und Slotaufrufe bleiben zusammen. | Anbieter-Fachpfad 72 am integrierten Backend-Stand |
| `lib/helmut/crawler.js` | 2.240 / 116.727 | 2.240 / 116.727 | 2.244 / 116.718 | Bestehende Parser- und Transportbindungen gebündelt; RSS-Helfer einmal je erkanntem Feed aufgelöst. Abruf-/Fehlergrenzen bleiben beisammen. | Anbieter-Fachpfad 72 am integrierten Backend-Stand |
| `client.js` | 13.062 / 714.590 | 13.062 / 714.590 | 12.866 / 706.819 | Auth-Karte und Meldungsinhalt geteilt, Href-Prüfung wiederverwendet, ungenutzte Helfer entfernt. DOM-Bindung und Ereignisse bleiben beim jeweiligen Einstieg. | DOM 39/39 und Browser 193/193 auf beiden UI-Ständen |
| `styles.css` | 11.853 / 572.954 | 11.853 / 572.954 | 11.810 / 571.463 | Nachweislich gleiche Regeln zusammengefasst. Kaskade, responsive Reihenfolge und gemeinsame Token bleiben in der Root-CSS-Datei. | Computed Styles 46 Ziele × 5 Zustände auf beiden UI-Ständen |

Acht Dateien zusammen: 62.687 Zeilen / 3.433.604 Bytes auf `main`, 62.685 Zeilen / 3.433.562 Bytes auf
`54c7c69d` und 62.345 Zeilen / 3.418.898 Bytes im Kandidaten. Mit dem neuen
Server-Helper sind es 62.512 Zeilen / 3.426.513 Bytes.

Sechs SQL-Blobs und die KO-/Retention-Schutzpfade entsprechen der DB-Basis.
Die OP-03-Fixture nutzt die echte DIP-Sammelabfrage und einen festen Zeitpunkt
im Frischefenster. Der frühere Abbruch wurde im gemeinsamen Stand reproduziert,
die isolierte Gegenprobe mit lokalem GoTrue und PostgREST bestand 11 Gruppen.
Die frühere Siebentagesprobe auf `69c21a06` bestand 148/148 Einzelprüfungen. Der
isolierte Prüfstand installierte OP-03, Retention und KO in dieser Reihenfolge;
alle drei SQL-Marker sind belegt. Der ursprüngliche Vollaufruf bestand 548/551
Suiten. Die drei offenen Suiten bestanden gezielt: Hybrid 28/28 ohne Skip
einschließlich nativer Sandbox, Passwort 46/46 und Admin-Löschschutz 75/75.
Der kanonische Browser-Smoke bestand auf dem Ausgangsstand und dem
UI-Testkandidaten je 193/193 auf Desktop und Mobil, einschließlich je 64/64
Profilprüfungen. Der Endkopf übernimmt diese Belege über bytegleiche Laufzeit-,
SQL-, Fixture- und Browser-Loader-Dateien. Die zwei Testkorrekturen wurden
gezielt geprüft.

**Siebentagesprobe des späteren #1859-Stands.** Der eigene isolierte SSD-Lauf
`pilot-siebentage` auf [`dcff0efc`](https://github.com/ernisch/helmut-pilot/commit/dcff0efc5e3038d6803fc49ee6c02f2c3385d70a)
bestand **148/148** Einzelprüfungen mit **28 synthetischen Kundenlesungen** an
sieben Berliner Tagen. PostgreSQL 17.6 lud OP-03, Retention und KO in dieser
Reihenfolge mit drei bestätigten Schema-Markern. Quellen- und Modellantworten
waren synthetisch, externe und bezahlte Aufrufe jeweils 0. Der
[Siebentagesrunner](../scripts/quellen-pruefstand.js) ruft `quellenlauf()` direkt
auf. Der Reviewfix `b70fb5ca` betrifft Statusschreiben aus `betreibe()` und die
Gegenlesung im Watch. Die Siebentagespfade und SQL-Blobs sind bytegleich.
Für den Reviewfix sind der
[Worker-Loop mit sieben Leerticks](../scripts/quellen-automatik-test.js),
[Watch-Zeit- und Identitätsgrenzen](../scripts/health-watch-test.js) und der
[echte PostgreSQL-/PostgREST-Vertrag](../scripts/fixtures/quellen-leerlauf-datenbank.js)
separat geprüft. Damit ist der Lauf auf `dcff0efc` für seine abgedeckten Pfade
weiter verwendbar.

Der reale Schema-Rollout ist für OP-03, Retention und KO-Abschluss
am 27./28.12.2026 produktiv belegt (drei SQL-Stufen, Schalter aus, [Produktionsstand](betrieb/speicher-retention-20261225.md));
Kontoaktivierung, produktive Flags und Kundenübergabe bleiben separat.

## 13 · Lokaler Profilhash Übergang (13.09.2026, noch nicht veröffentlicht)

`lib/helmut/briefing-profilkontext.js` kapselt eine getrennte Neuanlage für unvollständige Vertrag1 Tagesbelege bei erweitertem Profilhash. Vorgänger bleibt erhalten; Nachfolger liegt im bestehenden Slotmandatsbriefing unter einem durch aktuellen Profilhash bestimmten Schlüssel. Explizite aktuelle Fachbasis ist zwingend. Speicherleser und aktueller App Nachweis prüfen Vorgänger, Inhalt und vollständige Fachbindung. Historischer Abruf bleibt getrennt. Der private Archivexport prüft nur Belegstruktur und Fachkontext, keine neue Fachabnahme am Vollprofil. Kein zusätzlicher automatischer Start, keine Migration. Insert mitignore-duplicates und strenges Rücklesen sind keine atomare Sperre über beide Zeilen. Details und Veröffentlichungsvoraussetzungen im [kanonischen Betriebsbeleg](betrieb/500-lage-quellenfenster-2026-09-13.md).
