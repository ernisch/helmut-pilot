-- Prospektive BReg-Fassungsbindung im vorhandenen service-only Schreibvertrag.
-- Keine Bestandsbearbeitung und keine Änderung an Rechten oder RLS.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

create or replace function public.helmut_ko_quellen_verknuepfe(p_links jsonb,p_versionen jsonb default '{}'::jsonb,p_fassungen jsonb default null)
returns integer language plpgsql security invoker set search_path = pg_catalog, public as $$
declare kid text; aktuelle_version integer; erwartete_version integer; geschuetzt boolean; breg_bestaetigt boolean;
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
    if erwartete_version is not null
      and current_setting('helmut.breg_fassung_cas', true)=kid then
      select exists(
        select 1
        from jsonb_array_elements(gruppe) e
        join public.raw_documents r on r.id=e->>'raw_document_id'
        join public.helmut_store s on s.id=e->>'raw_source_version_id'
        cross join lateral (select s.data->'dokument' as d) archiv
        where r.source_id='process-gesetzentwurf-arbeit-soziales'
          and r.source_name='bundesregierung.de' and r.source_type='ministry'
          and r.link_type='direct' and coalesce(r.summary,'')=''
          and r.url ~ '^https://www[.]bundesregierung[.]de/breg-de/aktuelles/[a-z0-9-]+-[0-9]{6,}$'
          and r.canonical_url=replace(r.url,'https://www.','https://')
          and jsonb_typeof(d)='object'
          and d->>'id'=r.id and d->>'url'=r.url and d->>'canonical_url'=r.canonical_url
          and d->>'source_id'='bundesregierung' and d->>'source_name'='Bundesregierung' and d->>'source_type'='ministry'
          and d->>'link_type'='direct' and d#>>'{raw,retrievalPathId}'='rp-bundesregierung'
          and jsonb_typeof(d->'title')='string' and jsonb_typeof(d->'summary')='string'
          and length(btrim(d->>'summary'))>=60 and isfinite(r.published_at)
          -- Der vertrauenswürdige Analyseschreiber hat den Auszug bereits mit
          -- hatOriginalinhalt geprüft. Nur diese unveränderten Archivbytes binden.
          and e->>'breg_originalauszug_sha256'=encode(sha256(convert_to(d->>'summary','UTF8')), 'hex')
          and case when jsonb_typeof(d->'published_at')='string'
            and d->>'published_at' ~ '^\d{4}-\d{2}-\d{2}T'
            and pg_input_is_valid(d->>'published_at', 'timestamp with time zone') then
            (d->>'published_at')::timestamptz>r.published_at and (d->>'published_at')::timestamptz<=now()
          else false end
      ) into breg_bestaetigt;
      if not breg_bestaetigt then raise exception 'breg-quellenfassung-original-nicht-bestaetigt'; end if;
      geschuetzt := true;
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

-- Vorbestehender CAS und Vollsatzschreiber, gemeinsam in einer Transaktion.
-- Eine fehlerhafte Bindung rollt auch KO-Fassung und CAS-Abschluss zurück.
create function public.helmut_verstehen_speichere_mit_breg_fassung(
  p_vorgang_id text, p_besitzer text, p_fencing bigint, p_ko jsonb,
  p_ergebnis_hash text, p_links jsonb
) returns text language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  ergebnis text;
  ko_id text := p_ko->>'id';
  version integer := (p_ko->>'ko_version')::integer;
begin
  if jsonb_typeof(p_links) is distinct from 'array' or ko_id is null or version is null or version<1 then
    raise exception 'breg-quellenfassung-schreibauftrag';
  end if;
  if exists(select 1 from jsonb_array_elements(p_links) e where e->>'knowledge_object_id' is distinct from ko_id)
    or not exists(select 1 from jsonb_array_elements(p_links) e where e->>'breg_originalauszug_sha256' ~ '^[a-f0-9]{64}$') then
    raise exception 'breg-quellenfassung-schreibauftrag';
  end if;
  ergebnis := public.helmut_verstehen_speichere(p_vorgang_id,p_besitzer,p_fencing,p_ko,p_ergebnis_hash);
  if ergebnis <> 'gespeichert' then return ergebnis; end if;
  perform set_config('helmut.breg_fassung_cas',ko_id,true);
  perform public.helmut_ko_quellen_verknuepfe(p_links,jsonb_build_object(ko_id,version),p_links);
  perform set_config('helmut.breg_fassung_cas','',true);
  if not exists(select 1 from public.helmut_ko_quellenmanifeste m
    where m.knowledge_object_id=ko_id and m.ko_version=version and m.vollstaendig) then
    raise exception 'breg-quellenfassung-manifest-fehlt';
  end if;
  return ergebnis;
end $$;

revoke all on function public.helmut_verstehen_speichere_mit_breg_fassung(text,text,bigint,jsonb,text,jsonb)
  from public,anon,authenticated;
grant execute on function public.helmut_verstehen_speichere_mit_breg_fassung(text,text,bigint,jsonb,text,jsonb)
  to service_role;

notify pgrst, 'reload schema';
commit;
