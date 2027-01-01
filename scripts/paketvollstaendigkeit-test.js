"use strict";

// Helmut — Phase-1-Punkt 13: FACHLICHE Vollstaendigkeit jedes Quellenpakets, ausfuehrbar.
//
// Diese Suite schuetzt die fachlichen Zusicherungen des Punkts 13. Sie prueft NICHT, ob eine
// Paketzeile existiert (das tun Punkt 3/4 und source-architecture-test.js), sondern ob jedes
// Paket fachlich traegt: Pflichtklassen besetzt, Pflicht-Herausgeberklassen vertreten,
// Vollzaehligkeitszusagen ("alle Ausschuesse"/"alle Fraktionen"/"alle genannten Regionen")
// eingehalten, Mehrfachzuordnungen begruendet, vorbereitete Pakete inaktiv, und keine
// Moeglichkeit, ein fachlich unvollstaendiges Paket unbemerkt als vollstaendig auszuweisen.
//
// Reiner Offline-Test: kein Netz, keine KI, kein DB-Zugriff, kein Datei-Schreiben.
// Es kommen KEINE Production-Daten und keine reale Mandantenidentitaet vor.

const fs = require("fs");
const path = require("path");
const {
  BUND_CLASSES, PACKAGE_REQUIREMENTS, ZULAESSIGE_UEBERSCHNEIDUNGEN, MIN_NICHT_AGGREGATOR_WEGE,
  catalogPathClasses, buildCompletenessModel, assessPackageCompleteness,
  pruefeAusschussSollmenge, pruefeFraktionsSollmenge
} = require("../lib/helmut/quellenarchitektur/paket-vollstaendigkeit");
const {
  PACKAGE_DEFINITIONS, REGION_TERMS_BY_PACKAGE, LANDESMODUL_PFLICHTKLASSEN,
  packageKeysForSource, regionalPackageKeyForSource
} = require("../lib/helmut/quellenarchitektur/seeds/packages");
const { buildFullModel } = require("../lib/helmut/quellenarchitektur");
const { buildLandesmodulSeed } = require("../lib/helmut/quellenarchitektur/seeds/landesmodule-quellen");
const { resolveProfilePackages, computeGlobalActivation } = require("../lib/helmut/quellenarchitektur/profile-packages");
const model = require("../lib/helmut/quellenarchitektur/model");
const { v1Sources } = require("../lib/helmut/sources");
const bundGen = require("./generate-source-architecture-seed");
const landGen = require("./generate-landesmodul-seed");

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass += 1; console.log(`PASS  ${name}`); }
  else { fail += 1; console.log(`FAIL  ${name}`); }
}

const CM = buildCompletenessModel();
const A = assessPackageCompleteness(CM);
const byKey = new Map(A.pakete.map((p) => [p.key, p]));

// Erwarteter Paketbestand des Repositorys. Bewusst als feste Liste: faellt ein Paket weg oder
// kommt eines dazu, ohne dass Punkt 13 dafuer eine fachliche Anforderung erhaelt, wird das hier
// rot — kein stilles Wachsen des Paketbestands.
const ERWARTETE_PAKETE = [
  "bund-basis", "arbeit-und-soziales", "die-linke-bund", "regional-niedersachsen",
  "regional-berlin", "regional-brandenburg",
  "berlin-basis", "brandenburg-basis", "die-linke-berlin", "die-linke-brandenburg",
  "partei-cdu-berlin", "partei-spd-berlin", "partei-gruene-berlin", "partei-cdu-brandenburg", "partei-spd-brandenburg"
].sort();

// Pakete, die BLEIBEN duerfen, ohne "vollstaendig" zu sein — mit belegtem Grund. Jede andere
// Abweichung von "vollstaendig" ist ein Fehler.
// Pakete, die "vollstaendig mit belegten Ausnahmen" sein duerfen — mit den Klassen, deren
// Ausnahme belegt ist. Jedes andere Ergebnis als 'vollstaendig' oder
// 'vollstaendig_mit_belegten_ausnahmen' ist ein Fehler (Punkt-13-Abnahme).
const ZUGELASSEN_MIT_AUSNAHMEN = {
  "die-linke-brandenburg": ["fraktion_pilot", "person_pilot"]
};
const ABGESCHLOSSEN = new Set(["vollstaendig", "vollstaendig_mit_belegten_ausnahmen"]);

