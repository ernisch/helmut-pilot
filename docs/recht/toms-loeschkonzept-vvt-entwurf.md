# TOMs, Löschkonzept & VVT (ENTWURF — Anwalt/DSB-Prüfung erforderlich)

**Einordnung seit 14.12.2026:** Die Aussagen zu Vercel (Env, Logs, Instant Rollback, Provider-Logs) beschreiben den Auditstand vom 15.07.2026. Das Hosting liegt seit 14.12.2026 bei Hetzner. Die Neubewertung von TOMs, Logumfang, Löschfrist und Verzeichnis für Hetzner ist **nicht** in diesem Entwurf nachgezogen (offen laut [Umschaltplan](../betrieb/vercel-abloesung-umstellung-20261214.md), Schritt 2). Vercel ist abgelöst, außer Betrieb und kein regulärer Rückweg. Anweisungen zu Vercel (Env setzen, Redeploy, Instant Rollback, Dashboard) sind überholt und nicht auszuführen; der Text bleibt als Nachweis erhalten. Maßgeblich sind [CURRENT_STATE](../CURRENT_STATE.md), [ARCHITECTURE](../ARCHITECTURE.md) und der [Hetzner-Rückweg](../betrieb/deploy-rollback.md).

**Status: technischer ARBEITSENTWURF (Audit 2026-07-15), keine Rechtsberatung.
Alle technischen Aussagen sind im Code verifiziert; alle rechtlichen
Einordnungen sind zu prüfen.**

---

## Teil A — Technische und organisatorische Maßnahmen (Art. 32) — IST-Stand

**Zugriffskontrolle:** Individuelle Konten (E-Mail + Passwort, scrypt mit Salt,
timingsafe-Vergleich, keine User-Enumeration); Rollen admin/abgeordneter/
referent/demo, serverseitig erzwungen; Sessions serverseitig (nur SHA-256-Hash
des Tokens gespeichert), HttpOnly/SameSite/Secure-Cookies; Rate-Limit auf
Login (10/15 Min pro IP, in-memory); Admin-Endpunkte rollengeprüft; CSRF-Schutz
auf schreibenden Routen. — **Lücken (ehrlich):** kein 2FA, Passwort-Policy nur
Länge ≥ 8, Rate-Limit nicht instanzübergreifend, geteilter Legacy-Pilotcode
noch als Modus vorhanden (Secret-Rotation = Freigabepunkt F1, am 2026-07-15
ausgeführt).

**Mandantentrennung:** App-seitige Guards auf allen Nutzerpfaden (assertTenant,
seit Audit-Sprint 6 auch auf den letzten vier Blob-Lesern, adversarial
getestet). RLS-Policies liegen in der DB, sind aber INERT (service_role) —
DB-seitige Trennung ist ein offener Architektur-Freigabepunkt
(docs/mandantentrennung-architektur.md). **Für TOMs ehrlich ausweisen:
„Trennung app-seitig; DB-seitige Durchsetzung in Umsetzung".**

**Übertragung/Verschlüsselung:** TLS überall (Crawler validiert Zertifikate);
HSTS, CSP, X-Frame-Options DENY; Secrets nur in Vercel-Env, nie im Repo
(Secret-Scan über Historie durchgeführt; einziger Fund — Pilot-Code — entfernt,
Secret am 2026-07-15 rotiert (F1); optionale Historien-Bereinigung = F2, offen).

**Datenminimierung:** V3 speichert keine Artikel-Volltexte (summary ≤ 240
Zeichen), Kostenlog ohne Prompt-/Antwortinhalte, Fehlertexte werden zentral
redigiert (Failing-row-Muster). — **Lücke:** V2-Blob-Pfad speichert RSS-
`content` ungekürzt (Anwaltsfrage F3).

**Verfügbarkeit/Wiederherstellbarkeit:** CI-Gate + 84 Offline-Suiten + Browser-
Smoke; täglicher Health-Report (WhatsApp) + GitHub-Watchdog; Vercel Instant
Rollback; Backup-Skript + Restore-Runbook (docs/betrieb/backup-restore-runbook.md).
— **Lücke:** automatische Backups/PITR erst nach Freigabepunkt F7; Alarmkette
einkanalig.

**Protokollierung:** Audit-Log für Logins (mit IP), Admin-Aktionen und — seit
Sprint 4 — Datenexport/-löschung. Runtime-Fehler zentral (Vercel) einsehbar.
**Zielregel 06.10.2026:** personenbezogene technische Logs grundsätzlich höchstens
7 Tage, sofern kein konkret dokumentierter zwingender Sicherheits-, Missbrauchsabwehr-
oder Rechtszweck eine längere Frist verlangt; danach löschen oder wirksam
entpersonalisieren. Diese 7 Tage sind eine interne Datenminimierungsentscheidung,
keine pauschale gesetzliche Frist. Provider-Retention separat dokumentieren.

## Teil B — Löschkonzept (ENTWURF)

