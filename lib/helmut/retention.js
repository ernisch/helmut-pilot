"use strict";

const { berlinZeitpunkt } = require("./briefing-frische");

// Retention (25.12.2026): Telemetrie 30 T · Aufträge 14 T · Zwischenspeicher 7 T ·
// Rohdokumente 30 T · Briefings 90 T · belegt abgeschlossene Vorgänge 90 T nach
// Abschluss · aktive unbegrenzt · Quellenbelege solange nötig · Fehler 7 T ·
// Kosten 365 T (Auth-`llmUsage` per CAS altersbereinigt, Ring bleibt). Schutzregeln
// gehen vor. KRITISCH: raw_documents kaskadiert auf Links/Findings und ist nur
// löschbar, wenn überaltert UND an kein behaltenes KO gebunden (Recheck im DELETE).
// Matrix unten; Begründung in docs/betrieb/aufbewahrung-loeschung.md.
const DATA_CLASSES = {
  raw_documents: {
    klasse: "quellen-inhalt-minimiert", art9: false, retentionDays: 30,
    loeschung: "purge-wenn-nicht-referenziert-und-kein-offener-auftrag",
    schutz: "keine-links-zu-behaltenen-kos; keine-offenen-auftraege; keine-quellenfassung; quellenbelege"
  },
  knowledge_objects: {
    klasse: "politische-analyse", art9: true, retentionDays: 90, nurAbgeschlossen: true,
    loeschung: "purge-nur-belegt-abgeschlossen-nach-90-tagen-kaskade",
    schutz: "aktive-vorgaenge-unbegrenzt; abgeschlossen_am+abschluss_beleg-pflicht; geschuetzte-quellenfassungen; ko-relationen; nutzerbindung(decisions,topic_memory,interactions,office_outputs,matching_results)"
  },
  ko_document_links: {
    klasse: "provenienz-ableitung", art9: false, retentionDays: null,
    loeschung: "kaskade-mit-parent",
    schutz: "folgt-behaltenem-ko-und-geschuetzter-quellenfassung"
  },
  document_findings: {
    klasse: "provenienz-ableitung", art9: false, retentionDays: null,
    loeschung: "kaskade-mit-parent",
    schutz: "folgt-raw-document"
  },
  source_crawl_telemetry: {
    klasse: "technische-telemetrie", art9: false, retentionDays: 30,
    loeschung: "purge-nach-alter", schutz: "technische-grenze"
  },
  gate_shadow_events: {
    klasse: "technische-telemetrie", art9: false, retentionDays: 30,
    loeschung: "purge-nach-alter",
    schutz: "technische-grenze; alte drain-bewertung-ehrlich-unbewertet"
  },
  crawl_runs: {
    klasse: "technische-telemetrie", art9: false, retentionDays: 30,
    loeschung: "purge-nach-alter", schutz: "technische-grenze"
  },
  helmut_jobs: {
    klasse: "abgeschlossene-technische-auftraege", art9: false, retentionDays: 14,
    loeschung: "purge-nur-status-erledigt",
    schutz: "wartend/laeuft/fehlgeschlagen-unbegrenzt; outbox-kaskade"
  },
  helmut_job_outbox: {
    klasse: "versandabsichten", art9: false, retentionDays: 14,
    loeschung: "kaskade-mit-auftrag", schutz: "offene-auftraege"
  },
  systemErrors: {
    klasse: "technische-fehler-metadaten", art9: false, retentionDays: 7,
    loeschung: "ring-gedeckelt-und-alter", schutz: "fehlerbelege-kurzfristig"
  },
  processRuns: {
    klasse: "technische-telemetrie", art9: false, retentionDays: 30,
    loeschung: "ring-gedeckelt-und-alter", schutz: "laufende-laeufe"
  },
  process_runs: {
    klasse: "technische-telemetrie", art9: false, retentionDays: 30,
    loeschung: "purge-nach-alter", schutz: "status-running-und-aktuelle-laufquittungen"
  },
  llmUsage: {
    klasse: "kosten-audit", art9: false, retentionDays: 365,
    loeschung: "ring-gedeckelt-und-alter-cas",
    schutz: "kostenkontrolle; testkosten-auftrag-unveraendert; rechnungen-ausserhalb-der-db"
  },
  llm_usage: {
    klasse: "kosten-audit", art9: false, retentionDays: 365,
    loeschung: "purge-nach-alter", schutz: "kostenkontrolle; rechnungen-ausserhalb-der-db"
  },
  briefings: {
    klasse: "nutzer-ausgabe", art9: true, retentionDays: 90,
    loeschung: "purge-nach-alter", schutz: "mandantentrennung; aktuelle-zeilen"
  },
  verstehen_artikelinhalte: {
    klasse: "temporaere-artikelinhalte", art9: true, retentionDays: 30,
    loeschung: "inhalt-leeren-nach-30-tagen-in-terminalem-zustand",
    schutz: "offene/reservierte/unbekannte-reservierungen-unbegrenzt; verworfene_artikelinhalte-fingerabdruecke-bleiben"
  },
  helmut_verstehen_reservierungen: {
    klasse: "cas-reservierung", art9: false, retentionDays: null,
    loeschung: "keine-zeilenloeschung", schutz: "unbekannt/offen/reserviert/modell-laeuft; kostenbelege"
  },
  helmut_store_rohstand: {
    klasse: "quellenbeleg-archiv", art9: false, retentionDays: 30,
    loeschung: "purge-nur-unreferenziert-und-ohne-rohdokument",
    schutz: "helmut_ko_quellenfassungen; erhaltene-rohdokumente; offene-auftraege"
  },
  helmut_store_quellenplan: {
    klasse: "temporaerer-tagesplan", art9: false, retentionDays: 7,
    loeschung: "purge-nur-fertig-nach-7-tagen", schutz: "offene-plaene"
  },
  helmut_store_dipstand: {
    klasse: "quellenbeleg-dip", art9: false, retentionDays: 30,
    loeschung: "purge-nur-ueberholte-staende",
    schutz: "juengster-stand-je-vorgang; offene-auftraege"
  },
  helmut_store_dipverkuendung: {
    klasse: "quellenbeleg-dip", art9: false, retentionDays: 30,
    loeschung: "purge-nur-verwaist-nach-30-tagen",
    schutz: "zugehoeriger-dipstand"
  },
  helmut_store_bt_terminstand: {
    klasse: "quellenbeleg-bundestag", art9: false, retentionDays: 30,
    loeschung: "purge-nur-ueberholte-staende",
    schutz: "juengster-stand-je-quelle; offene-auftraege"
  },
  helmut_store_bt_originalteil: {
    klasse: "temporaerer-teilbeleg", art9: false, retentionDays: 7,
    loeschung: "purge-nur-ohne-offenen-auftrag-der-quelle",
    schutz: "offene-auftraege; erhaltene-quellenbelege"
  },
  helmut_store_bt_listennachweis: {
    klasse: "quellenbeleg-bundestag", art9: false, retentionDays: 30,
    loeschung: "purge-nur-verwaist", schutz: "zugehoeriger-terminstand"
  },
  helmut_store_quellenfaelligkeit: {
    klasse: "laufbezogener-quellenbeleg", art9: false, retentionDays: 30,
    loeschung: "purge-nur-ohne-auftrag", schutz: "vorhandene-auftraege; laufquittungen"
  },
  helmut_store_artikelkontext: {
    klasse: "quellenbeleg-artikelkontext", art9: false, retentionDays: 30,
    loeschung: "purge-nur-belegte-ohne-rohdokument",
    schutz: "vorhandene-rohdokumente; offene-auftraege; negative-belege"
  }
};