// Die elf Niedersachsen-Wege waren Google-News-Suchen und sind seit 01.01.2027 entfernt
// (Abbauplan, Schritt B). Sieben Probewege mit benannten Herausgebern halten die Regeln des
// Regionalpakets pruefbar, ohne dass eine Quelle im Katalog steht.
const PROBE_NDS = [
  ["probe-nds-landtag", "landesparlament", "official_primary", "Landtag Niedersachsen"],
  ["probe-nds-regierung", "landesregierung", "official_primary", "Landesregierung Niedersachsen"],
  ["probe-nds-leitmedium", "regionale_leitmedien", "journalistic", "Leitmedium Niedersachsen"],
  ["probe-nds-sender", "oer_landesberichterstattung", "journalistic", "Sender Niedersachsen"],
  ["probe-nds-braunschweig", "wahlkreismedien", "journalistic", "Zeitung Braunschweig"],
  ["probe-nds-salzgitter", "wahlkreismedien", "journalistic", "Zeitung Salzgitter"],
  ["probe-nds-wolfenbuettel", "wahlkreismedien", "journalistic", "Zeitung Wolfenbüttel"]
];
const mitNds = (ohne = [], rolle = null) => {
  const wege = PROBE_NDS.filter(([id]) => !ohne.includes(id));
  return assessPackageCompleteness({ ...CM,
    publishers: [...CM.publishers, ...wege.map(([id, , r]) => ({ id: "publisher-" + id, evidence_role: rolle || r }))],
    paths: [...CM.paths, ...wege.map(([id, klasse, r, name]) => ({ id, name, publisher_id: "publisher-" + id,
      evidence_role: rolle || r, klassen: [klasse, "regionalquellen"], status: "paused", activation_mode: "manual" }))],
    packagePaths: [...CM.packagePaths, ...wege.map(([id]) => ({ package_id: "pkg-regional-niedersachsen", retrieval_path_id: id }))]
  }).pakete.find((p) => p.key === "regional-niedersachsen");
};
// Offene Pflichtklassen nach dem Google-Abbau. Feste Liste: jede weitere Luecke wird hier rot.
const OFFEN_NACH_GOOGLE = {
  "bund-basis": ["allgemeine_bundespolitik", "bundestagsausschuesse", "bundestagsfraktionen"],
  "arbeit-und-soziales": ["mediensignale", "prozessquellen", "themenbuendel", "themenradar", "verbaende_gewerkschaften"],
  "die-linke-bund": ["bundestagsfraktionen"],
  "regional-niedersachsen": ["landesparlament", "landesregierung", "oer_landesberichterstattung", "regionale_leitmedien", "regionalquellen", "wahlkreismedien"],
  "berlin-basis": ["landesfraktionen"],
  "brandenburg-basis": ["landesfraktionen", "landesregierung", "ministerien", "regionale_leitmedien", "staatskanzlei"],
  "die-linke-berlin": ["person_pilot"]
};
const offenWieErwartet = (key, soll) => {
  const p = byKey.get(key);
  return p.pflichtklassen.length === soll && JSON.stringify(p.fehlend.slice().sort()) === JSON.stringify(OFFEN_NACH_GOOGLE[key])
    && !ABGESCHLOSSEN.has(p.ergebnis);
};

// ============ 1 · Kein erwartetes Paket fehlt, keines kommt still dazu ============
console.log("== 1 · Paketbestand ==");
check("Alle bisherigen Pakete plus Regionalpakete Berlin und Brandenburg vorhanden", A.pakete.length === 61
  && ERWARTETE_PAKETE.every((key) => byKey.has(key)) && byKey.has("partei-freie-waehler-bund"));
check("jedes Paket hat eine fachliche Anforderung (Zweck + Zustaendigkeit + Beleg)",
  A.pakete.every((p) => PACKAGE_REQUIREMENTS[p.key] && p.zweck && p.zustaendigkeit && p.belegt));
check("keine Anforderung ohne Paket (kein toter Anforderungseintrag)",
  Object.keys(PACKAGE_REQUIREMENTS).every((k) => byKey.has(k)));
check("Paketschluessel sind eindeutig", new Set(PACKAGE_DEFINITIONS.map((p) => p.key)).size === PACKAGE_DEFINITIONS.length);
check("Paket-Ids sind eindeutig", new Set(PACKAGE_DEFINITIONS.map((p) => p.id)).size === PACKAGE_DEFINITIONS.length);
check("kein personenbezogenes Paket im Code-Seed (Mandantenneutralitaet)",
  PACKAGE_DEFINITIONS.every((p) => !/^profil-/.test(p.key)));
check("kein Paketzweck nennt eine konkrete Person oder Mandats-Id",
  PACKAGE_DEFINITIONS.every((p) => !/profil-[a-z0-9]/i.test(String(p.purpose || "")) && !/-news\b/.test(String(p.purpose || ""))));

// ============ 2 · Kein Paket ohne gueltige Paketzuordnungen ============
console.log("== 2 · Zuordnungen vorhanden ==");
check("Jedes aktive Paket trägt Abrufwege; einzig Regional Niedersachsen steht offen ohne Weg",
  A.pakete.filter((p) => p.status === "active" && p.wege === 0).map((p) => p.key).join() === "regional-niedersachsen");
check("Leere Pakete werden ausdrücklich blockiert ausgewiesen",
  A.pakete.filter((p) => p.wege === 0).every((p) => p.ergebnis === "blockiert" && p.maengel.includes("kein-abrufweg")));
for (const key of ["regional-berlin", "regional-brandenburg"]) {
  const paket = byKey.get(key);
  const hatVorbereitetesAmtsblatt = key === "regional-brandenburg"
    && CM.packagePaths.some(p => p.package_id === "pkg-regional-brandenburg" && p.retrieval_path_id === "rp-bb-havel-amtsblatt")
    && CM.paths.some(p => p.id === "rp-bb-havel-amtsblatt" && p.status === "paused" && p.activation_mode === "manual");
  // Die Pressemitteilungen des Amtes für Statistik sind vorbereitet und besetzen keine der sechs Pflichtklassen.
  const hatVorbereiteteStatistik = CM.packagePaths.some(p => p.package_id === `pkg-${key}` && p.retrieval_path_id === "rp-amt-statistik-bbb-presse")
    && CM.paths.some(p => p.id === "rp-amt-statistik-bbb-presse" && p.status === "paused" && p.activation_mode === "manual");
  check(`${key}: belegte Regionalbindung lässt alle sechs Versorgungsklassen bis zur Freigabe offen`,
    paket.status === "prepared" && hatVorbereiteteStatistik && paket.ergebnis === "teilweise"
    && (key === "regional-berlin" ? paket.wege === 1 : hatVorbereitetesAmtsblatt && paket.wege === 2)
    && JSON.stringify(paket.pflichtklassen) === JSON.stringify(byKey.get("regional-niedersachsen").pflichtklassen)
    && paket.fehlend.length === 6 && paket.pflichtrollen.includes("official_primary") && paket.pflichtrollen.includes("journalistic")
    && paket.einschraenkungen.length === 2);
}
check("die vier vorbereiteten Landespakete sind im vereinigten Modell NICHT leer",
  ["berlin-basis", "brandenburg-basis", "die-linke-berlin", "die-linke-brandenburg"].every((k) => byKey.get(k).wege > 0));
