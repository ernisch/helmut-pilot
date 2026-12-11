-- Prospektive BReg-Fassungsbindung im vorhandenen service-only Schreibvertrag.
-- Keine Bestandsbearbeitung und keine Änderung an Rechten oder RLS.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

create or replace function public.helmut_ko_quellen_verknuepfe(p_links jsonb,p_versionen jsonb default '{}'::jsonb,p_fassungen jsonb default null)
returns integer language plpgsql security invoker set search_path = pg_catalog, public as $$
declare kid text; aktuelle_version integer; erwartete_version integer; geschuetzt boolean;
  soll_anzahl integer; bestand_vollstaendig boolean; besteht boolean;
  gruppe jsonb; entry jsonb; manifest jsonb; mh text; anzahl integer;
begin
  if jsonb_typeof(p_links) is distinct from 'array' or jsonb_array_length(p_links) < 1
    or jsonb_typeof(p_versionen) is distinct from 'object'
    or (p_fassungen is not null and jsonb_typeof(p_fassungen) is distinct from 'array') then raise exception 'ko-quellenfassung-schreibauftrag'; end if;
  if exists(select 1 from jsonb_array_elements(p_links) e
    where jsonb_typeof(e) is distinct from 'object' or coalesce(e->>'knowledge_object_id','')=''
    or coalesce(e->>'raw_document_id','')='')
    or (select count(*) from jsonb_array_elements(p_links)) <>
       (select count(distinct (e->>'knowledge_object_id',e->>'raw_document_id')) from jsonb_array_elements(p_links) e)
    then raise exception 'ko-quellenfassung-schreibauftrag'; end if;
  for kid in select distinct e->>'knowledge_object_id' from jsonb_array_elements(p_links) e order by 1 loop
    select k.ko_version,k.source_document_count into aktuelle_version,soll_anzahl from public.knowledge_objects k where k.id=kid for update;
    if not found then raise exception 'ko-quellenfassung-ko-fehlt'; end if;
    select exists(select 1 from public.helmut_ko_quellenfassungen f where f.knowledge_object_id=kid) into geschuetzt;
    select jsonb_agg(e order by e->>'raw_document_id' collate "C") into gruppe
      from jsonb_array_elements(coalesce(p_fassungen,p_links)) e where e->>'knowledge_object_id'=kid;
    erwartete_version := (p_versionen->>kid)::integer;
    -- Der vorhandene Schreibvertrag bindet auch die erstmalige Analyse einer
    -- nachweislich neueren amtlichen Originalfassung nach einem alten Suchfund.
    -- Die kanonische Rohzeile ist weiterhin unverändert. Ohne diese Bindung
    -- würde der Kundenleser wieder Datum und Text des alten Suchfunds laden.
    if not geschuetzt and erwartete_version is not null then
      select exists(
        select 1
        from jsonb_array_elements(gruppe) e
        join public.raw_documents r on r.id=e->>'raw_document_id'
        join public.helmut_store s on s.id=e->>'raw_source_version_id'
        cross join lateral jsonb_to_record(s.data->'dokument') as d(
          id text, url text, canonical_url text, source_id text, source_name text,
          source_type text, link_type text, published_at text, summary text, raw jsonb)
        where r.source_id='process-gesetzentwurf-arbeit-soziales'
          and r.source_name='bundesregierung.de' and r.source_type='ministry'
          and r.link_type='direct' and coalesce(r.summary,'')=''
          and r.url ~ '^https://www[.]bundesregierung[.]de/breg-de/aktuelles/[a-z0-9-]+-[0-9]{6,}$'
          and r.canonical_url=replace(r.url,'https://www.','https://')
          and d.id=r.id and d.url=r.url and d.canonical_url=r.canonical_url
          and d.source_id='bundesregierung' and d.source_name='Bundesregierung' and d.source_type='ministry'
          and d.link_type='direct' and d.raw->>'retrievalPathId'='rp-bundesregierung'
          and length(btrim(d.summary))>=60 and isfinite(r.published_at)
          and case when d.published_at ~ '^\d{4}-\d{2}-\d{2}T' then
            d.published_at::timestamptz>r.published_at and d.published_at::timestamptz<=now()
          else false end
      ) into geschuetzt;
    end if;
    if geschuetzt and erwartete_version is not null then
      if erwartete_version is distinct from aktuelle_version then raise exception 'ko-quellenfassung-ko-version-veraltet'; end if;
      if gruppe is null or jsonb_array_length(gruppe)<1
        or jsonb_array_length(gruppe)<>(select count(distinct e->>'raw_document_id') from jsonb_array_elements(gruppe) e)
        or exists(select 1 from jsonb_array_elements(p_links) l where l->>'knowledge_object_id'=kid
          and not exists(select 1 from jsonb_array_elements(gruppe) f where f=l))
        then raise exception 'ko-quellenfassung-schreibauftrag'; end if;
      select exists(select 1 from public.helmut_ko_quellenfassungen f where f.knowledge_object_id=kid
        and f.ko_version=erwartete_version) into besteht;
      if besteht then
        select m.vollstaendig into bestand_vollstaendig from public.helmut_ko_quellenmanifeste m
          where m.knowledge_object_id=kid and m.ko_version=erwartete_version;
        if not coalesce(bestand_vollstaendig,false) then raise exception 'ko-quellenfassung-manifest-unvollstaendig'; end if;
        if exists(select 1 from jsonb_array_elements(gruppe) e where not exists(
          select 1 from public.helmut_ko_quellenfassungen f where f.knowledge_object_id=kid
          and f.ko_version=erwartete_version and f.raw_document_id=e->>'raw_document_id'
          and f.raw_source_version_id=e->>'raw_source_version_id'
          and f.raw_source_version_sha256=e->>'raw_source_version_sha256'))
          then raise exception 'ko-quellenfassung-version-konflikt'; end if;
      elsif soll_anzahl is null or soll_anzahl<>jsonb_array_length(gruppe) then
        raise exception 'ko-quellenfassung-vollsatzanzahl-abweichend';
      end if;
      for entry in select * from jsonb_array_elements(gruppe) loop
        perform public.helmut_quellenfassung_dokument(entry->>'raw_document_id',entry->>'raw_source_version_id',
          entry->>'raw_source_version_sha256',(select s.data from public.helmut_store s where s.id=entry->>'raw_source_version_id'));
      end loop;
      select jsonb_agg(jsonb_build_object('raw_document_id',e->>'raw_document_id',
        'raw_source_version_id',e->>'raw_source_version_id','raw_source_version_sha256',e->>'raw_source_version_sha256')
        order by e->>'raw_document_id' collate "C") into manifest from jsonb_array_elements(gruppe) e;
      anzahl := jsonb_array_length(manifest);
      mh := encode(sha256(convert_to(public.helmut_quellenfassung_json(manifest),'UTF8')),'hex');

    end if;
    insert into public.ko_document_links(knowledge_object_id,raw_document_id)
      select kid,e->>'raw_document_id' from jsonb_array_elements(p_links) e where e->>'knowledge_object_id'=kid
      on conflict(knowledge_object_id,raw_document_id) do nothing;
    if geschuetzt and erwartete_version is not null and not besteht then
      -- Die vollstaendige technische Quellenmenge ist KEIN positiver Lektuerebeleg.
      insert into public.ko_document_links(knowledge_object_id,raw_document_id)
        select kid,e->>'raw_document_id' from jsonb_array_elements(gruppe) e
        on conflict(knowledge_object_id,raw_document_id) do nothing;
      insert into public.helmut_ko_quellenfassungen(knowledge_object_id,ko_version,raw_document_id,
        raw_source_version_id,raw_source_version_sha256,quellen_count,manifest_sha256)
        select kid,erwartete_version,e->>'raw_document_id',e->>'raw_source_version_id',e->>'raw_source_version_sha256',anzahl,mh
        from jsonb_array_elements(gruppe) e on conflict(knowledge_object_id,ko_version,raw_document_id) do nothing;
      if not exists(select 1 from public.helmut_ko_quellenmanifeste m
        where m.knowledge_object_id=kid and m.ko_version=erwartete_version and m.vollstaendig)
        then raise exception 'ko-quellenfassung-manifest-unvollstaendig'; end if;
    end if;
  end loop;
  return jsonb_array_length(p_links);
end $$;

notify pgrst, 'reload schema';
commit;
