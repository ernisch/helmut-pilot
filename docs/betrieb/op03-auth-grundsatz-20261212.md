# OP 03 · Konto- und Sitzungsspeicher

Stand 12.12.2026. Die [OP-Liste](../datenmotor-restliste.md#op-03--zweitmandanten-freigabepaket-sicherheits-scharfschaltung-vor-dem-ersten-zahlenden-zweitmandanten)
führt die Freigabe vor einem zweiten echten Mandat. Der
[Nachweis zur Auth-Schreiblast](auth-cas-schreiblast-20261208.md) belegt die
Auslagerung der Nutzungs- und Budgetfelder. Konten, Sitzungen, Zugangslinks und
Zuweisungen befinden sich weiterhin im gemeinsamen serverseitigen Kontenspeicher.
Für Mandatsdaten erzwingt die Anwendung die Identitäts- und Abfragebindung.
PostgreSQL-RLS ist für Abfragen mit `service_role` unwirksam.
[Sicherheitsmodell](../quellenarchitektur/05-sicherheitsmodell-rls.md).
[Supabase-RLS-Dokumentation](https://supabase.com/docs/guides/database/postgres/row-level-security).

## Lokaler Schutzschritt

Der Erstschreiber behandelt allein die vollständig erkannte PostgREST-Antwort
mit HTTP 409 und PostgreSQL-Code `23505` als bestätigte Kollision. Der vorhandene
Wiederholungsweg liest dann frisch und bewahrt die bereits gespeicherten Daten.
Andere Konflikt- oder unvollständige Transportmeldungen bleiben Fehler. PostgREST
kann beispielsweise auch eine verletzte Fremdschlüsselbedingung mit HTTP 409 melden.
[PostgREST-Fehlerzuordnung](https://docs.postgrest.org/en/stable/references/errors.html).

Die isolierte PostgreSQL-/PostgREST-Prüfung umfasst die Erstschreibkollision und zwei
synthetische Konten mit eindeutig gebundenen Sitzungen. Sie prüft, dass der
kontoweite Widerruf an der zweiten Sitzung und der zweiten Kontozuordnung nichts
verändert. Die Prüfdatenbank und ihre Prüfkonten werden nach dem Lauf bereinigt.
Der Baustein benötigt weder eine Schemaänderung noch einen neuen Produktionsschalter.
Der Code-Rückweg ist der gezielte Revert.

**Lokaler Nachweis am 12.12.2026 auf `785e55b9` mit diesem Diff.** Die zwei gezielten
Erstanlagefälle, 18 Leseprojektions- und 28 Feldpatchgruppen bestanden.
Der bestehende native Kerntest auf PostgreSQL 17.6 und PostgREST 12.2.3 endete
erfolgreich. Er bestätigte beide neuen Fälle gegen die isolierte Datenbank.
Die Sitzungsprüfung verwendet die Kontenfunktionen und prüft keinen
Browser-Login. Alle Konten waren synthetisch.

## Grundsatzentscheidung für OP 03

Der bestehende Vorschlag bleibt ein Übergang zu Supabase Auth mit gültig
signierten Benutzeridentitäten und tatsächlich wirksamen RLS-Regeln für
Mandatsdaten. Vor einer Umsetzung sind die Zuordnung zwischen Konto,
Auth-Identität und Mandat sowie delegierte Rollen, Sitzungswiderruf und Rückweg
zu entscheiden. Benutzereditierbare Metadaten tragen keine Zugriffsrechte.
Für geteilte öffentliche Quellen und eng berechtigte Betriebsaufgaben bleibt
der Serverzugriff ein eigener Pfad. Die vorhandenen App-Guards ergänzen die
Datenbankgrenze beim späteren Wechsel.

Die lokale Abnahme für einen Umstieg braucht mindestens zwei synthetische
Mandate, einen zulässigen Delegationsfall, getrennte Leser und Schreiber,
Widerruf, Zugangslink und Altbestand. Nachweise müssen die tatsächliche
Produktabfrage unter ihrer Benutzerrolle erreichen. Migrations- und Rückweg
müssen die aktuellen Konto-, Zuordnungs- und Sitzungsstände erhalten und einen
eindeutigen Schreiber pro Stufe vorgeben. Die Entscheidung zum Umgang mit
bestehenden Sitzungen und Passwortbeständen liegt vor einer echten Freigabe
beim Betreiber. OP 03 und tatsächliche Neukundenaktivierung bleiben offen.