check("Neue Landesquellen sind im gemeinsamen Katalog vorhanden", (() => {
  const bund = buildFullModel();
  const landPkgIds = new Set(["pkg-berlin-basis", "pkg-brandenburg-basis", "pkg-die-linke-berlin", "pkg-die-linke-brandenburg"]);
  return bund.packagePaths.some((pp) => landPkgIds.has(pp.package_id));
})());

// ============ 3 · Zuordnungen zeigen auf gueltige Abrufwege ============
console.log("== 3 · Zuordnung -> Abrufweg ==");
check("keine verwaiste Paketzuordnung", A.pakete.every((p) => p.verwaisteZuordnungen.length === 0));
check("jede Zuordnung nennt ein existierendes Paket", (() => {
  const ids = new Set(PACKAGE_DEFINITIONS.map((p) => p.id));
  return CM.packagePaths.every((pp) => ids.has(pp.package_id));
})());
check("kein Abrufweg ohne Paket (Bund-Katalog, Produktionskuratierung)", buildFullModel().unmapped.length === 0);
check("jeder Abrufweg des vereinigten Modells liegt in >=1 Paket", (() => {
  const zugeordnet = new Set(CM.packagePaths.map((pp) => pp.retrieval_path_id));
  return CM.paths.every((p) => zugeordnet.has(p.id));
})());

// ============ 4 · Abrufwege zeigen auf gueltige Herausgeber ============
console.log("== 4 · Abrufweg -> Herausgeber ==");
check("jeder Abrufweg hat einen existierenden Herausgeber", (() => {
  const pubIds = new Set(CM.publishers.map((p) => p.id));
  return CM.paths.every((p) => p.publisher_id && pubIds.has(p.publisher_id));
})());
check("jeder Herausgeber traegt eine gueltige Belegfunktion", (() => {
  const roles = new Set(model.EVIDENCE_ROLES);
  return CM.publishers.every((p) => roles.has(p.evidence_role));
})());

// ============ 5 · Pflichtklassen sind tatsaechlich vertreten ============
console.log("== 5 · Pflichtklassen ==");
check("Pflichtklassenlücken werden nicht vollständig genannt",
  A.pakete.filter((p) => p.fehlend.length > 0).every((p) => !ABGESCHLOSSEN.has(p.ergebnis)));
check("jeder Abrufweg traegt mindestens eine fachliche Klasse", A.pakete.every((p) => p.wegeOhneKlasse.length === 0));
check("bund-basis: von 7 Pflichtklassen sind genau drei als offen ausgewiesen", offenWieErwartet("bund-basis", 7));
check("arbeit-und-soziales: von 10 Pflichtklassen sind genau fuenf als offen ausgewiesen", offenWieErwartet("arbeit-und-soziales", 10));
check("berlin-basis: von 12 Pflichtklassen ist nur die Fraktionsklasse offen", offenWieErwartet("berlin-basis", 12));
check("brandenburg-basis: von 12 Pflichtklassen sind genau fuenf offen", offenWieErwartet("brandenburg-basis", 12));
check("die uebrigen Google-Luecken sind ebenfalls genau benannt",
  offenWieErwartet("die-linke-bund", 2) && offenWieErwartet("regional-niedersachsen", 6) && offenWieErwartet("die-linke-berlin", 3));
check("Landes-Basispakete tragen KEINE Partei-/Fraktions-/Personenklasse (P0-2 bleibt gewahrt)",
  ["berlin-basis", "brandenburg-basis"].every((k) =>
    ["partei_pilot", "fraktion_pilot", "person_pilot"].every((c) => !byKey.get(k).vorhandeneKlassen.includes(c))));
check("die Pilotklassen liegen ausschliesslich in den optionalen Landes-Parteipaketen",
  ["die-linke-berlin", "die-linke-brandenburg"].every((k) => byKey.get(k).is_base === false)
  && byKey.get("die-linke-berlin").vorhandeneKlassen.includes("partei_pilot"));

// Klassenableitung selbst: deterministisch und ohne Restmenge.
console.log("== 5b · Klassenableitung ==");
check("jede Katalogquelle erhaelt >=1 Klasse", v1Sources.every((s) => catalogPathClasses(s).length > 0));
check("Klassenableitung ist deterministisch (zwei Laeufe identisch)",
  JSON.stringify(v1Sources.map((s) => catalogPathClasses(s))) === JSON.stringify(v1Sources.map((s) => catalogPathClasses(s))));
check("Themen-Buendel gelten NICHT als Ausschussquelle (Namensverankerung greift)", (() => {
  const { altwege, altquelle } = require("./fixtures/google-altbestand");
  const buendel = altwege.filter((w) => /^bundle-/.test(w.id)).map((w) => altquelle(w.id));
  return buendel.length > 0 && buendel.every((s) => !catalogPathClasses(s).includes("bundestagsausschuesse"));
})());
check("der institutionelle Ausschuss-Weg gilt als Ausschussquelle",
  catalogPathClasses(v1Sources.find((s) => s.ausschussKey === "arbeit-soziales")).includes("bundestagsausschuesse"));