const RETENTION_FRISTEN = Object.freeze({
  TECHNIK_TAGE: 30,
  AUFTRAEGE_TAGE: 14,
  ZWISCHENSPEICHER_TAGE: 7,
  ROHDOKUMENTE_TAGE: 30,
  BRIEFINGS_TAGE: 90,
  VORGANG_ABGESCHLOSSEN_TAGE: 90,
  FEHLER_TAGE: 7,
  KOSTEN_TAGE: 365
});

function ageDays(iso, nowMs) {
  const t = Date.parse(iso || "");
  if (!Number.isFinite(t)) return null;
  return (nowMs - t) / 86400000;
}

// Planung aus MINIMIERTEN Metadaten (kein Volltext); SQL prüft erneut.
function planRetention(input = {}) {
  const nowMs = Number(input.nowMs) || Date.parse(input.now || "") || 0;
  const rawRetentionDays = Number.isFinite(input.rawRetentionDays) ? input.rawRetentionDays : DATA_CLASSES.raw_documents.retentionDays;
  const koRetentionDays = Number.isFinite(input.koRetentionDays) ? input.koRetentionDays : DATA_CLASSES.knowledge_objects.retentionDays;

  const rawDocuments = Array.isArray(input.rawDocuments) ? input.rawDocuments : [];
  const knowledgeObjects = Array.isArray(input.knowledgeObjects) ? input.knowledgeObjects : [];
  const links = Array.isArray(input.koDocumentLinks) ? input.koDocumentLinks : [];
  const protectedKoIds = new Set(Array.isArray(input.protectedKoIds) ? input.protectedKoIds.filter((v) => typeof v === "string") : []);
  const protectedRawIds = new Set(Array.isArray(input.protectedRawIds) ? input.protectedRawIds.filter((v) => typeof v === "string") : []);
  const koById = new Map(knowledgeObjects.filter((k) => k && typeof k.id === "string").map((k) => [k.id, k]));

  // KOs nur belegt abgeschlossen (status/abgeschlossen_am/beleg/complete) >90 T.
  const koDeleteSet = new Set(
    knowledgeObjects
      .filter((k) => {
        if (!k || typeof k.id !== "string" || !k.id.trim()) return false;
        if (k.status !== "abgeschlossen") return false;
        if (k.understanding_status && k.understanding_status !== "complete") return false;
        if (protectedKoIds.has(k.id)) return false;
        if (typeof k.abschluss_beleg !== "string" || !k.abschluss_beleg.trim()) return false;
        const a = ageDays(k.abgeschlossen_am, nowMs);
        return a != null && a > koRetentionDays;
      })
      .map((k) => k.id)
  );
  // Familie nur gemeinsam löschen.
  for (const id of [...koDeleteSet]) {
    const ko = koById.get(id);
    if (!ko) continue;
    const andere = knowledgeObjects.some((o) => o && o.id !== id && o.vorgang_id &&
      o.vorgang_id === ko.vorgang_id && !koDeleteSet.has(o.id));
    if (andere) koDeleteSet.delete(id);
  }

  const linkedKosByRaw = new Map();
  for (const l of links) {
    const rid = l && l.raw_document_id, kid = l && l.knowledge_object_id;
    if (!rid) continue;
    if (!linkedKosByRaw.has(rid)) linkedKosByRaw.set(rid, new Set());
    linkedKosByRaw.get(rid).add(kid);
  }

  // raw_documents: überaltert UND an kein behaltenes KO gebunden.
  const rawToDelete = [];
  const rawBlockedByKeepReference = [];
  for (const d of rawDocuments) {
    const a = ageDays(d && d.created_at, nowMs);
    if (a == null || a <= rawRetentionDays) continue;
    if (protectedRawIds.has(d.id)) continue;
    const linkedKos = linkedKosByRaw.get(d.id) || new Set();
    const referencedByKept = [...linkedKos].some((kid) => !koDeleteSet.has(kid));
    if (referencedByKept) { rawBlockedByKeepReference.push(d.id); continue; }
    rawToDelete.push(d.id);
  }

  const koToDelete = [...koDeleteSet];

  return {
    rawRetentionDays, koRetentionDays,
    rawToDelete, koToDelete,
    rawBlockedByKeepReference,
    report: {
      rawDocumentsTotal: rawDocuments.length,
      knowledgeObjectsTotal: knowledgeObjects.length,
      rawToDelete: rawToDelete.length,
      koToDelete: koToDelete.length,
      rawBlockedByKeepReference: rawBlockedByKeepReference.length,
      koProtectedActive: knowledgeObjects.length - koToDelete.length
    },
    integrityOk: rawToDelete.every((rid) => {
      const linkedKos = linkedKosByRaw.get(rid) || new Set();
      return ![...linkedKos].some((kid) => !koDeleteSet.has(kid));
    })
  };
}

