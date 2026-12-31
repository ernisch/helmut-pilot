"use strict";

// Retention-Unit (synthetisch, ohne Netz/DB): Regeln, Integrität, Schalter.

const {
  planRetention, DATA_CLASSES, RETENTION_FRISTEN, RETENTION_KLASSEN,
  ageDays, retentionExecuteEnabled, retentionAutoEnabled, retentionFenster
} = require("../lib/helmut/retention");

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed += 1; console.log(`PASS  ${name}`); }
  else { failed += 1; console.log(`FAIL  ${name}${detail ? "  — " + detail : ""}`); }
}

const NOW = Date.UTC(2026, 11, 25, 12, 0, 0);
const daysAgo = (d) => new Date(NOW - d * 86400000).toISOString();

const rawDocuments = [
  { id: "rd-old-free", created_at: daysAgo(400) },
  { id: "rd-old-keptko", created_at: daysAgo(400) },
  { id: "rd-old-activeko", created_at: daysAgo(400) },
  { id: "rd-old-openjob", created_at: daysAgo(400) },
  { id: "rd-old-delko", created_at: daysAgo(400) },
  { id: "rd-fresh", created_at: daysAgo(10) },
  ...[29, 30, 31].map((d) => ({ id: `rd-grenze-${d}`, created_at: daysAgo(d) }))
];
const knowledgeObjects = [
  { id: "ko-old", vorgang_id: "vg-old", status: "abgeschlossen", understanding_status: "complete",
    created_at: daysAgo(400), updated_at: daysAgo(10),
    abgeschlossen_am: daysAgo(400), abschluss_beleg: "Amtlicher Abschlussbeleg" },
  { id: "ko-active-old", vorgang_id: "vg-active", status: "neu", understanding_status: "complete",
    created_at: daysAgo(900), updated_at: daysAgo(900) },
  { id: "ko-fresh", vorgang_id: "vg-fresh", status: "neu", understanding_status: "complete",
    created_at: daysAgo(10), updated_at: daysAgo(10) },
  { id: "ko-completed-fresh", vorgang_id: "vg-closed-new", status: "abgeschlossen",
    understanding_status: "complete", created_at: daysAgo(400), updated_at: daysAgo(10),
    abgeschlossen_am: daysAgo(10), abschluss_beleg: "Beleg" },
  ...[89, 90, 91].map((d) => ({ id: `ko-grenze-${d}`, vorgang_id: `vg-grenze-${d}`,
    status: "abgeschlossen", understanding_status: "complete", created_at: daysAgo(400),
    updated_at: daysAgo(400), abgeschlossen_am: daysAgo(d), abschluss_beleg: "Beleg" })),
  { id: "ko-pending-old", vorgang_id: "vg-pending", status: "pending",
    understanding_status: "pending", created_at: daysAgo(400), updated_at: daysAgo(400) },
  { id: "ko-failed-old", vorgang_id: "vg-failed", status: "abgeschlossen",
    understanding_status: "failed", created_at: daysAgo(400), updated_at: daysAgo(400),
    abgeschlossen_am: daysAgo(400), abschluss_beleg: "Beleg" },
  { id: "ko-family-a", vorgang_id: "vg-family", status: "abgeschlossen",
    understanding_status: "complete", created_at: daysAgo(400), updated_at: daysAgo(400),
    abgeschlossen_am: daysAgo(400), abschluss_beleg: "Beleg" },
  { id: "ko-family-b", vorgang_id: "vg-family", status: "neu",
    understanding_status: "complete", created_at: daysAgo(400), updated_at: daysAgo(400) },
  { id: "ko-protected", vorgang_id: "vg-protected", status: "abgeschlossen",
    understanding_status: "complete", created_at: daysAgo(400), updated_at: daysAgo(400),
    abgeschlossen_am: daysAgo(400), abschluss_beleg: "Beleg" },
  { id: "ko-ohne-zeit", vorgang_id: "vg-ohne-zeit", status: "abgeschlossen",
    understanding_status: "complete", created_at: daysAgo(400), updated_at: daysAgo(400) },
  { id: "ko-ohne-beleg", vorgang_id: "vg-ohne-beleg", status: "abgeschlossen",
    understanding_status: "complete", created_at: daysAgo(400), updated_at: daysAgo(400),
    abgeschlossen_am: daysAgo(400), abschluss_beleg: "   " }
];
const koDocumentLinks = [
  { knowledge_object_id: "ko-fresh", raw_document_id: "rd-old-keptko" },
  { knowledge_object_id: "ko-active-old", raw_document_id: "rd-old-activeko" },
  { knowledge_object_id: "ko-old", raw_document_id: "rd-old-delko" },
  { knowledge_object_id: "ko-missing-metadata", raw_document_id: "rd-old-keptko" }
];

