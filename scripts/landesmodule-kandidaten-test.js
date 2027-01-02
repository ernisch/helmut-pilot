"use strict";

// Tests fuer Sprint 9 (inkl. Korrekturen 1+2): Quellenkandidaten Berlin & Brandenburg.
// Reine Offline-Tests der Seed-Daten. Prueft:
//  - Klassenabdeckung (alle 15 Klassen im Modul; besetzt vs. bewusst unbesetzt),
//  - dass NICHTS aktiviert/verifiziert/einsatzbereit ist (Reifegrad-Modell),
//  - Korrektur 1: KEIN SPD-Ausweich fuer BB fraktion_pilot/person_pilot (bleiben unbesetzt),
//  - Ehrlichkeit (verifyBeforeActivation, WebSearch-belegt), rbb-Dedup, abgelehnte Kandidaten.

require("./fixtures/abbau-e-altbestand").landeswegeImKandidatenstand(); // Testdaten: Landeswege, die Schritt E aus dem Katalog nahm.
const k = require("../lib/helmut/quellenarchitektur/seeds/landesmodule-kandidaten");
const { LANDESMODUL_PFLICHTKLASSEN } = require("../lib/helmut/quellenarchitektur/seeds/packages");

let pass = 0, fail = 0;
function check(name, cond) { if (cond) { pass += 1; console.log(`PASS  ${name}`); } else { fail += 1; console.log(`FAIL  ${name}`); } }

const be = k.BERLIN_KANDIDATEN, bb = k.BRANDENBURG_KANDIDATEN;
const beByKlasse = Object.fromEntries(be.map((c) => [c.klasse, c]));
const bbByKlasse = Object.fromEntries(bb.map((c) => [c.klasse, c]));
const alle = [...be, ...bb];
const besetzt = alle.filter((c) => c.readiness !== "unbesetzt");
const unbesetzt = alle.filter((c) => c.readiness === "unbesetzt");

console.log("== Klassenabdeckung (alle 15 Klassen im Modul) ==");
check("Berlin enthält alle 15 Pflichtklassen", LANDESMODUL_PFLICHTKLASSEN.every((c) => beByKlasse[c]) && be.length === 15);
check("Brandenburg enthält alle 15 Pflichtklassen", LANDESMODUL_PFLICHTKLASSEN.every((c) => bbByKlasse[c]) && new Set(bb.map((candidate) => candidate.klasse)).size === 15);
check("keine unbekannte Klasse (nur die 15 Pflichtklassen)", alle.every((c) => LANDESMODUL_PFLICHTKLASSEN.includes(c.klasse)));
check("Berlin: 13 Klassen mit Kandidat besetzt, 2 unbesetzt", be.filter((c) => c.readiness !== "unbesetzt").length === 13 && be.length === 15);
check("Brandenburg: 6 Kandidaten + 9 unbesetzt", bb.filter((c) => c.readiness !== "unbesetzt").length === 6 && bb.filter((c) => c.readiness === "unbesetzt").length === 9);

console.log("== Reifegrad (Kandidat != einsatzbereit) ==");
const sum = k.candidateSummary();
check("candidateSummary: aktiviert === 0", sum.aktiviert === 0);
check("candidateSummary: verifiziert === 0", sum.verifiziert === 0);
check("candidateSummary: einsatzbereit === 0", sum.einsatzbereit === 0);
check("candidateSummary: status 'prepared'", sum.status === "prepared");
check("JEDER besetzte Kandidat ist Reifegrad 'kandidat' (nichts verifiziert/bereit/aktiv)", besetzt.every((c) => c.readiness === "kandidat"));
check("Reifegrad-Skala geordnet: unbesetzt < kandidat < verifiziert < bereit < aktiv", k.READINESS_RANG.unbesetzt < k.READINESS_RANG.kandidat && k.READINESS_RANG.kandidat < k.READINESS_RANG.verifiziert && k.READINESS_RANG.verifiziert < k.READINESS_RANG.bereit && k.READINESS_RANG.bereit < k.READINESS_RANG.aktiv);
check("readinessByGeography: Berlin 13 Kandidat / 2 unbesetzt / 0 einsatzbereit", k.readinessByGeography()["geo-land-berlin"].kandidat === 13 && k.readinessByGeography()["geo-land-berlin"].unbesetzt === 2 && k.readinessByGeography()["geo-land-berlin"].einsatzbereit === 0);
check("readinessByGeography: Brandenburg 6 Kandidatenklassen / 9 unbesetzt / 0 einsatzbereit", (() => { const r = k.readinessByGeography()["geo-land-brandenburg"]; return r.kandidat === 6 && r.besetzt === 6 && r.unbesetzt === 9 && r.einsatzbereit === 0; })());
check("KEIN Kandidat trägt Aktiv-/Enabled-Flag", alle.every((c) => !("active" in c) && !("enabled" in c) && !("activation_mode" in c)));

