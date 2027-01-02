# START HERE — Helmut in fünf Minuten

**Betriebshinweis 14.12.2026:** HELMUT ist unveröffentlicht und hat keine aktiven Nutzer. Website, App, API, Worker und Briefingerstellung laufen auf Hetzner; Supabase, Azure OpenAI und Dogado bleiben getrennt. Keine Akquise oder Kundenaktivierung ohne Betreiberfreigabe. Details: [CURRENT_STATE](CURRENT_STATE.md), [ARCHITECTURE](ARCHITECTURE.md).

**Zweck dieser Datei:** Produktverständnis. Kein Status, keine Architektur, keine
Historie. Für den aktuellen Stand → [`CURRENT_STATE.md`](CURRENT_STATE.md), für die
Systemkarte → [`ARCHITECTURE.md`](ARCHITECTURE.md).

**Letzte Aktualisierung:** 2026-12-27 (Kundenaufnahme, Pakettypen, Ersatzwege und offene Regionengrenzen; laufender Betriebszustand nur in `CURRENT_STATE.md`)

---

## 1 · Was Helmut ist

Helmut ist ein **politischer KI-Stabschef für Bundestagsabgeordnete und
Landtagsabgeordnete**, einschließlich der Landesparlamente der Stadtstaaten.
Beide Ebenen gehören verbindlich zum Produktziel. **AfD-zugehörige Abgeordnete sind ausdrücklich ausgeschlossen: keine AfD-Kunden- oder Testzielprofile.** Der tatsächlich belegte
Unterstützungsstand steht ausschließlich in `CURRENT_STATE.md`.
Die Markteinführung priorisiert Berlin und Brandenburg zusammen mit dem
Bundestag; weitere Landesparlamente folgen danach. Deutschlandweit bleibt das Ziel.
Berlin und Brandenburg sind als erste Landesmodule vorbereitet; weitere Länder sind
strukturell angelegt, ihre Quellen-/Rechtefreigabe und Regionaldaten bleiben offen
und liegen in der Zuständigkeit des Betreibers.

Helmut ist **kein** Medienmonitoring-Tool, kein News-Reader und kein Dashboard.
Helmut beantwortet morgens und im Tagesverlauf:

- Was steht heute an?
- Worauf sollten Sie reagieren?
- Welche Chance entsteht, welches Risiko entsteht?
- Welcher Termin muss vorbereitet werden?
- Welche Formulierung können Sie direkt nutzen?
- Welche Aufgabe können Sie delegieren?

Kernsatz: *Helmut reduziert die politische Morgenlage auf Entscheidungen,
Kommunikation und Aufgaben.*

## 2 · Aktuelles Projektziel

**Seit 23.12.2026:** HELMUT fertigstellen, mit verlässlicher täglicher Ausgabe, und danach
verkaufen. Reihenfolge und nächster Schritt: [`WEITERMACHEN.md`](WEITERMACHEN.md).
Neue Funktionen sind nachrangig.

Mock100 ist bestanden. Weitere große synthetische Lasttests sowie Production100 und
Production500 sind nicht geplant. Anmeldung, Mandantentrennung, Datenschutz,
Betriebssicherheit und Kostenkontrolle bleiben Voraussetzung für den Verkauf.

## 3 · Zielgruppe und Pilotlogik

- **Zielgruppe:** Bundestags- und Landtagsabgeordnete und ihre Büros — Menschen
  mit zu vielen Quellen und zu wenig Zeit für Entscheidungen. Individuelle
  Versorgung berücksichtigt die belegte Partei/Fraktion, Region, Themen und
  Zuständigkeiten der jeweiligen Mandatsebene.
- **Erster Tester:** ein einzelner realer Pilotmandant (sitzendes Bundestagsmandat).
  Seine Identität wird in Code und Doku bewusst **nicht** geführt — siehe §5,
  Prinzip „Mandantenneutralität". Historische Altdokumente und Testfixtures
  enthalten noch den Klarnamen; das ist Alt-Bestand, keine aktive Logik.
- **Betriebsmodus:** kontrollierter Mehrmandantenbetrieb. **Die belegten Angaben zu
  aktiven Profilen und der Nachweisstand stehen ausschließlich in
  [`CURRENT_STATE.md`](CURRENT_STATE.md)** und werden hier bewusst nicht als Zustand
  geführt. Vor dem ersten zahlenden Zweitmandanten bleibt das Freigabepaket **OP-03**
  verbindlich; deaktivierte Demo-Profile bleiben OP-04.
