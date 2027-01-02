"use strict";
// Tagesordnungen aller Bundestagsausschüsse mit eigener Liste, geprüft an aufgezeichneten amtlichen Listen und Dokumentköpfen vom 02.01.2027.
// Mandate sind erfunden, die Tagesordnungspunkte nachgebaut. Kein Netz, keine Datenbank. Aufruf: node scripts/lokal.js -- node scripts/bundestag-ausschuss-tagesordnungen-test.js
const A = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), test = require("node:test");
const B = require("../lib/helmut/quellen-bundestag-termine"), T = require("../lib/helmut/parlamentsbelege-produkt");
const { resolveProfilePackages } = require("../lib/helmut/quellenarchitektur/profile-packages");
const { STAENDIGE_AUSSCHUESSE } = require("../lib/helmut/quellenarchitektur/seeds/bundestag-ausschuesse");
const M = require("../lib/helmut/quellenarchitektur/source-mode");
const { listen, koepfe } = require("./fixtures/bundestag-ausschuss-tagesordnungen.json");
const MIGRATION = fs.readFileSync(path.join(__dirname, "../supabase/migrations/20270102210000_bundestag_ausschuss_tagesordnungen.sql"), "utf8");
const RUECKWEG = fs.readFileSync(path.join(__dirname, "../supabase/migrations/rollback_20270102210000_bundestag_ausschuss_tagesordnungen.sql"), "utf8");

const HOST = "https://www.bundestag.de", NEU = B.QUELLEN.filter(q => q.packageId === "pkg-" + q.id);
const quelle = key => B.QUELLEN.find(q => q.key === key), original = datei => `${HOST}/resource/blob/${datei}`;
const einstieg = key => `<div x-data="{ &quot;endpoint&quot;: &quot;${listen[key].endpunkte[0]}&quot; }"></div>`;
const tabelle = zeilen => `<table>${zeilen.map(([tag, text, datei]) => `<tr><td>${tag}</td><td>Ausschuss</td><td><a href="${original(datei)}">${text}</a></td></tr>`).join("")}</table>`;
const PUNKT = "\nTagesordnungspunkt 1\nErfundene Vorlage\nBT-Drucksache 21/9001\n";
const katalog = { retrievalPaths: B.QUELLEN.map(q => ({ id: q.retrievalPathId, legacy_source_id: q.id, publisher_id: "publisher-bundestag.de", url: q.url,
  method: q.crawlMethod, status: "needs_review", activation_mode: "auto", represents_type: "parliament" })),
packages: [...new Set(B.QUELLEN.map(q => q.packageId))].map(id => ({ id, key: id.slice(4), status: "active" })),
packagePaths: B.QUELLEN.map(q => ({ package_id: q.packageId, retrieval_path_id: q.retrievalPathId })) };
const mandat = (mehr = {}) => ({ id: "fixture-mandat", name: "Synthetisches Mandat", parliamentType: "Bundestag", state: "Berlin", party: "Fraktionslos",
  committees: [], deputyCommittees: [], focusTopics: [], ...mehr });
const terminpakete = profil => resolveProfilePackages(profil).all.filter(k => k.startsWith("bt-termine-"));

// Der echte Aufnahmeweg mit aufgezeichneter Liste und aufgezeichneten Köpfen. Nur Netz, PDF-Leser und Speicher sind ersetzt.
async function aufnahme(key, zeilen, jetzt) {
  const q = quelle(key), abrufe = [];
  let stand;
  const ergebnis = await B.aufnahme(q, { katalog, now: () => jetzt, deadlineMs: jetzt + 60000,
    reserveOriginal: async () => ({ erlaubt: true, geprueft: true }),
    fetchUrl: async url => { abrufe.push(url);
      const text = url.endsWith("/robots.txt") ? "User-agent: *\nDisallow: /xml/" : url === q.url ? einstieg(key) : url === B.amtlicheListenUrl(q) ? tabelle(zeilen) : url;
      return { status: 200, finalUrl: url, bytes: Buffer.from(text) }; },
    pdfText: async bytes => { const kopf = koepfe[String(bytes).slice(original("").length)]; A(kopf, String(bytes)); return [kopf + PUNKT]; },
    save: async s => { stand = s; return { ok: true, standHash: s.standHash, belegHash: s.belegHash }; } });
  A.equal(ergebnis.ok, true);
  return { stand, abrufe };
}
const kontextFuer = (profil, stand, jetzt) => T.leseKontext(profil, { now: () => jetzt, storeId: "main", katalog: async () => katalog,
  request: async url => {
    const p = new URLSearchParams(url.split("?")[1]), ids = (p.get("p_quellen") || "").slice(1, -1).split(",");
    if (!url.includes("helmut_bt_juengste_terminstaende") || ids.length > 5) return []; // Wie die Datenbankfunktion: mehr als fünf Quellen ergeben nichts.
    return ids.includes(stand.sourceId) ? [{ source_id: stand.sourceId, rang: 1, id: `main-bt-terminstand-${stand.belegHash}`, data: stand }] : [];
  } });