console.log("== Korrektur 1: KEIN Partei-/Personen-Ersatz in Brandenburg ==");
check("BB fraktion_pilot ist UNBESETZT (kein Publisher)", bbByKlasse.fraktion_pilot.readiness === "unbesetzt" && bbByKlasse.fraktion_pilot.publisher === null && bbByKlasse.fraktion_pilot.url === null);
check("BB person_pilot ist UNBESETZT (kein Publisher)", bbByKlasse.person_pilot.readiness === "unbesetzt" && bbByKlasse.person_pilot.publisher === null);
check("BB fraktion_pilot/person_pilot recommendation = 'offen'", bbByKlasse.fraktion_pilot.recommendation === "offen" && bbByKlasse.person_pilot.recommendation === "offen");
check("KEIN besetzter BB-Pilot (_pilot) nennt SPD als Ersatz", !bb.some((c) => c.readiness !== "unbesetzt" && c.klasse.endsWith("_pilot") && /\bspd\b/i.test(c.publisher || "")));
check("KEINE Ersatzperson (Lüttmann/Björn) in einem besetzten BB-Eintrag", bb.every((c) => c.readiness === "unbesetzt" || !/lüttmann|luettmann|björn|bjoern/i.test(c.publisher || "")));
check("BB partei_pilot = Die Linke Brandenburg (Partei darf beobachtet werden)", bbByKlasse.partei_pilot.readiness === "kandidat" && /die linke/i.test(bbByKlasse.partei_pilot.publisher));
check("BB landesfraktionen ist offen und nennt die 4 realen Fraktionen SPD/AfD/CDU/BSW", ["SPD","AfD","CDU","BSW"].every((f) => bbByKlasse.landesfraktionen.note.includes(f)) && bbByKlasse.landesfraktionen.readiness === "unbesetzt");
// Berlin behaelt die saubere Die-Linke-Pilotlinie (Linke sitzt im Abgeordnetenhaus)
check("Berlin partei_pilot = Die Linke Berlin", /die linke/i.test(beByKlasse.partei_pilot.publisher));
check("Berlin fraktion_pilot = Linksfraktion (besetzt)", /linksfraktion/i.test(beByKlasse.fraktion_pilot.publisher) && beByKlasse.fraktion_pilot.readiness === "kandidat");
check("keine Person steht im geteilten Kandidatenkatalog", beByKlasse.person_pilot.readiness === "unbesetzt" && bbByKlasse.person_pilot.readiness === "unbesetzt");
check("kein Kandidat laeuft ueber Google News; jede offene Klasse nennt ihren Grund", alle.every((c) => c.method !== "googlenews_search" && !/news\.google\.com/.test(c.url || ""))
  && unbesetzt.every((c) => /^UNBESETZT: .{20,}/.test(c.note)));

