# Datenschutzakte für die erste bezahlte Aufnahme

12.12.2026 · Freigabeentwurf für den begrenzten HELMUT-Pilot. Technischer
Bezugsstand `af662d502c710a3947c823d8503b7ae1d27eee53`. Rechtsregister
[#1211](https://github.com/ernisch/helmut-pilot/issues/1211), Abnahme
[#1635](https://github.com/ernisch/helmut-pilot/issues/1635). Historische
[Masterakte](datenschutz-masterakte.md) und [Vorprüfung](datenschutz-folgenabschaetzung-vorpruefung.md)
bleiben Herkunftsbelege. Für die Abschlussprüfung gelten die nachstehenden
Felder und Empfänger. Private Verträge, Kontoinhaberbelege und Ticketoriginale in der
Betreiberakte ablegen.

## Verzeichnis und Rechtsprüfung

| Tätigkeit / Betroffene | Daten, Zweck und Empfänger | Zu bestätigende Grundlage |
| --- | --- | --- |
| Öffentliches parlamentarisches Lagebild / genannte Amtsträger | Quelle und Fassung, Vorgang, Amt, Ausschuss, öffentliche Aussagen und bei Bedarf Name, Partei/Fraktion und Wahlkreis. Gemeinsame Abrufe über Hetzner mit amtlichen Originalen oder dokumentierten Suchwegen. Ableitungen in Supabase, Textverarbeitung fallbezogen bei Azure. Die Auslieferung über Vercel beschreibt den historischen Stand vom 12.12.; die App läuft laut [Betriebsübergabe](../WEITERMACHEN.md) auf Hetzner. | Personenfreie Verfahrensdaten und personenbezogene Mandatsdaten getrennt behandeln. Für eigene Verarbeitung anhand Art. 6 Abs. 1 lit. f Zweck, Erforderlichkeit und Interessenabwägung festhalten. Partei, eigene politische Aussagen und politische Inferenzen nach Art. 9 einzeln zuordnen. |
| Mandatsbezogene Versorgung / Mandat und autorisierte Mitarbeitende | Mandatsbindung, sachliche Themen, Ausgabepräferenzen, Briefing/Radar/Büro und private Entwürfe. In Supabase getrennt nach Mandat; App-Requests/-Antworten über Vercel beschreiben den historischen Stand vom 12.12. Die App läuft laut [Betriebsübergabe](../WEITERMACHEN.md) auf Hetzner. Azure erhält für die jeweilige Ausgabe erforderliche Inhalte und fachliche Mandatsmerkmale. Name für die Begrüßung, unbestätigte eigene Positionen, sensible Profilthemen und Zielgruppen werden generischen Aufrufen nicht als Profilkontext mitgegeben. Ausschlussformulierungen werden erst im Anwendungspfad geprüft. Ausgewählte Originale können weiterhin öffentliche Namen und politische Aussagen enthalten. [Stand der technischen Datenminimierung](op02-datenumfang-vercel-entscheidung-20261212.md#technische-datenminimierung-im-anwendungsstand) | Art. 6 Abs. 1 lit. b nur bei eigener Vertragsbeziehung zur betroffenen Person und Erforderlichkeit, bei rein institutionellem Käufer eigene Grundlage für Beschäftigtendaten prüfen. Weisungsgebundene Büroarbeit als möglicher Art.-28-Teil. Für private sensible Felder eigene Art.-9-Ausnahme nachweisen. |
| Konto, Zustellung und Sicherheit / Nutzer und Zuständige | Name, dienstliche Kontaktadresse, Konto, Rolle, Auth-/Sessionstatus, Passwort-Hash und Einmallink-Hash, ggf. IP und User-Agent. App/Supabase für Kontoführung, SMTP für Adresse und Einmallink. Ausgewählte Dienstzugriffe in Sicherheitsprotokollen. | Vertragliche Notwendigkeit oder zweckgebundene Interessenabwägung, ggf. gesetzliche Pflicht bei Sicherheitsvorgängen. Technisch notwendige Session gesondert nach § 25 Abs. 2 Nr. 2 TDDDG bewerten. Optionale Push- oder sonstige nicht erforderliche Speicherzugriffe erst nach eigener Prüfung. |
| Vertrag, Abrechnung und Rechteanfragen / Kunden, Vertreter, Auskunftsuchende | Käuferrolle, Zeichnungsbeleg, Rechnungsdaten, Fallkennung, Kommunikation und Nachweis. Getrennte private Ablage. Keine politischen Profilfelder auf Rechnung oder in Rechtequittung. | Vertrag bzw. erforderliche Rechtewahrung für Ansprechpartner, Art. 6 Abs. 1 lit. c für gesetzliche Pflichten. Lösch- und Abrechnungsfristen nach Datenklasse. |

**Art. 9 Abs. 2 lit. e.** Freigabefähig ist nur die konkrete Angabe, die die
Person erkennbar selbst für die allgemeine Öffentlichkeit zugänglich gemacht
hat. Ein Redebeitrag im eigenen Namen kann das mit URL, Datum, Fassung,
Urheberschaft und genauer Passage belegen. Amtliche Listen sind Belege für
Mandatsfakten. Bei sensiblen Angaben dokumentiert die Rechtsprüfung zusätzlich,
warum die Veröffentlichung der Person selbst zuzurechnen ist. Fremdberichte,
interne Hinweise, Schweigen, Parteiprogramme und algorithmische Zuordnungen
belegen keine eigene Veröffentlichung der Person. Die Ausnahme ersetzt weder
Art. 6 noch Zweckbindung und Datenminimierung. Art. 10 und sonstige sensible
Nebenthemen bleiben ohne tragfähige besondere Grundlage außerhalb der
personenbezogenen Ausgabe und Analyse. [DSGVO](https://eur-lex.europa.eu/eli/reg/2016/679/oj/deu) ·
[EuGH C-252/21, Rn. 74–84](https://eur-lex.europa.eu/legal-content/DE/TXT/?uri=CELEX%3A62021CJ0252) ·
[EuGH C-446/21](https://eur-lex.europa.eu/legal-content/DE/TXT/?uri=CELEX%3A62021CJ0446)

**Vorgabe zur Minimierung.** Gemeinsame Vorgangsanalyse mit strukturiertem
Fachkontext, Quelle und Zuständigkeit betreiben. Namen in Radar und
Originalverweisen nur bei Fachbedarf. Mandatsbezug lokal ermitteln, private
Profilfelder nicht standardmäßig im Modellprompt oder in Suchanfragen nutzen.
Für die Büroausgabe nur fallbezogene Texteingabe und den geprüften Vorgang
verarbeiten. Zugangs-, Einmal- und Sessiondaten von Suche, Modell, Diagnose
und Exportantworten fernhalten. Keine Kundendokumentablage oder private
Korrespondenz als vereinbarte Nutzung. Die Feststellungen zum Iststand und
der Zielzustand sind getrennt. Zur Prüfung vor einer technischen Freigabe
[OP 02](op02-datenumfang-vercel-entscheidung-20261212.md) und die
[Betreiberakte](verkaufsabnahme-betrieb-20261212.md) verwenden.

## Anbieterakte und konkrete Nachweise zur Freigabe

| Empfänger / Gegenstand | Belegter Stand | Noch in der privaten Akte abzunehmen |
| --- | --- | --- |
| Vercel, App und Plattformtelemetrie (historisch, 12.12.) | Pro-DPA erfasst Customer Data als Auftragsverarbeitung. Eigene Contact/Service-Generated Data können unter Vercels Verantwortung fallen. Schedule 1 Nr. 6 verbietet sensible Customer Data. Gezielter Postfachabgleich am 12.12. ergab keine inhaltliche Antwort. | Etwaige Altbestände, verbleibende Zugriffe und Löschfristen einschließlich Logs, Caches und Support prüfen. Eine gesonderte Wiederinbetriebnahme erfordert zuvor die Prüfung des konkreten Datenwegs sowie schriftliche Erlaubnis oder wirksame Ausnahme; ein regulärer Rückweg ist nicht vorgesehen. [DPA](https://vercel.com/legal/dpa) |
| Supabase, DB/physische Backups | Pro und Irland belegt. DPA ergänzt den Dienstvertrag. Am 21.11. verwies Supabase die Wahl der Art.-9-Ausnahme an HELMUT und bestätigte keine konkrete Ausnahme als ausreichend. Der Wortlaut von § 4(d) zu erforderlichen ausdrücklichen Einwilligungen bleibt separat vertraglich zu bewerten. Am 23.11. nannte Supabase für Providerkopien Aufbewahrung während des aktiven Projekts und eine Frist von fünf Tagen nach Kontolöschung für Backups, PITR und WAL. Eine Frist für einzelne Löschersuchen im aktiven Projekt ist daraus nicht ableitbar. Ticket SU-593036 hat eine Eingangsbestätigung, die fachliche Exportantwort steht aus. | Kontofassung, Unterauftragsliste, Transfers und vertragliche Tragweite der Aussagen zu Art. 9 und Löschung abzeichnen. Sieben sichtbare Tagesstände beschreiben das Restore-Fenster. Für verbleibende Altbackups gelten gesonderte Lösch- und Wiedereinspielregeln. [DPA](https://supabase.com/legal/customer-resources/data-processing-addendum) · [Backups](https://supabase.com/docs/guides/platform/backups) · [OP 01](https://github.com/ernisch/helmut-pilot/issues/1635#issuecomment-7651044271) |
| Microsoft, Azure OpenAI | Betriebsbeleg für `gpt-5-mini-eu` und DataZoneStandard. Öffentliche Produkt- und DPA-Bedingungen verfügbar. Die Datenzone und ein Ausschluss von Training beantworten Inhaltsaufbewahrung und Zugriff bei Missbrauchsmonitoring nicht abschließend. | Vertragspartner und Vertragsfassung zum konkreten Azure-Abo binden. Deployment, europäische Verarbeitungszone, Abuse-Monitoring, optionale Speicherfunktionen, Support, Unterauftragsverarbeitung und Transfers dokumentieren. Direkten OpenAI-Fallback nicht für Produktivkundendaten freigeben, solange der mögliche Weg nicht ausgeschlossen oder gesondert abgenommen ist. [Microsoft DPA](https://www.microsoft.com/licensing/docs/view/Microsoft-Products-and-Services-Data-Protection-Addendum-DPA) · [Foundry-Datenschutz](https://learn.microsoft.com/en-us/azure/foundry/responsible-ai/openai/data-privacy) |
| Hetzner, App und Quellenworker | Die [Betriebsübergabe](../WEITERMACHEN.md) belegt App-Betrieb auf Hetzner und nennt Vercel außer Betrieb. Deutsche Worker-Ausführung ist belegt. Hetzner beschreibt Art.-9-Verarbeitung unter der Verantwortung des Kunden mit angemessenen Schutzmaßnahmen. Der vorhandene Worker ist ein Betriebsbeleg für Quellen. | Abgeschlossenen AVV, Vertragspartner, Serverstandort, Unterauftragsliste, Zugriff, Protokolle und Löschung binden. Für den App-Betrieb Zweck und Datenkategorien im konkreten AVV erfassen; tatsächliche Empfänger und Datenflüsse, Rechtsgrundlagen und Löschvollzug vor Pilotfreigabe gesondert bestätigen. [Anbieterhinweise](https://docs.hetzner.com/general/company-and-policy/data-protection-at-hetzner/) · [Betriebsbeleg](../betrieb/hetzner-live-20261123.md) |
| dogado/Tophoster, SMTP und Domain | Bestehendes Postfach, SMTP/TLS-Weg und lokaler Nachweis. Im geprüften Mailvorgang ist eine AVV-Eingangsbestätigung vorhanden. | Geltenden AVV dem tatsächlichen Postfach zuordnen, Logs, Unterauftragnehmer und Transfers klären. Versand nur von Einladung, Reset und erforderlichen Kontosicherheitsmeldungen mit bestätigter Adresse und Ablauf. Separater echter Empfangstest nach Freigabe. [SMTP-Beleg](../betrieb/mailversand-tophoster.md) |
| GitHub/CI, Entwicklungsablagen, Push, Monitoring, Suche und Originalanbieter | Repo, Artefakte, Alarm-, Push- und Suchpfade haben unterschiedliche Rollen. Anbieter ohne echte Kundendaten getrennt von der Produktkette führen. | Keine Kundendaten in Git, CI, Entwicklungs-KI oder Tickets. Aktive Empfänger einschließlich Suchbegriffen, Push-Token, Webhooks und Support tatsächlich belegen. Optionale Wege bei fehlender Grundlage außerhalb der Kundennutzung halten. Absicherungen und Rechtsrollen je Empfänger festhalten. |

Für jeden aktiven Empfänger den Beleg mit Konto/Dienst, Fassung und Datum,
Rolle, Zweck, Datenkategorien, Regionen/Transfers, Unterauftragsliste,
Lösch- und Sicherheitszusagen sowie offenem Betreiberentscheid ablegen.
Art. 44 ff. DSGVO für Zugriff und Folgeübermittlung je Empfänger prüfen.
EU-Region allein belegt keinen Ausschluss von Drittlandzugriffen.

## Folgenabschätzung und Informationspflichten

| Risiko | Begrenzung und Freigabe |
| --- | --- |
| Falsche Zuordnung politischer Meinungen oder Verfahrensstände | Autor, Original und Fassung erhalten. Verfahrensfakten, eigene Aussagen, Drittzitate und KI-Einordnung trennen. Korrektur an Quelle und betroffenen Ableitungen nachziehen. |
| Zugriff auf fremde Mandate oder private Arbeitsentwürfe | Mandats- und Sitzungsbindung, kurze Einmallinks, Rechteprüfung in Normal-, Fehler- und Rückwegen. OP-03-Abnahme aus WT2 übernehmen. |
| Weitergabe privater Angaben an Hosting, Suche oder Modell | Empfängerbezogene Positivlisten und synthetische Negativprüfung. Datenminimierung entlang realer Requests, Antworten und Diagnose. Vertragsgrenze als eigenständiges Freigabekriterium. |
| Reaktivierung gelöschter Daten oder alter Rechte nach Restore | Isolierter Restore, externes Lösch-/Widerrufsregister und Rückleseprüfung vor Öffnung. |
| Unerwünschte Profilableitung und mangelnde Transparenz | Begrenzter Pilotkreis und öffentliche Ausgangsdaten senken Exposition. Regelmäßige Zusammenführung und politische Profildaten bleiben risikorelevant. Ergebnisse dienen redaktioneller Arbeit und menschlicher Entscheidung. Keine ausschließlich automatisierte Entscheidung mit erheblicher Wirkung im vereinbarten Zweck. |

Vor der ersten bezahlten Aufnahme Art. 35 Abs. 7 mit Beschreibung, Notwendigkeit,
Verhältnismäßigkeit, Risiken und Maßnahmen abzeichnen. Die DSFA-Freigabe
bleibt bis zur dokumentierten Abzeichnung offen. Art. 36 bei verbleibendem hohem Risiko und DSB-Pflicht
nach Art. 37 und § 38 BDSG ausdrücklich entscheiden. Eine DSFA-Pflicht kann
nach § 38 BDSG unabhängig von der Beschäftigtenzahl zur Benennung eines DSB führen.
[Art. 35–37 DSGVO](https://eur-lex.europa.eu/eli/reg/2016/679/oj/deu) ·
[§ 38 BDSG](https://www.gesetze-im-internet.de/bdsg_2018/__38.html)

**Baustein für Hinweise nach Art. 13 und 14.** HELMUT verarbeitet erforderliche
Kontodaten und ordnet öffentlich zugängliche amtliche Verfahrensinformationen
einem parlamentarischen Mandat zu. Eingaben für Büroentwürfe werden für den
jeweils beauftragten Entwurf verarbeitet. Öffentliche Angaben stammen aus den
beim Vorgang ausgewiesenen Quellen und Fassungen. Die Verarbeitung erfolgt
für Bereitstellung, Sicherheit und Support sowie, soweit einschlägig, für
Vertrag und Abrechnung. Die Fassung vor Veröffentlichung mit den konkret
abgezeichneten Rechtsgrundlagen und Interessen je Tätigkeit, Verantwortlichem
und Kontakt aus der privaten Akte, Empfängern und Transfergarantien,
Fristen/Kriterien, Pflichtangaben und Folgen der Nichtbereitstellung,
Rechten auf Auskunft, Berichtigung, Löschung, Einschränkung und ggf.
Übertragbarkeit sowie Widerspruch, Widerruf und Aufsichtsbeschwerde ergänzen.
Für Drittquellen Information nach Art. 14 Abs. 3 terminieren. Eine Ausnahme
nach Abs. 5 je Fallgruppe begründen und erforderliche Ersatzmaßnahmen
dokumentieren. Veröffentlichung im Internet begründet für sich keine Ausnahme.
