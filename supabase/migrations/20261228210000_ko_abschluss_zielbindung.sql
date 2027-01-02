begin;
create or replace function helmut_authz.ko_abschluss_kern(
  p_trockenlauf boolean,
  p_max_vorgaenge integer,
  p_store_id text,
  p_ziel text,
  p_erwartet text
)
returns table(
  trockenlauf boolean,
  vorgang_id text,
  geaenderte_zeilen integer,
  abschluss_beleg text,
  regel text,
  bindung text
)
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_trocken boolean := coalesce(p_trockenlauf, true);
  v_max integer;
  v_store text := btrim(coalesce(p_store_id, ''));
  v_kandidaten text[];
  v_vid text;
  v_ko_ids text[];
  v_raw_ids text[];
  v_gesamt_ko integer;
  v_ergebnisse integer := 0;
  v_rows integer;
  v_rec record;
  v_raw record;
  v_ref jsonb;
  v_familie_ok boolean;
  v_dip_ids text[];
  v_dip_typen jsonb;
  v_ko_mit_dip text[];
  v_dip_id text;
  v_ref_id text;
  v_beleg_teil text;
  v_belege text[];
  v_beleg text;
  v_bindung text;
begin
  if p_ziel is not null and (btrim(p_ziel) <> p_ziel or length(p_ziel) not between 1 and 200 or p_ziel ~ '[[:cntrl:]]' or (not v_trocken and coalesce(p_erwartet,'') !~ '^[a-f0-9]{64}$')) then raise exception 'ko-abschluss: ziel-oder-bindung'; end if;
  if p_ziel is not null and not v_trocken and current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'ko-abschluss: transaktionsisolation';
  end if;
  if p_max_vorgaenge is null or p_max_vorgaenge < 1 or p_max_vorgaenge > 100 then
    raise exception 'helmut_ko_automatisch_abschliessen: max-vorgaenge';
  end if;
  v_max := p_max_vorgaenge;
  if v_store = '' or v_store !~ '^[A-Za-z0-9_-]{1,100}$' or position('-p-' in v_store) > 0 then
    raise exception 'helmut_ko_automatisch_abschliessen: store-id-ungueltig';
  end if;

  if not v_trocken then
    perform set_config('lock_timeout', '2s', true);
    perform pg_advisory_xact_lock(7420261226::bigint);
    perform pg_advisory_xact_lock(7420261227::bigint);
    lock table public.helmut_verstehen_reservierungen in share mode;
    lock table public.ko_document_links in share mode;
    lock table public.ko_relations in share mode;
    lock table public.raw_documents in share mode;
    lock table public.helmut_store in share mode;
    lock table public.decisions in share mode;
    lock table public.topic_memory in share mode;
    lock table public.interactions in share mode;
    lock table public.office_outputs in share mode;
    lock table public.matching_results in share mode;
    lock table public.helmut_jobs in share mode;
    lock table public.knowledge_objects in share mode;
  end if;

  -- Nur Familien mit gueltigem DIP-Vorgangsbezug; alle KOs der Familie muessen
  -- die Basiskriterien erfuellen. Die tieferen Pruefungen folgen je Familie.
  select coalesce(array_agg(t.vorgang_id order by t.vorgang_id), '{}'::text[])
    into v_kandidaten
    from (
      select k.vorgang_id
        from public.knowledge_objects k
       where (p_ziel is null or k.vorgang_id = p_ziel)
         and exists (
         select 1
           from public.ko_document_links l
           join public.raw_documents r on r.id = l.raw_document_id
          where l.knowledge_object_id = k.id
            and r.source_id = 'dip'
            and r.raw ? 'helmutDipQuellfelder'
            and jsonb_typeof(r.raw->'helmutDipQuellfelder') = 'object'
            and r.raw->'helmutDipQuellfelder'->>'version' = '2'
            and jsonb_typeof(r.raw->'helmutDipQuellfelder'->'vorgangsbezug') = 'array'
            and jsonb_array_length(r.raw->'helmutDipQuellfelder'->'vorgangsbezug') between 1 and 20
       )
       group by k.vorgang_id
      having bool_and(k.status in ('neu', 'update', 'beobachtung')
        and k.understanding_status = 'complete'
        and k.deadline is null
        and k.abgeschlossen_am is null
        and k.abschluss_beleg is null
        and k.abschluss_automatik is null
        and k.abschluss_korrigiert_am is null
        and k.abschluss_korrektur_grund is null)
    ) t;

  foreach v_vid in array v_kandidaten loop
    exit when v_ergebnisse >= v_max;

    v_ko_ids := '{}'::text[];
    if v_trocken then
      select coalesce(array_agg(k.id order by k.id), '{}'::text[])
        into v_ko_ids
        from public.knowledge_objects k
       where k.vorgang_id = v_vid;
    else
      for v_rec in
        select k.id
          from public.knowledge_objects k
         where k.vorgang_id = v_vid
         order by k.id
         for update of k skip locked
      loop
        v_ko_ids := array_append(v_ko_ids, v_rec.id);
      end loop;
    end if;
    if cardinality(v_ko_ids) = 0 then
      continue;
    end if;
    select count(*)
      into v_gesamt_ko
      from public.knowledge_objects k
     where k.vorgang_id = v_vid;
    if v_gesamt_ko <> cardinality(v_ko_ids) then
      continue;
    end if;

    if exists (
      select 1
        from public.knowledge_objects k
       where k.id = any(v_ko_ids)
         and (k.status not in ('neu', 'update', 'beobachtung')
           or k.understanding_status is distinct from 'complete'
           or k.deadline is not null
           or k.abgeschlossen_am is not null
           or k.abschluss_beleg is not null
           or k.abschluss_automatik is not null
           or k.abschluss_korrigiert_am is not null
           or k.abschluss_korrektur_grund is not null)
    ) then
      continue;
    end if;

    if exists (
      select 1
        from public.helmut_verstehen_reservierungen rv
       where rv.vorgang_id = v_vid
         and rv.zustand is distinct from 'fertig'
    ) then
      continue;
    end if;

    if exists (
      select 1
        from public.helmut_ko_quellenfassungen q
       where q.knowledge_object_id = any(v_ko_ids)
    ) then
      continue;
    end if;

    if exists (
         select 1 from public.decisions d
          where d.knowledge_object_id = any(v_ko_ids) or d.vorgang_id = v_vid
       )
       or exists (
         select 1 from public.topic_memory t
          where t.knowledge_object_id = any(v_ko_ids) or t.vorgang_id = v_vid
       )
       or exists (
         select 1 from public.interactions i
          where i.knowledge_object_id = any(v_ko_ids)
       )
       or exists (
         select 1 from public.office_outputs o
          where o.knowledge_object_id = any(v_ko_ids)
       )
       or exists (
         select 1 from public.matching_results m
          where m.knowledge_object_id = any(v_ko_ids) or m.vorgang_id = v_vid
       ) then
      continue;
    end if;

    if exists (
      select 1
        from public.ko_relations rel
       where (rel.from_ko_id = any(v_ko_ids) or rel.to_ko_id = any(v_ko_ids))
         and not (rel.from_ko_id = any(v_ko_ids) and rel.to_ko_id = any(v_ko_ids))
    ) then
      continue;
    end if;

    select coalesce(array_agg(distinct l.raw_document_id order by l.raw_document_id), '{}'::text[])
      into v_raw_ids
      from public.ko_document_links l
     where l.knowledge_object_id = any(v_ko_ids);

    if exists (
      select 1
        from public.helmut_jobs j
       where j.status <> 'erledigt'
         and (position(v_vid in j.payload::text) > 0
           or exists (
             select 1 from unnest(v_ko_ids) x(id)
              where position(x.id in j.payload::text) > 0
           )
           or exists (
             select 1 from unnest(v_raw_ids) x(id)
              where position(x.id in j.payload::text) > 0
           ))
    ) then
      continue;
    end if;

    -- Amtliche DIP-Bezuege: JEDES DIP-Dokument muss gueltige Vorgangsbezuege
    -- tragen; jeder referenzierte Vorgang braucht einen gueltigen Endbeleg mit
    -- passendem Vorgangstyp, und jedes KO der Familie braucht einen gueltigen
    -- DIP-Bezug.
    v_dip_ids := '{}'::text[];
    v_dip_typen := '{}'::jsonb;
    v_ko_mit_dip := '{}'::text[];
    v_familie_ok := true;
    for v_raw in
      select l.knowledge_object_id as ko_id, r.id, r.source_id,
             r.raw->'helmutDipQuellfelder' as q,
             r.title, r.url, r.canonical_url, r.document_type, r.published_at
        from public.ko_document_links l
        join public.raw_documents r on r.id = l.raw_document_id
       where l.knowledge_object_id = any(v_ko_ids)
       order by r.id
    loop
      if v_raw.source_id = 'dip' or v_raw.q is not null then
        if v_raw.source_id is distinct from 'dip'
           or v_raw.q is null
           or jsonb_typeof(v_raw.q) is distinct from 'object'
           or not (v_raw.q ?& array['version', 'herkunft', 'dokumentId', 'originaltitel',
             'dokumenttyp', 'dokumentart', 'urheber', 'ressort', 'datum', 'vorgangsbezug', 'bindung', 'hash'])
           or (v_raw.q - array['version', 'herkunft', 'dokumentId', 'originaltitel',
             'dokumenttyp', 'dokumentart', 'urheber', 'ressort', 'datum', 'vorgangsbezug', 'bindung', 'hash'])
             <> '{}'::jsonb
           or v_raw.q->'version' is distinct from '2'::jsonb
           or v_raw.q->>'herkunft' is distinct from 'dip-api-drucksache'
           or jsonb_typeof(v_raw.q->'dokumentId') is distinct from 'string'
           or (v_raw.q->>'dokumentId') !~ '^[0-9]+$'
           or jsonb_typeof(v_raw.q->'originaltitel') is distinct from 'string'
           or length(v_raw.q->>'originaltitel') = 0
           or jsonb_typeof(v_raw.q->'dokumenttyp') not in ('string', 'null')
           or (jsonb_typeof(v_raw.q->'dokumenttyp') = 'string' and length(v_raw.q->>'dokumenttyp') > 80)
           or jsonb_typeof(v_raw.q->'dokumentart') not in ('string', 'null')
           or (jsonb_typeof(v_raw.q->'dokumentart') = 'string' and length(v_raw.q->>'dokumentart') > 80)
           or jsonb_typeof(v_raw.q->'datum') not in ('string', 'null')
           or jsonb_typeof(v_raw.q->'hash') is distinct from 'string'
           or (v_raw.q->>'hash') !~ '^[a-f0-9]{64}$'
           or (v_raw.q->>'hash') is distinct from public.helmut_ko_dip_quellfelder_hash_v2(v_raw.q)
           or jsonb_typeof(v_raw.q->'vorgangsbezug') is distinct from 'array'
           or jsonb_array_length(v_raw.q->'vorgangsbezug') not between 1 and 20
           or jsonb_typeof(v_raw.q->'bindung') is distinct from 'object'
           or not ((v_raw.q->'bindung') ?& array['titel', 'url', 'publikation', 'typ'])
           or ((v_raw.q->'bindung') - array['titel', 'url', 'publikation', 'typ']) <> '{}'::jsonb
           or v_raw.q->'bindung' is distinct from jsonb_build_object(
             'titel', coalesce(v_raw.title, ''),
             'url', coalesce(v_raw.url, v_raw.canonical_url),
             'publikation', case when v_raw.published_at is null then null
               else to_char(v_raw.published_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end,
             'typ', v_raw.document_type)
           or (v_raw.canonical_url is not null and v_raw.canonical_url is distinct from v_raw.url)
           or coalesce(v_raw.q->'bindung'->>'url', '') !~ '^https://(dip|dserver)[.]bundestag[.]de/[^[:space:]]+$'
           or (v_raw.published_at is null and v_raw.q->'datum' is distinct from 'null'::jsonb)
           or (v_raw.published_at is not null
             and v_raw.q->>'datum' is distinct from to_char(v_raw.published_at at time zone 'UTC', 'YYYY-MM-DD'))
           or not (
             v_raw.q->'urheber' = 'null'::jsonb
             or (jsonb_typeof(v_raw.q->'urheber') = 'array'
               and jsonb_array_length(v_raw.q->'urheber') <= 20
               and not exists (
                 select 1 from jsonb_array_elements(v_raw.q->'urheber') u
                  where jsonb_typeof(u) is distinct from 'object'
                    or not (u ?& array['titel', 'bezeichnung', 'einbringer', 'rolle'])
                    or (u - array['titel', 'bezeichnung', 'einbringer', 'rolle']) <> '{}'::jsonb
                    or jsonb_typeof(u->'titel') not in ('string', 'null')
                    or (jsonb_typeof(u->'titel') = 'string'
                      and (length(u->>'titel') = 0 or length(u->>'titel') > 160))
                    or jsonb_typeof(u->'bezeichnung') not in ('string', 'null')
                    or (jsonb_typeof(u->'bezeichnung') = 'string'
                      and (length(u->>'bezeichnung') = 0 or length(u->>'bezeichnung') > 160))
                    or coalesce(nullif(u->>'titel', ''), nullif(u->>'bezeichnung', '')) is null
                    or jsonb_typeof(u->'einbringer') not in ('boolean', 'null')
                    or jsonb_typeof(u->'rolle') not in ('string', 'null')
                    or (u->>'rolle' is not null and u->>'rolle' not in ('B', 'U'))
               ))
           )
           or not (
             v_raw.q->'ressort' = 'null'::jsonb
             or (jsonb_typeof(v_raw.q->'ressort') = 'array'
               and jsonb_array_length(v_raw.q->'ressort') <= 20
               and not exists (
                 select 1 from jsonb_array_elements(v_raw.q->'ressort') rr
                  where jsonb_typeof(rr) is distinct from 'object'
                    or not (rr ?& array['titel', 'federfuehrend'])
                    or (rr - array['titel', 'federfuehrend']) <> '{}'::jsonb
                    or jsonb_typeof(rr->'titel') is distinct from 'string'
                    or length(rr->>'titel') not between 1 and 160
                    or jsonb_typeof(rr->'federfuehrend') not in ('boolean', 'null')
               ))
           )
           or jsonb_array_length(v_raw.q->'vorgangsbezug') <> (
             select count(distinct x->>'id') from jsonb_array_elements(v_raw.q->'vorgangsbezug') x
           ) then
          v_familie_ok := false;
        else
          for v_ref in select value from jsonb_array_elements(v_raw.q->'vorgangsbezug') loop
            if jsonb_typeof(v_ref) is distinct from 'object'
               or not (v_ref ?& array['id', 'titel', 'vorgangstyp'])
               or (v_ref - array['id', 'titel', 'vorgangstyp']) <> '{}'::jsonb
               or jsonb_typeof(v_ref->'id') is distinct from 'string'
               or (v_ref->>'id') !~ '^[1-9][0-9]{0,11}$'
               or jsonb_typeof(v_ref->'titel') is distinct from 'string'
               or length(v_ref->>'titel') = 0
               or jsonb_typeof(v_ref->'vorgangstyp') is distinct from 'string'
               or length(v_ref->>'vorgangstyp') not between 1 and 120 then
              v_familie_ok := false;
              exit;
            end if;
            if not ((v_ref->>'id') = any(v_dip_ids)) then
              v_dip_ids := array_append(v_dip_ids, v_ref->>'id');
            end if;
            v_ref_id := v_ref->>'id';
            if v_dip_typen ? v_ref_id then
              if (v_dip_typen->>v_ref_id) is distinct from (v_ref->>'vorgangstyp') then
                v_familie_ok := false;
                exit;
              end if;
            else
              v_dip_typen := v_dip_typen || jsonb_build_object(v_ref_id, v_ref->>'vorgangstyp');
            end if;
          end loop;
          if v_familie_ok and not (v_raw.ko_id = any(v_ko_mit_dip)) then
            v_ko_mit_dip := array_append(v_ko_mit_dip, v_raw.ko_id);
          end if;
        end if;
        if not v_familie_ok then
          exit;
        end if;
      end if;
    end loop;
    if not v_familie_ok or cardinality(v_dip_ids) = 0 then
      continue;
    end if;
    if exists (
      select 1
        from unnest(v_ko_ids) x(id)
       where not (x.id = any(v_ko_mit_dip))
    ) then
      continue;
    end if;

    select coalesce(array_agg(d order by d), '{}'::text[])
      into v_dip_ids
      from unnest(v_dip_ids) d;
    v_belege := '{}'::text[];
    foreach v_dip_id in array v_dip_ids loop
      v_beleg_teil := public.helmut_ko_dip_abschlussbeleg(v_dip_id, v_store, v_dip_typen->>v_dip_id);
      if v_beleg_teil is null
         or length(v_beleg_teil) > 440
         or v_beleg_teil ~ '[[:cntrl:]]' then
        v_familie_ok := false;
        exit;
      end if;
      v_belege := array_append(v_belege, v_beleg_teil);
    end loop;
    if not v_familie_ok then
      continue;
    end if;
    v_beleg := 'automatik:dip-amtlich-v1|' || array_to_string(v_belege, '|');
    if length(v_beleg) > 500 or v_beleg ~ '[[:cntrl:]]' or btrim(v_beleg) = '' then
      continue;
    end if;

    if p_ziel is not null then
      select encode(sha256(convert_to(jsonb_build_array(v_vid,v_beleg,(select jsonb_agg(to_jsonb(k) order by k.id) from public.knowledge_objects k where k.id = any(v_ko_ids)))::text,'UTF8')),'hex') into v_bindung;
      if not v_trocken and v_bindung is distinct from p_erwartet then raise exception 'ko-abschluss: ziel-oder-bindung'; end if;
    end if;
    if v_trocken then
      v_ergebnisse := v_ergebnisse + 1;
      return query select true, v_vid, 0, v_beleg, 'dip-amtlich-endbeleg-v1'::text, v_bindung;
      continue;
    end if;

    update public.knowledge_objects k
       set status = 'abgeschlossen',
           abgeschlossen_am = now(),
           abschluss_beleg = v_beleg,
           abschluss_automatik = 'dip-amtlich-endbeleg-v1',
           abschluss_korrigiert_am = null,
           abschluss_korrektur_grund = null,
           updated_at = now()
     where k.id = any(v_ko_ids)
       and k.status in ('neu', 'update', 'beobachtung')
       and k.understanding_status = 'complete'
       and k.deadline is null
       and k.abgeschlossen_am is null
       and k.abschluss_beleg is null
       and k.abschluss_automatik is null
       and k.abschluss_korrigiert_am is null
       and k.abschluss_korrektur_grund is null
       and not exists (
         select 1 from public.helmut_ko_quellenfassungen q
          where q.knowledge_object_id = k.id
       );
    get diagnostics v_rows = row_count;
    if v_rows <> cardinality(v_ko_ids) then
      raise exception 'helmut_ko_automatisch_abschliessen: familien-wettlauf';
    end if;
    v_ergebnisse := v_ergebnisse + 1;
    return query select false, v_vid, v_rows, v_beleg, 'dip-amtlich-endbeleg-v1'::text, v_bindung;
  end loop;
end $$;

create or replace function public.helmut_ko_automatisch_abschliessen(p_trockenlauf boolean default true,p_max_vorgaenge integer default 25,p_store_id text default 'main')
returns table(trockenlauf boolean,vorgang_id text,geaenderte_zeilen integer,abschluss_beleg text,regel text)
language sql security invoker set search_path=pg_catalog,public,helmut_authz as $$
 select k.trockenlauf,k.vorgang_id,k.geaenderte_zeilen,k.abschluss_beleg,k.regel from helmut_authz.ko_abschluss_kern(p_trockenlauf,p_max_vorgaenge,p_store_id,null,null) k
$$;
create function helmut_authz.ko_abschluss_einzelfall(p_ziel text,p_trockenlauf boolean,p_erwartet text)
returns table(vorgang_id text,bindung text,geaenderte_zeilen integer) language plpgsql security invoker set search_path=pg_catalog,public,helmut_authz as $$
begin
 if p_ziel is null or p_trockenlauf is null or (p_trockenlauf and p_erwartet is not null) then raise exception 'ko-abschluss: ziel-oder-bindung'; end if;
 return query select k.vorgang_id,k.bindung,k.geaenderte_zeilen from helmut_authz.ko_abschluss_kern(p_trockenlauf,1,'main',p_ziel,p_erwartet) k;
end $$;
revoke all on function helmut_authz.ko_abschluss_kern(boolean,integer,text,text,text) from public,anon,authenticated;
revoke all on function helmut_authz.ko_abschluss_einzelfall(text,boolean,text) from public,anon,authenticated;
grant execute on function helmut_authz.ko_abschluss_kern(boolean,integer,text,text,text) to service_role;
grant execute on function helmut_authz.ko_abschluss_einzelfall(text,boolean,text) to service_role;
notify pgrst,'reload schema';
commit;
