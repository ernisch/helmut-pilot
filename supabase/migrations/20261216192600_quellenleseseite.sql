-- Quellenabgleich: nur den laufenden Bestand und kürzlich fällige oder abgeschlossene Quellen lesen.
-- Die Nutzdaten werden erst für die endgültige Seite vom Heap geladen.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '20s';

create index helmut_jobs_quellenabschluss_lesezeit_idx
  on public.helmut_jobs (greatest(first_due_at, finished_at), id)
  where job_type = 'source_fetch' and status = 'erledigt';

create function public.helmut_quellenfaelligkeiten_leseseite(
  p_ab timestamptz, p_nach uuid default null
)
returns table(
  id uuid, idempotency_key text, tenant_id text, first_due_at timestamptz,
  due_at timestamptz, freshness_window text, priority smallint, status text,
  finished_at timestamptz, last_error text, payload jsonb
)
language sql stable security invoker
set search_path = pg_catalog, pg_temp
as $$
  with kandidaten as materialized (
    select j.id
    from public.helmut_jobs j
    where j.job_type = 'source_fetch' and j.status in ('wartend', 'laeuft', 'fehlgeschlagen')
      and (p_nach is null or j.id > p_nach)
    union all
    select j.id
    from public.helmut_jobs j
    where j.job_type = 'source_fetch' and j.status = 'erledigt'
      and greatest(j.first_due_at, j.finished_at) >= p_ab
      and (p_nach is null or j.id > p_nach)
  ), kennungen as (
    select id from kandidaten order by id limit 500
  )
  select j.id, j.idempotency_key, j.tenant_id, j.first_due_at, j.due_at,
    j.freshness_window, j.priority, j.status, j.finished_at, j.last_error, j.payload
  from kennungen k join public.helmut_jobs j on j.id = k.id order by j.id
$$;

revoke all on function public.helmut_quellenfaelligkeiten_leseseite(timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.helmut_quellenfaelligkeiten_leseseite(timestamptz, uuid) to service_role;
notify pgrst, 'reload schema';
commit;
