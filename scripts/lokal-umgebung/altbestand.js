"use strict";

// Erfundener Altbestand für `lauf live-woche --menge`, in der Größenordnung des Betriebs am 01.01.2027.
// Er verteilt sich auf 180 Tage vor der Woche. Inhalte, Adressen (Endung .invalid) und Anbieter gibt es nicht. Kein Thema passt zu den Mandaten.
// Alle Zeilen tragen die Kennung KENNUNG. Die Prüfpunkte zur Woche lassen sie dadurch außen vor.

const KENNUNG = "altbestand", TAGE = 180;
const SOLL = Object.freeze({ dokumente: 50000, vorgaenge: 14000, auftraege: 48000, ablage: 48000 });
const MINDESTGROESSE_MB = 300;

function lege(db, { beginnMs, mandate }) {
  const zeit = (nenner, spalte = "i") => `to_timestamp(${beginnMs / 1000}) - interval '1 hour' - (${spalte}::float8 / ${nenner}) * interval '${TAGE} days'`;
  const thema = "(array['Leuchtturmpflege','Orgelbau','Moorschutz','Glockenguss','Deichwesen','Sternwarten','Bienenweide','Trachtenpflege'])[1 + i % 8]";
  const fuelle = zeichen => `(select string_agg(md5(i::text || '-' || n), '') from generate_series(1, ${Math.ceil(zeichen / 32)}) n)`;
  db.psql(`begin;
    create temp table altvektor on commit drop as select v, (select array_agg(sin(v * 7.13 + n * 1.71))::vector(256) from generate_series(1, 256) n) as e from generate_series(0, 63) v;
    insert into public.raw_documents (id, canonical_url, content_hash, cluster_id, title, summary, url, source_name, source_id, source_type, confidence, link_type, published_at, retrieved_at, document_type, raw, created_at)
      select 'rd-${KENNUNG}-' || i, 'https://${KENNUNG}.invalid/' || i, md5('${KENNUNG}' || i), 'vg-${KENNUNG}-' || (i % ${SOLL.vorgaenge} + 1),
        ${thema} || ' im Ort Nummer ' || i, null, 'https://${KENNUNG}.invalid/' || i, 'Erfundener Anbieter ' || i % 90, '${KENNUNG}-' || i % 90, 'news', 'high', 'direct',
        ${zeit(SOLL.dokumente)}, ${zeit(SOLL.dokumente)}, 'meldung', jsonb_build_object('retrievalPathId', 'rp-${KENNUNG}-' || i % 90, 'fuellung', ${fuelle(1000)}), ${zeit(SOLL.dokumente)}
      from generate_series(1, ${SOLL.dokumente}) i;
    insert into public.knowledge_objects (id, vorgang_id, headline, display_title, was_ist_passiert, warum_wichtig, wer_ist_betroffen, handlungsempfehlung, zeitdruck, confidence_score, source_document_count,
        status, understanding_status, political_level, decision_level, event_type, best_source_url, source_trust, understanding_model, embedding, created_at, updated_at)
      select 'ko-vg-${KENNUNG}-' || i, 'vg-${KENNUNG}-' || i, ${thema} || ' im Ort Nummer ' || i, ${thema} || ' im Ort Nummer ' || i, 'Erfundener Vorgang ' || i || '. ' || ${fuelle(900)}, 'Erfundene Einordnung.',
        'Die in der Quelle genannten Stellen.', 'Beobachten.', 'keiner', 60, 3, 'neu', 'complete', 'kommune', 'kommune', 'sonstiges', 'https://${KENNUNG}.invalid/' || i, 'high', 'erfunden',
        (select e from altvektor where v = i % 64), ${zeit(SOLL.vorgaenge)}, ${zeit(SOLL.vorgaenge)}
      from generate_series(1, ${SOLL.vorgaenge}) i;
    insert into public.ko_document_links (knowledge_object_id, raw_document_id, created_at)
      select 'ko-vg-${KENNUNG}-' || (i % ${SOLL.vorgaenge} + 1), 'rd-${KENNUNG}-' || i, ${zeit(SOLL.dokumente)} from generate_series(1, ${SOLL.dokumente}) i;
    insert into public.matching_results (id, user_id, knowledge_object_id, vorgang_id, similarity, rank, aktuell, created_at, updated_at)
      select 'mr-${KENNUNG}-' || m || '-' || i, m, 'ko-vg-${KENNUNG}-' || i, 'vg-${KENNUNG}-' || i, 0, 999, false, ${zeit(SOLL.vorgaenge)}, ${zeit(SOLL.vorgaenge)}
      from generate_series(1, ${SOLL.vorgaenge}) i, unnest(array[${mandate.map(m => `'${m.id}'`).join(",")}]) m;
    insert into public.helmut_jobs (job_type, idempotency_key, freshness_window, last_seen_window, due_at, first_due_at, first_claimed_at, finished_at, created_at, updated_at, status, attempts, payload)
      select case when i % 3 = 0 then 'document_understanding' else 'source_fetch' end, '${KENNUNG}|' || i, '${KENNUNG}', '${KENNUNG}', z, z, z, z, z, z, 'erledigt', 1,
        jsonb_build_object('url', 'https://${KENNUNG}.invalid/' || i, 'quelle', jsonb_build_object('id', '${KENNUNG}-' || i % 90), 'fuellung', ${fuelle(1000)})
      from (select i, ${zeit(SOLL.auftraege)} as z from generate_series(1, ${SOLL.auftraege}) i) t;
    insert into public.helmut_store (id, data, updated_at)
      select '${KENNUNG}-' || i, jsonb_build_object('fuellung', ${fuelle(6000)}), ${zeit(SOLL.ablage)} from generate_series(1, ${SOLL.ablage}) i;
    commit;`);
  db.psql("analyze");
  return bestand(db);
}

const bestand = db => JSON.parse(db.psql(`select json_build_object('dokumente', (select count(*) from public.raw_documents), 'vorgaenge', (select count(*) from public.knowledge_objects),
  'auftraege', (select count(*) from public.helmut_jobs), 'mb', pg_database_size(current_database()) / 1048576)`));

module.exports = { KENNUNG, SOLL, MINDESTGROESSE_MB, lege, bestand };
