"use strict";

// RAeUMT wartende Verstehensauftraege auf, deren Artikel ausserhalb des Relevanzfensters
// liegen — ohne Modellaufruf und ohne Budgetreservierung (Betreiberentscheidung 29.11.2026).
// Ohne diesen Lauf bleibt der Altbestand liegen, weil der Claim jetzt die frische
// Tagesarbeit zuerst nimmt und alte Auftraege deshalb kaum noch an die Reihe kommen.
//
// Sicherheit:
// * Es werden ausschliesslich wartende Auftraege geschlossen (`status=eq.wartend` auch im
//   PATCH), damit ein gleichzeitiger Claim/Finish nie ueberschrieben wird.
// * Das Fenster ist das LAENGSTE ueber alle Dokumente des Auftrags; geschlossen wird nur,
//   wenn jedes Dokument bestaetigt ausserhalb liegt.
// * Unbekannte Dokumente, fehlende Rohzeilen oder unbestaetigte Daten schliessen NICHTS.

const R = require("./artikel-tagesrelevanz");

const ENDGUELTIG = "nicht-mehr-relevant: ausserhalb-des-relevanzfensters";
const MAX_ZEILEN = 200;

function liste(ids) {
  return ids.map(id => `"${String(id).replace(/["\\]/g, "\\$&")}"`).join(",");
}

// Ein Dokument ohne belegte Quelle wird bewusst wie amtlich behandelt (14 Tage):
// im Zweifel nicht schliessen. Medienfrist nur fuer eine POSITIV bekannte Quelle;
// eine unbekannte Kennung bleibt ebenfalls bei 14 Tagen.
function tageFuer(job, sourceId) {
  if (sourceId === null || sourceId === undefined || sourceId === "") return R.TAGE_AMTLICH;
  const tage = R.fensterTageFuerDokument({ source_id: sourceId }, job.priority);
  if (tage === R.TAGE_AMTLICH) return tage;
  try {
    const bekannt = require("./sources").v1Sources.some(quelle => quelle.id === sourceId);
    return bekannt ? tage : R.TAGE_AMTLICH;
  } catch { return R.TAGE_AMTLICH; }
}

async function lauf({ request, jetztMs = Date.now(), limit = MAX_ZEILEN } = {}) {
  if (typeof request !== "function") throw Error("aufraeumen-anfrage-fehlt");
  if (!Number.isFinite(jetztMs)) throw Error("aufraeumen-zeit-ungueltig");
  const n = Math.max(1, Math.min(Number(limit) || MAX_ZEILEN, MAX_ZEILEN));
  const grenze = new Date(jetztMs - R.TAGE_TAGESNACHRICHT * 86400000).toISOString();
  const jobs = await request("/rest/v1/helmut_jobs?select=id,priority,first_due_at,payload"
    + "&job_type=eq.document_understanding&status=eq.wartend"
    + `&first_due_at=lt.${encodeURIComponent(grenze)}`
    + `&order=first_due_at.asc&limit=${n}`);
  if (!Array.isArray(jobs)) throw Error("aufraeumen-leseantwort");
  if (!jobs.length) return { geprueft: 0, geschlossen: 0 };

  const ids = [...new Set(jobs.flatMap(job => Array.isArray(job.payload?.dokumentIds) ? job.payload.dokumentIds : []))];
  const quellen = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const teil = ids.slice(i, i + 50);
    const rows = await request(`/rest/v1/raw_documents?select=id,source_id&id=in.(${liste(teil)})`);
    if (!Array.isArray(rows)) throw Error("aufraeumen-quellenantwort");
    for (const row of rows) if (row && typeof row.id === "string") quellen.set(row.id, row.source_id ?? null);
  }

  // first_due_at ist der Einreihzeitpunkt: der Artikel ist mindestens so alt.
  const faellig = jobs.filter((job) => {
    const kennungen = Array.isArray(job.payload?.dokumentIds) ? job.payload.dokumentIds : [];
    if (!kennungen.length || kennungen.some(id => !quellen.has(id))) return false;
    const faelligAm = Date.parse(job.first_due_at);
    if (!Number.isFinite(faelligAm)) return false;
    const tage = Math.max(...kennungen.map(id => tageFuer(job, quellen.get(id))));
    return faelligAm < jetztMs - tage * 86400000;
  });
  if (!faellig.length) return { geprueft: jobs.length, geschlossen: 0 };

  const zeilen = await request(`/rest/v1/helmut_jobs?id=in.(${liste(faellig.map(job => job.id))})&status=eq.wartend`, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      status: "fehlgeschlagen",
      finished_at: new Date(jetztMs).toISOString(),
      last_error: ENDGUELTIG
    })
  });
  const geschlossen = Array.isArray(zeilen) ? zeilen.length : 0;
  return { geprueft: jobs.length, geschlossen };
}

module.exports = { lauf, ENDGUELTIG };
