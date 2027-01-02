# OP 02 · Entscheidung zum Datenumfang und zur Vercel-Vertragsgrenze

12.12.2026 · Vorlage zur Betreiber- und Rechtsfreigabe. Die technische Grundlage
sind der [Feldabgleich in #1635](https://github.com/ernisch/helmut-pilot/issues/1635#issuecomment-7641938311)
und der [Produktvertrag](../produktvertrag-20261115.md). Die Entscheidung gilt
für die vorgesehene erste bezahlte Aufnahme in Bundestag, Berlin und Brandenburg.

## Vorschlag zur Entscheidung

HELMUT bleibt ein parlamentarisches Informations- und Entwurfswerkzeug mit
mandatsbezogenen Ausgaben. Die notwendige Fachlichkeit aller vier Bereiche
sowie Konto, Verwaltung und sichere Kundenaufnahme bleiben erhalten.
Vertrauliche Kundendokumente und private Korrespondenz gehören außerhalb des
vereinbarten Einsatzzwecks. Persönliche Texte oder Entwürfe im Mandat bleiben
trotz überwiegend öffentlicher Ausgangsquellen geschützt.

| Kernpfad | Für den Zweck erforderliche Daten | Begrenzung für die Abnahme |
| --- | --- | --- |
| Lage und Briefing | Amtliche Vorgänge, Status, Fristen, Original/Fassung und veröffentlichte politische Aussagen. Mandatsebene, fachlich zuständige Ausschüsse, Themen und nötiger Regionalbezug; Partei oder Fraktion, wenn die konkrete Einordnung sie verlangt. | Gemeinsames Quellenwissen und privates Matching getrennt halten. Für die Textgenerierung in der Regel strukturierte Tatsachen, Quelle, fachliche Zuständigkeit und Zweck senden. Namen, persönliche politische Bewertungen, Zielgruppen oder interne Notizen benötigen einen belegten Funktionsbedarf. |
| Radar | Öffentliche Amtsträger und nötige Namensnennungen, Fraktion/Partei, Ausschüsse, Wahlkreis bzw. dokumentierter Regionalbezug, Themen und Original URL. | Externe Suchen erhalten amtlich bestätigte Namen und öffentliche oder neutrale Suchbegriffe. Interne Risiko- und Chancenthemen, No-Go-Themen, private Agenda und Nutzungsverhalten gehören in keine öffentliche Suchanfrage. Mandate ohne Wahlkreis werden ohne erfundene Zuordnung versorgt. |
| Büro | Quellengebundener Vorgang, gewähltes Format, Anlass, geprüfte Originalbelege und die zur Zuständigkeit nötigen Informationen. Der entstandene Entwurf gehört zum Mandat. | Bestehende quellengebundene Entwürfe erhalten. Texteingabe für einen konkreten Entwurf nur zweckgebunden verarbeiten. Freie Profilfelder, persönliche Notizen oder die gesamte Mandatshistorie nicht als Standardkontext übermitteln. Kein automatischer Versand des Entwurfs. |
| Konto, Verwaltung, Auskunft und Löschung | Kontakt, Rolle, Mandatsbindung und Delegation, Auth- und Sitzungsstatus, Einladung/Reset sowie Sicherheitsnachweise. Passwort-Hash und Salt bzw. beim späteren GoTrue-Pfad der bestätigte Auth-Stand. | SMTP erhält nur die für die Nachricht nötigen Kontaktdaten und den Einmallink. Auth- und Einmal-Token, Passwörter und Kontaktdaten gelangen in keine KI-, Such- oder Diagnosedaten. Mandatsgebundene Notizen und Ausgabe erhalten ihre bisherigen Zugriffssperren. Speicherdauer von IP, User-Agent, alten Sessions und Entwürfen zweckbezogen entscheiden. |

Keine produktweite Löschung von Profilfeldern als Ersatz für die gezielte
Minimierung. Erforderliche Profilfelder bleiben bei HELMUT nutzbar. Besondere
Anforderungen je Pfad werden als Positivliste für Datenbankzugriff,
Browserantwort, Suche, Azure und SMTP festgehalten. Für eine begründete
Ausnahme nennt der Verantwortliche Feld, Funktion, Empfänger, Rechtsgrundlage
und Löschfolge. Variablen wie **publicPositions** gelten als private Eingaben,
solange die konkrete Veröffentlichung nicht nachgewiesen ist. Eine
Wort- oder Zeichenbegrenzung allein prüft weder die Herkunft noch den Zweck.

## Datenschutzrechtlicher Nachweis

- Verfahrensfakten ohne Personenbezug bleiben als solche nutzbar.
  Name, Amt und Ausschuss natürlicher Personen verlangen eine Grundlage nach
  Art. 6 DSGVO. Partei/Fraktion, eigene politische Positionen und Kombinationen
  von Merkmalen, die eine politische Meinung offenlegen, prüft die
  Rechtsberatung zusätzlich nach Art. 9. Art. 9 Abs. 2 lit. e kommt für
  genau die Angabe in Betracht, die die betroffene Person erkennbar selbst
  der breiten Öffentlichkeit zugänglich gemacht hat. Eine eigene öffentliche
  Rede oder Erklärung kann dies belegen. Ein Fremdbericht oder ein Schluss
  aus Aktivitäten trägt die Ausnahme für zusätzliche Daten nicht.
  Original, Fassung, Urheberschaft und Zweck im Quellenbeleg festhalten.
  [DSGVO](https://eur-lex.europa.eu/eli/reg/2016/679/oj?locale=de) ·
  [EuGH C-252/21, Rn. 74–84](https://eur-lex.europa.eu/legal-content/DE/TXT/?uri=CELEX%3A62021CJ0252) ·
  [EuGH C-446/21](https://eur-lex.europa.eu/legal-content/DE/TXT/?uri=CELEX%3A62021CJ0446)
- Für eigene Kontoverwaltung, Vertrag und Abrechnung die erforderliche
  Art.-6-Grundlage getrennt von der öffentlichen Recherche und
  kundengesteuerter Entwurfsarbeit dokumentieren. Berechtigte Interessen
  brauchen eine konkrete Zweck-, Erforderlichkeits- und Interessenprüfung.
  Optionale sensible Selbstauskünfte brauchen eine gesondert bestätigte
  Art.-9-Ausnahme. Beauftragte Arbeit und gemeinsame Zwecke anhand der
  tatsächlich bestimmten Zwecke und Mittel den Vertragsrollen zuordnen.
- Vor der Aufnahme den vorhandenen DSFA-Entwurf auf diesen begrenzten
  Umfang bringen. Art.-14-Information bzw. begründete Ausnahme, Löschung,
  Widerruf, Auftragsverarbeitung, Drittlandzugriffe und DSB-Pflicht
  getrennt abzeichnen. Art. 36 prüfen, falls ein hohes Restrisiko verbleibt.
  Die Politik- und Quellenrechte bleiben ein eigener Nachweis mit WT2.
  [Rechtsregister #1211](https://github.com/ernisch/helmut-pilot/issues/1211) ·
  [§ 38 BDSG](https://www.gesetze-im-internet.de/bdsg_2018/__38.html)

## Entscheidung zur bestehenden Vercel-Laufzeit

Die DPA verbietet sensible Kategorien in Customer Data. Eine gesetzlich
zulässige Verarbeitung nach Art. 9 Abs. 2 lit. e ändert dieses
Vertragsverbot nicht. Durch Vercel laufen derzeit auch personalisierte
App-Antworten und Profilfelder. Eine EU-Laufzeit und eine Reduktion der
Promptfelder allein beseitigen diesen Datenweg nicht. Auch ein Vercel-Rewrite
vor einem anderen Backend verarbeitet die Anfragen über Vercel.
[Vercel DPA Schedule 1 Nr. 6](https://vercel.com/legal/dpa) ·
[Vercel Rewrites](https://vercel.com/docs/routing/rewrites)

| Betreiberentscheidung | Freigabebeleg |
| --- | --- |
| **Bestehende Infrastruktur behalten.** Die Vertragsauslegung ist der erste Weg. | Eine schriftliche, für das konkrete Konto, die verwendeten Dienste und den abgegrenzten Datenfluss anwendbare Klärung oder Ausnahme. Alternativ ein belegter bestehender Produktweg ohne diese Daten im Vercel-Verarbeitungsumfang bei weiterhin erfülltem Produktvertrag. Requests, Antworten, Cookie-/Tokenwege, Cron-Aufrufe, ältere Deployments, Caches und tatsächliche Logs gehören zur Prüfung. |
| **Bestehende Lage beibehalten, zahlende Aufnahme gesperrt**, falls die zulässige Verarbeitung auf Vercel nicht belegbar ist. | Entscheidung im Rechtsregister mit der betroffenen Datenkategorie dokumentieren. Keine Kernfunktion entfernen, um die Prüfung nominell zu bestehen. Die bereits untersuchte Variante einer direkt angebundenen App auf dem bestehenden Hetzner-Host bleibt eine gesonderte spätere Option. Sie ist nicht Gegenstand der Umsetzung. |

Für die lokale Freigabevorbereitung je zwei synthetische Mandate durch die
normalen Pfade führen. Fachliche Ausgaben, Originalverweise, Pflichtbereiche,
Regions- und Fraktionsbezug sowie Entwurfsfunktion müssen Bestand haben.
Je Empfänger mit synthetischen Markierungen prüfen, welche Daten ihn
tatsächlich erreichen. Die Negativproben umfassen Zugangstoken, interne
Notizen, nicht erforderliche Freitexte, Fremdmandatsdaten und nicht belegte
politische Zuschreibungen. Ein heutiger Architektur- oder
Konfigurationswechsel ist dafür nicht erforderlich.

## Belege für die Unterzeichnung

Der Betreiber bestätigt den begrenzten Zweck und die Pflichtfunktionen.
Rechtsberatung bzw. Verantwortlicher zeichnen Datenrollen, Rechtsgrundlagen,
DSFA und den konkreten Vercel-Datenweg ab. Für Supabase bleibt die DPA-Frage
zur Verarbeitung ohne ausdrückliche Einwilligung und zu internen
Altbackups offen. Vor Freigabe sind die bereits benannten Azure-, SMTP- und
gegebenenfalls Hetzner-Kontobelege zuzuordnen. Das private Rechtspaket v0.5
wird für die passende Vertragsvariante benötigt. Kontozugang, sichere
Mandantensperren und Löschvollzug brauchen eigene technische Abnahmen.
Die Entscheidung zur rechtlichen Aufnahme folgt erst aus diesen Belegen.

## Engste Lösung und Abnahmepunkte

Der kontobezogene Schriftweg bleibt der erste Entscheidungspunkt. Die letzte
einschlägige Nachfrage im vorhandenen Vorgang ging am 21.11. aus. In der
gezielten Suche am 12.12. lag keine inhaltliche Antwort vor. Eine wirksame
Ausnahme muss den Vorrang des DPA vor widersprechenden Vertragsbestimmungen
nach § 3.1 berücksichtigen und Schedule 1 Nr. 6 für den beschriebenen
Datenfluss ausdrücklich erfassen. Ein öffentliches FAQ, eine allgemeine
AVV-Bestätigung oder der europäische Funktionsstandort genügen dafür nicht.

**Zur späteren Freigabe vorbereitete Rückfrage.** Kann das bestehende
Pro-Konto für die konkret benannten Runtime-, CDN-, Log- und Supportdienste
öffentlich belegte politische personenbezogene Angaben und zwingend
erforderliche mandatsbezogene Inhalte unter Schedule 1 Nr. 6 verarbeiten?
Falls ja, bitte schriftliche Bindung an das Konto und die Vertragsfassung,
zulässige Kategorien, Grenzen der Verarbeitung, Unterauftragswege und
Löschfristen im bestehenden Tarif bestätigen. Ohne belegte Vertragswirkung
bleibt das Verkaufstor geschlossen. Weitere Kontaktaufnahme bedarf Freigabe.

**Technische Option im vorhandenen Bestand.** Falls die Ausnahme ausscheidet,
prüfe als kleinste sinnvolle Variante eine direkte, einheitliche App-Herkunft
auf dem vorhandenen Hetzner-Host. Alle authentifizierten Browserpfade führen
direkt zu derselben Herkunft, einschließlich Login/Reset, Konto, Verwaltung,
privater Profilfelder, Lage, Radar, Briefing, Büro und Rechteanfragen.
Supabase, Azure und SMTP bleiben jeweils nach eigener Vertragsabnahme
angebunden. Die App darf keine sensitiven Requests oder Antworten durch
Vercel-Rewrites, Redirectparameter, Proxy, CDN, Vorschau oder Telemetrie
leiten. Falls weiterhin benötigt, bleibt Vercel für einen getrennten
neutralen Auftritt mit direkten Links ohne Nutzer-/Mandatskennungen geeignet.
Eine Aufteilung des angemeldeten Clients über zwei Herkünfte brächte mehr
CORS-, Cookie- und Protokollierungsgrenzen für denselben Zweck.

**Freigabe für diese Option erst nach lokalem Nachweis.** Mit zwei synthetischen
Mandaten die vollständigen vier Produktfunktionen sowie Konto, sichere
Einmallinks, Mandantentrennung, Rechteanfragen und Administration prüfen.
Empfängerausgaben und ältere App-/Preview-URLs auf Mandats- und Tokenmarker
prüfen. Verfügbare Kapazität gegen bestehenden Worker und Zeitfenster messen.
Ein gemeinsamer Quellenverbraucher bleibt Bedingung. TLS, App-Herkunft,
Mail-Linkbasis, Monitoring, Zugriff und Rückweg planen. Der Rückweg darf
keinen vertraglich ungeklärten sensitiven Vercel-Pfad wieder öffnen.
Vercel-Rückweg für Quellen nur in seinem bestehenden geschützten und rechtlich
abgenommenen Umfang verwenden. Erst nach Abnahme des konkreten Hetzner-AVV,
Aufwands, Rückwegs und Betreiberfreigabe wäre eine gesonderte
Inbetriebnahmeentscheidung möglich.

[Lokal geprüfter Direktpfad und Betreiberfreigabe](../betrieb/hetzner-app-direkt-20261212.md) ·
[Datenschutz- und Anbieterakte](verkaufsabnahme-datenschutz-20261212.md) ·
[Hetzner-Nachweis](../betrieb/hetzner-live-20261123.md)

## Technische Datenminimierung im Anwendungsstand

- Generische KI-Aufrufe erhalten fachliche Mandatsmerkmale und die für die
  jeweilige Ausgabe ausgewählten Inhalte. Der Name für die Begrüßung bleibt
  in der App. Nicht nachgewiesene eigene Positionen, sensible Profilthemen,
  Zielgruppen, private Ortsinteressen und gelernte Nutzungsschwerpunkte
  werden diesen Aufrufen nicht als Profilkontext mitgegeben. Beim Büro
  erhalten Format, gewählte Stiloption, Zuständigkeit und geprüfte
  Originalbelege ihre Funktion. Die Lage behält ihren lokalen Auswahl-,
  Beleg- und Cachekontext. Dieselben fachlichen Auswahllisten begrenzen
  Modellprompt und Antwortschema. Ausschlussformulierungen werden erst
  nach der Entwurfserstellung im lokalen Anwendungspfad geprüft.
- Dynamische Google-News-Suchen verwenden feste öffentliche Sach-, Amts- und
  Regionsbegriffe. Freie Profilwerte wie Standort und interne Themen gelangen
  dadurch nicht als Suchtext an den Dienst. Die Transportprüfung erfasst
  auch gespeicherte Aufträge mit veralteten Suchwegen. Die Namenssuche
  verwendet die exakte Zuordnung aus dem aktiven persönlichen Paket und
  seinem geschützten Katalogweg. Änderungen des Anzeigenamens im Profil
  ändern die Suchanfrage nicht. Die vorhandene Pilotbindung wurde lesend
  gegen den amtlich belegten Namen kontrolliert. Für weitere Echtmandate
  ist ein eigener, gegen das amtliche Profil bestätigter Katalogweg Teil
  der Aufnahme. Bis dahin stehen die Sach- und Originalquellen bereit.
  [Pilotbeleg](../betrieb/pilotmandat-einprofilbetrieb-20261105.md)
- Systemfehler im Auth-Speicher erhalten eine technische Klasse und den
  erforderlichen internen Kontobezug für Auskunft und Löschung. Die
  Admin-Leseansicht gibt auch bei älteren Einträgen weder die rohe Meldung
  noch den Requestpfad aus. Fehler im Google-Abruf enthalten keine Such-URLs.
  Ältere Speicherkopien und anbieterbetriebene Zugriffsprotokolle unterliegen
  weiterhin ihrer eigenen Aufbewahrung und Abnahme. WT4 führt die
  Protokollierung seiner Serverpfade gesondert.