// 7 der 24 amtlichen Bezeichnungen beginnen NICHT mit "Ausschuss ": Petitionsausschuss,
// Auswärtiger Ausschuss, Innenausschuss, Finanzausschuss, Haushaltsausschuss,
// Verteidigungsausschuss, Verkehrsausschuss. Genau deshalb ist `istInstitutionellerAusschuss`
// kennungsbasiert und nicht namensbasiert. (Vorher 5: die Korrektur der amtlichen Bezeichnungen
// von Innen- und Verkehrsausschuss hat zwei weitere Kompositum-Namen hinzugefuegt.)
check("die 7 Ausschuesse ohne 'Ausschuss '-Praefix werden trotzdem erkannt (Kennung statt Name)", (() => {
  const ohnePraefix = v1Sources.filter((s) => s.ausschussKey && !/^Ausschuss /.test(s.name));
  const namen = ohnePraefix.map((s) => s.name.split(" — ")[0]).sort();
  return ohnePraefix.length === 7
    && JSON.stringify(namen) === JSON.stringify([
      "Auswärtiger Ausschuss", "Finanzausschuss", "Haushaltsausschuss", "Innenausschuss",
      "Petitionsausschuss", "Verkehrsausschuss", "Verteidigungsausschuss"
    ])
    && ohnePraefix.every((s) => catalogPathClasses(s).includes("bundestagsausschuesse"));
})());
check("keine Klasse ausserhalb des erklaerten Bundesvokabulars", (() => {
  const erlaubt = new Set(BUND_CLASSES);
  return v1Sources.every((s) => catalogPathClasses(s).every((c) => erlaubt.has(c)));
})());
check("keine Landesklasse ausserhalb der 15 Landesmodul-Pflichtklassen", (() => {
  const erlaubt = new Set(LANDESMODUL_PFLICHTKLASSEN);
  return buildLandesmodulSeed().retrievalPaths.every((p) => (p.covers || []).every((c) => erlaubt.has(c)));
})());

// ============ 6 · Pflicht-Herausgeberklassen ============
console.log("== 6 · Herausgeberklassen ==");
check("Fehlende Pflichtrollen bleiben als Lücke sichtbar", A.pakete.filter((p) => p.fehlendeRollen.length > 0).every((p) => !ABGESCHLOSSEN.has(p.ergebnis)));
check("bund-basis hat amtliche UND journalistische Beleglage", (() => {
  const r = byKey.get("bund-basis").rollen;
  return (r.official_primary || 0) > 0 && (r.journalistic || 0) > 0;
})());
check("arbeit-und-soziales hat amtliche, Daten- und journalistische Beleglage; die interessengebundene fehlt sichtbar", (() => {
  const p = byKey.get("arbeit-und-soziales"), r = p.rollen;
  return (r.official_primary || 0) > 0 && (r.data_source || 0) > 0 && (r.journalistic || 0) > 0
    && !r.direct_interest && p.fehlendeRollen.join() === "direct_interest" && p.maengel.includes("herausgeberklasse-fehlt");
})());
check("Parteipakete haben eine Primaerquelle des Eigeninteresses (nicht nur Aggregator)",
  ["die-linke-bund", "die-linke-berlin", "die-linke-brandenburg"].every((k) => (byKey.get(k).rollen.direct_interest || 0) > 0));
check("regional-niedersachsen ist ohne Weg blockiert (kein Ersatz, kein falsches Gruen)", (() => {
  const p = byKey.get("regional-niedersachsen");
  return p.wege === 0 && p.ergebnis === "blockiert" && p.unmoeglich.length === 0;
})());
check("Gegenprobe: mit benannten amtlichen und journalistischen Wegen waere das Regionalpaket vollstaendig", (() => {
  const p = mitNds();
  return p.ergebnis === "vollstaendig" && p.pflichtklassen.length === 6 && p.fehlend.length === 0
    && p.nichtAggregatorWege >= MIN_NICHT_AGGREGATOR_WEGE && p.rollen.official_primary >= 1 && p.rollen.journalistic >= 1
    && p.vollzaehligkeit.some((v) => v.regel === "alle_genannten_regionen" && v.erfuellt && v.soll === 4);
})());
check("Negativkontrolle: ein rein aggregatorbasiertes Regionalpaket wird abgelehnt", (() => {
  const p = mitNds([], "aggregator");
  return !ABGESCHLOSSEN.has(p.ergebnis)
    && p.maengel.includes("nur-aggregator-beleglage")
    && p.maengel.includes("regionspaket-ohne-amtliche-oder-journalistische-beleglage");
})());
check("Negativkontrolle: fehlender benannter Regionalherausgeber der Wahlkreisregion wird erkannt", (() => {
  const p = mitNds(["probe-nds-braunschweig", "probe-nds-salzgitter", "probe-nds-wolfenbuettel"]);
  return !ABGESCHLOSSEN.has(p.ergebnis) && JSON.stringify(p.fehlend) === '["wahlkreismedien"]';
})());
check("Negativkontrolle: ohne amtliche Ebene ist das Regionalpaket nicht abgeschlossen", (() => {
  const p = mitNds(["probe-nds-landtag", "probe-nds-regierung"]);
  return !ABGESCHLOSSEN.has(p.ergebnis)
    && p.fehlend.includes("landesparlament") && p.fehlend.includes("landesregierung")
    && p.maengel.includes("regionspaket-ohne-amtliche-oder-journalistische-beleglage");
})());
check("Ausgeschaltete Altzeilen in der Datenbank bleiben fuer ein Mandat der Region aus (Probe hat Zaehne)", (() => {
  const { mitAltbestand } = require("./fixtures/google-altbestand");
  const profil = { id: "tenant-gamma", name: "Testprofil Gamma", politische_ebene: "bundestag", aktiv: true, wahlkreis: "Salzgitter", partei: "SPD" };
  const db = mitAltbestand({ publishers: CM.publishers, retrievalPaths: CM.paths, packagePaths: CM.packagePaths });
  const offen = "rp-region-salzgitter-arbeit-soziales";
  const nds = db.packagePaths.filter((pp) => pp.package_id === "pkg-regional-niedersachsen").map((pp) => pp.retrieval_path_id);
  const aktiv = (pfade) => new Set(computeGlobalActivation({ profiles: [profil], packages: PACKAGE_DEFINITIONS,
    packagePaths: db.packagePaths, retrievalPaths: pfade }).activePathIds);
  // Wirksamkeitsnachweis: eine zur Probe geoeffnete Zeile wuerde ueber das Paket aktiv.
  const probe = aktiv(db.retrievalPaths.map((x) => x.id === offen ? { ...x, status: "needs_review", activation_mode: "auto" } : x));
  const heute = aktiv(db.retrievalPaths);
  return nds.length === 11 && nds.every((id) => !heute.has(id)) && nds.filter((id) => probe.has(id)).join() === offen;
})());

