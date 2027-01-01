"use strict";

// Eine Sollregel für Verwaltung und regulären Quellenlauf. Die Quelle des
// Ist-Zustands bleibt die relationale Datenbank; Code-Seeds liefern nur Regeln.
const { buildAbdeckungspruefung, requiredRoles } = require("./abdeckungspruefung");
const { buildFullModel } = require("./index");
const { betriebstag } = require("../quellen-tagesbetrieb");
const { dbMethod } = require("./seeds/landesmodule-quellen");

async function mitAbdeckungsbelegen(documents, storage, { deadlineAt, now = Date.now }) {
  if (!documents?.some(d => d.link_type === "direct")) return { documents, artikelbelegeVollstaendig: true };
  try {
    const auszug = require("../quellen-auszug");
    const { erzeugeStapelLeser } = require("../artikelkontext-belegspeicher");
    const speicher = storage.artikelkontextSpeicher();
    const stichtag = now();
    const projektion = documents.slice();
    let artikelbelegeVollstaendig = true;
    for (let start = 0; start < documents.length; start += 48) {
      if (now() >= deadlineAt) { artikelbelegeVollstaendig = false; break; }
      const leser = erzeugeStapelLeser(speicher, { deadlineAt, now });
      const stapel = await auszug.mitGespeichertemArtikelkontext(documents.slice(start, start + 48), { speicher: leser, stapelLesen: true });
      artikelbelegeVollstaendig &&= leser.vollstaendig;
      for (const [i, d] of stapel.entries()) {
        if (!(Date.parse(d.artikelkontext?.beleg?.gelesenAm) <= stichtag)) continue;
        const excerpt = auszug.excerpt(d.summary, d.title);
        projektion[start + i] = { ...documents[start + i], ...(excerpt ? { excerpt } : {}),
          artikelkontextPubliziertAm: d.artikelkontextPubliziertAm };
      }
    }
    return { documents: projektion, artikelbelegeVollstaendig };
  } catch {
    return { documents, artikelbelegeVollstaendig: false };
  }
}

function belegeFuerDirektabrufe(faelligkeiten, now, drift) {
  const tag = betriebstag(now)?.tag || new Date(now).toISOString().slice(0, 10), neueste = new Map();
  for (const f of faelligkeiten?.faelligkeiten || []) {
    const zeit = Date.parse(f.urspruenglichFaelligAm);
    if (!f.direktabruf || !f.aktuell || !Number.isFinite(zeit) || zeit > now
      || betriebstag(zeit)?.tag !== tag || drift.includes(f.wegId)) continue;
    const bestaetigtAm = Date.parse(f.direktabrufBestaetigtAm);
    const bestaetigt = bestaetigtAm >= zeit && bestaetigtAm <= now
      && f.grund !== "queue_auftrag_abweichend" && /^[a-f0-9]{64}$/.test(f.belegHash || "")
      && ["terminstand", "bestaetigt_unveraendert", "rohfassungen", "keine-funde"].includes(f.abruf);
    const zuvor = neueste.get(f.wegId);
    if (!zuvor || zuvor.zeit < zeit || (zuvor.zeit === zeit && !bestaetigt))
      neueste.set(f.wegId, { zeit, bestaetigt });
  }
  return new Set([...neueste].filter(([, abruf]) => abruf.bestaetigt).map(([id]) => id));
}

const KLASSENNAMEN = { bundestagsfraktionen: "Meldungen der Bundestagsfraktionen", allgemeine_bundespolitik: "Allgemeine Bundespolitik",
  verbaende_gewerkschaften: "Verbände und Gewerkschaften", amtliche_daten: "Amtliche Daten", parteiquellen_bund: "Meldungen der Partei",
  landesfraktionen: "Meldungen der Landtagsfraktionen", staatskanzlei: "Mitteilungen der Staatskanzlei", regionale_leitmedien: "Regionale Leitmedien",
  oer_landesberichterstattung: "Öffentlich-rechtliche Landesberichterstattung", partei_pilot: "Meldungen der Landespartei",
  fraktion_pilot: "Meldungen der Landtagsfraktion", person_pilot: "Meldungen der Mandatsperson", regionalquellen: "Regionale Themensuche",
  prozessquellen: "Suche nach laufenden Verfahren", themenbuendel: "Gebündelte Themensuche", themenradar: "Themenradar", mediensignale: "Mediensignale" };

