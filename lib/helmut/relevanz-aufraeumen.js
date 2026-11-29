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
const NICHT_AUFGENOMMEN = "nicht-aufgenommen: warteschlangen-obergrenze";
const MAX_ZEILEN = 200;
// Harte Obergrenze der Warteschlange: Kapazitaet x Relevanzfenster. 1.200 entspricht
// rund 400 Auswertungen/Tag bei 3 Tagen Medienfenster. Alles darueber wird ehrlich als
// "nicht-aufgenommen" geschlossen — dadurch kann die Schlange nie unbegrenzt wachsen.
const OBERGRENZE_STANDARD = 1200;

function obergrenze(env = process.env) {
  const n = Number(env.HELMUT_WARTESCHLANGE_MAX);
  return Number.isSafeInteger(n) && n >= 100 && n <= 20000 ? n : OBERGRENZE_STANDARD;
}

function liste(ids) {
  return ids.map(id => `"${String(id).replace(/["\\]/g, "\\$&")}"`).join(",");
}

// Ein Dokument ohne belegte Quelle wird bewusst wie amtlich behandelt (14 Tage):
// im Zweifel nicht schliessen. Medienfrist nur fuer eine POSITIV bekannte Quelle;
// eine unbekannte Kennung bleibt ebenfalls bei 14 Tagen.
//
// AUSNAHME GOOGLE-NEWS-THEMENSEITEN (Befund 29.11.2026): Der Scheduler baut diese
// Quellen dynamisch als `<profilId>-news...` (scheduler.mandateNewsSources), deshalb
// stehen sie NICHT im statischen Katalog. Sie sind Medien (72 h). Ohne diese Kenntnis
// blieben sie 14 Tage in der Warteschlange und wurden nur ueber die Obergrenze
// geschlossen. Die Profilkennungen kommen vom Aufrufer; fehlen sie, bleibt es bei der
// konservativen 14-Tage-Regel (fail closed, nichts wird vorzeitig geschlossen).
function istProfilNewsquelle(sourceId, profilIds) {
  if (typeof sourceId !== "string" || !sourceId || !Array.isArray(profilIds)) return false;
  // Dieselben Formen wie die kanonische Regel fuer eigene Personendaten
  // (storage.isOwnPersonNewsItem): "<id>-news[-…]" und der relationale Alias
  // "rp-<id>-news[-…]". Kein Praefix-Fehlgriff, weil auf "-news" bzw. "-news-"
  // geprueft wird: Profil "cem" trifft "cem-ince-news…" NICHT.
  return profilIds.some(p => typeof p === "string" && p
    && [`${p}-news`, `rp-${p}-news`].some(muster => sourceId === muster || sourceId.startsWith(muster + "-")));
}
function tageFuer(job, sourceId, profilIds) {
  if (istProfilNewsquelle(sourceId, profilIds)) return R.TAGE_TAGESNACHRICHT;
  if (sourceId === null || sourceId === undefined || sourceId === "") return R.TAGE_AMTLICH;
  const tage = R.fensterTageFuerDokument({ source_id: sourceId }, job.priority);
  if (tage === R.TAGE_AMTLICH) return tage;
  try {
    const bekannt = require("./sources").v1Sources.some(quelle => quelle.id === sourceId);
    return bekannt ? tage : R.TAGE_AMTLICH;
  } catch { return R.TAGE_AMTLICH; }
}

async function lauf({ request, jetztMs = Date.now(), limit = MAX_ZEILEN, cap = obergrenze(), profilIds = [] } = {}) {
  if (typeof request !== "function") throw Error("aufraeumen-anfrage-fehlt");
  if (!Number.isFinite(jetztMs)) throw Error("aufraeumen-zeit-ungueltig");
  const n = Math.max(1, Math.min(Number(limit) || MAX_ZEILEN, MAX_ZEILEN));
  const grenze = new Date(jetztMs - R.TAGE_TAGESNACHRICHT * 86400000).toISOString();
  const jobs = await request("/rest/v1/helmut_jobs?select=id,priority,first_due_at,payload"
    + "&job_type=eq.document_understanding&status=eq.wartend"
    + `&first_due_at=lt.${encodeURIComponent(grenze)}`
    + `&order=first_due_at.asc&limit=${n}`);
  if (!Array.isArray(jobs)) throw Error("aufraeumen-leseantwort");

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
    const tage = Math.max(...kennungen.map(id => tageFuer(job, quellen.get(id), profilIds)));
    return faelligAm < jetztMs - tage * 86400000;
  });

  let geschlossen = 0;
  if (faellig.length) {
    const zeilen = await request(`/rest/v1/helmut_jobs?id=in.(${liste(faellig.map(job => job.id))})&status=eq.wartend`, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        status: "fehlgeschlagen",
        finished_at: new Date(jetztMs).toISOString(),
        last_error: ENDGUELTIG
      })
    });
    geschlossen = Array.isArray(zeilen) ? zeilen.length : 0;
  }
  // Die harte Obergrenze laeuft IMMER — unabhaengig davon, ob etwas abgelaufen ist.
  const obergrenzeErgebnis = await obergrenzeDurchsetzen({ request, jetztMs, limit: n, cap });
  return { geprueft: jobs.length, geschlossen, ...obergrenzeErgebnis };
}

// Harte Obergrenze: liegt die Zahl wartender Verstehensauftraege ueber `cap`, werden die
// am wenigsten wertvollen zuerst geschlossen (niedrigste Prioritaet, dann aelteste).
// Das begrenzt die Warteschlange unabhaengig von Zulaufspitzen — ohne Modellkosten.
async function obergrenzeDurchsetzen({ request, jetztMs, limit, cap }) {
  const zaehlung = await request("/rest/v1/helmut_jobs?select=count"
    + "&job_type=eq.document_understanding&status=eq.wartend");
  const wartend = Array.isArray(zaehlung) && zaehlung[0] ? Number(zaehlung[0].count) : NaN;
  if (!Number.isSafeInteger(wartend) || wartend < 0) throw Error("aufraeumen-zaehlung-unlesbar");
  const ueber = wartend - cap;
  if (ueber <= 0) return { wartend, obergrenzeGeschlossen: 0 };
  const anzahl = Math.min(ueber, limit);
  const kandidaten = await request("/rest/v1/helmut_jobs?select=id"
    + "&job_type=eq.document_understanding&status=eq.wartend"
    + `&order=priority.desc,first_due_at.asc&limit=${anzahl}`);
  if (!Array.isArray(kandidaten)) throw Error("aufraeumen-obergrenze-leseantwort");
  if (!kandidaten.length) return { wartend, obergrenzeGeschlossen: 0 };
  const zeilen = await request(`/rest/v1/helmut_jobs?id=in.(${liste(kandidaten.map(job => job.id))})&status=eq.wartend`, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      status: "fehlgeschlagen",
      finished_at: new Date(jetztMs).toISOString(),
      last_error: NICHT_AUFGENOMMEN
    })
  });
  return { wartend, obergrenzeGeschlossen: Array.isArray(zeilen) ? zeilen.length : 0 };
}

module.exports = { lauf, obergrenze, ENDGUELTIG, NICHT_AUFGENOMMEN, OBERGRENZE_STANDARD, istProfilNewsquelle };