// ============ 7 · Vollzaehligkeit ============
console.log("== 7 · Vollzaehligkeit ==");
check("verletzte Vollzaehligkeitsregeln: genau Ausschuesse, Fraktionen und Region Niedersachsen", (() => {
  const offen = A.pakete.flatMap((p) => p.vollzaehligkeit.filter((v) => !v.erfuellt).map((v) => `${p.key}:${v.regel}`)).sort();
  return JSON.stringify(offen) === JSON.stringify(["bund-basis:alle_bundestagsfraktionen",
    "bund-basis:alle_institutionellen_ausschuesse", "regional-niedersachsen:alle_genannten_regionen"]);
})());
// Sollmenge EXTERN verankert (24 staendige Ausschuesse des 21. Bundestages, Drucksache 21/150),
// nicht aus dem Katalog abgeleitet. Ausfuehrlich: scripts/bundestag-ausschuesse-test.js.
check("bund-basis misst weiter gegen alle 24 staendigen Ausschuesse der 21. Wahlperiode", (() => {
  const r = byKey.get("bund-basis").vollzaehligkeit.find((v) => v.regel === "alle_institutionellen_ausschuesse");
  return r && !r.erfuellt && r.soll === 24 && r.ist === 0 && r.fehlend.length === 24 && r.wahlperiode === 21;
})());
check("die Ausschuss-Sollmenge ist NICHT katalogrelativ (Vergleich gegen den Einsetzungsbeschluss)",
  pruefeAusschussSollmenge().vollstaendig === true && pruefeAusschussSollmenge().soll === 24);
check("bund-basis misst weiter gegen alle 5 Fraktionen der 21. Wahlperiode (extern verankert)", (() => {
  const r = byKey.get("bund-basis").vollzaehligkeit.find((v) => v.regel === "alle_bundestagsfraktionen");
  return r && !r.erfuellt && r.soll === 5 && r.ist === 0 && r.fehlend.length === 5 && r.wahlperiode === 21;
})());
check("die Fraktions-Sollmenge ist NICHT katalogrelativ (Vergleich gegen die Sitzverteilung)",
  pruefeFraktionsSollmenge().vollstaendig === false && pruefeFraktionsSollmenge().ist === 0 && pruefeFraktionsSollmenge().soll === 5);
check("regional-niedersachsen nennt jede der 4 Regionen als fehlend", (() => {
  const r = byKey.get("regional-niedersachsen").vollzaehligkeit.find((v) => v.regel === "alle_genannten_regionen");
  return r && !r.erfuellt && r.soll === 4 && r.fehlend.length === 4;
})());
// Negativkontrolle: wird der Ausschuss-Weg aus bund-basis entfernt, MUSS die Regel rot werden.
check("Negativkontrolle Vollzaehligkeit: fehlt EIN Ausschuss, schlaegt die Regel an", (() => {
  const messe = (ohne) => assessPackageCompleteness({ ...CM, packagePaths: [...CM.packagePaths,
    ...v1Sources.filter((s) => s.ausschussKey && s.ausschussKey !== ohne).map((s) => ({ package_id: "pkg-bund-basis", retrieval_path_id: `rp-${s.id}` }))]
  }).pakete.find((x) => x.key === "bund-basis");
  const regel = (p) => p.vollzaehligkeit.find((v) => v.regel === "alle_institutionellen_ausschuesse");
  const p = messe("gesundheit");
  return regel(messe(null)).erfuellt && p.ergebnis !== "vollstaendig" && p.maengel.includes("vollzaehligkeit-verletzt")
    && JSON.stringify(regel(p).fehlend) === '["gesundheit"]';
})());

// ============ 8 · Ueberschneidungen ============
console.log("== 8 · Ueberschneidungen ==");
check("keine unbegruendete Mehrfachzuordnung", A.pakete.every((p) => p.unbegruendeteUeberschneidungen.length === 0));
check("jede Mehrfachzuordnung traegt eine nachvollziehbare Begruendung",
  A.pakete.every((p) => p.ueberschneidungen.every((u) => u.begruendet && typeof u.grund === "string" && u.grund.length > 40)));
check("genau die deklarierten Mehrfachzuordnungen bestehen", (() => {
  const zaehler = new Map();
  for (const pp of CM.packagePaths) zaehler.set(pp.retrieval_path_id, (zaehler.get(pp.retrieval_path_id) || 0) + 1);
  const mehrfach = [...zaehler.entries()].filter(([, n]) => n > 1).map(([id]) => id).sort();
  return JSON.stringify(mehrfach) === JSON.stringify(Object.keys(ZULAESSIGE_UEBERSCHNEIDUNGEN).sort());
})());
check("kein Abrufweg liegt in beiden Landes-BASISpaketen ausser dem Zwei-Laender-Sender", (() => {
  const be = new Set(CM.packagePaths.filter((pp) => pp.package_id === "pkg-berlin-basis").map((pp) => pp.retrieval_path_id));
  const bb = CM.packagePaths.filter((pp) => pp.package_id === "pkg-brandenburg-basis").map((pp) => pp.retrieval_path_id);
  const beide = bb.filter((id) => be.has(id));
  return JSON.stringify(beide) === JSON.stringify(["rp-rbb24-politik"]);
})());
check("Bund-Fachthemenpaket und Bund-Basispaket teilen keinen Abrufweg", (() => {
  const basis = new Set(CM.packagePaths.filter((pp) => pp.package_id === "pkg-bund-basis").map((pp) => pp.retrieval_path_id));
  const fach = CM.packagePaths.filter((pp) => pp.package_id === "pkg-arbeit-und-soziales").map((pp) => pp.retrieval_path_id);
  return basis.size > 0 && fach.length > 0 && !fach.some((id) => basis.has(id));
})());
check("Negativkontrolle Ueberschneidung: eine undeklarierte Doppelzuordnung wird erkannt", (() => {
  const mutiert = { ...CM, packagePaths: [...CM.packagePaths, { package_id: "pkg-bund-basis", retrieval_path_id: "rp-bmas" }] };
  const p = assessPackageCompleteness(mutiert).pakete.find((x) => x.key === "bund-basis");
  return p.maengel.includes("unbegruendete-ueberschneidung") && p.ergebnis !== "vollstaendig";
})());