const plan = planRetention({
  nowMs: NOW,
  rawDocuments, knowledgeObjects, koDocumentLinks,
  protectedKoIds: ["ko-protected"], protectedRawIds: ["rd-old-openjob"]
});

check("Bericht: Gesamtzahlen korrekt",
  plan.report.rawDocumentsTotal === rawDocuments.length
  && plan.report.knowledgeObjectsTotal === knowledgeObjects.length);
check("KO-Löschung: nur >90 Tage belegt abgeschlossene Vorgänge (Zeitpunkt, nicht updated_at)",
  plan.koToDelete.length === 2 && plan.koToDelete.includes("ko-old")
  && plan.koToDelete.includes("ko-grenze-91")
  && !plan.koToDelete.includes("ko-grenze-89") && !plan.koToDelete.includes("ko-grenze-90"),
  JSON.stringify(plan.koToDelete));
check("Aktiver alter Vorgang bleibt erhalten", !plan.koToDelete.includes("ko-active-old"));
check("Geschützter/abgeschlossener frischer Vorgang bleibt erhalten",
  !plan.koToDelete.includes("ko-protected") && !plan.koToDelete.includes("ko-completed-fresh"));
check("Pending/failed Vorgang bleibt erhalten",
  !plan.koToDelete.includes("ko-pending-old") && !plan.koToDelete.includes("ko-failed-old"));
check("Status allein ohne Abschlusszeitpunkt/Beleg bleibt erhalten",
  !plan.koToDelete.includes("ko-ohne-zeit") && !plan.koToDelete.includes("ko-ohne-beleg"));
check("Vorgangsfamilie mit aktivem Geschwister bleibt erhalten",
  !plan.koToDelete.includes("ko-family-a") && !plan.koToDelete.includes("ko-family-b"));

check("Integrität: rd-old-keptko NICHT gelöscht (an behaltenes KO gebunden)",
  !plan.rawToDelete.includes("rd-old-keptko") && plan.rawBlockedByKeepReference.includes("rd-old-keptko"));
check("Integrität: rd-old-activeko NICHT gelöscht",
  !plan.rawToDelete.includes("rd-old-activeko"));
check("Offener Auftrag schützt Rohdokument", !plan.rawToDelete.includes("rd-old-openjob"));
check("Löschbar: rd-old-free (ungebunden)", plan.rawToDelete.includes("rd-old-free"));
check("Löschbar: rd-old-delko (nur an zu löschendes KO)", plan.rawToDelete.includes("rd-old-delko"));
check("Behalten: frische Rohdokumente", !plan.rawToDelete.includes("rd-fresh")
  && !plan.rawToDelete.includes("rd-grenze-29") && !plan.rawToDelete.includes("rd-grenze-30")
  && plan.rawToDelete.includes("rd-grenze-31"));
check("Integritätszusicherung integrityOk=true", plan.integrityOk === true);
check("Zusicherung: KEIN Löschkandidat an behaltenes KO gebunden",
  plan.rawToDelete.every((rid) => {
    const linkedKept = koDocumentLinks.filter((l) => l.raw_document_id === rid)
      .some((l) => !plan.koToDelete.includes(l.knowledge_object_id));
    return !linkedKept;
  }));

const rawAfter = rawDocuments.filter((d) => !plan.rawToDelete.includes(d.id));
const koAfter = knowledgeObjects.filter((k) => !plan.koToDelete.includes(k.id));
const linksAfter = koDocumentLinks.filter((l) => !plan.koToDelete.includes(l.knowledge_object_id)
  && !plan.rawToDelete.includes(l.raw_document_id));
const plan2 = planRetention({
  nowMs: NOW,
  rawDocuments: rawAfter, knowledgeObjects: koAfter, koDocumentLinks: linksAfter,
  protectedKoIds: ["ko-protected"], protectedRawIds: ["rd-old-openjob"]
});
check("Idempotenz: zweiter Lauf 0 KO-Löschungen", plan2.koToDelete.length === 0);
check("Idempotenz: zweiter Lauf löscht kein behaltenes-referenziertes Dokument",
  !plan2.rawToDelete.includes("rd-old-keptko"));

check("Matrix: raw_documents 30 Tage", DATA_CLASSES.raw_documents.retentionDays === 30);
check("Matrix: knowledge_objects nur abgeschlossen 90 Tage",
  DATA_CLASSES.knowledge_objects.retentionDays === 90 && DATA_CLASSES.knowledge_objects.nurAbgeschlossen === true);
check("Matrix: knowledge_objects als Art. 9 markiert", DATA_CLASSES.knowledge_objects.art9 === true);
check("Matrix: matching_results in der KO-Schutzliste",
  /matching_results/.test(DATA_CLASSES.knowledge_objects.schutz));
