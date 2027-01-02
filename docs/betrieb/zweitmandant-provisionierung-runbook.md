# Runbook — Zweitmandanten-Provisionierung (Sprint 1)

**Werkzeug:** `lib/helmut/provisioning.js` + CLI `scripts/provision-tenant.js`
(`npm run provision:tenant`). **Test:** `npm run test:provision-tenant` (30 Checks).
Admin-Prozess, **kein** Self-Service, **kein** Referentenzugang.

## Inaktive Anlage in der Verwaltung

1. **Kunde anlegen.** Kontaktdaten und bestätigte Mandatsdaten eintragen.
   Im Stand **In Vorbereitung** sind das Konto gesperrt und das Mandat inaktiv.
   Die Anlage verschickt keine Einladung. Bei einer Teilanlage den gespeicherten
   Kundenstand prüfen, bevor ein weiterer Versuch erfolgt.
2. **Versorgung vorprüfen.** Konto, Mandatskennung, Profilstand, Pflichtversorgung
   und Nutzungsrechte bestätigen. Die Verwaltung prüft die technischen
   Profilvoraussetzungen. Die fachliche Vorprüfung und
   [OP 03](../datenmotor-restliste.md#op-03--zweitmandanten-freigabepaket-sicherheits-scharfschaltung-vor-dem-ersten-zahlenden-zweitmandanten)
   brauchen eigene Belege. Bei offenen Pflichtbelegen bleibt das Mandat inaktiv.
3. **Versorgung, Zugang und Einladung freigeben.** Nach der konkreten Freigabe
   nacheinander **Briefings starten**, **Zugang freigeben** und **Einladung
   senden** wählen. Die Person setzt das Passwort über den Einmallink selbst.
   [Zustellbeleg, Passwortreset und Support](systemmails.md).
4. **Deaktivierung prüfen.** Für den Rückweg **Briefings pausieren** und
   **Zugang sperren** getrennt wählen. Zugangsentzug und Bestandsversorgung anschließend lesend bestätigen.

Für die Admin-API zuerst das Abgeordnetenkonto mit `active: false` anlegen.
Dabei sind fachliche Schnellstartfelder gesperrt. Anschließend die zugeordnete
Mandatskennung und den erwarteten fehlenden Profilstand lesen. Ein vorhandenes
Profil erst nach eigenständiger Zuordnungsprüfung bearbeiten. Das neue Profil
separat mit `profileActive: false` speichern. Reine Profilkorrekturen behalten
den Aktivitätszustand bei.

Für Hosted OP 03 bleibt ein neu vorbereitetes Konto an die Ersteinrichtung
gebunden. Die Zugangsstufe bestätigt weiterhin zunächst das Konto. Beim
Einladen prüft der Server für jedes zugeordnete Mandat die aktive Profilfassung
und die vollständige Ausgabe mit Quittung vom laufenden Berliner Tag. Fehlt der
Beleg oder ändert sich die Profilfassung, bleibt der Einmallink geschlossen.
Neue Referenten benötigen die bestätigte Mandatsdelegation aus dem OP-03-Plan.
Bestehende Konten behalten den kontrollierten Bestandswechsel. Nach dem Rückweg
eines neu vorbereiteten Kontos bleibt dessen bisheriger Passwortweg gesperrt.

## Was der Prozess anlegt/zuordnet (idempotent)
1. **Auth-Nutzer** (Rolle `abgeordneter`, gebunden an die `politicianId` = Profil-id).
2. **Mandatsprofil** (`store.profiles[id]` + `mandateProfiles[id]`).
3. **Partei/Fraktion**, **politische Ebene** (Bundestag/Landtag), **Geografie**
   (Bundesland/Wahlkreis), **Ausschüsse/Themen** — als Profilfelder.
4. **Quellenpakete** — deterministisch aus dem Profil abgeleitet
   (`resolveProfilePackages`): immer `bund-basis`, plus Fachpakete
   (z. B. `arbeit-und-soziales`, `die-linke-bund`) automatisch.
5. **Budgetkonfiguration** — EUR-Deckel (`aiBudgetDailyCents`/`…Monthly`) im Profil.
6. **Grundeinstellungen** + **Matching-/Briefing-Bereitschaft** (validiert, im
   Ergebnisprotokoll ausgewiesen).

## Garantien
- **Wiederholbar ohne Dubletten** (Nutzer per E-Mail, Profil per id ge-upsertet).
- **Pflichtfelder validiert VOR jedem Write** (`validateSpec` → `validateProfile`).
- **Sauberer Abbruch**: scheitert der Profil-Write nach dem Auth-Write, wird ein in
  diesem Lauf neu angelegter Nutzer wieder entfernt → **kein halber Account**.
- **Verständliches Ergebnisprotokoll** (`formatProtocol`).
- **Deaktivierung** (`--deactivate`) sperrt Login + nimmt das Profil aus Jobs/Cron —
  strikt auf die id gescoped, **berührt keine Fremddaten**, reversibel.
- **Schutz bestehender Mandanten (DATENGETRIEBEN, keine Namensliste im Code)**:
  Das Werkzeug darf nur Profile ändern/deaktivieren/löschen, die es selbst
  angelegt hat (`provisionedBy`-Marker `helmut-provisioning`). Hart gesperrt
  sind: Profile OHNE diesen Marker (z. B. die bestehenden Production-Mandanten
  — Pilot wie Demo), IDs, zu denen nur ein Auth-Konto existiert, sowie alle IDs
  aus der optionalen Env `HELMUT_PROTECTED_TENANT_IDS` (Komma-Liste). Der
  Marker-Schutz greift auch ohne gesetzte Env.

## Spec (Pflichtfelder)
```json
{
  "id": "kleinbuchstaben-slug", "email": "…", "name": "…", "password": "≥8 Zeichen",
  "party": "…",                 // oder "faction"
  "parliamentType": "Bundestag",// oder "Landtag" (dann "state" Pflicht)
  "state": "…", "constituency": "…",
  "committees": ["…"],          // oder "focusTopics": ["…"]
  "aiBudgetDailyCents": 500,    // optional
  "tenantDailyCallLimit": 30    // optional (per-Mandant-KI-Callcap)
}
```

## Nutzung (lokal, sicher)
```
npm run provision:tenant -- --validate --spec spec.json     # nur prüfen
npm run provision:tenant -- --spec spec.json                # anlegen/aktualisieren
npm run provision:tenant -- --deactivate <id>               # deaktivieren (reversibel)
npm run provision:tenant -- --teardown  <id>                # vollständig entfernen
```

## Production-Schutz
Das CLI **verweigert** jeden Lauf, sobald ein Supabase-Backend konfiguriert ist
(`HELMUT_STORAGE_BACKEND=supabase` oder `SUPABASE_URL` gesetzt), außer mit
`--allow-production`. Production-Provisionierung ist **freigabepflichtig**:

### Vorflug-Riegel auf dem Speicherpfad (seit 2026-09-04)
Ein Lauf, der **wirklich** gegen Production schreibt — Production-Backend **und**
`--allow-production` **und** ein schreibender Modus (`--spec`/`--spec-inline`,
`--deactivate`, `--teardown`, `--paket --ausfuehren`) — prüft **vor dem ersten
Schreibvorgang** den Speicherpfad und bricht sonst mit **Exitcode 2** ab, ohne
etwas zu schreiben. Grund: `storage.saveProfile` schreibt den geteilten Blob
`helmut_store.main` **unbedingt**, die relationale Zeile aber nur bei wirksamem
`HELMUT_PROFILE_DB_MODE`; ohne ihn wäre das Ergebnis **still blob-only** — genau
der Befund vom 04.09. (Sicherheitsrahmen §37/§38).

**Vor einem Production-Lauf müssen deshalb in der Prozessumgebung stehen:**
`HELMUT_PROFILE_DB_MODE` · `HELMUT_V3_STORE=1` · `HELMUT_STORAGE_BACKEND=supabase` ·
`SUPABASE_URL` · Service-Role-Schlüssel · `HELMUT_CRAWL_RUN_RETENTION` **mit dem für
diesen konkreten Vorgang ausdrücklich geprüften und freigegebenen Wert** (kein
Vorgabewert, keine aus der Doku übernommene Zahl; er muss ≥ 20 sein, dem größten
Lesefenster). Die Zeilenkennungen müssen auf der Vorgabe `main`/`main-auth` stehen;
ein ausdrücklich auf die Vorgabe gesetzter Wert gilt als unverändert.

Jede dieser Variablen ist für einen Production-Lauf **freigabepflichtig**, auch wenn
sie nur im Prozess gesetzt wird (`CLAUDE.md` §4.9). Das Werkzeug gibt sein
tatsächliches Schreibziel vor dem Lauf aus. Es gibt **keine Übergehungsoption**.

**Nicht betroffen:** `--validate` **allein** (reine Prüfung, auch mit `--spec`), der
Stapel-**Trockenlauf** (`--paket` ohne `--ausfuehren`) und jeder rein lokale Lauf ohne
Supabase.

**`--validate` entwertet keinen schreibenden Modus.** Der wirksame Vorgang wird genau
einmal bestimmt; Riegel und Ausführung schalten auf dasselbe Ergebnis, unabhängig von der
Argumentreihenfolge. `--deactivate` und `--teardown` sind **immer** schreibend, `--paket`
nur mit `--ausfuehren`. Widersprüchliche Aufrufe (mehrere Hauptmodi, `--validate`
zusammen mit einem Hauptmodus, `--ausfuehren` ohne `--paket`, ein Hauptmodus ohne eigenen
Wert) enden mit **Exitcode 2**, bevor der Provisionierer überhaupt geladen ist
(Sicherheitsrahmen §38.9).

**Benötigte Freigabe für einen echten zweiten Mandanten:**
1. Production-Write eines neuen Profils + Auth-Nutzers (`--allow-production`).
2. Optional: `HELMUT_TENANT_LLM_LIMITS` um `{"<id>": <limit>}` ergänzen (Env-Änderung,
   Freigabepunkt) für den per-Mandant-Kostendeckel.
3. Cron-Versorgung: mandantenbezogene Crons laden ihre Mandate ausschließlich
   aus der Datenbank und verarbeiten **alle aktiven Mandate isoliert** — kein
   Flag, kein bevorzugtes/konfiguriertes Mandat. Ein neu provisioniertes,
   aktives Mandat wird ohne weitere Konfiguration automatisch mitversorgt
   (siehe `docs/multitenancy-pilot-neutralisierung.md`).
