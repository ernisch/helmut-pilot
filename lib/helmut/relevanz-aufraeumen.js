"use strict";

// RAeUMT wartende Verstehensauftraege auf, deren Artikel ausserhalb des Relevanzfensters
// liegen — ohne Modellaufruf und ohne Budgetreservierung (Betreiberentscheidung 29.11.2026).
// Ohne diesen Lauf bleibt der Altbestand liegen, weil der Claim jetzt die frische
// Tagesarbeit zuerst nimmt und alte Auftraege deshalb kaum noch an die Reihe kommen.
//
// Sicherheit: Es werden ausschliesslich Aufforderungen (PATCH Status) geschrieben.
// Unbestaetigte Publikationsdaten schliessen nichts; amtliche Quellen behalten 14 Tage.

const R = require("./artikel-tagesrelevanz");

const ENDGUELTIG = "nicht-mehr-relevant: ausserhalb-des-relevanzfensters";

function liste(ids) {
  return ids.map(id => `"${String(id).replace(/["\\]/g, "\\$&")}"`).join(",");
}

async function lauf({ request, jetztMs = Date.now(), limit = 200 } = {}) {
  if (typeof request !== "function") throw Error("aufraeumen-anfrage-fehlt");
  if (!Number.isFinite(jetztMs)) throw Error("aufraeumen-zeit-ungueltig");
  const n = Math.max(1, Math.min(Number(limit) || 200, 500));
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
    const id = Array.isArray(job.payload?.dokumentIds) ? job.payload.dokumentIds[0] : null;
    const tage = R.fensterTageFuerDokument({ source_id: quellen.get(id) ?? null }, job.priority);
    return Date.parse(job.first_due_at) < jetztMs - tage * 86400000;
  });
  if (!faellig.length) return { geprueft: jobs.length, geschlossen: 0 };

  await request(`/rest/v1/helmut_jobs?id=in.(${liste(faellig.map(job => job.id))})`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      status: "fehlgeschlagen",
      finished_at: new Date(jetztMs).toISOString(),
      last_error: ENDGUELTIG
    })
  });
  return { geprueft: jobs.length, geschlossen: faellig.length };
}

module.exports = { lauf, ENDGUELTIG };