// ============ 9 · Regionszuordnung trennt Regionen ============
console.log("== 9 · Regionszuordnung ==");
check("eine Niedersachsen-Regionalquelle landet im Niedersachsen-Paket",
  packageKeysForSource({ id: "region-salzgitter-arbeit-soziales", name: "Salzgitter Arbeit und Soziales", type: "local", regional: true }).includes("regional-niedersachsen"));
check("Umlautschreibung trifft denselben Ort",
  regionalPackageKeyForSource({ id: "region-wolfenbuttel-x", name: "Wolfenbüttel Arbeit und Soziales" }) === "regional-niedersachsen");
check("eine FREMDE Regionalquelle landet NICHT im Niedersachsen-Paket",
  packageKeysForSource({ id: "region-bayern-arbeit-soziales", name: "Bayern Arbeit und Soziales", type: "media", regional: true }).length === 0);
check("Regionsbegriffe stehen nur EINMAL im Repository (Paketdefinition)",
  Array.isArray(REGION_TERMS_BY_PACKAGE["regional-niedersachsen"]) && REGION_TERMS_BY_PACKAGE["regional-niedersachsen"].length === 12);
check("Profil-Resolver und Paketinhalt nutzen dieselbe Regionsliste", (() => {
  const nds = resolveProfilePackages({ politische_ebene: "bundestag", wahlkreis: "Salzgitter" });
  const bayern = resolveProfilePackages({ politische_ebene: "bundestag", wahlkreis: "Nürnberg" });
  return nds.all.includes("regional-niedersachsen") && !bayern.all.includes("regional-niedersachsen");
})());

// ============ 10 · Vorbereitete Pakete und Wege bleiben inaktiv ============
console.log("== 10 · Vorbereitet bleibt inaktiv ==");
const VORBEREITET = [
  "berlin-basis", "brandenburg-basis", "die-linke-berlin", "die-linke-brandenburg",
  "partei-cdu-berlin", "partei-spd-berlin", "partei-gruene-berlin",
  "partei-cdu-brandenburg", "partei-spd-brandenburg"
];
check("vorbereitete Landesbasis- und Landesparteipakete stehen auf 'prepared'",
  VORBEREITET.every((k) => byKey.get(k)?.status === "prepared"));
check("kein Landespaket ist 'active'", VORBEREITET.every((k) => byKey.get(k).status !== "active"));
check("Alle bisherigen Landesmodul-Wege bleiben needs_review + manual", (() => {
  const L = buildLandesmodulSeed();
  return L.retrievalPaths.length === 12
    && L.retrievalPaths.every((p) => p.status === "needs_review" && p.activation_mode === "manual");
})());
check("kein Landesmodul-Weg ist auto/always_on", (() => buildLandesmodulSeed().summary.aktiveAbrufwege === 0)());
check("kein Landesmodul-Weg ist in einem aktiven Paket", (() => {
  const aktivIds = new Set(PACKAGE_DEFINITIONS.filter((p) => p.status === "active").map((p) => p.id));
  const landIds = new Set(buildLandesmodulSeed().retrievalPaths.map((p) => p.id));
  return !CM.packagePaths.some((pp) => aktivIds.has(pp.package_id) && landIds.has(pp.retrieval_path_id));
})());
// Wirksamkeitsnachweis statt Leerprobe: die Aktivierung MUSS Bundeswege liefern (sonst waere
// die Aussage "0 Landeswege" trivial erfuellt) und darf KEINEN Landesweg enthalten.
const LAND_PATH_IDS = new Set(buildLandesmodulSeed().retrievalPaths.map((p) => p.id));
const BERLIN_PROFIL = { id: "tenant-alpha", name: "Testprofil Alpha", politische_ebene: "landtag", bundesland: "Berlin", partei: "Die Linke", aktiv: true, ausschuesse: ["Inneres"] };
const aktBerlin = computeGlobalActivation({
  profiles: [BERLIN_PROFIL], packages: PACKAGE_DEFINITIONS,
  packagePaths: CM.packagePaths, retrievalPaths: CM.paths
});
check("Punkt 13 aktiviert Berlin/Brandenburg nicht: ein Berliner Landtagsprofil erhaelt 0 aktive Landeswege",
  aktBerlin.activePathIds.length > 0 && aktBerlin.activePathIds.every((id) => !LAND_PATH_IDS.has(id)));