function flagOn(value) {
  return ["1", "true", "on", "yes", "ja"].includes(String(value || "").trim().toLowerCase());
}

function retentionExecuteEnabled(env = process.env) {
  return flagOn(env && env.HELMUT_RETENTION_EXECUTE);
}

function retentionAutoEnabled(env = process.env) {
  return flagOn(env && env.HELMUT_RETENTION_AUTO) && retentionExecuteEnabled(env);
}

// Worker-Vorwahl. Verbindlich sind Berliner Tag und Zeit der Datenbank.
function retentionFenster(nowMs = Date.now(), env = process.env) {
  if (!(env === undefined || env === null || retentionAutoEnabled(env))) {
    return { aktiv: false, tag: null, endeMs: null, grund: "auto-aus" };
  }
  const teile = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit"
  }).formatToParts(new Date(nowMs));
  const wert = (typ) => teile.find((p) => p.type === typ)?.value;
  const tag = `${wert("year")}-${wert("month")}-${wert("day")}`;
  const stunde = Number(wert("hour")), minute = Number(wert("minute"));
  if (!Number.isFinite(stunde) || !Number.isFinite(minute) || !tag) return { aktiv: false, tag: null, endeMs: null, grund: "zeit-unbestimmt" };
  const aktiv = stunde >= 10 && stunde < 12;
  const ende = aktiv ? berlinZeitpunkt(tag, 12, 0) : null;
  return { aktiv, tag, endeMs: ende ? ende.getTime() : null,
    grund: aktiv ? "telemetriefenster" : "ausserhalb-telemetriefenster" };
}

// Reihenfolge: KO vor Rohdokument vor Quellenbelegen.
const RETENTION_KLASSEN = Object.freeze([
  "source_crawl_telemetry",
  "gate_shadow_events",
  "process_runs",
  "crawl_runs",
  "erledigte_auftraege",
  "briefings",
  "llm_usage",
  "verstehen_artikelinhalte",
  "helmut_store_quellenplan",
  "helmut_store_bt_originalteil",
  "knowledge_objects",
  "raw_documents",
  "helmut_store_rohstand",
  "helmut_store_dipstand",
  "helmut_store_dipverkuendung",
  "helmut_store_bt_terminstand",
  "helmut_store_bt_listennachweis",
  "helmut_store_quellenfaelligkeit",
  "helmut_store_artikelkontext"
]);

module.exports = {
  DATA_CLASSES, RETENTION_FRISTEN, RETENTION_KLASSEN,
  ageDays, planRetention,
  retentionExecuteEnabled, retentionAutoEnabled, retentionFenster,
  flagOn
};