check("Matrix: technische Telemetrie 30 Tage",
  DATA_CLASSES.source_crawl_telemetry.retentionDays === 30
  && DATA_CLASSES.gate_shadow_events.retentionDays === 30
  && DATA_CLASSES.process_runs.retentionDays === 30
  && DATA_CLASSES.processRuns.retentionDays === 30
  && DATA_CLASSES.crawl_runs.retentionDays === 30);
check("Matrix: abgeschlossene Aufträge 14 Tage", DATA_CLASSES.helmut_jobs.retentionDays === 14);
check("Matrix: temporäre Zwischenspeicher 7 Tage",
  DATA_CLASSES.helmut_store_quellenplan.retentionDays === 7
  && DATA_CLASSES.helmut_store_bt_originalteil.retentionDays === 7);
check("Matrix: Briefings 90 Tage", DATA_CLASSES.briefings.retentionDays === 90);
check("Matrix: Systemfehler 7 Tage", DATA_CLASSES.systemErrors.retentionDays === 7);
check("Matrix: Kostenbelege 365 Tage",
  DATA_CLASSES.llm_usage.retentionDays === 365 && DATA_CLASSES.llmUsage.retentionDays === 365);
check("Matrix: Provenienz kaskadiert (keine eigene Retention)",
  DATA_CLASSES.ko_document_links.retentionDays === null
  && DATA_CLASSES.document_findings.retentionDays === null);
check("Fristen: Zielwerte konsistent",
  RETENTION_FRISTEN.TECHNIK_TAGE === 30 && RETENTION_FRISTEN.AUFTRAEGE_TAGE === 14
  && RETENTION_FRISTEN.ZWISCHENSPEICHER_TAGE === 7
  && RETENTION_FRISTEN.ROHDOKUMENTE_TAGE === 30
  && RETENTION_FRISTEN.BRIEFINGS_TAGE === 90
  && RETENTION_FRISTEN.VORGANG_ABGESCHLOSSEN_TAGE === 90
  && RETENTION_FRISTEN.FEHLER_TAGE === 7 && RETENTION_FRISTEN.KOSTEN_TAGE === 365);
check("Reihenfolge: KO vor Rohdokument vor Rohstand",
  RETENTION_KLASSEN.indexOf("knowledge_objects") < RETENTION_KLASSEN.indexOf("raw_documents")
  && RETENTION_KLASSEN.indexOf("raw_documents") < RETENTION_KLASSEN.indexOf("helmut_store_rohstand"));

delete process.env.HELMUT_RETENTION_EXECUTE;
delete process.env.HELMUT_RETENTION_AUTO;
check("Löschung default AUS (freigabepflichtig)", retentionExecuteEnabled() === false);
check("Automation default AUS", retentionAutoEnabled() === false
  && retentionFenster(Date.UTC(2026, 11, 25, 1, 0), {}).aktiv === false);
check("Execute allein aktiviert keine Automation", retentionAutoEnabled({ HELMUT_RETENTION_EXECUTE: "on" }) === false);
check("Auto ohne Execute bleibt aus", retentionAutoEnabled({ HELMUT_RETENTION_AUTO: "on" }) === false);
const autoEnv = { HELMUT_RETENTION_AUTO: "on", HELMUT_RETENTION_EXECUTE: "on" };
check("Winter: vor 10:00 Berlin gesperrt", retentionFenster(Date.UTC(2026, 11, 25, 8, 59, 59), autoEnv).aktiv === false);
check("Winter: 10:00 Berlin beginnt bei 09:00 UTC", retentionFenster(Date.UTC(2026, 11, 25, 9), autoEnv).aktiv === true);
check("Winter: ab 12:00 Berlin gesperrt", retentionFenster(Date.UTC(2026, 11, 25, 11), autoEnv).aktiv === false);
check("Morgenfenster 07:00 Berlin aus", retentionFenster(Date.UTC(2026, 11, 25, 6, 0), autoEnv).aktiv === false);
check("Sommer: 10:00 Berlin beginnt bei 08:00 UTC", retentionFenster(Date.UTC(2026, 6, 15, 8), autoEnv).aktiv === true);
check("Sommer: 12:00 Berlin entspricht 10:00 UTC",
  retentionFenster(Date.UTC(2026, 6, 15, 8), autoEnv).endeMs === Date.UTC(2026, 6, 15, 10));
check("Tageskennung Berlin", retentionFenster(Date.UTC(2026, 11, 24, 23, 1), autoEnv).tag === "2026-12-25");
check("ageDays korrekt", Math.round(ageDays(daysAgo(30), NOW)) === 30);

console.log(`\n${passed}/${passed + failed} Retention-Assertions erfolgreich.`);
if (failed > 0) { console.error(`FEHLGESCHLAGEN: ${failed}`); process.exit(1); }