// Pflicht ist nur, was eine erlaubte Quelle liefern kann. Der Rest steht getrennt von den Störungen in `nichtAbgedeckt`.
// Ein erlaubter, aber ausgeschalteter oder gestörter Weg hält seine Klasse in der Pflicht.
function erlaubterSollbedarf(paket, catalog, expected, liveIds, eigenerKatalog) {
  const ids = [paket.id, liveIds.get(paket.key)];
  const A = require("../morgen-abdeckung");
  const wege = [...A.erlaubteWege(ids, catalog), ...(eigenerKatalog ? A.erlaubteWege(ids, expected) : [])];
  const klassen = new Set(wege.flatMap(w => w.klassen)), rollen = new Set(wege.map(w => w.rolle));
  // Teile eines Bereichs, die nur ihr eigener Weg liefert (`TEILE`). Fällt der aus, ersetzt ihn kein anderer Weg derselben Klasse.
  const sollwege = new Set((expected.retrievalPaths || []).map(p => p.id));
  const teile = Object.values(A.TEILE[paket.key] || {}).flat()
    .filter(t => sollwege.has(t.weg) && wege.some(w => w.pfad.id === t.weg));
  return { klassen: k => klassen.has(k), rollen: r => rollen.has(r), teile };
}

function buildBetriebsabdeckung({ catalog, profiles = null, telemetrie = [], documents = null,
  now = Date.now(), paketInventur = null, expectedCatalog = null, sampleLimit = null, faelligkeiten = null,
  artikelbelegeVollstaendig = true } = {}) {
  if (!catalog || !Array.isArray(catalog.retrievalPaths) || !Array.isArray(catalog.packages)) {
    return { erhobenAm: new Date(now).toISOString(), status: "unbekannt", summary: null,
      findings: [], limits: ["Der tatsächlich installierte Quellenkatalog konnte nicht gelesen werden."] };
  }
  const expected = expectedCatalog || buildFullModel();
  const completeness = expectedCatalog ? null : require("./paket-vollstaendigkeit").buildCompletenessModel();
  const classesById = new Map((completeness?.paths || []).map((p) => [p.id, p.klassen]));
  const exceptions = completeness ? require("./paket-vollstaendigkeit").assessPackageCompleteness(completeness).pakete : [];
  const exceptionsByKey = new Map(exceptions.map((p) => [p.key, (p.ausnahmen || []).filter((a) => a.bestaetigt)]));
  const policies = {};
  const actualById = new Map(catalog.retrievalPaths.map((p) => [p.id, p]));
  const drift = [];
  const policyPaths = new Map([...(expected.retrievalPaths || []), ...(completeness?.paths || [])].map((p) => [p.id, p]));
  for (const p of policyPaths.values()) {
    const actual = actualById.get(p.id);
    if (!actual) continue;
    // Eine Prüfung für URL A darf nie URL B oder einen anderen Parser bestätigen.
    // Dieselbe DB-Methodenabbildung wie im Landesmodul-Seed (opendata_xml/api_xml
    // -> structured_download), damit die erwartete Policy die reale Zeile erreicht.
    if (actual.url !== p.url || actual.method !== dbMethod(p.method) || actual.parser !== p.parser
      || actual.legacy_source_id !== p.legacy_source_id) {
      drift.push(p.id);
      continue;
    }
    policies[p.id] = {
      evidence_role: p.evidence_role,
      coverage_classes: [...new Set([...(classesById.get(p.id) || []), ...(p.coverage_classes || [])])],
      party_package_only: p.party_package_only,
      rights_review_required: p.rights_review_required,
      source_verification: p.source_verification ? { reviewAfterDays: 90, ...p.source_verification } : null,
      expected_frequency: actual.expected_frequency || p.expected_frequency || null
    };
  }
  const liveIds = new Map(catalog.packages.map(p => [p.key, p.id]));
  const ohneErlaubnis = new Map();
  const policyByPackage = Object.fromEntries((expected.packages || []).map((p) => {
    const erlaubt = erlaubterSollbedarf(p, catalog, expected, liveIds, Boolean(expectedCatalog));
    const klassen = (p.required_classes || []).filter((klass) => !(exceptionsByKey.get(p.key) || []).some((a) => a.klasse === klass));
    const rollen = requiredRoles(p);
    ohneErlaubnis.set(p.key, { klassen: klassen.filter(k => !erlaubt.klassen(k)), rollen: rollen.filter(r => !erlaubt.rollen(r)) });
    return [p.key, { required_classes: klassen.filter(erlaubt.klassen), required_evidence_roles: rollen.filter(erlaubt.rollen), teile: erlaubt.teile,
      ohne_erlaubte_quelle: klassen.length + rollen.length > 0 && !klassen.some(erlaubt.klassen) && !rollen.some(erlaubt.rollen) }];
  }));
  const inventory = paketInventur || require("./paket-inventur").buildPaketInventur({ ...catalog, profiles: profiles || [], telemetrie, now });
  const report = buildAbdeckungspruefung({ catalog, profiles, telemetrie, documents, now, paketInventur: inventory,
    bestaetigteDirektabrufe: belegeFuerDirektabrufe(faelligkeiten, now, drift),
    expectedPackages: expected.packages,
    policyByPackage, policyByPath: policies });
  Object.assign(report, bereichslisten({ report, profiles, catalog, ohneErlaubnis, paketname: new Map((expected.packages || []).map(p => [p.key, p.name || p.key])) }));
  report.datengrundlage = "relationale_quellentabellen";
  if (faelligkeiten?.zustand === "unbekannt") report.status = "unbekannt";
  else if (faelligkeiten?.zustand === "eingeschraenkt" && report.status === "versorgung_belegt")
    report.status = "eingeschraenkt";
  report.summary.configurationDrift = drift.length;
  report.configurationDrift = drift;
  report.belegteAusnahmen = [...exceptionsByKey].filter(([, rows]) => rows.length).map(([key, rows]) => ({ packageKey: key, exceptions: rows }));
  if (drift.length) report.limits.push(`${drift.length} Abrufwege weichen vom geprüften Code-Katalog ab; dessen Prüfbelege wurden dort nicht übernommen.`);
  if (sampleLimit != null) report.limits.push(`Inhaltsprüfung: höchstens ${sampleLimit} bereitgestellte Dokumente; keine Vollprüfung des Archivs.`);
  if (!artikelbelegeVollstaendig) {
    report.findingCodes.push("artikelbelege_unvollstaendig");
    report.limits.push("Separat gespeicherte Originalbelege waren nur teilweise lesbar. Fehlende Nachweise bleiben offen.");
    if (report.status === "versorgung_belegt") report.status = "eingeschraenkt";
  }
  return report;
}