const sitzungskarten = (kontext, profil, jetzt) => {
  const r = require("../lib/helmut/radar-veroeffentlichungen").ergaenze({ currentRadarState: { status: "stale", environment: { committees: [] } },
    lageBriefing: { parlamentsKontext: kontext } }, [], new Date(jetzt), profil).currentRadarState;
  return (r.anzeige || r).environment.committees.filter(k => k.beobachtungsBeleg?.art === "geplanter-ausschusstermin");
};

test("Jeder ständige Ausschuss außer Petitionen hat genau einen Weg, und jede Adresse stimmt mit der aufgezeichneten amtlichen Seite überein", () => {
  A.deepEqual(B.QUELLEN.filter(q => q.art === "ausschuss").map(q => q.key).sort(),
    STAENDIGE_AUSSCHUESSE.map(a => a.key).filter(k => k !== "petitionen").sort());
  A.deepEqual(NEU.map(q => q.key).sort(), Object.keys(listen).sort());
  for (const q of NEU) {
    A.equal(B.endpoint(q, einstieg(q.key)), B.amtlicheListenUrl(q), q.key);
    A(B.faktenadresse(q.id, B.amtlicheListenUrl(q)), q.key);
    A(B.nutzungsfreigabe(q), q.key);
  }
  // Die zwei benannten Listen öffnen keine anderen Namen.
  const q = quelle("verkehr"), basis = `${HOST}/ajax/filterlist/de${new URL(q.url).pathname}/`;
  for (const fremd of ["tagesordnungen-1", "a03_tagesordnungen-1067792", "", "tagesordnungen-1075040/x"]) A.equal(B.faktenadresse(q.id, basis + fremd), false, fremd);
});

test("Aus jeder aufgezeichneten Liste sind Sitzungsnummer und Sitzungstag der neuesten Tagesordnung lesbar", () => {
  for (const q of NEU) {
    const docs = B.dokumentLinks(q, tabelle(listen[q.key].zeilen)), neueste = docs.filter(d => d.meetingDay).sort((a, b) => b.meetingDay.localeCompare(a.meetingDay))[0];
    A(neueste?.listedMeeting && neueste.meetingDay >= "2026-12-10", q.key);
    A(docs.every(d => !d.meetingDay || d.listedDay <= d.meetingDay), q.key + ": ein Veröffentlichungstag ist kein Sitzungstag");
  }
  A.equal(B.dokumentLinks(quelle("wahlpruefung-immunitaet-geschaeftsordnung"), tabelle(listen["wahlpruefung-immunitaet-geschaeftsordnung"].zeilen)).length, 1, "Anlagen zum Kurzprotokoll");
});

test("Der Stand hinter der Uhrzeit ist keine zweite Uhrzeit, und der Verteidigungsausschuss nennt seinen Termin ohne „dem“", async () => {
  const jetzt = Date.parse("2026-12-16T04:00:00Z");
  for (const [key, kennung, beginn] of [["recht-verbraucherschutz", "64|2026-12-16", "2026-12-16T08:00:00.000Z"], ["verteidigung", "45|2026-12-16", "2026-12-16T08:30:00.000Z"]]) {
    const { stand } = await aufnahme(key, listen[key].zeilen.slice(0, 1), jetzt);
    A.deepEqual(stand.meetings.map(m => [m.key, m.state, m.startsAt]), [[kennung, "geplant", beginn]], key);
  }
});

test("Innenausschuss: Die Nummer der Mitteilung kommt aus dem Dokument, wenn die Liste nur „Ergänzung“ nennt", async () => {
  const { stand } = await aufnahme("inneres-heimat", listen["inneres-heimat"].zeilen.slice(0, 3), Date.parse("2026-12-16T04:00:00Z"));
  A.deepEqual(stand.documents.map(d => d.revision).sort(), [0, 1, 2]);
  A.equal(stand.meetings.length, 1); A.deepEqual(stand.meetings[0].conflicts, []); A.equal(stand.meetings[0].startsAt, "2026-12-16T09:30:00.000Z");
});