- **Kundenaufnahme:** Das bestehende Formular „Kunde anlegen“ legt ein gesperrtes Konto
  und ein inaktives Profil an, ohne Einladung. Aktivierung, Zugangsfreigabe und
  Einmalzugangslink bleiben getrennte Betreiberhandlungen. Bewiesene Schritte, Pakettypen
  und Ersatzwege: [`ARCHITECTURE.md §3`](ARCHITECTURE.md#3--quellenarchitektur).

## 4 · Produktbereiche

| Bereich | Was er leistet |
|---|---|
| **Heute / Briefing** | Tagespriorität und nächster Schritt mit belegtem Tagesanlass; kein zweiter Lagebericht |
| **Lage** | Mandatsrelevanter Sachstand, Einordnung, Unsicherheit und Quellen |
| **Radar** | Belegte Vorzeichen, kommende Fristen und neue Resonanz; kein allgemeiner Themenfeed |
| **Büro** | zwei Themen, weitere aufklappbar, mit Themen- und Entwurfszahl. Belegte Tagesprioritäten mit geeignetem Text zuerst. Weitere Themen brauchen Fachbezug und einen Vorbereitungszweck. Originalquelle und Auswahlgrund stehen vor der Formatwahl. Neue Entwürfe entstehen auf ausdrücklichen Auftrag. |
| **Profil** | Drei kompakte Seiten: Mandat mit Auswahllisten und Ausschüssen, Schwerpunkte mit wirksamer Priorität sowie Schreibstil mit optionalen Hinweisen; sichere getrennte Speicherung |
| **Admin** | Betreibersicht: Nutzer, Quellen, Kosten, Datenstand, Betriebsmetadaten |

Der verbindliche [Bereichsvertrag](betrieb/lage-radar-briefing-abnahme-20260924.md)
trennt Produktziel, ausgerollte Absicherung und noch offene fachliche Abnahme.

Der [fachliche Produktvertrag v1.1](produktvertrag-20261115.md) legt die 27 vom Betreiber beschlossenen Produktregeln einschließlich der verbindlichen Sie Form fest. Der tatsächliche Umsetzungsstand und bestehende technische Sicherheitsregeln bleiben davon getrennt.

## 5 · Verbindliche Produktprinzipien

1. **Entscheidungen statt Daten.** Helmut zeigt nicht, was passiert ist, sondern was
   zu tun ist. Eine Funktion, die nur Inhalte anzeigt, ist keine Helmut-Funktion.
2. **Belegpflicht.** Kein erfundener Inhalt, keine erfundene Quellen-URL. Jedes
   sichtbare Inhaltselement in Lage, Heute/Briefing, Radar und Büro trägt
   mindestens eine echte, öffnende https-Quelle — keine bloße
   Herausgeber-Startseite; ohne solche Quelle erscheint ein ehrlicher Leerzustand
   (testgesichert: `scripts/quellenpflicht-vertrag-test.js`). **Noch nicht
   garantiert** ist die Beleg-Bindung: dass jede einzelne Aussage eines Elements
   einer bestimmten Quelle oder Textstelle zugeordnet ist. Lieber „keine
   belastbare Lage" als eine erfundene.
   **Freigegebener Entwicklungsvertrag seit21.09.2026:** Belegte Tatsachen und
   weitergehende KI Einordnung werden sichtbar getrennt. Die Einordnung braucht
   eine zusätzliche Prüfung und bleibt als fehlbar gekennzeichnet. Das Label
   erlaubt keine erfundenen Tatsachen, Rollen, Fristen oder Pflichten. Der
   aktuelle Umsetzungsstand steht in `CURRENT_STATE.md`.
3. **Ehrlichkeit über Zustände.** Leere Zustände, Störungen und Rückstände werden
   benannt, nicht kaschiert. Kein falsches Grün.
   Pflicht ist ein Bereich nur mit erlaubter Quelle; was ohne Erlaubnis fehlt, nennt die Verwaltung.
4. **Mandantenneutralität.** Kein Mandant ist im Code bevorzugt, hartkodiert oder
   Fallback. Personenbezogene Quellen entstehen zur Laufzeit aus dem Profil
   (`scheduler.personNewsSource`, id `<mandats-id>-news`).
5. **Einfachheit vor Funktionsumfang.** Konkreter politischer Nutzen und
   Verkaufsbereitschaft schlagen jede zusätzliche Funktion.
6. **Deutsch, Sie Form, mobil zuerst.** Die Oberfläche spricht Deutsch; Zeiten in
   `Europe/Berlin`.

## 6 · Wichtigste technische Regeln

- **Mandantentrennung ist App-seitig**, nicht DB-seitig. Jeder DB-Zugriff läuft über
  `service_role` (umgeht RLS); durchsetzend sind `assertTenant`/`assertTenantRows`
  plus ein verpflichtender `user_id=eq.<tenant>`-Filter in jeder mandantenbezogenen
  Query. Verbindlich:
  [`quellenarchitektur/05-sicherheitsmodell-rls.md`](quellenarchitektur/05-sicherheitsmodell-rls.md).
- **Quellenwahrheit ist relational** (`HELMUT_SOURCE_MODE=on`); der hartkodierte
  Katalog `lib/helmut/sources.js` ist nur noch Fallback.
- **Kosten sind gedeckelt** (Tageslimit + Reserve, fail-closed). Jeder neue
  KI-Pfad muss durch das Budget-Gate.
- **Feature-Flags sind Default AUS.** Aktivierung ist eine Freigabeentscheidung,
  keine Code-Entscheidung (`helmut-flags.json`, geschützte Laufzeit-Env gemäß aktuellem Betriebsvertrag).
- **Jede Migration braucht Rollback-SQL** im selben Verzeichnis.
- **`main` ist die einzige Architekturwahrheit.** Die dormanten
  „Quellenplattform"-Branches (Generation B) dürfen weder gemergt noch als Basis
  verwendet werden:
  [`architecture/retired-quellenplattform-branches.md`](architecture/retired-quellenplattform-branches.md).

## 7 · Vertiefende Dokumente

| Thema | Kanonische Quelle |
|---|---|
| Offene Punkte, Einstieg (Stand 30.11.2026) | [`roadmap/aktuell.md`](roadmap/aktuell.md) |
| Offene Punkte, verbindliche OP-Details | [`datenmotor-restliste.md`](datenmotor-restliste.md) |
| Gesamt-Migrations-/Systemstatus | [`quellenarchitektur/00-master-status.md`](quellenarchitektur/00-master-status.md) |
| Sicherheit, Mandantentrennung, RLS, JWT | [`quellenarchitektur/05-sicherheitsmodell-rls.md`](quellenarchitektur/05-sicherheitsmodell-rls.md) |
| Quellen-Zielarchitektur (Herausgeber/Abrufweg/Paket) | [`quellenarchitektur/02-zielarchitektur.md`](quellenarchitektur/02-zielarchitektur.md) |
| Paketaktivierung & Profil-Resolver | [`quellenarchitektur/07-paketaktivierung-profil-resolver.md`](quellenarchitektur/07-paketaktivierung-profil-resolver.md) |
| Production-Beweise | [`betrieb/production_beweisprotokoll.md`](betrieb/production_beweisprotokoll.md) |
| Deploy & Rollback | [`betrieb/deploy-rollback.md`](betrieb/deploy-rollback.md) |
| Sicherung und Rückweg | [`betrieb/backup-restore-runbook.md`](betrieb/backup-restore-runbook.md), [`betrieb/deploy-rollback.md`](betrieb/deploy-rollback.md) |
| Quellen-/Kundenaufnahme, Pakettypen, Ersatzwege und Code→Test | [`ARCHITECTURE.md §3`](ARCHITECTURE.md#3--quellenarchitektur), [`§12`](ARCHITECTURE.md#code-und-kanonische-tests) |
| Recht/DSGVO (Entwürfe, ungeprüft) | [`recht/`](recht/) |

> **Nicht als aktueller Stand zitieren:** `AUDIT_DATENMOTOR_2026-07.md`,
> `freigabepunkte.md`, `readiness-verdict-2026-07.md`, `pilot-mandant.md`,
> `helmut_datenmotor_thread2_handoff.md`, `audit/*`. Diese Dokumente tragen
> Historisch-Banner und bleiben nur als Beleg erhalten.

**Historische Betreiberpraezisierung vom 27.09.2026:** exakt 500 gleich behandelte
Profile. Seit 05.11.2026 ersetzt durch den aktuellen Mock100 Beschluss;
Gleichbehandlung und Mandantenschutz bleiben bestehen.