// Zwei eigene Listen der Verwaltung: Bereiche ohne erlaubte Quelle und Bereiche, die nur Überschriften liefern dürfen.
// Je Bereich die Zahl der betroffenen Mandate. Keine Störung, keine Namen.
function bereichslisten({ report, profiles, catalog, ohneErlaubnis, paketname }) {
  const { BEREICHE, bedarfFuerMandat } = require("../morgen-abdeckung");
  const { isActivationEligible } = require("./profile-packages");
  const ohne = new Map(), ueberschriften = new Map();
  const zaehle = (liste, bereich, hinweis) => liste.set(bereich, { bereich, mandate: (liste.get(bereich)?.mandate || 0) + 1, ...(hinweis ? { hinweis } : {}) });
  for (const profil of (profiles || []).filter(isActivationEligible)) {
    const bedarf = bedarfFuerMandat(profil, catalog);
    const bereiche = new Set(bedarf?.nichtAbgedeckt || []);
    for (const b of bedarf?.pflicht || []) if (b.nurUeberschriften) zaehle(ueberschriften, b.name, b.hinweis);
    // Klassen, die nicht zum Morgenbedarf gehören, nennt das Paket.
    const pakete = report.profiles.find(p => p.id === (profil.id || profil.user_id))?.requestedPackages || [];
    for (const key of pakete) for (const klasse of ohneErlaubnis.get(key)?.klassen || []) {
      if (!Object.hasOwn(BEREICHE, klasse)) bereiche.add(`${KLASSENNAMEN[klasse] || klasse} (${paketname.get(key)})`);
    }
    for (const bereich of bereiche) zaehle(ohne, bereich);
  }
  const sortiert = liste => [...liste.values()].sort((a, b) => a.bereich.localeCompare(b.bereich, "de"));
  return { nichtAbgedeckt: sortiert(ohne), nurUeberschriften: sortiert(ueberschriften) };
}

// Dauerhaft im bestehenden Laufdatensatz: keine Profile, Inhalte oder neue Ablage.
function summarizeBetriebsabdeckung(report) {
  return { erhobenAm: report.erhobenAm, status: report.status, summary: report.summary,
    // Die Laufquittung erhält Klassenzähler vor der Detailgrenze.
    // Ältere oder minimale Eingaben können nur die enthaltenen Codes belegen.
    findingCodes: [...new Set([...(report.findingCodes || []), ...(report.findings || []).map(f => f.code)])],
    warnungenNachGrund: report.warnungenNachGrund ?? null };
}

module.exports = { buildBetriebsabdeckung, summarizeBetriebsabdeckung, mitAbdeckungsbelegen };