| Datenkategorie | Speicherort | Löschweg | Frist (VORSCHLAG — DSB festlegen) |
|---|---|---|---|
| Mandatsprofil + alle kundenspezifischen Nutzer-Artefakte (Briefings, Decisions, Büro-Texte, Notizen, Embeddings, persönliche Zuordnungen) | Blob + V3-Tabellen | `/api/privacy/delete`; Teilfehler müssen sichtbar bleiben | **sofort bei Konto-/Mandatslöschung oder berechtigtem Löschantrag; kein künstliches Wartefenster** |
| Konto, Sessions, Zuweisungen, Tagesinputs, Passwort-/Einladungslinks | Auth-Store | in `/api/privacy/delete` enthalten | **sofort** |
| KI-Nutzungslog des Mandats | Blob-Ring + llm_usage | in `/api/privacy/delete` enthalten | **sofort**, soweit mandatsbezogen; gesetzlich notwendige Abrechnungsbelege getrennt und ohne Produktnutzung |
| Audit-/Sicherheitsereignisse mit Kundenbezug | Auth-/Fehlerspeicher | Löschpfad muss alle identifizierenden Verknüpfungen entfernen | **sofort**; danach nur inhaltsfreie, nicht rückführbare Löschquittung zulässig |
| Push-Subscriptions und Push-Ereignisse | Blob | bestehender mandatsbezogener Löschpfad | **sofort** bei Abmeldung oder Gesamtlöschung |
| Global geteilte Daten (raw_documents 5k+, knowledge_objects) | V3 | KEIN Personenbezug zum Kunden; enthalten öffentliche Politik-Daten | TTL-Vorschlag: raw_documents 24 Monate (technisch noch nicht umgesetzt — Roadmap E) |
| Backups (`backups/`, lokal) | Betreiber-Gerät | manuell | Vorschlag: 3 Monatsstände, rollierend |
| Vercel-/Provider-Logs mit Personenbezug | Vercel / jeweiliger Provider | Providerabhängige Retention | Ziel: **höchstens 7 Tage**, soweit technisch steuerbar und kein dokumentierter zwingender Zweck längere Speicherung verlangt; sonst kürzeste geeignete Provider-Frist dokumentieren und personenbezogene Zuordnung danach entpersonalisieren |

Betreiberentscheidung 06.10.2026: **kein Soft-Delete-Fenster als Standard**. Die aktive Kundenlöschung ist eine sofortige Hard-Delete-Operation. Ein Export kann angeboten werden, darf die Löschung aber nicht verzögern.

Offen (technisch): vollständige Gegenprüfung aller aktuellen mandatsbezogenen Speicherorte; insbesondere `systemErrors`/weitere technische Metadaten mit Nutzerbezug sowie der derzeit nachgelagert geschriebene `privacy.delete`-Audit-Eintrag dürfen keinen identifizierenden Kundenrest hinterlassen. Für Backups ist eine kurze Rotation plus Wiederanwendung ausgeführter Löschungen nach Restore zu belegen. TTL für global geteilte öffentliche Quellen bleibt eine getrennte Retention-Frage.

## Teil C — Verzeichnis von Verarbeitungstätigkeiten (Art. 30) — GERÜST

1. **Verantwortlicher:** Lüey Nohut, Eresburgstr. 42, 12103 Berlin (lt. Impressum) — Rechtsform/DSB-Pflicht klären.
2. **VT1 Politisches Lagebild & Briefing:** Zweck: Informations-/Entscheidungsvorbereitung für Mandatsträger. Betroffene: Kunde (Mandatsträger), öffentlich handelnde Politiker (Erwähnungen). Kategorien: Mandatsprofil (Art. 9!), öffentliche politische Inhalte. Rechtsgrundlage: **VOM ANWALT ZU BESTIMMEN** (Vertrag + Art. 9 Abs. 2 — Kandidaten: lit. e „offenkundig öffentlich gemacht" für Amtsdaten? ausdrückliche Einwilligung für Profildaten?). Empfänger: Dienstleister (siehe AVV-Liste). Herkunft: konkrete öffentliche Quelle/Provenienz muss für Information und Auskunft nachvollziehbar bleiben, soweit Daten nicht direkt bei der betroffenen Person erhoben wurden. Löschung: Teil B. TOMs: Teil A.
3. **VT2 Konto-/Zugangsverwaltung:** Bestandsdaten, Login-IPs, Sessions. Grundlage: Vertrag/berechtigtes Interesse (Sicherheit).
4. **VT3 KI-Textentwürfe (Büro):** Profilauszug + Vorgang an Azure OpenAI; Kennzeichnung im UI (seit Sprint 1). Grundlage + AI-Act-Einordnung: Anwalt.
5. **VT4 Betriebsüberwachung:** Health-Report, Fehlerlogs, Kostenlog (ohne Inhalte).
6. **DSFA:** Laut eigener Checkliste „sehr wahrscheinlich Pflicht" (politische Profilbildung + Monitoring) — **vom DSB durchzuführen; Scope: VT1–VT3 inkl. global geteilter KI-Analyse.**
