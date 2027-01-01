"use strict";
// Für welche Quellenkennung gilt die Medienfrist von 3 Tagen? Eine unbekannte Kennung wartet vorsichtshalber 14 Tage.
// Wird eine gesperrte Quelle aus dem Katalog entfernt, tragen ihre gespeicherten Dokumente die Kennung weiter. Ohne diese
// Liste würden ihre wartenden Aufträge plötzlich 14 statt 3 Tage liegen bleiben. Aus der Adresse lässt sich das nicht
// ableiten: Ein Google-Fund trägt oft schon die Adresse des Herausgebers, und die kann auch ein GDELT-Hinweis haben.
//
// Die Liste nennt alle am 01.01.2027 gesperrten Katalogquellen mit Medienfrist (155 Google-News-Wege, 34 andere). Sie
// ändert nur diese Frist: kein Abruf, keine Freigabe. Amtliche Quellen stehen nicht darin. Sie entfällt, sobald kein
// gespeicherter Auftrag mehr auf diese Kennungen verweist.
const GESPERRTE_MEDIENQUELLEN = new Set(`
ausschuss-arbeit-soziales be-landtag-anfragen be-landtag-pardok-wp20 be-landtag-presse
bundle-ausschuss-arbeit-soziales bundle-ausschuss-arbeitsmarkt bundle-ausschuss-arbeitszeit bundle-ausschuss-armut
bundle-ausschuss-ausbildung bundle-ausschuss-ausschuss-anhoerung bundle-ausschuss-bmas-vorhaben
bundle-ausschuss-buergergeld bundle-ausschuss-bundesregierung-vorhaben bundle-ausschuss-gewerkschaften
bundle-ausschuss-grundsicherung bundle-ausschuss-haushalt-soziales bundle-ausschuss-inklusion
bundle-ausschuss-lohnentwicklung bundle-ausschuss-migration-arbeit bundle-ausschuss-mindestlohn
bundle-ausschuss-opposition-linie bundle-ausschuss-ost-west-lohn bundle-ausschuss-pflege bundle-ausschuss-rente
bundle-ausschuss-sozialstaat bundle-ausschuss-sozialversicherung bundle-ausschuss-tarifbindung
bundle-ausschuss-tariftreue bundle-ausschuss-wohnungslosigkeit bw-landtag-509930 bw-landtag-509986 bw-landtag-509988
committee-auswaertiges committee-bau-wohnen committee-bildung committee-digitales committee-entwicklung
committee-europa committee-familie committee-finanzen committee-gesundheit committee-haushalt committee-inneres
committee-klima-umwelt committee-kultur-medien committee-landwirtschaft committee-menschenrechte committee-petitionen
committee-recht committee-sport committee-tourismus committee-verkehr committee-verteidigung committee-wahlpruefung
committee-wirtschaft deutschlandfunk-politik dgb die-linke fach-aerztezeitung-rss fach-bibb-qube-21168
fach-dlf-kultur-rss fach-dlf-sport-rss fach-dlf-wirtschaft-rss fach-dlf-wissen-rss fach-lto-rss fraction-afd
fraction-bsw fraction-cdu-csu fraction-fdp fraction-gruene fraction-gruene-direkt-rss fraction-linke fraction-spd
fraction-spd-direkt-rss fraction-ssw general-bundeskabinett general-bundesregierung-vorhaben general-bundestag-plenum
general-hib general-koalition institution-bmas-forschungsberichte institution-boeckler
institution-bundesagentur-statistik institution-bundesrechnungshof-soziales institution-deutscher-verein
institution-eurofound-deutschland institution-ilo-deutschland institution-minijob-zentrale institution-oecd-arbeit
institution-wsi institution-zoll-finanzkontrolle linksfraktion nds-landesregierung nds-landtag news-arbeitsagentur
news-ard news-bda news-bdi news-braunschweiger-zeitung news-bundesgesundheitsministerium-pflege
news-bundesrat-soziales news-caritas news-cducsu-fraktion-arbeit news-destatis-soziales
news-deutsche-rentenversicherung news-diakonie news-faz news-handelsblatt news-haz news-iab news-ig-metall news-ndr
news-ntv news-paritaet news-politico news-regionalheute news-rnd news-salzgitter-zeitung
news-sozialverband-deutschland news-sozialverband-vdk news-spd-fraktion-arbeit news-spiegel news-sueddeutsche
news-table-media news-tagesspiegel news-taz news-verdi news-welt news-wirtschaftswoche news-zdfheute news-zdh
news-zeit ni-landtag-drucksachen ni-landtag-gesetzesmaterialien ni-landtag-kurzberichte-ausschuesse
ni-landtag-kurzberichte-plenum ni-landtag-niederschriften-ausschuesse ni-landtag-presse ni-landtag-stenoberichte
ni-landtag-tagesordnungen-ausschuesse ni-landtag-tagesordnungen-plenarsitzungen ni-landtag-wochenuebersichten
nw-landtag-parlament partei-afd-originalsuche partei-bsw-originalsuche partei-cdu-direkt-rss partei-cdu-originalsuche
partei-csu-direkt-rss partei-csu-originalsuche partei-fdp-direkt-rss partei-fdp-originalsuche
partei-freie-waehler-originalsuche partei-gruene-originalsuche partei-linke-originalsuche partei-spd-direkt-rss
partei-spd-originalsuche partei-ssw-originalsuche process-anhoerung-sozialausschuss
process-bundeskabinett-sozialpolitik process-bundesrat-sozialpolitik process-bundestag-tagesordnung-soziales
process-eckpunkte-arbeit-soziales process-gesetzentwurf-arbeit-soziales process-hib-arbeit-soziales radar-arbeitsmarkt
radar-arbeitszeit radar-armut radar-ausschuss-arbeit-soziales radar-bmas-vorhaben radar-buergergeld radar-mindestlohn
radar-pflege radar-rente radar-tariftreue region-braunschweig-arbeit-soziales region-niedersachsen-arbeit-soziales
region-salzgitter-arbeit-soziales region-wolfenbuttel-arbeit-soziales signal-arbeitslosigkeit signal-armutsbericht
signal-lohnentwicklung signal-medienkritik-buergergeld signal-mindestlohnkommission signal-pflegekrise
signal-rentenstreit signal-sozialhaushalt signal-tarifflucht sn-regierung-medienservice tagesschau-politik
`.trim().split(/\s+/));

const istBekannt = id => typeof id === "string" && id !== ""
  && (GESPERRTE_MEDIENQUELLEN.has(id) || require("./sources").v1Sources.some(quelle => quelle.id === id));

module.exports = { GESPERRTE_MEDIENQUELLEN, istBekannt };
