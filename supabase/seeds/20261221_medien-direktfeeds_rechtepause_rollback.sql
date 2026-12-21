-- Freigabepflichtig. Vor einer Wiederaktivierung Rechte und Betriebszustand prüfen.
-- Mit psql und -v pause_zeit=ZEITSTEMPEL_DER_BESTAETIGTEN_RECHTEPAUSE ausführen.
\set ON_ERROR_STOP on
begin;
set local lock_timeout = '2s';
set local statement_timeout = '5s';
select pg_catalog.set_config('helmut.medien_rechtepause_zeit', :'pause_zeit', true);

do $$
declare
  anzahl integer;
begin
  update public.retrieval_paths as weg
     set status = 'healthy', activation_mode = 'always_on', updated_at = transaction_timestamp()
    from (values
      ('tagesschau-politik', 'https://www.tagesschau.de/infoservices/alle-meldungen-100~rss2.xml'),
      ('deutschlandfunk-politik', 'https://www.deutschlandfunk.de/nachrichten-100.rss')
    ) as erwartet(quelle, url)
   where weg.id = 'rp-' || erwartet.quelle
     and weg.legacy_source_id = erwartet.quelle and weg.url = erwartet.url
     and weg.method = 'rss' and weg.status = 'paused' and weg.activation_mode = 'manual'
     and weg.updated_at = pg_catalog.current_setting('helmut.medien_rechtepause_zeit')::timestamptz;
  get diagnostics anzahl = row_count;
  if anzahl <> 2 then
    raise exception 'Medien-Direktfeeds: Rückweg stimmt mit der bestätigten Pause nicht überein';
  end if;
end $$;

select id, status, activation_mode, updated_at
  from public.retrieval_paths
 where id in ('rp-tagesschau-politik', 'rp-deutschlandfunk-politik')
 order by id;
commit;
