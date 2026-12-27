# Paket 3 · Mandatsstart für das Januargespräch

Geprüft am 26.12.2026 auf dem Mac im physischen SSD-Worktree
`/Volumes/External/Orchestrator/data/worktrees/helmut/helmut-30` (`/dev/disk7s1`,
eingehängt unter `/Volumes/External`). Nach `git fetch origin` waren Index und
Arbeitsbaum sauber, einschließlich unversionierter und ignorierter Dateien.
`HEAD` und `origin/main` zeigten auf `25f2c38909b9bcb1375442e6242d75339f5cef12`.
Auftrag und Ausgangslage stehen in [#1635](https://github.com/ernisch/helmut-pilot/issues/1635)
und der [dort verlinkten Übergabe](https://github.com/ernisch/helmut-pilot/issues/1635#issuecomment-7656689361).

## Regulärer Pfad im lokalen Prüfstand

Der amtliche [Profilvertrag](../../schemas/mandatsprofil-import.schema.json) prüft
das Profil vor der Anlage. Für reale Aufnahmen müssen aktuelle Partei und
Fraktion jeweils amtlich belegt sein. Ein Eintrag `fraktionslos` setzt einen
eigenen Beleg voraus. Die Test-URLs tragen `/SYNTHETISCH/` und lösen die
entsprechende Warnung aus. Die Quellenangaben des Imports gehören zum
Nachweispaket. Der Profilmapper überträgt die Felder für die Mandatsarbeit.

Der [HTTP-Test](../../scripts/profile-exclusive-store-test.js) legt über
`POST /api/admin/users` drei gesperrte lokale Testkonten ohne Einladungslink an.
Der vorhandene Admin-Profilendpunkt speichert und liest die inaktiven Profile
über den relationalen Exklusivpfad mit simuliertem PostgREST. Er bestätigt
Parlament, Partei, Fraktion, Ausschuss, Berichterstattung und Wahlkreis nach
erneutem Lesen. Zum Vorbereiten der politischen Felder verwendet der Test die
Admin-Profil-API. Die Verwaltungsmaske für diese Profile bietet Status- und
Budgetpflege. Bei Übergabe eines importierten Landtagsprofils an diese API gehört
eine explizite passende Mandatsfunktion zum geprüften Payload. Mit leerer
`function` im Importobjekt und der Bundes-Standardrolle antwortet sie mit HTTP 400.

| Synthetisches Mandat | Profilfelder und automatisch abgeleitete Bindungen |
| --- | --- |
| Bundestag, Finanzen | CDU, CDU/CSU, Finanzausschuss, Steuerpolitik, Berlin-Reinickendorf. `bund-basis`, `partei-cdu-bund`, `fach-finanzen`, `regional-berlin` |
| Brandenburg, Bildung | SPD, SPD-Fraktion, Bildungsausschuss, Bildung als Berichterstattung und Schwerpunkt, Potsdam I. `bund-basis`, `brandenburg-basis`, `partei-spd-brandenburg`, `partei-spd-bund`, `fach-bildung-familie-senioren-frauen-jugend`, `regional-brandenburg` |
| Bundestag, Gesundheit | CDU, CDU/CSU, Gesundheitsausschuss, Gesundheit, Berlin-Lichtenberg. `bund-basis`, `partei-cdu-bund`, `fach-gesundheit`, `regional-berlin` |

Die Bindungen verwenden die vorhandenen Definitionen. Eine neue Kombination
innerhalb dieser geprüften Ebenen wird durch die Profildaten zugeordnet. Die
Prüfprofile blieben inaktiv. Die Abrufplanung rechnet ausschließlich mit Kopien
im Arbeitsspeicher. Es wurden weder Produktivmandate berührt noch externe
Einladungen, Abrufe, bezahlte Modelle oder Sonderläufe ausgelöst.

## Korrektur der Fraktionszuordnung

Vor der Korrektur setzten sowohl der Provisionierungs-Profilbauer als auch der
relationale Mapper bei leerer Fraktion die Partei ein. Beim synthetischen Berliner
SPD-Fall wechselte die Diagnose allein durch den Speicher-Roundtrip von
`zuordnung_offen` zu `zugeordnet` und band `partei-spd-berlin`. Die Korrektur
entfernt beide Ersatzwerte. Im Admin-HTTP-Test weist die bestehende AfD-Sperre
einen Fraktionseintrag mit HTTP 403 ab. Nach bewusstem Leeren der zuvor
gespeicherten SPD-Fraktion bleibt SQL `NULL` auch nach erneutem Lesen offen.
Der Resolver fordert das Landesparteipaket für diesen Stand nicht an. Auf dem
unveränderten Basiskopf wurden dieselben drei positiven Paketbindungen im
HTTP-Prüfstand bestätigt. Die Gegenprobe zeigte dort die falsche Bindung nach dem
Leeren der Fraktion.

Die Prüfung des ersten PR-Kopfs fand einen weiteren Übergang. Bei einem Wechsel
der Partei ohne erneute Fraktionsangabe übernahmen Provisionierung und
Admin-Teilupdate die alte Fraktion. Beide Pfade halten die Fraktion für diesen
Übergang jetzt offen. Der Vergleich nutzt auch die amtlichen Langformen aus
dem vorhandenen Paketresolver. SPD, Sozialdemokraten und Sozialdemokratische
Partei Deutschlands erhalten dieselbe bestätigte Fraktion. Die Admin-Gegenprobe
erhält bei der CDU-Langform die separat bestätigte CDU/CSU-Fraktion. Eine
ausdrücklich angegebene neue Fraktion ist weiterhin speicherbar. Ein
Partei-Teilupdate lässt einen bereits gespeicherten Ausschlussgrund in der
Fraktion wirksam.

Die Bundestagsreife nutzt denselben Aliasvergleich bei der bestehenden
Widerspruchsprüfung. Die Wiederholungsprovisionierung einer bestätigten
SPD-Fraktion hat die ausgeschriebene Parteibezeichnung gespeichert, auch beim
bestehenden Fraktionswert `SPD (Bundestag 2025 - 2029)`. Der vollständige
Fraktionswert bleibt gespeichert. Nur der bekannte abschließende Zusatz wird
für den Aliasvergleich ausgeblendet. Dasselbe gilt für den Wahlperiodenzusatz
an der bestätigten gemeinsamen CDU/CSU-Fraktion. Die Gegenproben bestätigen
CDU und CDU/CSU als getrennte Angaben, den Abbruch bei einem echten Widerspruch
oder weiteren Parteien in der Klammer, die inaktive Speicherung mit offener
Fraktion und die Sperre einer ausgeschlossenen Zuordnung. Die
[tabellarische Reifeprüfung](../../scripts/profil-bereitschaft-test.js) umfasst
18 Fälle für SPD, CDU, CSU, gemeinsame Fraktion, Widerspruch, offene und
ausgeschlossene Angaben. Alle 125 Bereitschaftsprüfungen waren grün.

Gespeicherte explizite Zuordnungen bleiben lesbar, einschließlich gleichlautender
Partei und Fraktion. Historische Zeilen mit identischem Text enthalten allein
keinen Hinweis, ob der Text aus einem amtlichen Beleg oder aus dem früheren
Ersatzwert stammt. Vor einer realen Freigabe müssen solche Angaben anhand der
amtlichen Profilbelege geprüft und bei Bedarf über den vorhandenen Admin-Weg
korrigiert oder geleert werden. Die Profilprüfung im Admin meldet Bereitschaft
als Hinweis. Die verantwortliche Stelle entscheidet über die gesonderte
Aktivierung. Datenmigration und Produktivfreigabe waren nicht Teil des Laufs.

## Konkrete offene Quellen

| Bedarf | Lokaler Befund im Katalog |
| --- | --- |
| CDU/CSU-Bundestagsfraktion | Direkter Fraktionsweg fehlt. Belegte parlamentarische Aktivität ist über amtliche DIP-Originale möglich. Der eigene CDU-Parteiweg ist separat hinterlegt. |
| Berlin-Reinickendorf und Berlin-Lichtenberg | `regional-berlin` ist zugeordnet, hat in der lokalen Modellprobe null Abrufwege. Wahlkreismedien und geeignete regionale Originalquellen fehlen. |
| Potsdam I | `regional-brandenburg` hat einen vorbereiteten Weg. Wahlkreismedien und regionale Originalversorgung bleiben offen. |
| Landtag Brandenburg und SPD Brandenburg | In `brandenburg-basis` sind Plenum, Ausschüsse und Gesetzgebung hinterlegt, ohne Laufnachweis in dieser Probe. Drucksachen und schriftliche Anfragen fehlen als Abdeckungsklassen. `partei-spd-brandenburg` hat null Abrufwege. Direkte Originalwege für Landespartei und Landesfraktion brauchen jeweils einen Abruf- und Rechtenachweis. |
| Finanzen, Gesundheit und Bildung | Für `fach-finanzen` fehlt die Klasse amtliche Daten. Fachmedien für Gesundheit und Bildung sind im Katalog vorgesehen, aber ohne bestätigte laufende Fachberichte. |

Die Probe liest Katalogstruktur und Klassen ohne Produktionsquittungen. Weitere
Quellenbelege und Rechtsgrenzen stehen in der
[Mandatsmatrix](../quellenarchitektur/mandatsmatrix-bund-berlin-brandenburg-20261212.md)
und den [offenen Quellenbefunden](quellen-ursachen-20261222.md#grenzen).

## Gemeinsame Arbeit und private Ergebnisse

Beide Bundesprofile beziehen dieselbe öffentliche `bundestag`-Abrufdefinition im
gleichen Fenster und unter denselben Nutzungs- und Tarifbedingungen. Der echte
Bedarfscompiler erzeugt dafür einen geteilten Auftrag mit `tenantId=null` und
zwei Anforderern. Er hält die vier Personenaufträge für aktuelle und archivierte
Treffer in vier getrennten Schlüsseln. Die privaten Leitfragen bleiben in den
jeweiligen Profilen und tauchen in keinem Abrufauftrag auf.

Die [Versionskonfliktsuite](../../scripts/artikel-versionskonflikt-test.js) prüft
den gemeinsamen Analyseauftrag für Dubletten derselben amtlichen Fassung. Die
[Konkurrenzsuite](../../scripts/understanding-konkurrenz-test.js) bestätigt einen
simulierten Modellstart insgesamt für zwei Verarbeiter desselben Vorgangs. Die
[Neutralitätssuite](../../scripts/understanding-mandatsneutral-test.js) prüft den
neutralen Auftrag ohne persönliche Profilfelder. Die
[Mandatskonstellationen](../../scripts/quellen-mandatskonstellationen-test.js)
und der [Drei-Profile-Test](../../scripts/drei-profile-e2e-test.js) prüfen dazu die
getrennte Zuordnung und Ausgaben einschließlich Briefing-Speicher und Büro-Cache.
Das ist ein lokaler Nachweis für identische öffentliche Eingaben. Produktive
Abruf- und Kostenquittungen waren nicht Gegenstand der Prüfung.

## Listenmandat mit Regionalbezug

Am 27.12.2026 lief ein fiktives Bundestagslistenmandat von Bündnis 90/Die Grünen
mit Klimaschutz, Umwelt und Verkehr durch „Kunde anlegen“. Das Eingabepaket
enthielt synthetische Profilbelege und den Betreuungswahlkreis
[063 Frankfurt (Oder) – Oder-Spree](https://www.bundeswahlleiterin.de/bundestagswahlen/2025/wahlkreiseinteilung/bund-99/land-12/wahlkreis-63.html).
Das Formular brauchte neun Eingaben und zwei Klicks, Öffnen und Absenden.
Die Verwaltung erledigte Kontoanlage, Kontometadaten und Profilspeicherung
mit drei HTTP-Schreibzugriffen. Der Eintrag blieb gesperrt und inaktiv.
Die identische Wiederholung endete beim lesenden Duplikatabgleich. Der bisherige
Wahlkreis-Platzhalter war als Suchbegriff gelandet. Der korrigierte Weg speichert
Listenstatus und Regionalbezug. Das fachliche Wahlkreisfeld bleibt bei Anlage
und Bearbeitung eines Listenmandats leer.

Im Kundendetail stehen „Aufnahme in Vorbereitung“, „Versorgung pausiert“ und
der Hinweis, die fachliche Quellenversorgung zu prüfen. „Briefingdetails“ zeigt
den Nachweisstand für Briefing, Lage und Bereitstellung. „Quellen & Versorgung“
zeigt kundenübergreifende Quellenstörungen sowie Briefinglücken aktiver Profile.
Der verlinkte vollständige Quellenbericht zeigt bekannte Abrufwegstatus und die
Paket-Inventur des installierten Katalogs. Für den inaktiven Entwurf weist das
Kundendetail keine einzelnen Paket- oder Quellenlücken aus. Die konkrete Soll-
Zuordnung stammt aus der lokalen Vorschau mit dem vorhandenen Code-Katalog.

| Ebene | Zuordnung und offene Versorgung im Test |
| --- | --- |
| Bund | `bund-basis` ist Pflicht, mit dem amtlichen DIP-Weg. |
| Partei und Fraktion | `partei-gruene-bund` ist zugeordnet. Die direkten Partei- und Fraktionswege sind pausiert. |
| Fach | `fach-umwelt-klimaschutz-naturschutz-nukleare-sicherheit` und `fach-verkehr` sind zugeordnet. Bei den geprüften Feeds ist das Itemdatum nicht zuverlässig. Fachmedien und amtliche Daten bleiben offen. |
| Region | `regional-brandenburg` ist zugeordnet. Für WK 063 fehlt ein passender aktiver lokaler Abrufweg. ELVIS/XML und Amtsblätter brauchen eine eigene regionale Bindung mit dokumentiertem Umfang. |

Die inaktive Aufnahme erzeugte null neue Aufträge. Im lokalen Modell waren für
das Mandat 62 Aufträge planbar. Die 68 Aufträge dreier synthetischer Bestandsprofile
und zwei über die Kundenroute gelesene synthetische Briefings blieben gleich.
Der fremde Mandatsschlüssel öffnete keine fremde Ausgabe. Test und Korrektur
setzen keine Quellenfreigabe und ändern den Katalog nicht.

Die [Admin-Regression](../../scripts/admin-einfach-test.js) ist Teil der
Offline-Suiten. Auf Basis `b6d75e3c` bestanden 13/13 Admin-Suiten und die
gezielte lokale Browserprobe für die Aufnahme mit 31 Testgruppen.
Der separate vollständige Verwaltungsbrowserlauf stoppte sowohl auf `dba52e3e`
als auch mit der Korrektur nach 30 Sekunden in „Kostenansicht zeigt das
Betriebsbuch vor der alten Statistik“. Der Mockwert `0,790428 USD` erschien
nach dem zweiten Öffnen nicht. Der Test registriert den Mock nach der ersten
Antwort, und die Verwaltung liest beim zweiten Öffnen aus ihrem Cache.
Dieser Lauf belegt die bis dahin bestandenen Aufnahmeschritte. Für den
vollständigen Verwaltungsbrowserlauf liegt kein grüner Nachweis vor. Den
regulären GitHub-Pflichtcheck Browser-/Mobile-Smoke prüft die CI separat.

## Gegenproben und Übergabe

Alle Prüfbefehle laufen über `node scripts/lokal.js -- node scripts/<test>.js`.
Der gezielte Bereichslauf mit `scripts/run-offline-tests.js --bereich profil
--nur-bereich` bestand 22/22 Suiten.
Passend zur Änderung sind `profile-db-test` (49/49), `profile-exclusive-store-test`
(46/46), `provision-tenant-test` (57/57), `profil-import-test` (77/77) und
`profil-zulassung-test` (69/69). Für die Belegkette liefen `profile-packages-test`
(84/84), `quellen-mandatskonstellationen-test` (14/14), `source-demand-test`
(72/72), `artikel-versionskonflikt-test` (39/39), `understanding-konkurrenz-test`
(14/14), `understanding-mandatsneutral-test` (5/5), `mandatswechsel-produktpfad-test`
(9/9) und `drei-profile-e2e-test` (94/94).

Separater Baselinebefund am unveränderten `25f2c389`: `node scripts/lokal.js --
node scripts/artikel-tagesrelevanz-test.js` stoppt reproduzierbar in der zweiten
Gruppe beim Morgenbericht auf Zeile 101 (`w.jobs.length`: 0 statt 1). Die
betroffene Suite und der gemeinsame Abruf- und Analysecode liegen bei den
anderen Paketen. Stand 26.12.2026: [#1863](https://github.com/ernisch/helmut-pilot/pull/1863)
ist gemergt (Merge `22cd947e`) und mit `main`/Hetzner-App `b4f0050b` seit
26.12.2026, 17:55:42 Uhr Berlin live enthalten; App öffentlich bereit, Speicher
bereit. Die lokalen Prüfungen oben und der offene Quellenbefund bleiben gültig.
Vor einer realen Aufnahme sind historische gleichlautende Partei- und
Fraktionsangaben amtlich zu prüfen und die Freigaben nach
[OP-03-Plan](op03-rls-umsetzungsplan-20261212.md),
[Rechtsregister #1211](https://github.com/ernisch/helmut-pilot/issues/1211) und
[Kundenübergabe-Kriterien](quellenbelege-kundenuebergabe-20261211.md) einzuholen.
Keine Produktivaktivierung durch diesen Merge.
