"use strict";

// Reale Tabellenform + zentraler Sollvertrag, rein offline ohne Speicher-I/O.
require("./fixtures/abbau-e-altbestand").landeswegeImKandidatenstand(); // Testdaten: Landeswege, die Schritt E aus dem Katalog nahm.
const assert = require("node:assert/strict");
const { buildBetriebsabdeckung: audit, summarizeBetriebsabdeckung } = require("../lib/helmut/quellenarchitektur/betriebsabdeckung");
const { PACKAGE_DEFINITIONS } = require("../lib/helmut/quellenarchitektur/seeds/packages");
const NOW = Date.parse("2026-11-06T12:00:00Z"), DAY = 86400000;
const date = (days) => new Date(NOW - days * DAY).toISOString();
const clone = (value) => JSON.parse(JSON.stringify(value));
const PROFILE = { id: "fixture-mandat", name: "Testprofil", party: "Fraktionslos", parliamentType: "Bundestag" };
const TEXT = "Die Regierung beschreibt in ihrem aktuellen Bericht verschiedene geplante Maßnahmen zur Verbesserung der kommunalen Infrastruktur und erläutert die nächsten Schritte des parlamentarischen Verfahrens.";

function fixture() {
  const expectedCatalog = {
    publishers: [
      { id: "pub-amt", canonical_domain: "amt.example", evidence_role: "official_primary" },
      { id: "pub-medium", canonical_domain: "medium.example", evidence_role: "journalistic" }
    ],
    packages: [{ id: "pkg-bund", key: "bund-basis", is_base: true, status: "active",
      required_evidence_roles: ["official_primary", "journalistic"],
      required_classes: ["parlament_bund", "regierung_bund", "leitmedien_bund"] }],
    retrievalPaths: [
      ["parlament", "pub-amt", "official_primary", "parlament_bund"],
      ["regierung", "pub-amt", "official_primary", "regierung_bund"],
      ["medium", "pub-medium", "journalistic", "leitmedien_bund"]
    ].map(([id, publisher, role, klass]) => ({
      id: `rp-${id}`, legacy_source_id: id, name: id, publisher_id: publisher,
      url: `https://${id}.example/feed`, method: "rss", parser: "rss-regex",
      activation_mode: "auto", status: "healthy", expected_frequency: "weekly",
      evidence_role: role, coverage_classes: [klass], party_package_only: false,
      rights_review_required: false, source_verification: { checkedAt: date(1) }
    })),
    packagePaths: ["parlament", "regierung", "medium"].map((id) => ({ package_id: "pkg-bund", retrieval_path_id: `rp-${id}` }))
  };
  // DB-Zeilen tragen keine neuen Code-Spalten. Metadaten dürfen nur nach
  // Identitätsprüfung aus dem Sollkatalog übernommen werden.
  const catalog = {
    publishers: clone(expectedCatalog.publishers),
    packages: expectedCatalog.packages.map(({ required_evidence_roles, ...pkg }) => ({ ...pkg, required_classes: [] })),
    retrievalPaths: expectedCatalog.retrievalPaths.map(({ evidence_role, coverage_classes, party_package_only, rights_review_required, source_verification, ...path }) => path),
    packagePaths: clone(expectedCatalog.packagePaths)
  };
  const telemetrie = catalog.retrievalPaths.flatMap((p) => [0.2, 1, 2].map((days) => ({
    source_id: p.legacy_source_id, run_id: `fixture-${days}`, created_at: date(days),
    status: "ok", found_documents: 3, new_documents: 1, duration_ms: 300
  })));
  const documents = catalog.retrievalPaths.map((p) => ({
    source_id: p.legacy_source_id, title: "Bericht zur Infrastruktur", summary: TEXT,
    published_at: date(1), canonical_url: `https://${p.legacy_source_id}.example/artikel`
  }));
  return { catalog, expectedCatalog, profiles: [PROFILE], telemetrie, documents, now: NOW, sampleLimit: 3 };
}
const path = (r, id = "rp-parlament") => r.paths.find((p) => p.id === id);
const pkg = (r, key = "bund-basis") => r.packages.find((p) => p.key === key);
let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`PASS ${name}`); }

