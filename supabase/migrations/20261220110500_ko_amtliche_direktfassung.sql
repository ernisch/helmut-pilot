-- Bind direct official editions using the existing immutable archive and CAS.
-- No data backfill, model runs, changes to table rights, or budget changes.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

create function public.helmut_amtliche_direktfassung_bestand(p_roh_id text)
returns table(ko_id text,vorgang_id text,ko_version integer)
language sql stable security invoker set search_path = pg_catalog, public as $$
  select k.id,k.vorgang_id,k.ko_version
  from public.ko_document_links l
  join public.knowledge_objects k on k.id=l.knowledge_object_id
  where l.raw_document_id=p_roh_id and k.understanding_status='complete'
    and k.id='ko-' || k.vorgang_id and k.source_document_count=1
    and k.status is distinct from 'pending' and k.status is distinct from 'ausgeschlossen'
    and not exists(select 1 from public.ko_document_links x
      where x.knowledge_object_id=k.id and x.raw_document_id<>p_roh_id)
  order by k.id limit 2
$$;

create function public.helmut_verstehen_speichere_mit_direktfassung(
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

revoke all on function public.helmut_amtliche_direktfassung_bestand(text),
  public.helmut_verstehen_speichere_mit_direktfassung(text,text,bigint,jsonb,text,jsonb,jsonb)
  from public,anon,authenticated;
grant execute on function public.helmut_amtliche_direktfassung_bestand(text),
  public.helmut_verstehen_speichere_mit_direktfassung(text,text,bigint,jsonb,text,jsonb,jsonb)
  to service_role;
notify pgrst, 'reload schema';
commit;
