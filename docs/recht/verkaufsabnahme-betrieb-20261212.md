# Betreiberakte für Aufnahme, Rechteanfragen und Offboarding

> **Teilweise überholt (02.01.2027):** Löschen eines Mandats ist seit 02.01.2027 in Betrieb. Aktueller Stand: [CURRENT_STATE](../CURRENT_STATE.md), [Arbeitsliste](../WEITERMACHEN.md#arbeitsliste-bis-zum-ersten-kunden).

12.12.2026 · Ablauf zur Abnahme von [#1635](https://github.com/ernisch/helmut-pilot/issues/1635).
Die technische [Kundenaufnahme](../betrieb/kundenweg-abnahme-20261112.md),
[Einladungs-/Resetvorlagen](https://github.com/ernisch/helmut-pilot/pull/1638)
und der [Verwaltungsablauf](https://github.com/ernisch/helmut-pilot/pull/1640)
bilden die technische Grundlage. Quellenrechte, Pflichtversorgung, Kontoschutz
und Pilotstabilität kommen aus den WT1-/WT2-Abnahmen. Keine erneute
Synthetiksuite als Ersatz für fehlende konkrete Nachweise.

## Aufnahme und Zuständigkeit

Der Betreiber hält pro Aufnahme einen privaten Vorgang mit Käufer- und
Mandatskennung, Entscheidungsträger, freigegebenen Dokumentfassungen,
Datum, Ergebnis und offenem Freigabepunkt. Die Zugangsdaten selbst gehören in
die geschützte Schlüsselverwaltung. Kaufmännische Kontakt- und
Rechnungsdaten bleiben außerhalb des Mandatsprofils.

| Reihenfolge | Handlung und Abnahmepunkt |
| --- | --- |
| 1. Kaufmännische Zuordnung | Käuferblatt und Vertrag gemäß [Vertragsakte](verkaufsabnahme-vertrag-20261212.md) abschließen. Kostenfreigabe, Bestellnummer, Rechnungsadresse, Form und Ansprechperson getrennt vom Nutzerkonto festhalten. |
| 2. Recht und Betrieb | Rechtsgrundlagen, DSFA, Anbieter, Quellen, OP 01/02/03 und Löschvollzug auf bestätigte Ergebnisse prüfen. Berechtigte Mandatsrolle und tatsächlich unterstützte Parteizugehörigkeit, Fraktion, Ebene und Amtszeit mit amtlicher Fundstelle binden. |
| 3. Technische Aufnahme | Betreiber bereitet über bestehende Verwaltung nur nach jeweiliger Freigabe vor. Nachweis der Versorgung und Mandantschranke übernehmen. Ungeklärte Konfiguration nicht aktivieren. Zugriff nur an bestätigte dienstliche Adresse, Einmallink und Passwortsetzung durch den Nutzer. Versand, Annahme und Login getrennt quittieren. |
| 4. Übergabe | Pflichtumfang von Lage, Radar, Briefing und Büro samt bekannten Lücken erklären. Support-, Auskunfts- und Sicherheitskanal bereitstellen. Rückmeldungen über den bestätigten Kanal ohne politische Freitexte oder Schlüssel in externen Tickets. Bei fehlendem Abnahmepunkt Vorgang in Vorbereitung belassen. |

Vor Aktivierung benennt der Betreiber verantwortliche Bearbeitung und eine
Vertretung für Rechteanfragen, Vorfälle und Offboarding. Support bestätigt
Empfang neutral, erhebt nur erforderliche Daten und legt betroffene
Mandate und Dringlichkeit fest. Eine Probe an einer freigegebenen eigenen
Testadresse belegt die konkrete Zustellung für den genehmigten Mailpfad.

## Betroffenenrechte

Eingang am bestätigten Kontakt erfassen. Intern Fallkennung, Datum, Rolle
(Verantwortlicher oder Auftragsverarbeiter), Reichweite, Termin, Bearbeitung
und Antwortbeleg führen. Bei Kundendaten in Auftragsverarbeitung die Anfrage
unverzüglich an den Verantwortlichen geben und unterstützen. Identität
bei Kunden über bestehende Authentifizierung oder zweiten bekannten Kontakt,
bei öffentlich erwähnten Dritten anhand amtlichem Kontakt und Fundstelle
prüfen. Zusätzliche Angaben nur bei begründetem Zweifel verlangen.

Unverzüglich und spätestens einen Monat ab Eingang antworten. Bei erforderlicher
Verlängerung wegen Komplexität oder Anzahl die Gründe und neue Frist im ersten
Monat mitteilen. Die Verlängerung beträgt höchstens zwei weitere Monate.
Ablehnung mit Gründen und Hinweis auf Beschwerde und Rechtsbehelf mitteilen.
Auskunft umfasst Kopie, Zwecke, Kategorien, konkrete Empfänger, soweit möglich,
Transfers/Garantien, Speicherdauer oder Kriterien, Herkunft und weitere
Pflichtinformationen. Rechte Dritter bei der Kopie schützen.
`/api/privacy/export` ist ein Datenbaustein. Provider, abgeleitete Daten und
manuelle Fallakte gesondert prüfen. Berichtigungen vom Ursprung bis zur
Ausgabe nachziehen. Lösch-, Einschränkungs- und Ausnahmegründe je Datenklasse
festhalten und Empfänger nach Art. 19 DSGVO einbeziehen.
[DSGVO Art. 12–22](https://eur-lex.europa.eu/eli/reg/2016/679/oj/deu) ·
[EDPB-Leitlinie zum Auskunftsrecht](https://www.edpb.europa.eu/documents/guideline/guidelines-012022-on-data-subject-rights-right-of-access_de)

## Offboarding und Aufbewahrung

1. Autorisierung, Enddatum und Reichweite bestätigen. Referentenentzug,
   Kontolöschung und Mandatslöschung getrennt entscheiden. Die konkrete
   Löschung nur nach gültigem Auslöser. Zugänge, Delegationen, Sessions,
   Einmallinks, Push und mandatsbezogene Neuverarbeitung stoppen. Optionalen
   Export anbieten, soweit zulässig und ohne Verzögerung einer fälligen
   Löschung. OP-03-gebundene Identitäten nach dem kontrollierten WT2-Pfad
   behandeln.
2. Aktive Daten nach wirksamer Löschentscheidung unverzüglich hart löschen.
   Bei bestätigtem Vertragsende die Ausführung zum Enddatum mit dem
   Verantwortlichen binden. Für ausdrückliche Ausnahmen Zweck und Frist getrennt
   festhalten. Gemeinsame Quellen nur bei eigenständigem Zweck behalten.
3. Ergebnis gegen Konto, Profil, Blob, relationale Ausgaben, Auth/GoTrue,
   Push, Jobs, Outbox, abgeleitete Daten, Nutzungs-/Fehlerlogs und vorhandene
   personenbezogene Kopien zurücklesen. Mandat B als Negativkontrolle und
   konkurrierende Schreiber berücksichtigen. Bei Teilfehler oder UNKNOWN
   Mandat gesperrt halten, Fehlerbeleg schützen und erst nach eindeutiger
   Klärung gezielt fortsetzen. Aufbewahrungspflichtige Abrechnungs- und
   Sicherheitsbelege getrennt und auf notwendige Angaben beschränkt führen.

| Klasse | Regel und Nachweis |
| --- | --- |
| Aktive Konto-, Mandats-, Ausgabe- und Entwurfsdaten | Sofort nach wirksamem Löschantrag oder bestätigter Kontolöschung. Vertragsende: zum bestätigten Endtermin nach Auslösefreigabe. Alte Vorschläge von 14 oder 30 Tagen sind kein aktives Haltefenster. |
| Personenbezogene technische Logs | Höchstziel sieben Tage, zweckgebundene notwendige Ausnahmen dokumentieren. Eine Ringgröße ist kein Zeitnachweis. Anbieter-Retention und Zugriffe getrennt belegen. |
| Gemeinsame Rohquellen, Analyse- und Versionsdaten | Eigenständigen Zweck und Rechte belegen. 180/365 Tage sind Prüfvorschläge. Referenzschutz und Quellarchiv getrennt entscheiden. |
| Eigene Sicherungen | Bestehende Regel Erstellungsdatum plus drei Monate, maximal drei Monatsstände. Kopien und Fristablauf monatlich quittieren. Externe verschlüsselte Kopie und heutiger OP-01-Stand siehe [Runbook](../betrieb/backup-restore-runbook.md). |
| Anbieter-Sicherungen | Restore-Fenster und endgültige Löschung separat dokumentieren. Altstände im Regelbetrieb gesperrt. Keine Entfernung einzelner Datensätze aus alten Provider-Sicherungen als zugesagte Funktion darstellen. |
| Rechnungen und Vertragsnachweise | Gesetzlich einschlägige Fristen je Belegklasse mit Buchhaltung/Steuerberatung festhalten. Getrennt von gelöschten Konto- oder Mandatsdaten aufbewahren. |
| Wiedereinspielnachweis | Minimale verschlüsselte pseudonyme Referenz, Art, Wirksamkeitsdatum, Revision und Ablauf außerhalb des wiederherzustellenden Stands verwahren. Zweck und Frist freigeben. Nach Ablauf der letzten betroffenen Kopie entfernen, sofern keine eigenständige Pflicht trägt. |

Vor jeder Wiederöffnung jüngere Löschungen, Widerrufe, Deaktivierungen,
Passwortstände, Einmallink-Verbrauch sowie offene Job-/Budgetnachweise
abgleichen. Bestand und Sperren im isolierten Ziel prüfen. Bei fehlendem
Beleg Zugang und Schreiber gesperrt lassen. Eine gewöhnliche Löschquittung
enthält den Abschluss und keine rückführbaren politischen Inhalte.
[EDPB zu Löschpraxis und Sicherungen](https://www.edpb.europa.eu/system/files/documents/2026-02/edpb_cef-report_2025_right-to-erasure_en.pdf)

**Technische Abnahmegrenze.** Auf dem geprüften Stand schreibt die
[Löschroute](../../server.js) nach der Kaskade ein Audit-Ereignis mit
Mandatskennung und IP. Die Löschsammlung in
[`lib/helmut/accounts.js`](../../lib/helmut/accounts.js) erfasst
`systemErrors` mit möglicher Nutzerkennung nicht im gleichen Umfang.
Vor einer Zusage den aktuellen WT2-Kopf am realen Pfad abgleichen, diese
Restdaten tilgen oder mit präziser Rechtsgrundlage und nötiger Frist
abnehmen und den vollständigen Rücklesebeleg erbringen. Das isolierte
Wiedereinspielen eines nachgewiesenen Lösch-/Widerrufsfalls und der
produktive Löschvollzug bleiben getrennte Freigabepunkte.

## Sicherheitsvorfall

Erkenntniszeit, betroffene Datenkategorien, Umfang, Folgen, Eindämmung,
Bewertung und Kontaktkette in beschränkter Ablage festhalten. Als
Auftragsverarbeiter den Verantwortlichen unverzüglich informieren.
Als Verantwortlicher bei Risiko die zuständige Aufsicht unverzüglich und
möglichst binnen 72 Stunden nach Kenntnis informieren und bei hohem Risiko
zusätzlich Betroffene unverzüglich benachrichtigen, soweit die gesetzlichen
Voraussetzungen greifen. Inhalt und zuständige Aufsicht vor Versand
bestimmen. Dieser Ablauf ist keine Versandfreigabe.
[Art. 33/34 DSGVO](https://eur-lex.europa.eu/eli/reg/2016/679/oj/deu)
