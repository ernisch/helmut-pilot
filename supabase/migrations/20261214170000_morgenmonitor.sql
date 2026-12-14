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

    -- Nur der geschützte App-Server erhält den einzelnen Paketstand und
    -- seine Quittung. Die kanonische Hashprüfung läuft dort mit dem Kundenleser.
    with mandate as (
      select m.user_id, to_jsonb(m) as profil
      from public.mandate_profiles m
      where m.geloescht_at is null and m.aktiv is distinct from false
      limit 101
    ), pakete as (
      select p.id is null as fehlt,
        case when p.id is not null then jsonb_build_object(
          'mandat', m.user_id,
          'zeitGebunden', coalesce(p.generated_at = helmut_morgenmonitor.zeitpunkt(p.payload->>'erzeugtAm')
            and p.generated_at = helmut_morgenmonitor.zeitpunkt(q.payload#>>'{ausgabeBeleg,paketErzeugtAm}')
            and q.generated_at = helmut_morgenmonitor.zeitpunkt(q.payload->>'erzeugtAm')
            and p.generated_at <= q.generated_at and q.generated_at <= abruf.angenommen_am, false),
          'profil', (select jsonb_object_agg(key, value) from jsonb_each(m.profil)
            where key in ('politische_ebene', 'bundesland', 'partei', 'fraktion', 'wahlkreis', 'regierungsrolle',
              'ausschuesse', 'stellvertretende_ausschuesse', 'fachpolitische_schwerpunkte', 'themen_prioritaeten'))
            || jsonb_build_object('profil_extras', (select jsonb_object_agg(key, value)
              from jsonb_each(case when jsonb_typeof(m.profil->'profil_extras') = 'object'
                then m.profil->'profil_extras' else '{}'::jsonb end)
              where key in ('politische_ebene', 'bundesland', 'partei', 'fraktion', 'wahlkreis', 'regierungsrolle',
                'ausschuesse', 'stellvertretende_ausschuesse', 'fachpolitische_schwerpunkte'))),
          'paket', jsonb_build_object('id', p.id, 'user_id', p.user_id, 'slot', p.slot,
            'generated_at', p.generated_at, 'payload', (select jsonb_object_agg(key, value)
              from jsonb_each(case when jsonb_typeof(p.payload) = 'object' then p.payload else '{}'::jsonb end)
              where key in ('version', 'mandat', 'tag', 'erzeugtAm', 'profilHash',
                'profilHashVersion', 'profilwechsel', 'inhaltHash', 'briefing', 'lage', 'lageAnsicht', 'quellenStand'))),
          'quittung', case when q.id is not null then jsonb_build_object('id', q.id, 'user_id', q.user_id,
            'slot', q.slot, 'generated_at', q.generated_at, 'payload', (select jsonb_object_agg(key, value)
              from jsonb_each(case when jsonb_typeof(q.payload) = 'object' then q.payload else '{}'::jsonb end)
              where key in ('tenantId', 'berlinTag', 'vertragVersion', 'status',
                'erzeugtAm', 'ausgabeBeleg'))) end
        ) end as nachweis
      from mandate m
      left join public.briefings p on p.user_id = m.user_id and p.slot = 'mandatsbriefing'
        and p.id = 'bf-' || m.user_id || '-mandatsbriefing-' || abruf.berlin_tag::text
      left join public.briefings q on q.user_id = m.user_id and q.slot = 'morgenlage'
        and q.id = 'bf-' || m.user_id || '-morgenlage-' || abruf.berlin_tag::text
    ), zaehler as (
      select count(*) as mandate, count(*) filter (where fehlt) as fehlt,
        sum(coalesce(octet_length(nachweis::text), 0)) as bytes
      from pakete
    )
    select jsonb_build_object('mandate', z.mandate, 'fehlt', z.fehlt,
      'nachweise', case when z.mandate <= 100 and z.bytes <= 4180000
        then (select coalesce(jsonb_agg(nachweis), '[]'::jsonb) from pakete where not fehlt) end,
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

    -- 4 KiB bleiben für die Reservierungsantwort und die HTTP-Serialisierung frei.
    if octet_length(ergebnis::text) > 4190208 then
      ergebnis := jsonb_set(ergebnis, '{morgen,nachweise}', 'null'::jsonb);
    end if;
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