console.log("== Ehrlichkeit (Recherche-Vorbehalt) — nur besetzte ==");
check("JEDER besetzte Kandidat: verifyBeforeActivation=true (byte-genau prüfen)", besetzt.every((c) => c.verifyBeforeActivation === true));
check("UNBESETZTE Klassen: verifyBeforeActivation=false (nichts zu verifizieren)", unbesetzt.every((c) => c.verifyBeforeActivation === false));
check("UNBESETZTE Klassen: method/cost/url/publisher/domain konsequent null", unbesetzt.every((c) => c.method === null && c.cost === null && c.url === null && c.publisher === null && c.domain === null));
check("jeder besetzte Kandidat hat konkrete URL + Methode + Herausgeber", besetzt.every((c) => /^https?:\/\//.test(c.url) && c.method && c.publisher));
const validMethods = ["rss", "api", "opendata_xml", "api_xml", "html"];
check("nur bekannte Abrufmethoden (besetzte)", besetzt.every((c) => validMethods.includes(c.method)));
check("nur bekannte Empfehlungswerte (besetzt: empfohlen/mit_einschraenkung; unbesetzt: offen)", besetzt.every((c) => ["empfohlen", "mit_einschraenkung"].includes(c.recommendation)) && unbesetzt.every((c) => c.recommendation === "offen"));

console.log("== Dedup / Überschneidung ==");
check("rbb24 ist DERSELBE Feed für Berlin und Brandenburg (dedup)", beByKlasse.oer_landesberichterstattung.url === bbByKlasse.oer_landesberichterstattung.url && /rbb24/.test(beByKlasse.oer_landesberichterstattung.url));
check("schriftliche_anfragen = dieselbe Rohquelle wie drucksachen (Teilmenge, nicht doppelt)", beByKlasse.schriftliche_anfragen.url === beByKlasse.drucksachen.url && bbByKlasse.schriftliche_anfragen.url === bbByKlasse.drucksachen.url);
check("schriftliche_anfragen ist Filter derselben Rohquelle (nicht separat crawlen)", beByKlasse.schriftliche_anfragen.url === beByKlasse.drucksachen.url && bbByKlasse.schriftliche_anfragen.url === bbByKlasse.drucksachen.url && /nicht|keine zweite|Filter/i.test(beByKlasse.schriftliche_anfragen.note) && /Filter|nicht.*doppelt/i.test(bbByKlasse.schriftliche_anfragen.note));
check("Dedup-Hinweise dokumentiert (rbb, Open-Data-Korpus, Landespressedienst)", k.DEDUP_HINWEISE.length >= 3 && k.DEDUP_HINWEISE.some((h) => /rbb24/.test(h)));

console.log("== Abgelehnte Kandidaten (mit Grund) ==");
check("mind. 5 abgelehnte Kandidaten mit Grund", k.ABGELEHNTE_KANDIDATEN.length >= 5 && k.ABGELEHNTE_KANDIDATEN.every((a) => a.grund && a.kandidat && a.klasse));
check("MAZ-Direkt-RSS abgelehnt (Paywall/kein Feed)", k.ABGELEHNTE_KANDIDATEN.some((a) => /MAZ/i.test(a.kandidat) && /paywall|kein.*feed|rss/i.test(a.grund)));
check("BB regionale_leitmedien bleibt ohne erlaubten Feed unbesetzt", bbByKlasse.regionale_leitmedien.readiness === "unbesetzt");
check("SPD-Fraktion als BB-Pilot-Ersatz ABGELEHNT (kein Partei-Ersatz)", k.ABGELEHNTE_KANDIDATEN.some((a) => /spd-fraktion/i.test(a.kandidat) && a.klasse === "fraktion_pilot"));
check("SPD-Person (Lüttmann) als BB-Pilot-Ersatz ABGELEHNT (kein Personen-Ersatz)", k.ABGELEHNTE_KANDIDATEN.some((a) => a.klasse === "person_pilot" && /spd|lüttmann|luettmann/i.test(a.kandidat)));
check("linksfraktion-brandenburg als aktive Fraktion abgelehnt (Linke nicht im Landtag 8. WP)", k.ABGELEHNTE_KANDIDATEN.some((a) => /linksfraktion.brandenburg/i.test(a.kandidat) && /8\. WP|nicht.*Landtag/i.test(a.grund)));
check("GVBl/BRAVORS als eigener Feed abgelehnt (kein RSS)", k.ABGELEHNTE_KANDIDATEN.some((a) => /gvbl|bravors|gesetze\.berlin/i.test(a.kandidat)));

console.log("== Empfehlungslage (technisch geprüft, nur besetzte) ==");
check("Berlin: 8 empfohlen + 5 mit_einschraenkung (technische Prüfung)", sum.berlin.empfohlen === 8 && sum.berlin.mitEinschraenkung === 5);
check("Brandenburg: 4 empfohlen + 2 mit_einschraenkung", sum.brandenburg.empfohlen === 4 && sum.brandenburg.mitEinschraenkung === 2);
check("Brandenburg Kandidatenabdeckung 6/15 (9 Klassen unbesetzt)", sum.brandenburg.klassenAbgedeckt === 6 && sum.brandenburg.unbesetzt === 9);
check("Brandenburg klassenFehlend = genau die 9 unbesetzten Klassen", sum.brandenburg.klassenFehlend.length === 9 && bb.filter((c) => c.readiness === "unbesetzt").every((c) => sum.brandenburg.klassenFehlend.includes(c.klasse)) && sum.brandenburg.klassenFehlend.includes("fraktion_pilot") && sum.brandenburg.klassenFehlend.includes("person_pilot"));
check("Berlin klassenFehlend = Landesfraktionen und Person", sum.berlin.klassenFehlend.join() === "landesfraktionen,person_pilot");
check("Reifegrad-Rollup: keine 'unknown' (alle readiness-Werte gültig)", sum.berlin.readiness.unknown === 0 && sum.brandenburg.readiness.unknown === 0);
check("landReadiness.hoechsteStufe = 'kandidat' (besetzte vorhanden)", k.landReadiness(bb).hoechsteStufe === "kandidat" && k.landReadiness(be).hoechsteStufe === "kandidat");
check("landReadiness leere Liste -> hoechsteStufe 'unbesetzt' (nicht 'kandidat')", k.landReadiness([]).hoechsteStufe === "unbesetzt");
check("Berlin: amtliche PARDOK-API (5 Klassen) statt XML + kein HTML-Scrape-Weg (R2)", sum.berlin.methoden.api === 5 && !sum.berlin.methoden.opendata_xml && !sum.berlin.methoden.html && !sum.brandenburg.methoden.html);

console.log("== Technische Prüfung (Sprint-9-Vertiefung) ==");
check("jeder besetzte Kandidat trägt evidenceRole + produktnutzen + stabileAdresse", besetzt.every((c) => ["official_primary","direct_interest","journalistic","data_source","aggregator"].includes(c.evidenceRole) && ["hoch","mittel","niedrig"].includes(c.produktnutzen) && typeof c.stabileAdresse === "boolean"));
check("URL-KORREKTUR Brandenburg: exportWP8.xml (8. WP), NICHT exportWP1.xml", ["plenum","drucksachen","schriftliche_anfragen","gesetzgebung"].every((kl) => /exportWP8\.xml$/.test(bbByKlasse[kl].url)) && !bb.some((c) => /exportWP1\.xml/.test(c.url || "")));
check("URL-PRÄZISIERUNG Berlin: PARDOK-API mit belegten Endpunkten", ["plenum","ausschuesse","drucksachen","schriftliche_anfragen","gesetzgebung"].every((kl) => /^https:\/\/pardok\.parlament-berlin\.de\/api\/v1\/(plenarprotokoll|ausschussprotokolle|drucksache|vorgang)$/.test(beByKlasse[kl].url)));
// R3: die geratenen Direktfeeds (RBm-Feed, bbo_rss) waren real defekt (404/HTML).
// Kein bbo_rss/rbmskzl mehr in den Wegen.
check("R3: keine geratenen Direktfeeds mehr (kein bbo_rss/rbmskzl)", !alle.some((c) => /bbo_rss|rbmskzl/.test(c.url || "")));
check("Paket B Berlin Staatskanzlei: amtlicher LPD-Feed (method rss, KEIN Dispatch-Name, KEIN Google)", /^https:\/\/www\.berlin\.de\/presse\/pressemitteilungen\/index\/feed\?page=1$/.test(beByKlasse.staatskanzlei.url) && beByKlasse.staatskanzlei.method === "rss");
check("Paket B: landesregierung/staatskanzlei/ministerien teilen EINE Feedadresse; Dispatch berlin_lpd_feed erkennt sie", (() => {
  const sm = require("../lib/helmut/quellenarchitektur/source-mode");
  const urls = ["landesregierung", "staatskanzlei", "ministerien"].map((k) => beByKlasse[k].url);
  const pfad = { id: "rp-be-landesregierung", method: "rss", url: urls[0] };
  const q = sm.toCrawlerSource(pfad);
  return new Set(urls).size === 1 && sm.istBerlinerLpdFeedPath(pfad) && q.crawlMethod === "berlin_lpd_feed" && q.type === "government"
    && !sm.istBerlinerLpdFeedPath({ ...pfad, url: "https://www.berlin.de/presse/pressemitteilungen/index/feed?page=1&institutions[]=x" })
    && !sm.istBerlinerLpdFeedPath({ ...pfad, id: "rp-be-plenum" }) && !sm.istBerlinerLpdFeedPath({ ...pfad, method: "googlenews_search" });
})());
check("Brandenburg Landesregierung/Staatskanzlei/Ministerien: offen statt Google-Ersatz (bbo_rss war real defekt)", ["landesregierung", "staatskanzlei", "ministerien"].every((kl) => bbByKlasse[kl].readiness === "unbesetzt"));
check("abgelehnt: berlin.de/sen/ + fraktionen-Landing + OParl + exportWP1 dokumentiert", ["/sen/","das-parlament/fraktionen","OParl","exportWP1"].every((n) => k.ABGELEHNTE_KANDIDATEN.some((a) => (a.kandidat + a.grund).includes(n))));
check("Berlin partei_pilot Domain dielinke.berlin OHNE www", beByKlasse.partei_pilot.domain === "dielinke.berlin");

console.log("== Vorbereitete Struktur (landesmodule-quellen) ==");
const q = require("../lib/helmut/quellenarchitektur/seeds/landesmodule-quellen");
const seed = q.buildLandesmodulSeed();
check("Struktur status 'prepared', 0 aktive Abrufwege", seed.summary.status === "prepared" && seed.summary.aktiveAbrufwege === 0);
check("ALLE Abrufwege status='needs_review' + activation_mode='manual' (technisch inaktiv)", seed.retrievalPaths.every((p) => p.status === "needs_review" && p.activation_mode === "manual"));
check("Dedup: 12 Abrufwege für 19 besetzte Klassen (LPD-Feed deckt drei Regierungsklassen mit EINEM Weg)", seed.retrievalPaths.length === 12 && besetzt.length === 19);
check("rbb24 GLOBAL dedup: ein Abrufweg, zwei Paketreferenzen (BE+BB)", seed.summary.rbb24GlobalDedup && seed.packagePaths.filter((pp) => pp.retrieval_path_id === "rp-rbb24-politik").length === 2);
check("Berlin PARDOK-API deckt alle 5 Parlamentsklassen ab (4 Wege)", (() => {
  const api = seed.retrievalPaths.filter((x) => x.id.startsWith("rp-be-") && x.method === "api");
  const covers = new Set(api.flatMap((x) => x.covers));
  return api.length === 4 && ["plenum","drucksachen","schriftliche_anfragen","gesetzgebung","ausschuesse"].every((kl) => covers.has(kl));
})());
check("Paketzuordnungen nur zu den 4 vorbereiteten Landespaketen (Basis + Partei)", seed.packagePaths.every((pp) => ["pkg-berlin-basis","pkg-brandenburg-basis","pkg-die-linke-berlin","pkg-die-linke-brandenburg"].includes(pp.package_id)));
console.log("== P0-2: Neutralitaet der Landes-Basispakete (Architektur-Audit 29) ==");
check("Partei-/Fraktions-/Person-Pilot-Wege gehen NICHT ins Basispaket, sondern ins Partei-Paket", (() => {
  const pilotPathIds = new Set(seed.retrievalPaths.filter((p) => /_pilot$/.test(p.legacy_source_id) || p.legacy_source_id.endsWith("-partei_pilot") || ["be-partei_pilot","be-fraktion_pilot","be-person_pilot","bb-partei_pilot"].includes(p.legacy_source_id)).map((p) => p.id));
  const basisPP = seed.packagePaths.filter((pp) => ["pkg-berlin-basis","pkg-brandenburg-basis"].includes(pp.package_id));
  const parteiPP = seed.packagePaths.filter((pp) => ["pkg-die-linke-berlin","pkg-die-linke-brandenburg"].includes(pp.package_id));
  return !basisPP.some((pp) => pilotPathIds.has(pp.retrieval_path_id)) && parteiPP.length === 3 && parteiPP.every((pp) => pilotPathIds.has(pp.retrieval_path_id));
})());
check("berlin-basis/brandenburg-basis erhalten weiterhin alle NICHT-Pilot-Wege (Institutionen/Medien)", (() => {
  const basisCount = seed.packagePaths.filter((pp) => ["pkg-berlin-basis","pkg-brandenburg-basis"].includes(pp.package_id)).length;
  return basisCount === 10; // 13 Zuordnungen gesamt - 3 Pilotklassen-Zuordnungen
})());
check("politische Ebene 'land' + Geografie je Abrufweg gesetzt", seed.pathExpectedLevels.every((l) => l.level === "land") && seed.pathExpectedGeographies.every((g) => ["geo-land-berlin","geo-land-brandenburg"].includes(g.geography_id)));
check("neue Entitäten Landespartei/Fraktion (nicht Bundes-Duplikate), keine Person", seed.entities.some((e) => e.id === "party-linke-berlin") && seed.entities.some((e) => e.id === "group-agh-linke") && !seed.entities.some((e) => e.entity_type === "person") && seed.entities.some((e) => e.id === "party-linke-brandenburg"));

console.log("== Defekte Bundeswege — Reparaturen ==");
const rep = require("../lib/helmut/quellenarchitektur/seeds/bundeswege-reparaturen");
const rs = rep.reparaturSummary();
check("3 reparierte Bundeswege dokumentiert, keiner ueber Google News", rep.BUNDESWEG_REPARATUREN.length === 3 && rep.BUNDESWEG_REPARATUREN.every((r) => r.reparaturMethod === "rss" && !/news\.google/.test(r.reparaturUrl)));
// Alle drei laufen als Direktfeed; die drei Google-Ersatzwege sind entfernt (Abbauplan, Schritt B).
check("9B R3: alle 3 repariert, 0 reparatur_url_falsch, 0 bot_gesperrt, 0 dauerhaft_defekt", rs.repariert === 3 && rs.reparaturUrlFalsch === 0 && rs.botGesperrt === 0 && rs.dauerhaftDefekt === 0);
check("9B R3: ALLE 3 kritischen Wege gelöst (3/3 repariert, alleKritischGeloest=true)", rs.kritischGesamt === 3 && rs.kritischRepariert === 3 && rs.kritischOffen === 0 && rs.alleKritischGeloest === true);
check("alle 3 real getestet: verifiziert=true == bewertung 'repariert'", rep.BUNDESWEG_REPARATUREN.filter((r) => r.verifiziert).length === 3 && rep.BUNDESWEG_REPARATUREN.every((r) => (r.verifiziert === true) === (r.bewertung === "repariert")));
check("bundestag repariert (Direktfeed, real geeignet HTTP 200)", rep.BUNDESWEG_REPARATUREN.some((r) => r.legacy_source_id === "bundestag" && r.bewertung === "repariert" && r.reparaturMethod === "rss" && r.liveHttp === 200));
check("bundesregierung: neu belegter amtlicher Direktfeed", rep.BUNDESWEG_REPARATUREN.some((r) => r.legacy_source_id === "bundesregierung" && r.bewertung === "repariert" && r.reparaturMethod === "rss" && r.reparaturUrl === "https://www.bundesregierung.de/service/rss/breg-de/1151242/feed.xml"));
check("linksfraktion: dielinkebt.de repariert (NICHT veraltete linksfraktion.de)", rep.BUNDESWEG_REPARATUREN.some((r) => r.legacy_source_id === "linksfraktion" && /dielinkebt\.de/.test(r.reparaturUrl) && /linksfraktion\.de/.test(r.diagnose) && r.bewertung === "repariert"));
check("jede Reparatur: verifyBeforeActivation=true, angewendet=0", rep.BUNDESWEG_REPARATUREN.every((r) => r.verifyBeforeActivation === true) && rs.angewendet === 0);

console.log(`\n== Ergebnis: ${pass} PASS, ${fail} FAIL ==`);
process.exit(fail > 0 ? 1 : 0);