test("Menschenrechte: Zwei Sitzungen am selben Tag werden beide gelesen, und eine gemeldete Verschiebung zeigt keine alte Uhrzeit", async () => {
  const key = "menschenrechte-humanitaere-hilfe", jetzt = Date.parse("2026-12-16T04:00:00Z"), profil = mandat({ committees: ["Menschenrechte"] });
  const zeilen = listen[key].zeilen.filter(z => koepfe[z[2]]);
  A.equal(zeilen.length, 3);
  const { stand } = await aufnahme(key, zeilen, jetzt), karten = sitzungskarten(await kontextFuer(profil, stand, jetzt), profil, jetzt);
  A.deepEqual(karten.map(k => k.beobachtungsBeleg.beginn), ["2026-12-16T07:00:00.000Z"], "nur die 36. Sitzung um 8 Uhr, nicht die verschobene 37.");
});

test("Alle 24 amtlichen Namen und die kurzen Namen der Profilauswahl führen zum richtigen Weg, ordentlich wie stellvertretend", () => {
  const kurz = { Finanzen: "finanzen", Haushalt: "haushalt", Gesundheit: "gesundheit", Inneres: "inneres-heimat", Recht: "recht-verbraucherschutz", "Auswärtiges": "auswaertiges",
    Landwirtschaft: "landwirtschaft-ernaehrung-heimat", Forschung: "forschung-technologie-raumfahrt", Kultur: "kultur-medien", Sport: "sport-ehrenamt", Tourismus: "tourismus",
    Menschenrechte: "menschenrechte-humanitaere-hilfe", Familie: "bildung-familie-senioren-frauen-jugend", Verteidigung: "verteidigung", Verkehr: "verkehr",
    Umwelt: "umwelt-klimaschutz-naturschutz-nukleare-sicherheit" };
  A.equal(NEU.length, 20);
  for (const [name, key] of [...STAENDIGE_AUSSCHUESSE.map(a => [a.name, a.key]), ...Object.entries(kurz)]) {
    const soll = NEU.some(q => q.key === key) ? ["bt-termine-" + key] : [];
    A.deepEqual(terminpakete(mandat({ committees: [name] })), soll, name);
    A.deepEqual(terminpakete(mandat({ deputyCommittees: [name] })), soll, name);
    A.deepEqual(terminpakete({ id: "fixture", politische_ebene: "Bundestag", ausschuesse: [name] }), soll, name);
  }
});

test("Ein Schwerpunktthema oder ein gleichnamiger Landtagsausschuss holt keine Tagesordnung des Bundestags", () => {
  A(resolveProfilePackages(mandat({ focusTopics: ["Steuerpolitik"] })).all.includes("fach-finanzen"));
  A.deepEqual(terminpakete(mandat({ focusTopics: ["Steuerpolitik", "Finanzen", "Gesundheit"] })), []);
  A.deepEqual(terminpakete(mandat({ parliamentType: "Landtag", state: "Brandenburg", committees: ["Finanzen"] })), []);
});

test("Der Tagesplan ruft nur Ausschüsse ab, in denen ein eingeschaltetes Mandat sitzt", () => {
  const wege = profiles => M.buildRelationalCrawlPlan({ ...katalog, profiles, legacySources: [], env: {} }).aktiv.map(p => p.id).filter(id => NEU.some(q => q.retrievalPathId === id)).sort();
  const a = mandat({ id: "fixture-a", committees: ["Finanzausschuss"], deputyCommittees: ["Haushaltsausschuss"] });
  A.deepEqual(wege([a, mandat({ id: "fixture-b", committees: ["Finanzen"] })]), ["rp-bt-termine-finanzen", "rp-bt-termine-haushalt"]);
  A.deepEqual(wege([mandat({ focusTopics: ["Steuerpolitik"] })]), []);
  A.deepEqual(wege([{ ...a, profileActive: false }]), []);
});

