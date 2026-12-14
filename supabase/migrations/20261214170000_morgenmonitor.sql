begin;
set local lock_timeout = '5s';

create schema if not exists helmut_morgenmonitor;

-- Nur der Betreiber hinterlegt das belegte Abrechnungsfenster. Kein Seed,
-- keine Monatsannahme und keine automatische Verlängerung.
create table if not exists helmut_morgenmonitor.perioden (
  fenster tstzrange primary key,
  check (not lower_inf(fenster) and not upper_inf(fenster) and lower_inc(fenster) and not upper_inc(fenster)),
  check (upper(fenster) - lower(fenster) between interval '27 days' and interval '33 days'),
  exclude using gist (fenster with &&)
);

create table if not exists helmut_morgenmonitor.abrufe (
  berlin_tag date primary key,
  periode tstzrange not null references helmut_morgenmonitor.perioden(fenster),
  nummer smallint not null check (nummer between 1 and 32),
  angenommen_am timestamptz not null check (periode @> angenommen_am),
  reservierung uuid not null unique default gen_random_uuid(),
  gelesen boolean not null default false,
  unique (periode, nummer),
  check (berlin_tag = (angenommen_am at time zone 'Europe/Berlin')::date)
);

revoke all on schema helmut_morgenmonitor from public, anon, authenticated, service_role;
revoke all on all tables in schema helmut_morgenmonitor from public, anon, authenticated, service_role;

create or replace function helmut_morgenmonitor.reservieren(zeit timestamptz) returns jsonb
language plpgsql set search_path = pg_catalog, pg_temp
as $$
declare
  berlin timestamp := zeit at time zone 'Europe/Berlin';
  aktives_fenster tstzrange;
  naechste_nummer smallint;
  token uuid;
begin
  if berlin::time < time '07:30' then
    return jsonb_build_object('status', 'vor-frist');
  end if;
  select p.fenster into aktives_fenster from helmut_morgenmonitor.perioden p
    where p.fenster @> zeit for update nowait;
  if not found then return jsonb_build_object('status', 'keine-periode'); end if;

  select (coalesce(max(a.nummer), 0) + 1)::smallint into naechste_nummer
    from helmut_morgenmonitor.abrufe a where a.periode = aktives_fenster;
  if naechste_nummer > 32 then return jsonb_build_object('status', 'periodenlimit'); end if;
  insert into helmut_morgenmonitor.abrufe as a (berlin_tag, periode, nummer, angenommen_am)
    values (berlin::date, aktives_fenster, naechste_nummer, zeit)
    on conflict (berlin_tag) do nothing returning a.reservierung into token;
  if not found then return jsonb_build_object('status', 'tageslimit'); end if;
  return jsonb_build_object('status', 'reserviert', 'id', token);
exception when lock_not_available or unique_violation or serialization_failure then
  return jsonb_build_object('status', 'belegt');
end;
$$;

create or replace function public.helmut_morgenmonitor_reservieren() returns jsonb
language sql security definer set search_path = pg_catalog, pg_temp
set lock_timeout = '500ms'
as $$ select helmut_morgenmonitor.reservieren(statement_timestamp()); $$;

-- Ein fehlerhafter oder alter Zeitstempel darf weder Erfolg noch Freigabe belegen.
create or replace function helmut_morgenmonitor.zeitpunkt(wert text) returns timestamptz
language plpgsql immutable set search_path = pg_catalog, pg_temp
as $$
begin
  if length(wert) <= 35 and wert ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?(Z|[+-]\d\d:\d\d)$' then
    return wert::timestamptz;
  end if;
  return null;
exception when data_exception then
  return null;
end
$$;

