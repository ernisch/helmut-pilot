"use strict";
// Pflichtabrufe eines Morgens, unabhängig vom Urteil des Produkts aus der Testdatenbank gelesen. Die Pflichtbereiche
// bestimmt die echte Rechteliste, auch wenn der Prüfstand die Abrufe öffnet. Jeder Prüfstand nennt seine Bereiche selbst.
const assert = require("node:assert/strict");

// Bereiche des synthetischen Fachmandats (Arbeit und Soziales, Wirtschaft und Energie, Digitales und Staatsmodernisierung).
const PFLICHTBEREICHE = Object.freeze([
  "Ausschusstagesordnungen (Arbeit und Soziales)",
  "Ausschusstagesordnungen (Ausschuss für Digitales und Staatsmodernisierung)",
  "Ausschusstagesordnungen (Ausschuss für Wirtschaft und Energie)",
  "Fachberichterstattung (Arbeit und Soziales)",
  "Fachberichterstattung (Ausschuss für Digitales und Staatsmodernisierung)",
  "Fachberichterstattung (Ausschuss für Wirtschaft und Energie)",
  "Fachbezogene Parlamentsvorgänge (Arbeit und Soziales)",
  // Zwei Teile, zwei Wege: Keiner ersetzt den anderen. Der Prüfstand öffnet die Textrechte, deshalb fehlt hier „nur Überschriften“.
  "Mitteilungen der Bundesregierung (Bund Basis): Texte der Pressemitteilungen",
  "Mitteilungen der Bundesregierung (Bund Basis): übrige Meldungen",
  "Parlamentarische Vorgänge und Drucksachen (Bund Basis)",
  "Plenartagesordnungen (Bund Basis)",
  "Sitzungskalender (Bund Basis)"
]);
// Erlaubte Wege, die den Terminwegen und DIP für diese Bereiche noch fehlen.
const PFLICHTWEGE = Object.freeze(["rp-bundesregierung", "rp-" + require("../../lib/helmut/quellen-bundesregierung-govdata").ID,
  require("../../lib/helmut/quellen-wirtschaftsdienst").PATH_ID, "rp-fach-irights-rss"]);
const BELEGT = new Set(["keine-funde", "rohfassungen", "terminstand", "faktenstand", "bestaetigt_unveraendert"]);

async function pflichtabrufe(db, { profil, schnitt }) {
  const { planFuerMandat } = require("../../lib/helmut/morgen-abdeckung");
  const { belegGueltig } = require("../../lib/helmut/quellen-faelligkeit");
  const katalog = await db.storage.listSourceArchitectureRows();
  const plan = planFuerMandat(profil, katalog) || [];
  const seit = Date.parse(require("../../lib/helmut/briefing-frische").frischeFenster({ jetzt: new Date(schnitt), env: process.env }).start);
  const ids = [...new Set(plan.flatMap(b => b.pfade.map(p => p.id)))];
  for (const id of ids) assert.match(id, /^[a-z0-9-]+$/);
  const rows = !ids.length ? [] : JSON.parse(db.psql(`select coalesce(json_agg(to_json(t)), '[]') from (
    select coalesce(j.payload#>>'{quelle,retrievalPathId}', 'rp-' || (j.payload#>>'{quelle,id}')) as weg,
      j.id, j.tenant_id, j.first_due_at, j.payload, j.status, b.data,
      (select count(*) from jsonb_array_elements(coalesce(b.data#>'{ergebnis,analyse}', '[]'::jsonb)
        || coalesce(b.data#>'{ergebnis,eingangsfehler}', '[]'::jsonb)) a
        left join public.helmut_jobs d on d.id::text = a->>'jobId' where d.status is distinct from 'erledigt') as offene_analysen,
      (select count(*) from jsonb_array_elements(coalesce(b.data#>'{ergebnis,analyse}', '[]'::jsonb)
        || coalesce(b.data#>'{ergebnis,eingangsfehler}', '[]'::jsonb)) a
        join public.helmut_jobs d on d.id::text = a->>'jobId' where d.status = 'erledigt') as fertige_analysen
    from public.helmut_jobs j left join public.helmut_store b on b.id = 'main-quellenfaelligkeit-' || j.id
    where j.job_type = 'source_fetch' and j.tenant_id is null
      and j.first_due_at >= to_timestamp(${seit / 1000}) and j.first_due_at <= to_timestamp(${schnitt / 1000})
      and coalesce(j.payload#>>'{quelle,retrievalPathId}', 'rp-' || (j.payload#>>'{quelle,id}')) in (${ids.map(id => `'${id}'`).join(",")})) t`));
  const belegt = (row, ausschuss) => row.status === "erledigt" && row.data && Number(row.offene_analysen) === 0
    && BELEGT.has(row.data.ergebnis?.art) && Date.parse(row.data.bestaetigtAm) <= schnitt
    && belegGueltig(row.data, { id: row.id, tenantId: row.tenant_id, firstDueAt: row.first_due_at, payload: row.payload })
    && (!ausschuss || row.data.ergebnis.dipAusschuesse?.some(a => a.ausschuss === ausschuss && a.geliefert === a.ueberwiesen));
  const offen = plan.filter(({ pfade, dipAusschuss }) => {
    const wege = pfade.map(({ id }) => ({ id, row: rows.filter(r => r.weg === id)
      .sort((a, b) => Date.parse(b.first_due_at) - Date.parse(a.first_due_at))[0] })).filter(w => w.row);
    // Hängt auf einem Weg des Bereichs ein gefundener Artikel, ersetzt ein leerer Feed diesen Inhalt nicht.
    const artikelOffen = wege.some(({ row }) => Number(row.offene_analysen) > 0);
    return !wege.some(({ id, row }) => belegt(row, id === "rp-dip" ? dipAusschuss : null)
      && (!artikelOffen || row.data.ergebnis.art === "terminstand" || Number(row.fertige_analysen) > 0));
  }).map(b => b.name).sort();
  return { bereiche: plan.map(b => b.name).sort(), geplant: plan.length, bestaetigt: plan.length - offen.length, offen };
}

module.exports = { PFLICHTBEREICHE, PFLICHTWEGE, pflichtabrufe };