test("Mit dem Weg ist die Tagesordnung Pflicht für Mitglieder, ohne Weg bleibt sie als nicht abgedeckt benannt", () => {
  const { bedarfFuerMandat } = require("../lib/helmut/morgen-abdeckung"), modell = require("../lib/helmut/quellenarchitektur").buildFullModel();
  const bedarf = (profil, mit) => bedarfFuerMandat(profil, { ...modell, packages: [...modell.packages, ...(mit ? katalog.packages.filter(p => NEU.some(q => q.packageId === p.id)) : [])],
    retrievalPaths: [...modell.retrievalPaths, ...(mit ? katalog.retrievalPaths : [])], packagePaths: [...modell.packagePaths, ...(mit ? katalog.packagePaths : [])] });
  const name = "Ausschusstagesordnungen (Finanzausschuss)", mitglied = mandat({ committees: ["Finanzen"] });
  A.deepEqual(bedarf(mitglied, true).pflicht.find(b => b.name === name)?.pfade.map(p => p.id), ["rp-bt-termine-finanzen"]);
  A(bedarf(mitglied, false).nichtAbgedeckt.includes(name)); A(!bedarf(mitglied, false).pflicht.some(b => b.name === name));
  const thema = bedarf(mandat({ focusTopics: ["Steuerpolitik"] }), true);
  A(![...thema.pflicht.map(b => b.name), ...thema.nichtAbgedeckt].includes(name));
});

test("Mehr als fünf freigegebene Terminquellen werden vollständig gelesen, obwohl die Datenbankfunktion höchstens fünf annimmt", async () => {
  const jetzt = Date.parse("2026-12-11T05:00:00Z"), { stand } = await aufnahme("finanzen", listen.finanzen.zeilen.filter(z => z[2] === "1244362/to-57.pdf"), jetzt);
  const gruppen = [];
  const staende = await T.leseStaende({ now: () => jetzt, storeId: "main", katalog: async () => katalog, request: async url => {
    const ids = new URLSearchParams(url.split("?")[1]).get("p_quellen").slice(1, -1).split(",");
    gruppen.push(ids.length);
    return ids.length > 5 ? [] : ids.filter(id => id === stand.sourceId).map(id => ({ source_id: id, rang: 1, id: `main-bt-terminstand-${stand.belegHash}`, data: stand }));
  } });
  A.deepEqual(gruppen, [5, 5, 5, 5, 5]); A.equal(staende.length, 25);
  A.deepEqual(staende.filter(s => s.stand).map(s => s.q.id), ["bt-termine-finanzen"]);
});

test("Ein erfundenes Finanzen-Mandat sieht seine Sitzung im Radar, ein Mandat mit Gesundheit nicht", async () => {
  const jetzt = Date.parse("2026-12-11T05:00:00Z"), { stand, abrufe } = await aufnahme("finanzen", listen.finanzen.zeilen.filter(z => z[2] === "1244362/to-57.pdf"), jetzt);
  A.deepEqual(abrufe, [HOST + "/robots.txt", quelle("finanzen").url, B.amtlicheListenUrl(quelle("finanzen")), original("1244362/to-57.pdf")]);
  for (const [profil, bezug] of [[mandat({ committees: ["Finanzausschuss"] }), "Tagesordnung Ihres Ausschusses"], [mandat({ deputyCommittees: ["Finanzen"] }), "Stellvertretung im Ausschuss"]]) {
    const [karte, ...rest] = sitzungskarten(await kontextFuer(profil, stand, jetzt), profil, jetzt);
    A.equal(rest.length, 0); A.equal(karte.title, "Geplante Ausschusssitzung · Finanzen"); A.equal(karte.relationLabel, bezug);
    A.equal(karte.sourceUrl, original("1244362/to-57.pdf")); A.match(karte.evidence, /16\.12\.26, 08:30 Uhr/);
  }
  const fremd = mandat({ committees: ["Gesundheit"], focusTopics: ["Steuerpolitik"] });
  A.deepEqual(sitzungskarten(await kontextFuer(fremd, stand, jetzt), fremd, jetzt), []);
  A(!JSON.stringify(stand).includes("Erfundene Vorlage"), "kein Text im Speicher");
});

test("Migration und Rückweg nennen genau die Wege des Codes", () => {
  for (const sql of [MIGRATION, RUECKWEG]) {
    const zeilen = [...sql.matchAll(/^ {2}\('(bt-termine-[a-z-]+)', '[^']+', '(https:[^']+)'\)[,;]$/gm)].map(m => [m[1], m[2]]);
    A.deepEqual(zeilen, NEU.map(q => [q.id, q.url]));
  }
});