create or replace function public.helmut_morgenmonitor_lesen(p_reservierung uuid, p_auth_store text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp
set lock_timeout = '500ms'
as $$
declare
  abruf helmut_morgenmonitor.abrufe%rowtype;
  frist timestamptz;
  ergebnis jsonb;
  fehler jsonb;
  queue jsonb;
  analyse_offen boolean;
  laeufe jsonb;
  morgen jsonb;
begin
  -- Vor allen Arbeitsabfragen. Ein bereits konsumierter oder abgelaufener
  -- Beleg kann keinen weiteren Snapshot auslösen.
  update helmut_morgenmonitor.abrufe a set gelesen = true
    where a.reservierung = p_reservierung and not a.gelesen
      and a.periode @> statement_timestamp()
      and statement_timestamp() >= a.angenommen_am
      and statement_timestamp() < a.angenommen_am + interval '30 seconds'
      and a.berlin_tag = (statement_timestamp() at time zone 'Europe/Berlin')::date
    returning a.* into abruf;
  if not found then return jsonb_build_object('status', 'keine-reservierung'); end if;
  frist := (abruf.berlin_tag + time '07:30') at time zone 'Europe/Berlin';

  begin
    select s.data->'systemErrors' into fehler from public.helmut_store s
      where s.id = p_auth_store and length(p_auth_store) <= 100;
    select jsonb_build_object('metrics', jsonb_build_object(
        'wartend', q.wartend, 'laufend', q.laufend, 'aktive_leases', q.aktive_leases,
        'endgueltig_fehler', q.endgueltig_fehler, 'erledigt_im_zeitraum', q.erledigt_im_zeitraum,
        'aeltester_faelliger_s', q.aeltester_faelliger_s, 'max_mandatsalter_s', q.max_mandatsalter_s,
        'aeltester_offener_s', q.aeltester_offener_s, 'max_mandatswartezeit_s', q.max_mandatswartezeit_s,
        'ueberfaellige_mandate_wartezeit', q.ueberfaellige_mandate_wartezeit), 'blockiert', b.blockiert)
      into queue from public.helmut_job_metrics(1440) q cross join public.helmut_jobs_blockiert(2) b;
    select coalesce(bool_or(k.zustand = 'unbekannt' and k.anzahl > 0), false)
      into analyse_offen from public.helmut_verstehen_kennzahlen() k;

    -- Nur Zeit, Zustand und technische Erfolgsmerkmale der beiden Laufklassen.
    select jsonb_object_agg(typ.prozess, x.quittung) into laeufe
      from (values ('warteschlange-crawl'), ('warteschlange-pipeline')) as typ(prozess)
      left join lateral (
        select jsonb_build_object(
          'startedAt', r.started_at, 'createdAt', r.finished_at, 'status', r.status,
          'regulaer', r.run_id ~ '^cron-crawl-\d{14}-[a-z0-9]{1,16}$',
          'abschlussUnauffaellig', r.failed_count = 0 and r.reason is null and r.error_class is null,
          'planungsrestFortsetzbar', r.failed_count = 0 and r.reason = 'planung-zeitbudget-fortsetzbar'
            and r.error_class = 'planung-zeitbudget') as quittung
        from public.process_runs r where r.process = typ.prozess
          and (typ.prozess <> 'warteschlange-crawl' or (r.location = 'hetzner-de' and r.run_id like 'cron-crawl-%'))
        order by r.started_at desc, r.run_id desc limit 1
      ) x on true;

    -- Existierende, vom Morgenlauf zurückgelesene Paketquittungen. Join immer
    -- an den jeweiligen Mandanten und seine exakten Zeilenkennungen binden.
    -- Keine Texte, IDs, Rohdaten oder Fehlermeldungen an den Monitor übertragen.
    with mandate as (
      select m.user_id from public.mandate_profiles m
      where m.geloescht_at is null and m.aktiv is distinct from false
      limit 101
    ), pakete as (
      select p.id is null as fehlt, b.quittungszeit, p.generated_at as paketzeit,
        coalesce(p.payload->>'mandat' = m.user_id
          and p.payload->>'tag' = abruf.berlin_tag::text
          and p.payload->>'inhaltHash' ~ '^[0-9a-f]{64}$'
          and p.payload->>'profilHash' ~ '^[0-9a-f]{64}$'
          and helmut_morgenmonitor.zeitpunkt(p.payload->>'erzeugtAm') = p.generated_at
          and p.generated_at >= (abruf.berlin_tag::timestamp at time zone 'Europe/Berlin')
          and p.generated_at <= b.quittungszeit and b.quittungszeit <= abruf.angenommen_am
          and q.generated_at = b.quittungszeit
          and q.payload->>'tenantId' = m.user_id
          and q.payload->>'berlinTag' = abruf.berlin_tag::text
          and q.payload->'vertragVersion' = '1'::jsonb and q.payload->>'status' = 'erfolg'
          and b.beleg->'version' = '2'::jsonb and b.beleg->>'mandat' = m.user_id
          and b.beleg->>'tag' = abruf.berlin_tag::text and b.beleg->>'paketId' = p.id
          and b.beleg->>'paketHash' = p.payload->>'inhaltHash'
          and b.beleg->>'profilHash' = p.payload->>'profilHash'
          and b.beleg->>'briefingHash' ~ '^[0-9a-f]{64}$'
          and b.beleg->>'briefingHash' = p.payload#>>'{quellenStand,briefingHash}'
          and helmut_morgenmonitor.zeitpunkt(b.beleg->>'paketErzeugtAm') = p.generated_at, false) as gebunden,
        case when b.versorgung->'version' = '1'::jsonb then
          case
            when b.versorgung->>'zustand' = 'offen' then 'offen'
            when b.versorgung->>'zustand' = 'kein-bekannter-rueckstand'
              and b.versorgung#>>'{pflichtAbrufabdeckung,geplant}' ~ '^[1-9][0-9]{0,8}$'
              and b.versorgung#>'{pflichtAbrufabdeckung,geplant}' = b.versorgung#>'{pflichtAbrufabdeckung,bestaetigt}'
            then 'bestaetigt'
          end
        end as quellen
      from mandate m
      left join public.briefings p on p.user_id = m.user_id and p.slot = 'mandatsbriefing'
        and p.id = 'bf-' || m.user_id || '-mandatsbriefing-' || abruf.berlin_tag::text
      left join public.briefings q on q.user_id = m.user_id and q.slot = 'morgenlage'
        and q.id = 'bf-' || m.user_id || '-morgenlage-' || abruf.berlin_tag::text
      cross join lateral (select q.payload->'ausgabeBeleg' as beleg,
        helmut_morgenmonitor.zeitpunkt(q.payload->>'erzeugtAm') as quittungszeit,
        p.payload#>'{briefing,currentHelmutState,versorgung}' as versorgung) b
    ), zaehler as (
      select count(*) as mandate, count(*) filter (where fehlt) as fehlt,
        count(*) filter (where not fehlt and not gebunden) as ungebunden,
        count(*) filter (where gebunden and greatest(quittungszeit, paketzeit) > frist) as verspaetet,
        count(*) filter (where gebunden and quellen = 'offen') as quellen_offen,
        count(*) filter (where gebunden and quellen = 'bestaetigt') as quellen_bestaetigt
      from pakete
    )
    select jsonb_build_object('mandate', z.mandate, 'fehlt', z.fehlt,
      'ungebunden', z.ungebunden, 'verspaetet', z.verspaetet,
      'quellenOffen', z.quellen_offen, 'quellenBestaetigt', z.quellen_bestaetigt,
      'vollstaendigerLauf', exists (
        select from public.process_runs r where r.process = 'briefing-morning'
          and r.status = 'success' and r.target_count = z.mandate
          and r.processed_count = r.target_count and r.failed_count = 0 and r.deferred_count = 0
          and r.started_at >= (abruf.berlin_tag::timestamp at time zone 'Europe/Berlin')
          and r.finished_at between r.started_at and abruf.angenommen_am
      )) into morgen from zaehler z;

    ergebnis := jsonb_build_object('status', 'ok', 'zeit', abruf.angenommen_am,
      'morgen', morgen, 'queue', queue, 'analyseOffen', analyse_offen, 'laeufe', laeufe,
      'serverfehler', case when jsonb_typeof(fehler) = 'array' then exists (
        select from jsonb_array_elements(fehler) as f
        where f->>'scope' in ('server', 'api', 'bootstrap')
          and helmut_morgenmonitor.zeitpunkt(f->>'createdAt') <= abruf.angenommen_am
          and helmut_morgenmonitor.zeitpunkt(f->>'createdAt') >= ((abruf.berlin_tag - 1 + time '07:30') at time zone 'Europe/Berlin')
      ) end);

    -- Vor PostgREST serialisieren. Jede der beiden Datenbankantworten bleibt
    -- zusätzlich weit unter dem gemeinsamen Budget von 4 MiB pro Lauf.
    if octet_length(ergebnis::text) > 4000 then return jsonb_build_object('status', 'antwortlimit'); end if;
    return ergebnis;
  exception when others or query_canceled then
    return jsonb_build_object('status', 'nicht-lesbar');
  end;
end;
$$;

revoke all on all functions in schema helmut_morgenmonitor from public, anon, authenticated, service_role;
revoke all on function public.helmut_morgenmonitor_reservieren() from public, anon, authenticated;
revoke all on function public.helmut_morgenmonitor_lesen(uuid, text) from public, anon, authenticated;
grant execute on function public.helmut_morgenmonitor_reservieren(), public.helmut_morgenmonitor_lesen(uuid, text) to service_role;
commit;
