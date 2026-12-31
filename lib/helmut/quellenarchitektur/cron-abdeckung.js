"use strict";

// Ein Abschluss für ALLE Quellencron-Pfade. Keine neue Planung, kein Crawl,
// kein Modellaufruf. Der vorhandene Prozesslauf-Speicher ist CAS-/Upsert-gesichert.
const { buildBetriebsabdeckung, summarizeBetriebsabdeckung, mitAbdeckungsbelegen } = require("./betriebsabdeckung");
const { istWarnungsgrund } = require("./abdeckungspruefung");
const PROCESS = "quellen-abdeckung";
const STATUS = new Set(["unbekannt", "ohne_aktiven_bedarf", "eingeschraenkt", "versorgung_belegt"]);
const BESTAETIGTE_ABRUFE = new Set(["terminstand", "bestaetigt_unveraendert", "keine-funde", "rohfassungen"]);
const SUMMARY_FIELDS = ["activeProfiles", "demandedPackages", "catalogPackages", "missingAssignments", "missingExpectedPackages", "errors", "warnings", "unknownPaths", "findings", "omittedFindings", "configurationDrift",
  "faelligkeiten", "faelligkeitsluecken", "fehlendeAbrufwege", "verspaeteteFaelligkeiten",
  "fehlendePlanpositionen", "offeneAbrufbelege", "offeneFaelligeAbrufbelege", "offeneKuenftigeAbrufbelege",
  "historischeOffeneAbrufbelege"];
function zaehlerkarte(value) {
  if (!value || typeof value !== "object") return null;
  return Object.fromEntries(SUMMARY_FIELDS.filter((key) => Number.isFinite(value[key])).map((key) => [key, value[key]]));
}
function codekarte(codes) {
  return Object.fromEntries([...new Set((codes || []).filter((code) => typeof code === "string" && /^[a-z_]{1,32}$/.test(code)))].slice(0, 20).map((code) => [code, 1]));
}
function warnungskarte(value, gesamt) {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || !Number.isSafeInteger(gesamt) || gesamt < 0) return null;
  const entries = Object.entries(value);
  // Ein reservierter Eintrag im vorhandenen 20er-Speicherlimit bindet das Format.
  if (entries.length >= 20 || entries.some(([code, n]) => !istWarnungsgrund(code)
    || !Number.isSafeInteger(n) || n <= 0)) return null;
  return entries.reduce((summe, [, n]) => summe + n, 0) === gesamt ? Object.fromEntries(entries) : null;
}
function unbekannt(now, code) {
  return { erhobenAm: new Date(now()).toISOString(), status: "unbekannt", summary: null, findingCodes: [code] };
}
async function begrenzt(work, budgetMs) {
  if (!(budgetMs > 0)) throw Object.assign(new Error("zeitbudget"), { zeitbudget: true });
  let timer;
  try {
    return await Promise.race([
      require("../release-wartung").verfolge(Promise.resolve().then(work)),
      new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("zeitbudget"), { zeitbudget: true })), budgetMs); })
    ]);
  } finally { clearTimeout(timer); }
}

