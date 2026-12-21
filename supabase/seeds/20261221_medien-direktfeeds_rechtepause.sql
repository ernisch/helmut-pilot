-- Freigabepflichtige Katalogänderung nach dem gemeinsamen Release.
-- Den zurückgegebenen Zeitstempel der erfolgreichen Transaktion festhalten.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '5s';

do $$
declare
  anzahl integer;
begin
  update public.retrieval_paths as weg
     set status = 'paused', activation_mode = 'manual', updated_at = transaction_timestamp()
    from (values
      ('tagesschau-politik', 'https://www.tagesschau.de/infoservices/alle-meldungen-100~rss2.xml'),
      ('deutschlandfunk-politik', 'https://www.deutschlandfunk.de/nachrichten-100.rss')
    ) as erwartet(quelle, url)
   where weg.id = 'rp-' || erwartet.quelle
     and weg.legacy_source_id = erwartet.quelle and weg.url = erwartet.url
     and weg.method = 'rss' and weg.status = 'healthy' and weg.activation_mode = 'always_on';
  get diagnostics anzahl = row_count;
  if anzahl <> 2 then
    raise exception 'Medien-Direktfeeds: Katalogvorwerte stimmen nicht vollständig überein';
  end if;
end $$;

select id, status, activation_mode, updated_at
  from public.retrieval_paths
 where id in ('rp-tagesschau-politik', 'rp-deutschlandfunk-politik')
 order by id;
commit;