test("DB-Format wird mit passendem Sollvertrag und echten Belegen geprüft", () => {
  const r = audit(fixture());
  assert.equal(r.datengrundlage, "relationale_quellentabellen");
  assert.equal(r.status, "versorgung_belegt");
  assert.deepEqual(pkg(r).missingClasses, []);
  assert.deepEqual(pkg(r).unprovenClasses, []);
  assert.equal(path(r).verification.status, "gueltig");
  assert(r.limits.some((s) => s.includes("höchstens 3") && s.includes("keine Vollprüfung")));
});
test("Fehlender Livekatalog wird nicht durch Code-Seeds ersetzt", () => {
  const input = fixture(); input.catalog = null;
  const r = audit(input);
  assert.equal(r.status, "unbekannt"); assert.equal(r.summary, null);
  assert.equal(r.packages, undefined);
  assert(r.limits.some((s) => s.includes("installierte Quellenkatalog")));
});
test("Nur ein bestätigter aktueller Direktabruf belegt die technische Versorgung", () => {
  const input = fixture();
  input.telemetrie = input.telemetrie.filter(r => r.source_id !== "parlament");
  input.documents = input.documents.filter(r => r.source_id !== "parlament");
  const quelle = { wegId: "rp-parlament", aktuell: true, direktabruf: true, urspruenglichFaelligAm: new Date(NOW - 3600000).toISOString(),
    direktabrufBestaetigtAm: date(0), abruf: "terminstand", belegHash: "a".repeat(64), grund: "zuordnung_nicht_belegt" };
  const auswerten = (...faelligkeiten) => audit({ ...input, faelligkeiten: { faelligkeiten } });
  const belegt = auswerten(quelle);
  assert.equal(path(belegt).state, "gesund");
  assert.deepEqual(pkg(belegt).unprovenClasses, ["parlament_bund"]);
  assert.equal(path(auswerten({ ...quelle, direktabruf: false })).state, "unbekannt");
  assert.equal(path(auswerten({ ...quelle, grund: "queue_auftrag_abweichend" })).state, "unbekannt");
  assert.equal(path(auswerten({ ...quelle, belegHash: null })).state, "unbekannt");
  assert.equal(path(auswerten({ ...quelle, direktabrufBestaetigtAm: new Date(NOW + 1000).toISOString() })).state, "unbekannt");
  const folge = { ...quelle, urspruenglichFaelligAm: new Date(NOW - 1800000).toISOString(), abruf: "teilweise" };
  assert.equal(path(auswerten(quelle, folge)).state, "unbekannt");
  assert.equal(path(auswerten(quelle, { ...folge, urspruenglichFaelligAm: new Date(NOW + 1000).toISOString() })).state, "gesund");
});
test("Ein technisch und inhaltlich belegter Direktabruf verdeckt keine fehlende Ausgabebindung", () => {
  const input = fixture();
  input.telemetrie = input.telemetrie.filter(r => r.source_id !== "parlament");
  input.faelligkeiten = { zustand: "eingeschraenkt", faelligkeiten: [{
    wegId: "rp-parlament", aktuell: true, direktabruf: true, urspruenglichFaelligAm: date(0),
    direktabrufBestaetigtAm: date(0), abruf: "terminstand", belegHash: "a".repeat(64), grund: "zuordnung_nicht_belegt"
  }] };
  const r = audit(input);
  assert.equal(path(r).state, "gesund");
  assert.equal(r.status, "eingeschraenkt");
  assert.equal(audit({ ...input, faelligkeiten: { zustand: "unbekannt" } }).status, "unbekannt");
});
test("Leerer DB-Katalog bleibt leer und zeigt fehlende Sollpakete", () => {
  const input = fixture(); input.catalog = { publishers: [], packages: [], retrievalPaths: [], packagePaths: [] };
  const r = audit(input);
  assert.equal(r.packages.length, 0);
  assert.deepEqual(r.missingExpectedPackages, ["bund-basis"]);
  assert(r.findings.some((f) => f.code === "bedarfszuordnung_fehlt" && f.level === "fehler"));
});
test("Passende Identität übernimmt Pfadrolle, Rechtevorbehalt und Prüfbeleg", () => {
  const input = fixture();
  Object.assign(input.expectedCatalog.retrievalPaths[0], { evidence_role: "data_source", rights_review_required: true, party_package_only: true });
  const r = audit(input);
  assert.equal(path(r).role, "data_source"); assert.equal(path(r).rightsReviewRequired, true);
  assert.equal(path(r).verification.status, "gueltig");
  assert(r.findings.some((f) => f.code === "zugriffsrechte_ungeklaert"));
  assert(r.findings.some((f) => f.code === "parteibindung_im_basispaket"));
});
for (const [field, value] of [["url", "https://anderer-abruf.example/feed"], ["method", "html"], ["parser", "anderer-parser"], ["legacy_source_id", "andere-quellenkennung"]]) {
  test(`Abweichende ${field} übernimmt keine fremden Prüf-/Rechtemetadaten`, () => {
    const input = fixture();
    Object.assign(input.expectedCatalog.retrievalPaths[0], { evidence_role: "data_source", rights_review_required: true, party_package_only: true });
    input.catalog.retrievalPaths[0][field] = value;
    const r = audit(input), p = path(r);
    assert.deepEqual(r.configurationDrift, ["rp-parlament"]);
    assert.equal(p.role, "official_primary"); // Nur tatsächliche Herausgeberrolle.
    assert.equal(p.rightsReviewRequired, false); // Kein fremder Rechtebeleg übernommen.
    assert.equal(p.verification.status, "unbekannt"); assert.deepEqual(p.coverageClasses, []);
    assert(pkg(r).missingClasses.includes("parlament_bund"));
    assert.notEqual(r.status, "versorgung_belegt");
  });
}
test("Quellenprüfung läuft nach 90 Tagen ab, nicht nach dem letzten HTTP-Erfolg", () => {
  const input = fixture(); input.expectedCatalog.retrievalPaths[0].source_verification.checkedAt = date(91);
  const r = audit(input);
  assert.equal(path(r).verification.status, "abgelaufen");
  assert(r.findings.some((f) => f.code === "quellenpruefung_abgelaufen"));
  assert(pkg(r).unprovenClasses.includes("parlament_bund"));
  input.expectedCatalog.retrievalPaths[0].source_verification.checkedAt = date(89);
  assert.equal(path(audit(input)).verification.status, "gueltig");
});
test("Explizite Prüfgültigkeit hat Vorrang vor der 90-Tage-Vorgabe", () => {
  const input = fixture(); input.expectedCatalog.retrievalPaths[0].source_verification = { checkedAt: date(91), reviewAfterDays: 180 };
  assert.equal(path(audit(input)).verification.status, "gueltig");
});
test("Fehlende institutionelle Klasse wird trotz beider Evidence-Rollen erkannt", () => {
  const input = fixture(); input.catalog.packagePaths = input.catalog.packagePaths.filter((p) => p.retrieval_path_id !== "rp-parlament");
  const r = audit(input);
  assert.deepEqual(pkg(r).missingRoles, []);
  assert(pkg(r).missingClasses.includes("parlament_bund"));
  assert.equal(r.status, "eingeschraenkt");
});
test("Pausiertes Parlament bleibt trotz gesunder Regierung und Medien unbestätigt", () => {
  const input = fixture(); input.catalog.retrievalPaths[0].status = "paused";
  const r = audit(input);
  assert.equal(path(r).state, "inaktiv"); assert.deepEqual(pkg(r).missingClasses, []);
  assert.deepEqual(pkg(r).unprovenClasses, ["parlament_bund"]);
  assert.deepEqual(pkg(r).unprovenRoles, []);
  assert.equal(r.status, "eingeschraenkt");
  assert(r.findings.some((f) => f.code === "pflichtklasse_unbestaetigt"));
});
test("Service übernimmt bestätigte Brandenburg-Ausnahmen aus dem zentralen Prüfer", () => {
  const p = PACKAGE_DEFINITIONS.find((p) => p.key === "die-linke-brandenburg");
  const leer = { publishers: [], retrievalPaths: [], packagePaths: [], packages: [clone(p)] };
  const erlaubt = { ...leer, retrievalPaths: [{ id: "rp-pilot", url: "https://partei.example/feed", method: "rss", status: "paused", coverage_classes: ["partei_pilot"] }],
    packagePaths: [{ package_id: p.id, retrieval_path_id: "rp-pilot" }] };
  const r = audit({ catalog: erlaubt, profiles: [], now: NOW });
  assert.deepEqual(pkg(r, p.key).requiredClasses, ["partei_pilot"]);
  // Ohne erlaubte Quelle verlangt das Paket nichts.
  assert.deepEqual(pkg(audit({ catalog: leer, profiles: [], now: NOW }), p.key).requiredClasses, []);
  const exceptions = r.belegteAusnahmen.find((p) => p.packageKey === "die-linke-brandenburg").exceptions;
  assert.deepEqual(exceptions.map((a) => a.klasse).sort(), ["fraktion_pilot", "person_pilot"]);
  assert(exceptions.every((a) => a.bestaetigt === true && a.beleg));
  assert.equal(r.summary.errors, 0);
});
test("Titelkopien und Bedienhinweise sind keine belastbaren Inhaltsbelege", () => {
  const input = fixture(); input.documents[0].summary = input.documents[0].title;
  let r = audit(input);
  assert.equal(path(r).documents.missingExcerpt, 1); assert.notEqual(r.status, "versorgung_belegt");
  input.documents[0].summary = "Bitte aktivieren Sie JavaScript und akzeptieren Sie die erforderlichen Cookies, um diesen vollständigen Artikel auf unserer Internetseite lesen zu können.";
  r = audit(input); assert.equal(path(r).documents.missingExcerpt, 1);
});
test("Google bleibt betriebliche Abhängigkeit bei kaputtem direkten Ersatz", () => {
  const input = fixture();
  for (const p of [...input.catalog.retrievalPaths, ...input.expectedCatalog.retrievalPaths].filter((p) => p.publisher_id === "pub-amt")) p.method = "googlenews_search";
  const dead = { ...input.catalog.retrievalPaths[0], id: "rp-ersatz", legacy_source_id: "ersatz", method: "rss", status: "broken" };
  input.catalog.retrievalPaths.push(dead);
  input.expectedCatalog.retrievalPaths.push({ ...dead, evidence_role: "official_primary", coverage_classes: ["parlament_bund"] });
  input.catalog.packagePaths.push({ package_id: "pkg-bund", retrieval_path_id: dead.id });
  const r = audit(input);
  assert.deepEqual(pkg(r).directMissingRoles, []);
  assert.deepEqual(pkg(r).effectiveGoogleRoles, ["official_primary"]);
  assert(r.findings.some((f) => f.code === "betrieb_nur_google"));
});
test("Automatische Zusammenfassung enthält keine Detailbefunde oder Profile", () => {
  const report = audit(fixture());
  report.findings.push({ code: "pflichtklasse_fehlt", profileId: "synthetic-private-id", message: "synthetic-private-text" });
  report.findings.push({ code: "pflichtklasse_fehlt", profileId: "synthetic-private-id" });
  const summary = summarizeBetriebsabdeckung(report);
  assert.deepEqual(summary.findingCodes, ["pflichtklasse_fehlt"]);
  assert.equal(summary.findings, undefined); assert.equal(summary.profiles, undefined);
  assert(!JSON.stringify(summary).includes("synthetic-private"));
});
test("Die Detailgrenze entfernt weder Warnungsarten noch ihre Anzahl aus der Laufbilanz", () => {
  const input = fixture();
  input.paketInventur = { pakete: [] };
  for (let i = 0; i < 101; i++) {
    const id = "aaa-" + String(i).padStart(3, "0");
    const path = { ...input.catalog.retrievalPaths[0], id: "rp-" + id, legacy_source_id: id, url: `https://${id}.example/feed` };
    input.catalog.retrievalPaths.push(path);
    input.catalog.packagePaths.push({ package_id: "pkg-bund", retrieval_path_id: path.id });
    input.documents.push({ ...input.documents[0], source_id: id, summary: null });
  }
  const rights = { ...input.catalog.retrievalPaths[0], id: "rp-zzz-rechte", legacy_source_id: "zzz-rechte",
    url: "https://rechte.example/feed", rights_review_required: true };
  input.catalog.retrievalPaths.push(rights);
  input.catalog.packagePaths.push({ package_id: "pkg-bund", retrieval_path_id: rights.id });
  const report = audit(input), published = summarizeBetriebsabdeckung(report);
  assert.equal(report.findings.length, 100);
  assert.equal(report.findings.some(f => f.code === "zugriffsrechte_ungeklaert"), false);
  assert.equal(published.findingCodes.includes("zugriffsrechte_ungeklaert"), true);
  assert.deepEqual(published.warnungenNachGrund, { beleg_lueckenhaft: 101, zugriffsrechte_ungeklaert: 1 });
  assert.equal(published.summary.warnings, 102);
});
test("WP8-Landesmodul nutzt dieselbe DB-Methodenabbildung und bleibt bei echter Abweichung Lücke", () => {
  const Q = require("../lib/helmut/quellenarchitektur");
  const PV = require("../lib/helmut/quellenarchitektur/paket-vollstaendigkeit");
  const { dbMethod } = require("../lib/helmut/quellenarchitektur/seeds/landesmodule-quellen");
  assert.equal(require("./generate-landesmodul-seed").dbMethod, dbMethod);
  assert.equal(dbMethod("opendata_xml"), "structured_download");
  assert.equal(dbMethod("api_xml"), "structured_download");
  const lese = (abweichung = {}) => {
    const F = Q.buildFullModel(), CM = PV.buildCompletenessModel();
    const landPfade = CM.paths.filter((p) => p.herkunft === "landesmodul"
      && !F.retrievalPaths.some((f) => f.id === p.id));
    const alsDbZeile = (p) => ({
      id: p.id, publisher_id: p.publisher_id, legacy_source_id: p.legacy_source_id, name: p.name,
      method: dbMethod(p.method), url: p.url, query: p.query ?? null, parser: p.parser,
      priority: p.priority, status: p.id === "rp-bb-plenum" ? "healthy" : p.status,
      activation_mode: p.id === "rp-bb-plenum" ? "auto" : p.activation_mode,
      is_critical: p.is_critical === true, max_items: p.max_items ?? null,
      represents_type: p.represents_type ?? null
    });
    const plenum = landPfade.find((p) => p.id === "rp-bb-plenum");
    const actualPlenum = { ...alsDbZeile(plenum), ...abweichung };
    const packagePaths = [...F.packagePaths, ...CM.packagePaths.filter((pp) =>
      CM.paths.some((p) => p.id === pp.retrieval_path_id && p.herkunft === "landesmodul"))]
      .filter((pp, i, arr) => arr.findIndex((x) =>
        x.package_id === pp.package_id && x.retrieval_path_id === pp.retrieval_path_id) === i);
    const catalog = {
      publishers: [...F.publishers, ...CM.publishers.filter((p) => !F.publishers.some((x) => x.id === p.id))],
      packages: F.packages,
      retrievalPaths: [...F.retrievalPaths,
        ...landPfade.map((p) => p.id === "rp-bb-plenum" ? actualPlenum : alsDbZeile(p))],
      packagePaths
    };
    const profile = { id: "synthetic-bb-wp8", fullName: "Fiktives Brandenburg-Mandat",
      parliamentType: "Landtag", state: "Brandenburg", wahlperiode: 8, party: "Fraktionslos",
      focusTopics: [], committees: [], profileActive: true };
    return audit({ catalog, profiles: [profile], telemetrie: [], documents: [],
      now: Date.parse("2026-12-30T12:00:00Z") });
  };
  // Annahme für diesen Test: Die Parlamentsdokumentation Brandenburg erteilt eine Erlaubnis. Heute ist sie gesperrt.
  const Rechte = require("../lib/helmut/quellenrechte"), { darfLiefern } = Rechte;
  assert.equal(lese().packages.find((p) => p.key === "brandenburg-basis").requiredClasses.includes("drucksachen"), false);
  Rechte.darfLiefern = (q) => darfLiefern(q) || /parlamentsdokumentation\.brandenburg\.de/.test(q?.rssUrl || q?.url || "");
  try {
  const ok = lese();
  assert.equal(ok.configurationDrift.includes("rp-bb-plenum"), false);
  const bbOk = ok.packages.find((p) => p.key === "brandenburg-basis");
  assert.equal(bbOk.missingClasses.includes("drucksachen"), false);
  assert.equal(bbOk.missingClasses.includes("schriftliche_anfragen"), false);
  // Für diese Klassen gibt es keine erlaubte Quelle. Sie fehlen nicht still, sondern stehen in der eigenen Liste.
  assert.deepEqual(bbOk.missingClasses, []);
  for (const bereich of ["Meldungen der Landtagsfraktionen", "Mitteilungen der Landesregierung", "Mitteilungen der Landesministerien",
    "Regionale Leitmedien", "Mitteilungen der Staatskanzlei"])
    assert(ok.nichtAbgedeckt.some((b) => b.bereich === `${bereich} (Brandenburg Basis)` && b.mandate === 1), bereich);
  for (const [field, wert] of [
    ["url", "https://www.parlamentsdokumentation.brandenburg.de/opendata/exportWP9.xml"],
    ["parser", "rss-regex"],
    ["method", "rss"]
  ]) {
    const bad = lese({ [field]: wert });
    assert.deepEqual(bad.configurationDrift, ["rp-bb-plenum"]);
    const bb = bad.packages.find((p) => p.key === "brandenburg-basis");
    assert(bb.missingClasses.includes("drucksachen"));
    assert(bb.missingClasses.includes("schriftliche_anfragen"));
    assert(bb.missingClasses.length > bbOk.missingClasses.length);
    assert(bad.findings.some((f) => f.code === "pflichtklasse_fehlt"
      && f.packageKey === "brandenburg-basis" && f.level === "fehler"));
  }
  } finally { Rechte.darfLiefern = darfLiefern; }
});
test("Nicht abgedeckte Bereiche stehen getrennt von Störungen, ein Ausfall bleibt eine Störung", () => {
  const input = fixture();
  for (const k of [input.catalog, input.expectedCatalog]) k.retrievalPaths.find((p) => p.id === "rp-medium").url = "https://www.tagesschau.de/feed";
  const ohne = audit(input);
  assert.deepEqual(pkg(ohne).requiredClasses, ["parlament_bund", "regierung_bund"]);
  assert(!ohne.findings.some((f) => /leitmedien_bund|Journalismus/.test(f.message)));
  assert(ohne.nichtAbgedeckt.some((b) => b.bereich.startsWith("Bundespolitische Berichterstattung") && b.mandate === 1));
  assert(!JSON.stringify(ohne.nichtAbgedeckt).includes(PROFILE.id) && !JSON.stringify(ohne.nichtAbgedeckt).includes(PROFILE.name));
  // Gegenprobe: Der erlaubte Regierungsweg fällt aus. Er bleibt Pflicht, der Befund bleibt.
  input.catalog.retrievalPaths.find((p) => p.id === "rp-regierung").status = "paused";
  const aus = audit(input);
  assert.equal(aus.status, "eingeschraenkt");
  assert.deepEqual(pkg(aus).unprovenClasses, ["regierung_bund"]);
  assert.deepEqual(aus.nichtAbgedeckt, ohne.nichtAbgedeckt);
});
test("Fällt ein nötiger Teil eines Bereichs aus, nennt ihn die Verwaltung; reine Überschriften stehen als Grenze da", () => {
  const input = fixture(), IDS = ["rp-bundesregierung", "rp-bundesregierung-presse-govdata-rss"];
  const echte = require("../lib/helmut/quellenarchitektur").buildFullModel().retrievalPaths.filter((p) => IDS.includes(p.id));
  const tausche = (k) => {
    const vorlage = k.retrievalPaths.find((p) => p.id === "rp-regierung");
    k.retrievalPaths = k.retrievalPaths.filter((p) => p !== vorlage).concat(echte.map(({ id, legacy_source_id, url, method, parser }) =>
      ({ ...clone(vorlage), id, legacy_source_id, url, method, parser, name: id })));
    k.packagePaths = k.packagePaths.filter((l) => l.retrieval_path_id !== "rp-regierung").concat(IDS.map((id) => ({ package_id: "pkg-bund", retrieval_path_id: id })));
  };
  tausche(input.catalog); tausche(input.expectedCatalog);
  const ids = echte.map((p) => p.legacy_source_id);
  input.telemetrie = input.telemetrie.flatMap((t) => t.source_id === "regierung" ? ids.map((id) => ({ ...t, source_id: id })) : [t]);
  input.documents = input.documents.flatMap((d) => d.source_id === "regierung" ? ids.map((id) => ({ ...d, source_id: id })) : [d]);
  const gesund = audit(input);
  assert.deepEqual(pkg(gesund).unprovenParts, []);
  assert.deepEqual(gesund.nurUeberschriften.map((b) => [b.bereich, b.mandate]), [["Mitteilungen der Bundesregierung (Bund Basis): übrige Meldungen, nur Überschriften", 1]]);
  assert.match(gesund.nurUeberschriften[0].hinweis, /Kabinettsthemen/);
  for (const [id, teil] of [[IDS[0], "übrige Meldungen"], [IDS[1], "Texte der Pressemitteilungen"]]) {
    const weg = input.catalog.retrievalPaths.find((p) => p.id === id);
    weg.status = "paused";
    const aus = audit(input);
    weg.status = "healthy";
    assert.deepEqual([pkg(aus).unprovenParts, pkg(aus).unprovenClasses, aus.status], [[teil], [], "eingeschraenkt"]);
    assert(aus.findings.some((f) => f.code === "pflichtklasse_unbestaetigt" && f.message.includes(`„${teil}“`)), teil);
  }
});
console.log(`\n${passed}/${passed} Betriebsabdeckungs-Integrationsprüfungen bestanden.`);