check("berlin-basis wird angefordert, bleibt aber unversorgt (prepared verhindert Aktivierung)", (() => {
  const st = aktBerlin.packageStatus.find((p) => p.key === "berlin-basis");
  return !!st && st.activation === "requested_unsupplied";
})());
check("Negativkontrolle: waere berlin-basis 'active', wuerden die Landeswege aktiv (Probe hat Zaehne)", (() => {
  const akt = computeGlobalActivation({
    profiles: [BERLIN_PROFIL],
    packages: PACKAGE_DEFINITIONS.map((p) => p.key === "berlin-basis" ? { ...p, status: "active" } : p),
    packagePaths: CM.packagePaths, retrievalPaths: CM.paths
  });
  return akt.activePathIds.some((id) => LAND_PATH_IDS.has(id));
})());
check("die Referenz auf ein vorbereitetes Pflichtpaket bleibt ehrlich unversorgt", (() => {
  const r = resolveProfilePackages({ id: "tenant-beta", politische_ebene: "landtag", bundesland: "Brandenburg", partei: "CDU", fraktion: "CDU" });
  return r.required.includes("brandenburg-basis") && r.optional.includes("partei-cdu-brandenburg");
})());

// ============ 11 · Unvollstaendiges kann nicht als vollstaendig gelten ============
console.log("== 11 · Kein falsches Gruen ==");
check("Jeder offene Mangel verhindert ein vollständiges Ergebnis",
  A.pakete.every((p) => !p.maengel.length || !ABGESCHLOSSEN.has(p.ergebnis)));
check("nur die zugelassenen Pakete tragen belegte Ausnahmen", (() => {
  const mitAusnahmen = A.pakete.filter((p) => p.ergebnis === "vollstaendig_mit_belegten_ausnahmen").map((p) => p.key).sort();
  return JSON.stringify(mitAusnahmen) === JSON.stringify(Object.keys(ZUGELASSEN_MIT_AUSNAHMEN).sort());
})());
check("jede belegte Ausnahme betrifft genau die zugelassene Klasse",
  A.pakete.filter((p) => p.unmoeglich.length).every((p) =>
    JSON.stringify(p.unmoeglich.map((u) => u.klasse).sort()) === JSON.stringify(ZUGELASSEN_MIT_AUSNAHMEN[p.key].slice().sort())));
check("ein Paket mit Maengeln kann nie abgeschlossen sein", A.pakete.every((p) => (p.maengel.length === 0) === ABGESCHLOSSEN.has(p.ergebnis)));
check("kein Paket traegt eine unbegruendete oder ueberfluessige Ausnahme",
  A.pakete.every((p) => p.unbegruendeteAusnahmen.length === 0 && p.ueberfluessigeAusnahmen.length === 0));
check("jedes Paket mit Einschraenkungen fuehrt sie ausgeschrieben",
  A.pakete.every((p) => p.einschraenkungen.every((e) => typeof e === "string" && e.length > 30)));
check("regional-niedersachsen dokumentiert, warum es keinen Weg hat", byKey.get("regional-niedersachsen").einschraenkungen.some((e) => /ohne Abrufweg/.test(e) && /Luecke/.test(e)));
check("Negativkontrolle: ein Paket ohne fachliche Anforderung gilt als 'blockiert'", (() => {
  const mutiert = {
    ...CM,
    packages: [...CM.packages, { id: "pkg-attrappe", key: "attrappe", name: "Attrappe", purpose: "x", status: "active", is_base: false, political_level: "bund", geography_id: "geo-bund", required_classes: ["parlament_bund"] }]
  };
  const p = assessPackageCompleteness(mutiert).pakete.find((x) => x.key === "attrappe");
  return p.ergebnis === "blockiert" && p.maengel.includes("kein-abrufweg");
})());
check("Negativkontrolle: eine geleerte Pflichtklassenliste macht das Paket nicht still gruen", (() => {
  // Ein Paket ohne Pflichtklassen und ohne Anforderung ist 'blockiert', nicht 'vollstaendig'.
  const mutiert = {
    ...CM,
    packages: CM.packages.map((p) => p.key === "bund-basis" ? { ...p, key: "bund-basis-umbenannt" } : p)
  };
  const p = assessPackageCompleteness(mutiert).pakete.find((x) => x.key === "bund-basis-umbenannt");
  return p.ergebnis === "blockiert" && p.maengel.includes("keine-fachliche-anforderung-definiert");
})());

// ============ 12 · Paketdefinition == generierter Seed ============
console.log("== 12 · Definition == Seed ==");
const bundSeedSql = fs.readFileSync(path.join(__dirname, "..", "supabase/seeds/20260713_source_architecture_seed.sql"), "utf8");
check("Bund-Seed ist byte-genau der Generatorausgabe gleich (kein Drift)", bundSeedSql === bundGen.build());
check("Landesmodul-Seed ist byte-genau der Generatorausgabe gleich", (() => {
  const committed = fs.readFileSync(path.join(__dirname, "..", "supabase/seeds/20260717_landesmodul_be_bb_seed.sql"), "utf8");
  return committed === landGen.build().sql;
})());
check("erneute Generierung ist stabil (zwei Laeufe byte-identisch)", bundGen.build() === bundGen.build());
check("required_classes jedes Pakets steht im Seed", PACKAGE_DEFINITIONS.every((p) => {
  const arr = p.required_classes.length ? `array[${p.required_classes.map((c) => `'${c}'`).join(",")}]::text[]` : "'{}'";
  return bundSeedSql.includes(arr);
}));
check("kein Paket traegt mehr leere required_classes", PACKAGE_DEFINITIONS.every((p) => Array.isArray(p.required_classes) && p.required_classes.length > 0));
check("Seed enthaelt genau die Paketzeilen des Codes", PACKAGE_DEFINITIONS.every((p) => bundSeedSql.includes(`'${p.id}', '${p.key}'`)));
check("Gemeinsamer Seed enthält neue Landesquellen, historische Spezialwege bleiben separat", /rp-be-landtag-pardok-wp20/.test(bundSeedSql) && !/rp-rbb24-politik/.test(bundSeedSql));

