-- Helmut — ROLLBACK zu 20261225235500_ko_automatischer_abschluss.sql
-- Entfernt die Automatik-Funktionen und die Automatik-Kennzeichnung; bestehende
-- Abschlussdaten (status/abgeschlossen_am/abschluss_beleg/Korrekturfelder) sowie
-- die Funktionen aus 20261225120000_speicher_retention.sql bleiben unangetastet.
begin;

drop function if exists public.helmut_ko_quellen_verknuepfe_ohne_sperre(jsonb, jsonb, jsonb);
drop function if exists public.helmut_verstehen_speichere_mit_direktfassung_ohne_sperre(text, text, bigint, jsonb, text, jsonb, jsonb);
drop function if exists public.helmut_verstehen_speichere_mit_breg_fassung_ohne_sperre(text, text, bigint, jsonb, text, jsonb);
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

create or replace function public.helmut_verstehen_speichere_mit_breg_fassung(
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

create or replace function public.helmut_verstehen_speichere_mit_direktfassung(
  p_vorgang_id text,p_besitzer text,p_fencing bigint,p_ko jsonb,
  p_ergebnis_hash text,p_links jsonb,p_direkt jsonb
) returns text language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  r public.helmut_verstehen_reservierungen%rowtype;
  k public.knowledge_objects%rowtype;
  roh public.raw_documents%rowtype;
  ko_id text := p_ko->>'id';
  version integer := (p_ko->>'ko_version')::integer;
  alter_link jsonb := p_direkt->'alt';
  neuer_link jsonb := p_links->0;
  roh_id text := neuer_link->>'raw_document_id';
  quellen_hash text := p_direkt->>'quellen_hash';
  text_hash text := p_direkt->>'text_hash';
  alt jsonb;
  neu jsonb;
  beleg jsonb;
  belegstand jsonb;
  feed boolean := p_direkt->'feed' is not distinct from 'true'::jsonb;
  archiv_scope text;
  publikation text;
  abruf text;
  quellen_projection text;
  ergebnis text;
  historischer_satz jsonb;
  gleiche_fassung boolean := alter_link=neuer_link;
  lese_alt jsonb;
  lese_neu jsonb;
  lektuere jsonb := p_ko#>'{classification_confidence,helmut_quellen_lektuere}';
  lesetext jsonb;
  bundle jsonb;
  abschnitt jsonb;
  abschnitt_index integer;
begin
  if jsonb_typeof(p_links) is distinct from 'array' or jsonb_array_length(p_links) is distinct from 1
    or version is null or version<2 or p_ko->'source_document_count' is distinct from '1'::jsonb
    or p_ko->>'understanding_status' is distinct from 'complete'
    or p_ko->>'vorgang_id' is distinct from p_vorgang_id
    or ko_id is null or neuer_link->>'knowledge_object_id' is distinct from ko_id
    or alter_link->>'knowledge_object_id' is distinct from ko_id
    or coalesce(roh_id,'') !~ '^rd-[a-f0-9]{64}$' or alter_link->>'raw_document_id' is distinct from roh_id
    or coalesce(quellen_hash,'') !~ '^[a-f0-9]{64}$' or coalesce(text_hash,'') !~ '^[a-f0-9]{64}$'
    or p_ko#>>'{classification_confidence,helmut_direktfassung_text_sha256}' is distinct from text_hash
    then raise exception 'amtliche-direktfassung-schreibauftrag'; end if;

  -- Same lock order as CAS. In particular a retry after a successful commit
  -- reads the existing CAS result and never writes an additional version.
  select * into r from public.helmut_verstehen_reservierungen
    where vorgang_id=p_vorgang_id for update;
  if not found or r.zustand is distinct from 'modell-laeuft' or r.fencing is distinct from p_fencing
    or r.besitzer is distinct from p_besitzer or r.lease_bis is null or r.lease_bis<=now()
    then return public.helmut_verstehen_speichere(p_vorgang_id,p_besitzer,p_fencing,p_ko,p_ergebnis_hash); end if;
  select * into k from public.knowledge_objects where id=ko_id for update;
  if not found or k.vorgang_id is distinct from p_vorgang_id or k.ko_version is distinct from version-1
    then raise exception 'amtliche-direktfassung-bestand-veraltet'; end if;
  select * into strict roh from public.raw_documents where id=roh_id for update;
  if (select array_agg(b.ko_id) from public.helmut_amtliche_direktfassung_bestand(roh_id) b) is distinct from array[ko_id]
    then raise exception 'amtliche-direktfassung-bestand-veraltet'; end if;
  alt := public.helmut_quellenfassung_dokument(roh_id,alter_link->>'raw_source_version_id',
    alter_link->>'raw_source_version_sha256',(select s.data from public.helmut_store s where s.id=alter_link->>'raw_source_version_id'));
  neu := public.helmut_quellenfassung_dokument(roh_id,neuer_link->>'raw_source_version_id',
    neuer_link->>'raw_source_version_sha256',(select s.data from public.helmut_store s where s.id=neuer_link->>'raw_source_version_id'));
  if neu->>'source_type' not in ('ministry','bundestag','committee') or neu->>'source_type' is null
    or coalesce(neu->>'source_id','') !~ '^[a-z0-9-]+$' or neu->>'source_id'='dip'
    or neu#>>'{raw,retrievalPathId}' is distinct from 'rp-' || (neu->>'source_id')
    or neu->>'link_type' is distinct from 'direct' or alt->>'link_type' is distinct from 'direct'
    or coalesce(neu->>'source_name','')='' or coalesce(neu->>'title','')=''
    or exists(select 1 from unnest(array['source_type','source_id','source_name','link_type','title','url','canonical_url']) f
      where neu->>f is distinct from alt->>f or neu->>f is distinct from to_jsonb(roh)->>f)
    or coalesce(neu->>'url','') !~ '^https://[a-z0-9.-]+/[^[:space:]?#]+$'
    or coalesce(neu->>'canonical_url','') !~ '^https://[a-z0-9.-]+/[^[:space:]?#]+$'
    or not coalesce(isfinite((alt->>'published_at')::timestamptz)
      and (neu->>'published_at')::timestamptz<=now(),false)
    or (not gleiche_fassung and ((neu->>'published_at')::timestamptz<=(alt->>'published_at')::timestamptz
      or k.classification_confidence->>'helmut_direktfassung_text_sha256'=text_hash))
    then raise exception 'amtliche-direktfassung-herkunft'; end if;
  if not exists(select 1 from public.helmut_ko_quellenfassungen f where f.knowledge_object_id=ko_id)
    and (roh.published_at is distinct from (alt->>'published_at')::timestamptz
      or roh.summary is distinct from alt->>'summary' or roh.raw is distinct from alt->'raw')
    then raise exception 'amtliche-direktfassung-altarchiv'; end if;

  if r.artikel_archiviert_am is null or r.artikel_archiviert_am is distinct from
      (select s.updated_at from public.helmut_store s where s.id=neuer_link->>'raw_source_version_id')
    or r.artikel_inhalt is distinct from public.helmut_verstehen_artikelinhalt(neu)
    then raise exception 'amtliche-direktfassung-reservierungsarchiv'; end if;

  -- Exact JavaScript JSON.stringify projection in quellen-zeitvertrag.js.
  -- These direct articles have neither DIP fields nor an official PDF stand.
  publikation := btrim(neu->>'published_at');
  abruf := btrim(coalesce(neu->>'retrieved_at',neu->>'fetched_at'));
  if abruf is not null and (abruf !~ '^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2}))?$'
    or not pg_input_is_valid(abruf,'timestamptz')) then abruf := null; end if;
  quellen_projection := format(
    '{"quelle_id":%s,"titel":%s,"auszug":%s,"herausgeber":%s,"url":%s,"veroeffentlichtAm":%s,"abgerufenAm":%s,"zeitbezug":{"veroeffentlichtAmOriginal":%s,"publikationsjahr":%s,"ereignisdatum":null}}',
    to_json(roh_id),to_json(neu->>'title'),to_json(coalesce(neu->>'summary','')),to_json(neu->>'source_name'),
    to_json(neu->>'url'),to_json(publikation),coalesce(to_json(abruf)::text,'null'),to_json(publikation),
    substring(publikation from 1 for 4)::integer);
  if encode(sha256(convert_to(quellen_projection,'UTF8')),'hex') is distinct from quellen_hash
    then raise exception 'amtliche-direktfassung-quellprojektion'; end if;

  -- Locate the immutable proof produced by the existing authorized original reader.
  archiv_scope := (regexp_match(neuer_link->>'raw_source_version_id','^([A-Za-z0-9_-]+)-rohstand-[a-f0-9]{64}-'))[1];
  select s.data into belegstand
    from (
      select jsonb_build_array(verfahren,roh_id,quellen_hash) schluessel
        from unnest(array['artikelkontext-abruf-v1','artikelkontext-einstieg-v2','artikelkontext-quellenlayout-v1']) verfahren
      union all
      select jsonb_build_array('artikel-wiedergewinnung-v1',roh_id,quellen_hash,revision)
        from generate_series(1,8) revision
    ) keys
    join public.helmut_store s on s.id=archiv_scope || '-artikelkontext-' ||
      encode(sha256(convert_to(public.helmut_quellenfassung_json(keys.schluessel),'UTF8')),'hex')
    where s.data->>'schluessel'=right(s.id,64)
      and coalesce(s.data->>'versuchId','') ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
      and s.data->>'reserviertAm' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
      and s.data->>'abgeschlossenAm' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
      and s.data->>'reserviertAm'<=s.data->>'abgeschlossenAm'
      and pg_input_is_valid(s.data->>'reserviertAm','timestamptz')
      and pg_input_is_valid(s.data->>'abgeschlossenAm','timestamptz')
      and case when feed then s.data->>'zustand'='luecke' and s.data->>'reason'='amtliche-originalseite-ohne-datum'
        and s.data->'version'='1'::jsonb
        and (s.data - array['version','schluessel','versuchId','reserviertAm','zustand','abgeschlossenAm','reason'])='{}'::jsonb
      else s.data->'version' in ('1'::jsonb,'2'::jsonb) and s.data->>'zustand'='belegt'
        and s.data#>>'{beleg,quellenHash}'=quellen_hash and s.data#>>'{beleg,gewinnung,artikelTextHash}'=text_hash end
    limit 1;
  if feed then
    -- A dated, substantially changed, archived first-party feed is itself
    -- evidence. An undated web page contributes no text to this edition.
    if gleiche_fassung or belegstand is null or neu->>'source_id' is distinct from 'bundesregierung'
      or coalesce(alt->>'summary','') !~ '[A-Za-z0-9ÄÖÜäöüß]'
      or not coalesce(octet_length(neu->>'summary') between 60 and 1280,false)
      or encode(sha256(convert_to(neu->>'summary','UTF8')),'hex') is distinct from text_hash
      or (select count(*) from (
        select wort from regexp_split_to_table(translate(neu->>'summary','ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÜ','abcdefghijklmnopqrstuvwxyzäöü'),'[^a-z0-9äöüß]+') wort where length(wort)>=5
        except select wort from regexp_split_to_table(translate(alt->>'summary','ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÜ','abcdefghijklmnopqrstuvwxyzäöü'),'[^a-z0-9äöüß]+') wort where length(wort)>=5
      ) wortvergleich)<4
      then raise exception 'amtliche-direktfassung-feedbeleg-fehlt'; end if;
  else
    beleg := belegstand->'beleg';
    if beleg is null or beleg->'version' is distinct from '2'::jsonb
      or beleg->>'dokumentId' is distinct from roh_id or beleg->>'herkunft' is distinct from 'strukturierter-originalartikel'
      or beleg->>'artikelUrl' is distinct from neu->>'url' or beleg->>'artikelTitel' is distinct from neu->>'title'
      or coalesce(beleg#>>'{gewinnung,verfahren}','') not in ('artikeltext-v3','artikelabschnitte-v4')
      or not coalesce(case beleg#>>'{gewinnung,datumsFeld}'
        when 'date' then neu->>'source_type'='bundestag' and beleg#>>'{gewinnung,struktur}'='bundestag'
          and neu->>'url' ~ '^https://(www[.])?bundestag[.]de/(dokumente/textarchiv/[0-9]{4}/[a-z0-9-]+-[0-9]+|presse/hib/kurzmeldungen-[0-9]+|presse/pressemitteilungen/[0-9]{4}/pm-[a-z0-9-]+-[0-9]+)$'
          and beleg#>>'{gewinnung,originalDatum}'=to_char((neu->>'published_at')::timestamptz at time zone 'Europe/Berlin','DD.MM.YYYY')
          and (gleiche_fassung or ((neu->>'published_at')::timestamptz at time zone 'Europe/Berlin')::date
            > ((alt->>'published_at')::timestamptz at time zone 'Europe/Berlin')::date)
        when 'datetime' then (beleg#>>'{gewinnung,originalDatum}')::timestamptz=(neu->>'published_at')::timestamptz
        when 'datePublished' then (beleg#>>'{gewinnung,originalDatum}')::timestamptz=(neu->>'published_at')::timestamptz
        else false end,false)
      or coalesce(beleg->>'text','')='' or encode(sha256(convert_to(beleg->>'text','UTF8')),'hex') is distinct from text_hash
      then raise exception 'amtliche-direktfassung-originalbeleg-fehlt'; end if;
  end if;
  lese_neu := lektuere->'quellen'->0;
  if lektuere->'version' is distinct from '2'::jsonb or lektuere->>'vorgangId' is distinct from p_vorgang_id
    or lektuere->'koVersion' is distinct from to_jsonb(version)
    or jsonb_typeof(lektuere->'quellen') is distinct from 'array' or jsonb_array_length(lektuere->'quellen')<>1
    or lese_neu->>'dokumentId' is distinct from roh_id or lese_neu->'hashVersion' is distinct from '2'::jsonb
    or coalesce(lese_neu->>'quellenHash','') !~ '^[a-f0-9]{64}$'
    or lektuere->>'belegHash' is distinct from encode(sha256(convert_to(public.helmut_quellenfassung_json(
      jsonb_build_array(2,p_vorgang_id,version,lektuere->'quellen')),'UTF8')),'hex')
    then raise exception 'amtliche-direktfassung-lektuere-fehlt'; end if;
  if beleg#>>'{gewinnung,verfahren}'='artikelabschnitte-v4' then
    bundle := beleg#>'{gewinnung,abschnitte}';
    if coalesce(lese_neu#>>'{abschnitt,index}','') !~ '^[0-9]{1,3}$'
      then raise exception 'amtliche-direktfassung-lesefortschritt'; end if;
    abschnitt_index := (lese_neu#>>'{abschnitt,index}')::integer;
    abschnitt := (bundle - 'abschnitte') || (bundle->'abschnitte'->abschnitt_index);
    if abschnitt is null or abschnitt->'index' is distinct from to_jsonb(abschnitt_index)
      or bundle->'originalHash' is distinct from to_jsonb(text_hash)
      or lese_neu#>>'{abschnitt,bundleHash}' is distinct from bundle->>'bundleHash'
      or lese_neu#>'{abschnitt,count}' is distinct from bundle->'count'
      or (not gleiche_fassung and abschnitt_index<>0)
      or jsonb_typeof(lese_neu->'geleseneAbschnitte') is distinct from 'array'
      or jsonb_array_length(lese_neu->'geleseneAbschnitte')<>abschnitt_index+1
      or lese_neu->'geleseneAbschnitte'->>abschnitt_index is distinct from lese_neu->>'textstandHash'
      then raise exception 'amtliche-direktfassung-lesefortschritt'; end if;
    lesetext := jsonb_build_array(beleg || jsonb_build_object('text',abschnitt->'text','textHash',abschnitt->'textHash',
      'gewinnung',((beleg->'gewinnung') - array['absaetze','zwischenTexte','abschnitte']) || jsonb_build_object('abschnitt',abschnitt)),abschnitt);
  else
    if gleiche_fassung or lese_neu ? 'abschnitt' then raise exception 'amtliche-direktfassung-lesefortschritt'; end if;
    lesetext := coalesce(beleg,'null'::jsonb);
  end if;
  if lese_neu->>'textstandHash' is distinct from
    encode(sha256(convert_to(public.helmut_quellenfassung_json(lesetext),'UTF8')),'hex')
    then raise exception 'amtliche-direktfassung-lesetext'; end if;

  if gleiche_fassung then
    select q into lese_alt from jsonb_array_elements(k.classification_confidence#>'{helmut_quellen_lektuere,quellen}') q
      where q->>'dokumentId'=roh_id;
    if not exists(select 1 from public.helmut_ko_quellenfassungen f
        where f.knowledge_object_id=ko_id and f.ko_version=version-1
          and f.raw_document_id=roh_id and f.raw_source_version_id=alter_link->>'raw_source_version_id'
          and f.raw_source_version_sha256=alter_link->>'raw_source_version_sha256')
      or k.classification_confidence->>'helmut_direktfassung_text_sha256' is distinct from text_hash
      or lese_alt#>>'{abschnitt,bundleHash}' is null
      or lese_alt#>>'{abschnitt,bundleHash}' is distinct from lese_neu#>>'{abschnitt,bundleHash}'
      or jsonb_typeof(lese_alt->'geleseneAbschnitte') is distinct from 'array'
      or jsonb_typeof(lese_neu->'geleseneAbschnitte') is distinct from 'array'
      or jsonb_array_length(lese_neu->'geleseneAbschnitte')<>jsonb_array_length(lese_alt->'geleseneAbschnitte')+1
      or ((lese_neu->'geleseneAbschnitte') - (jsonb_array_length(lese_neu->'geleseneAbschnitte')-1))
        is distinct from lese_alt->'geleseneAbschnitte'
      then raise exception 'amtliche-direktfassung-lesefortschritt'; end if;
  end if;

  -- Pin the actual predecessor before changing the current version. This
  -- creates no retrospective reading receipt and verifies existing manifests.
  if exists(select 1 from public.helmut_ko_quellenfassungen f where f.knowledge_object_id=ko_id) then
    perform public.helmut_ko_quellen_verknuepfe(jsonb_build_array(alter_link),jsonb_build_object(ko_id,version-1),null);
  else
    historischer_satz := jsonb_build_array(jsonb_build_object('raw_document_id',roh_id,
      'raw_source_version_id',alter_link->>'raw_source_version_id',
      'raw_source_version_sha256',alter_link->>'raw_source_version_sha256'));
    insert into public.helmut_ko_quellenfassungen(knowledge_object_id,ko_version,raw_document_id,
      raw_source_version_id,raw_source_version_sha256,quellen_count,manifest_sha256)
    values (ko_id,version-1,roh_id,alter_link->>'raw_source_version_id',alter_link->>'raw_source_version_sha256',1,
      encode(sha256(convert_to(public.helmut_quellenfassung_json(historischer_satz),'UTF8')),'hex'));
  end if;
  if not exists(select 1 from public.helmut_ko_quellenmanifeste m
    where m.knowledge_object_id=ko_id and m.ko_version=version-1 and m.vollstaendig)
    then raise exception 'amtliche-direktfassung-altmanifest'; end if;
  ergebnis := public.helmut_verstehen_speichere(p_vorgang_id,p_besitzer,p_fencing,p_ko,p_ergebnis_hash);
  if ergebnis <> 'gespeichert' then raise exception 'amtliche-direktfassung-cas-nicht-gespeichert'; end if;
  perform public.helmut_ko_quellen_verknuepfe(p_links,jsonb_build_object(ko_id,version),p_links);
  return ergebnis;
end $$;

revoke all on function public.helmut_ko_quellen_verknuepfe(jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.helmut_verstehen_speichere_mit_direktfassung(text, text, bigint, jsonb, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.helmut_verstehen_speichere_mit_breg_fassung(text, text, bigint, jsonb, text, jsonb) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.helmut_ko_quellen_verknuepfe(jsonb, jsonb, jsonb) to service_role';
    execute 'grant execute on function public.helmut_verstehen_speichere_mit_direktfassung(text, text, bigint, jsonb, text, jsonb, jsonb) to service_role';
    execute 'grant execute on function public.helmut_verstehen_speichere_mit_breg_fassung(text, text, bigint, jsonb, text, jsonb) to service_role';
  end if;
end $$;
drop function if exists public.helmut_ko_automatisch_abschliessen(boolean, integer, text);
drop function if exists public.helmut_ko_dip_abschlussbeleg(text, text, text);
drop function if exists public.helmut_ko_dip_abschlussbeleg(text, text);
drop function if exists public.helmut_ko_dip_quellfelder_hash_v2(jsonb);
drop trigger if exists helmut_ko_quellenfassung_sperre on public.helmut_ko_quellenfassungen;
drop function if exists public.helmut_ko_quellenfassung_sperre();
alter table public.knowledge_objects drop column if exists abschluss_automatik;

notify pgrst, 'reload schema';
commit;