async function runQuellenCronMitAbdeckung(execute, { runId, deadlineAt, cronName, maxReadMs = 6500, maxWriteMs = 2500 } = {}, deps = {}) {
  // execute bleibt die echte, bereits begrenzte Pfadwahl. Auch der bestehende
  // Timeout-Abschluss liefert ein Ergebnis, das die Prüfung anschließend ergänzt.
  const result = await execute();
  const now = deps.now || Date.now;
  const started = now();
  const storage = deps.storage || require("../storage");
  const remaining = () => Math.max(0, Number(deadlineAt) - now());
  const readBudget = Math.min(Math.max(0, maxReadMs), Math.max(0, remaining() - maxWriteMs));
  const leseFrist = started + readBudget;
  let report;
  if (!runId || !["crawl", "pipeline", "morning-briefing"].includes(cronName)) return result;
  if (readBudget < 100) report = unbekannt(now, "pruefung_zeitbudget");
  else {
    try {
      const inputs = await begrenzt(async () => {
        // Bis zu zwei Telemetrieseiten und maximal 800 Rohbelege. Die zweite
        // Seite erhält weitere Abrufversuche selten eingeplanter Quellen.
        // Nach dem Zeitlimit können Leseanfragen noch enden. Der verworfene
        // Zweig schreibt nichts und startet keine Modell- oder Quellenabrufe.
        const [catalog, profiles, telemetrie, documents] = await Promise.all([
          storage.listSourceArchitectureRows(), storage.listFullProfiles(),
          storage.listSourceCrawlTelemetry({ days: 14, limit: 2000, deadlineAt: leseFrist }),
          storage.listRawDocuments({ days: 30, limit: 800 })
        ]);
        if (!Array.isArray(profiles) || !Array.isArray(telemetrie) || !Array.isArray(documents)) throw new Error("lesedaten-fehlen");
        const faelligkeitsstichtag = now();
        if (faelligkeitsstichtag >= leseFrist) throw Object.assign(new Error("zeitbudget"), { zeitbudget: true });
        const [faelligkeiten, dokumentbelege] = await Promise.all([
          (deps.leseFaelligkeiten || require("./faelligkeitsabgleich").lese)({
            catalog, profiles, storage, jetztMs: faelligkeitsstichtag, deadlineAt: leseFrist, now
          }).catch(() => ({ zustand: "unbekannt" })),
          mitAbdeckungsbelegen(documents, storage, { deadlineAt: Math.min(leseFrist - 250, faelligkeitsstichtag + 2500), now })
        ]);
        return { catalog, profiles, telemetrie, ...dokumentbelege, faelligkeiten, faelligkeitsstichtag };
      }, readBudget);
      report = summarizeBetriebsabdeckung((deps.buildReport || buildBetriebsabdeckung)({ ...inputs, now: now(), sampleLimit: 800 }));
      const f = inputs.faelligkeiten;
      if (f?.zustand === "unbekannt") {
        report.status = "unbekannt";
        report.findingCodes.push("faelligkeitsabgleich_unbekannt");
      } else if (f) {
        if (f.zustand === "eingeschraenkt" && report.status !== "unbekannt") report.status = "eingeschraenkt";
        const nichtBestaetigt = f.faelligkeiten.filter(l => !BESTAETIGTE_ABRUFE.has(l.abruf));
        const offen = nichtBestaetigt.filter(l => l.aktuell);
        const kuenftig = offen.filter(l => Date.parse(l.urspruenglichFaelligAm) > inputs.faelligkeitsstichtag).length;
        report.summary = { ...report.summary, faelligkeiten: f.faelligkeiten.length, faelligkeitsluecken: f.luecken.length,
          fehlendeAbrufwege: f.luecken.filter(l => ["abrufweg_nicht_eingeplant", "abrufdefinition_abweichend"].includes(l.grund)).length,
          fehlendePlanpositionen: f.planluecken,
          offeneAbrufbelege: offen.length,
          offeneFaelligeAbrufbelege: offen.length - kuenftig,
          offeneKuenftigeAbrufbelege: kuenftig,
          historischeOffeneAbrufbelege: nichtBestaetigt.length - offen.length,
          verspaeteteFaelligkeiten: f.faelligkeiten.filter(l => l.verspaetet).length };
        report.findingCodes = [...new Set([...f.luecken.map(l => l.grund),
          ...(f.uebergaenge || []).map(u => u.grund), ...report.findingCodes])];
      }
    } catch (error) {
      report = unbekannt(now, error?.zeitbudget ? "pruefung_zeitbudget" : "pruefung_lesefehler");
    }
  }
  // Eine quittierte Teilversorgung wurde abgeschlossen. Ihre eigenständig
  // ermittelte Quellenabdeckung bleibt aussagekräftig.
  const morgenlauf = cronName === "morning-briefing";
  const ausgabeBestaetigt = result?.ausgabeAbgeschlossen === true && result?.lauftelemetrie?.gespeichert === true;
  const quittierterMorgenTeilstand = morgenlauf && ausgabeBestaetigt && result.status === "partial";
  if (result?.bounded === true || (morgenlauf && !ausgabeBestaetigt)
    || (result?.ok === false && !quittierterMorgenTeilstand)) {
    // Historische Messwerte dürfen nach einem abgebrochenen Quellenlauf keine
    // vollständige aktuelle Versorgung bestätigen.
    report = { ...report, status: "unbekannt",
      findingCodes: [...new Set([...(report.findingCodes || []), "quellenlauf_unvollstaendig"])] };
  }
  const warnungen = warnungskarte(report.warnungenNachGrund, report.summary?.warnings);
  const entry = {
    process: PROCESS, runId, mode: cronName,
    startedAt: new Date(started).toISOString(), finishedAt: report.erhobenAm,
    durationMs: Math.max(0, now() - started),
    status: report.status === "unbekannt" ? "blocked" : report.status === "eingeschraenkt" ? "partial" : "success",
    reason: STATUS.has(report.status) ? report.status : "unbekannt",
    telemetrie: { ergebnisse: zaehlerkarte(report.summary), aufloesungen: codekarte(report.findingCodes),
      gruppen: warnungen === null ? null : { warnungen_v1: 1, ...warnungen } }
  };
  let persistenz = { gespeichert: null, vollstaendig: false, grund: "pruefung_speicherzeitbudget" };
  const writeBudget = Math.min(Math.max(0, maxWriteMs), remaining());
  if (writeBudget >= 100) {
    try {
      const saved = await begrenzt(() => storage.recordProcessRun(entry), writeBudget);
      persistenz = { gespeichert: saved?.ok === true, vollstaendig: saved?.vollstaendig === true,
        grund: saved?.ok === true ? null : "pruefung_speicherfehler" };
    } catch (error) {
      // Eine gestartete atomare Quittung kann nach Ablauf noch erfolgreich enden.
      // Deshalb bei Timeout unbekannt, kein behaupteter Schreibfehlschlag.
      if (error?.zeitbudget) require("../betriebsarbeit").unklar();
      persistenz = { gespeichert: error?.zeitbudget ? null : false, vollstaendig: false,
        grund: error?.zeitbudget ? "pruefung_speicherzeitbudget" : "pruefung_speicherfehler" };
    }
  }
  return { ...result, quellenAbdeckung: { ...report, persistenz } };
}

function abdeckungAusProzesslauf(row) {
  if (!row || row.process !== PROCESS) return null;
  const { warnungen_v1: version, ...warnungen } = row.gruppen || {};
  return { erhobenAm: row.finishedAt || row.createdAt || null,
    status: STATUS.has(row.reason) ? row.reason : "unbekannt",
    summary: zaehlerkarte(row.ergebnisse), findingCodes: Object.keys(codekarte(Object.keys(row.aufloesungen || {}))),
    warnungenNachGrund: version === 1 ? warnungskarte(warnungen, row.ergebnisse?.warnings) : null };
}

module.exports = { PROCESS, runQuellenCronMitAbdeckung, abdeckungAusProzesslauf };