// ============ 13 · Production-Betrieb bleibt unveraendert ============
console.log("== 13 · Production-Sicherheit ==");
check("Nach der Rechtesperre sind nur Bundesregierung und DIP always_on", (() => {
  const on = buildFullModel().retrievalPaths.filter((p) => p.activation_mode === "always_on").map((p) => p.legacy_source_id).sort();
  return JSON.stringify(on) === JSON.stringify(["bundesregierung", "dip"]);
})());
// 145 seit der Ausschuss-Korrektur: genau EIN neuer Abrufweg (der bis dahin fehlende
// 24. staendige Ausschuss). Belegt in scripts/bundestag-ausschuesse-test.js.
check("Alle Katalogquellen sowie DIP und die vorbereiteten amtlichen Serien sind abgebildet", (() => {
  const ids = buildFullModel().retrievalPaths.map(p => p.id);
  const serien = require("../lib/helmut/landesfakten-abruf").katalogQuellen();
  return ids.length === v1Sources.length + serien.length + 1
    && serien.every(quelle => ids.includes(`rp-${quelle.id}`))
    && ["rp-dip", "rp-be-landtag-termine-plenum", "rp-be-landtag-termine-ausschuesse",
      "rp-bb-landtag-beschlossene-gesetze"].every(id => ids.includes(id));
})());
check("Vorbereitete Erweiterungen erzeugen keine zusätzlichen automatischen Quellen", (() => {
  const m = buildFullModel();
  const z = m.retrievalPaths.reduce((acc, p) => { acc[p.activation_mode] = (acc[p.activation_mode] || 0) + 1; return acc; }, {});
  // Alle übrigen Wege sind vorbereitet oder wegen fehlender Rechte pausiert.
  return !z.auto && z.always_on === 2 && z.manual === m.retrievalPaths.length - 2 && !z.dev_only;
})());
check("Der Google-Abbau nimmt nur Google-Bindungen weg: jeder Katalogweg behaelt ein Paket", (() => {
  const m = buildFullModel(), gebunden = new Set(m.packagePaths.map((pp) => pp.retrieval_path_id));
  return m.packagePaths.length === 117 && m.retrievalPaths.every((p) => gebunden.has(p.id));
})());
check("kein Katalogweg laeuft ueber Google News", CM.paths.every((p) => p.method !== "googlenews_search" && !/news\.google\.com/.test(p.url || "")));
check("Nur DIP ist als bestätigter Weg healthy", (() => {
  const healthy = buildFullModel().retrievalPaths.filter((p) => p.status === "healthy").map((p) => p.legacy_source_id).sort();
  return JSON.stringify(healthy) === JSON.stringify(["dip"]);
})());
check("keine Datei dieser Suite schreibt (nur lesende fs-Aufrufe)", (() => {
  const self = fs.readFileSync(__filename, "utf8");
  return !/fs\.(writeFile|writeFileSync|appendFile|appendFileSync|mkdir|mkdirSync|rm|rmSync|unlink)/.test(self);
})());
// Strukturriegel: der LIVE-Crawlpfad darf die geaenderte Paketableitung nicht sehen. Im Modus
// 'on' baut der Scheduler seinen Plan aus den DB-Zeilen (listSourceArchitectureRows ->
// buildRelationalCrawlPlan); im Fallback filtert er v1Sources direkt ueber neutral/themeTerms/
// regional. Beide Pfade beruehren packageKeysForSource/buildFullModel NICHT — die Aenderung
// wirkt erst mit der freigabepflichtigen Seed-Einspielung. Wuerde ein spaeterer Umbau den
// Codemodell-Katalog in den Crawl ziehen, schlaegt dieser Riegel an.
check("Live-Crawlpfad nutzt weder packageKeysForSource noch buildFullModel", (() => {
  const scheduler = fs.readFileSync(path.join(__dirname, "..", "lib/helmut/scheduler.js"), "utf8");
  const sourceMode = fs.readFileSync(path.join(__dirname, "..", "lib/helmut/quellenarchitektur/source-mode.js"), "utf8");
  return !/packageKeysForSource|buildFullModel/.test(scheduler) && !/packageKeysForSource|buildFullModel/.test(sourceMode);
})());
check("der relationale Plan wird aus DB-Zeilen gebaut (nicht aus dem Codemodell)", (() => {
  const scheduler = fs.readFileSync(path.join(__dirname, "..", "lib/helmut/scheduler.js"), "utf8");
  return /listSourceArchitectureRows/.test(scheduler)
    && /buildRelationalCrawlPlan\(\{[\s\S]{0,300}?retrievalPaths:\s*rows\.retrievalPaths/.test(scheduler);
})());

// ============ 14 · Bewertung ist reproduzierbar ============
console.log("== 14 · Reproduzierbarkeit ==");
check("zwei Bewertungslaeufe liefern dasselbe Ergebnis",
  JSON.stringify(assessPackageCompleteness()) === JSON.stringify(assessPackageCompleteness()));
check("Vereinigtes Modell enthält beide Kataloge ohne doppelte IDs",
  CM.herkunft.bundWege === buildFullModel().retrievalPaths.length && CM.herkunft.landWege === buildLandesmodulSeed().retrievalPaths.length && new Set(CM.paths.map((p) => p.id)).size === CM.paths.length);
check("Vereinigte Paketbindungen sind eindeutig", new Set(CM.packagePaths.map((p) => p.package_id + "|" + p.retrieval_path_id)).size === CM.packagePaths.length);
check("Neue Lücken bleiben sichtbar und Summe enthält jedes Paket genau einmal",
  A.summary.vollstaendig + A.summary.vollstaendigMitAusnahmen + A.summary.teilweise + A.summary.blockiert === A.pakete.length && A.summary.teilweise > 0);

console.log(`\n== Ergebnis: ${pass} PASS, ${fail} FAIL ==`);
process.exit(fail > 0 ? 1 : 0);
