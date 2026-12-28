-- Automatischer belegter KO-Abschluss (25.12.2026), FREIGABEPFLICHTIG: additiv.
-- Setzt die Abschluss-Spalten aus 20261225120000_speicher_retention.sql und
-- public.helmut_quellenfassung_json(jsonb) aus 20261127131039 voraus.
--
-- GRUNDSAETZE: Kein Abschluss allein wegen Alters. Ein Vorgang wird nur dann
-- automatisch abgeschlossen, wenn ALLE KOs seiner Vorgangsfamilie vollstaendig
-- verstanden, nicht anderweitig geschuetzt und durch einen gueltigen amtlichen
-- DIP-Endbeleg belegt sind:
--   * gueltiger, hashgebundener DIP-Vorgangsstand (neuester Stand je Vorgang),
--   * ausdruecklicher DIP-Beratungsstand "Verkündet" oder "Abgeschlossen" bzw.
--     "Beantwortet" nur bei "Kleine Anfrage", ODER gueltiger BGBl-Verkündungsbeleg
--     (eigene addon-Zeile) bei WP21-Gesetzgebung,
--   * keine offene/aktive oder unbekannte Verstehens-Reservierung,
--   * keine offenen/laufenden Auftraege mit Bezug zu Vorgang, KO oder Rohdokument,
--   * keine Relation zu einem KO ausserhalb derselben Vorgangsfamilie,
--   * keine Nutzerbindung (decisions/topic_memory/interactions/office_outputs/
--     matching_results), keine geschuetzte KO-Quellenfassung, keine Frist,
--   * nicht bereits abgeschlossen/korrigiert, kein Pending/Failed/Ausgeschlossen.
-- Fehlende, unklare oder unlesbare Belege fuehren fail closed zum Nicht-Abschluss.
-- Die Regel ist deterministisch, begrenzt, batchfaehig und idempotent; der
-- Abschlusszeitpunkt ist die aktuelle Zeit (keine automatische Rueckdatierung).
--
-- Rollback: rollback_20261225235500_ko_automatischer_abschluss.sql (gleiches Verzeichnis).
begin;

set local lock_timeout = '2s';

-- Vorbedingungen fail closed pruefen (keine stille Teilfunktion ohne Basis).
do $$
begin
  if to_regprocedure('public.helmut_quellenfassung_json(jsonb)') is null then
    raise exception 'helmut_ko_automatischer_abschluss: voraussetzung helmut_quellenfassung_json fehlt (20261127131039)';
  end if;
  if to_regclass('public.helmut_ko_quellenfassungen') is null then
    raise exception 'helmut_ko_automatischer_abschluss: voraussetzung helmut_ko_quellenfassungen fehlt (20261127131039)';
  end if;
  if to_regprocedure('public.helmut_ko_quellen_verknuepfe(jsonb,jsonb,jsonb)') is null then
    raise exception 'helmut_ko_automatischer_abschluss: voraussetzung helmut_ko_quellen_verknuepfe fehlt (20261127131039)';
  end if;
  if to_regprocedure('public.helmut_verstehen_speichere_mit_direktfassung(text,text,bigint,jsonb,text,jsonb,jsonb)') is null then
    raise exception 'helmut_ko_automatischer_abschluss: voraussetzung helmut_verstehen_speichere_mit_direktfassung fehlt (20261220110500)';
  end if;
  if to_regprocedure('public.helmut_verstehen_speichere_mit_breg_fassung(text,text,bigint,jsonb,text,jsonb)') is null then
    raise exception 'helmut_ko_automatischer_abschluss: voraussetzung helmut_verstehen_speichere_mit_breg_fassung fehlt (20261211110000)';
  end if;
  if not exists (
    select 1
      from information_schema.columns c
     where c.table_schema = 'public'
       and c.table_name = 'knowledge_objects'
       and c.column_name in ('abgeschlossen_am', 'abschluss_beleg', 'abschluss_korrigiert_am', 'abschluss_korrektur_grund')
     group by c.table_name
    having count(*) = 4
  ) then
    raise exception 'helmut_ko_automatischer_abschluss: voraussetzung Abschluss-Spalten fehlen (20261225120000)';
  end if;
end $$;

alter table public.knowledge_objects
  add column if not exists abschluss_automatik text;

comment on column public.knowledge_objects.abschluss_automatik is
  'Automatik-Kennzeichnung des Abschlusses (z. B. dip-amtlich-endbeleg-v1); NULL bei manuellem Abschluss. Aendert die bestehende Admin-/Korrektur-Semantik nicht.';

-- Quellenfassungen sind append-only (service_role hat nur SELECT/INSERT). Ein
-- exklusiver Advisory-Lock im Automatiklauf und ein Shared-Lock je INSERT
-- serialisieren sie ohne Lockerung der Tabellenrechte wie eine SHARE-Tabellensperre.
create or replace function public.helmut_ko_quellenfassung_sperre()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $$
begin
  perform pg_advisory_xact_lock_shared(7420261227::bigint);
  return new;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_trigger
     where tgrelid = 'public.helmut_ko_quellenfassungen'::regclass
       and tgname = 'helmut_ko_quellenfassung_sperre'
       and not tgisinternal
  ) then
    create trigger helmut_ko_quellenfassung_sperre
      before insert on public.helmut_ko_quellenfassungen
      for each row execute function public.helmut_ko_quellenfassung_sperre();
  end if;
end $$;

-- Einheitliche Sperrreihenfolge gegen Deadlocks: Die drei oeffentlichen
-- Quellenfassungs-Schreiber nehmen die Shared-Advisory-Sperre als allererste
-- Anweisung vor jeder Tabellen-/Zeilensperre bzw. DML. Der Automatiklauf nimmt
-- die exklusive Sperre ebenfalls zuerst. Keine ungesperrten Zwischenfunktionen.
-- Zum Schutz vor Altstaenden aus einem frueheren Entwurf werden solche
-- Zwischenfunktionen entfernt.
create or replace function public.helmut_ko_quellen_verknuepfe(p_links jsonb,p_versionen jsonb default '{}'::jsonb,p_fassungen jsonb default null)
returns integer language plpgsql security invoker set search_path = pg_catalog, public as $$
declare kid text; aktuelle_version integer; erwartete_version integer; geschuetzt boolean; breg_bestaetigt boolean;
  soll_anzahl integer; bestand_vollstaendig boolean; besteht boolean;
  gruppe jsonb; entry jsonb; manifest jsonb; mh text; anzahl integer;
begin
  perform pg_advisory_xact_lock_shared(7420261227::bigint);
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
  perform pg_advisory_xact_lock_shared(7420261227::bigint);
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
  perform pg_advisory_xact_lock_shared(7420261227::bigint);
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

drop function if exists public.helmut_ko_quellen_verknuepfe_ohne_sperre(jsonb, jsonb, jsonb);
drop function if exists public.helmut_verstehen_speichere_mit_direktfassung_ohne_sperre(text, text, bigint, jsonb, text, jsonb, jsonb);
drop function if exists public.helmut_verstehen_speichere_mit_breg_fassung_ohne_sperre(text, text, bigint, jsonb, text, jsonb);

-- Exakter V2-Hash der DIP-Quellfelder in der festen JS-Feldreihenfolge
-- (dip-quellfelder.js: JSON.stringify(data), nicht alphabetisch sortiert).
create or replace function public.helmut_ko_dip_quellfelder_hash_v2(p_fields jsonb)
returns text
language sql
immutable
strict
security invoker
set search_path = pg_catalog
as $$
  with keys as (
    select * from unnest(array['version', 'herkunft', 'dokumentId', 'originaltitel', 'dokumenttyp',
      'dokumentart', 'urheber', 'ressort', 'datum', 'vorgangsbezug', 'bindung'])
      with ordinality as x(key, n)
  ), serialized as (
    select k.key, k.n, case
      when k.key = 'bindung' then wrap.ordered
      when jsonb_typeof(p_fields->k.key) = 'array' then leaf.items
      else (p_fields->k.key)::text end as value
    from keys k
    cross join lateral (
      select '{' || string_agg(to_jsonb(f)::text || ':' || (p_fields->'bindung'->f)::text, ',' order by i) || '}' as ordered
      from unnest(array['titel', 'url', 'publikation', 'typ']) with ordinality as b(f, i)
      where k.key = 'bindung'
    ) wrap
    cross join lateral (
      select '[' || coalesce(string_agg(obj.value, ',' order by r.i), '') || ']' as items
      from jsonb_array_elements(case when jsonb_typeof(p_fields->k.key) = 'array'
        then p_fields->k.key else '[]'::jsonb end) with ordinality as r(item, i)
      cross join lateral (
        select '{' || string_agg(to_jsonb(f)::text || ':' || (r.item->f)::text, ',' order by j) || '}' as value
        from unnest(case k.key when 'urheber' then array['titel', 'bezeichnung', 'einbringer', 'rolle']
          when 'ressort' then array['titel', 'federfuehrend']
          when 'vorgangsbezug' then array['id', 'titel', 'vorgangstyp']
          else array[]::text[] end) with ordinality as members(f, j)
      ) obj
    ) leaf
  )
  select encode(sha256(convert_to('{' || string_agg(to_jsonb(key)::text || ':' || value, ',' order by n) || '}', 'UTF8')), 'hex')
  from serialized where (select count(value) from serialized) = 11;
$$;

-- Amtlicher DIP-Endbeleg eines Vorgangs, NULL = kein gueltiger, terminaler Beleg.
-- Nutzt ausschliesslich gespeicherte, hashgebundene Originalstaende; keine
-- Ableitung aus Titeln, Positionen oder Alter.
drop function if exists public.helmut_ko_dip_abschlussbeleg(text, text);
create or replace function public.helmut_ko_dip_abschlussbeleg(
  p_vorgang_id text,
  p_store_id text default 'main',
  p_erwarteter_vorgangstyp text default null
)
returns text
language plpgsql
stable
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_id text;
  v_stand jsonb;
  v_root jsonb;
  v_addon jsonb;
  v_item jsonb;
  v_gelesen_text text;
  v_gelesen timestamptz;
  v_stand_text text;
  v_typ text;
  v_wp integer;
  v_grund text := null;
  v_dates text := '';
  v_cnt integer;
  v_url text;
  v_fund text;
begin
  if p_store_id is null
     or p_store_id !~ '^[A-Za-z0-9_-]{1,100}$'
     or position('-p-' in p_store_id) > 0 then
    return null;
  end if;
  if p_vorgang_id is null
     or p_vorgang_id !~ '^[1-9][0-9]{0,11}$' then
    return null;
  end if;
  if p_erwarteter_vorgangstyp is not null
     and length(p_erwarteter_vorgangstyp) not between 1 and 120 then
    return null;
  end if;

  select s.id, s.data
    into v_id, v_stand
    from public.helmut_store s
   where s.id ~>=~ (p_store_id || '-dipstand-' || p_vorgang_id || '-')
     and s.id ~<~ (p_store_id || '-dipstand-' || p_vorgang_id || '.')
   order by s.data->>'gelesenAm' desc, s.id desc
   limit 1;
  if v_stand is null
     or length(v_id) <> length(p_store_id || '-dipstand-' || p_vorgang_id || '-') + 64
     or right(v_id, 64) !~ '^[a-f0-9]{64}$'
     or jsonb_typeof(v_stand) is distinct from 'object'
     or v_stand->>'version' is distinct from '1'
     or v_stand->>'hash' is distinct from right(v_id, 64)
     or v_stand->>'hash' is null
     or v_stand->>'hash' !~ '^[a-f0-9]{64}$'
     or encode(sha256(convert_to(public.helmut_quellenfassung_json(v_stand - 'hash'), 'UTF8')), 'hex')
        is distinct from v_stand->>'hash' then
    return null;
  end if;

  if jsonb_typeof(v_stand->'gelesenAm') is distinct from 'string' then
    return null;
  end if;
  v_gelesen_text := v_stand->>'gelesenAm';
  if v_gelesen_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$'
     or not coalesce(pg_input_is_valid(v_gelesen_text, 'timestamp with time zone'), false) then
    return null;
  end if;
  v_gelesen := v_gelesen_text::timestamptz;
  if to_char(v_gelesen at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') is distinct from v_gelesen_text
     or v_gelesen > statement_timestamp() then
    return null;
  end if;

  v_root := v_stand->'vorgang';
  if jsonb_typeof(v_root) is distinct from 'object'
     or jsonb_typeof(v_root->'id') is distinct from 'string'
     or v_root->>'id' is distinct from p_vorgang_id
     or v_root->>'typ' is distinct from 'Vorgang'
     or jsonb_typeof(v_root->'titel') is distinct from 'string'
     or length(v_root->>'titel') not between 1 and 2400
     or jsonb_typeof(v_root->'vorgangstyp') is distinct from 'string'
     or length(v_root->>'vorgangstyp') not between 1 and 500
     or jsonb_typeof(v_root->'wahlperiode') is distinct from 'number'
     or (v_root->>'wahlperiode') !~ '^[1-9][0-9]{0,5}$'
     or not (v_root ? 'beratungsstand')
     or jsonb_typeof(v_root->'beratungsstand') not in ('string', 'null')
     or length(coalesce(v_root->>'beratungsstand', '')) > 2400
     or jsonb_typeof(v_root->'aktualisiert') is distinct from 'string'
     or length(v_root->>'aktualisiert') not between 1 and 60
     or position('T' in v_root->>'aktualisiert') = 0
     or not coalesce(pg_input_is_valid(v_root->>'aktualisiert', 'timestamp with time zone'), false) then
    return null;
  end if;
  if (v_root->>'aktualisiert')::timestamptz > v_gelesen then
    return null;
  end if;
  if (v_root ? 'dokumentdatum') and jsonb_typeof(v_root->'dokumentdatum') is distinct from 'null' then
    if jsonb_typeof(v_root->'dokumentdatum') is distinct from 'string'
       or (v_root->>'dokumentdatum') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       or not coalesce(pg_input_is_valid(v_root->>'dokumentdatum', 'date'), false)
       or (v_root->>'dokumentdatum') > left(v_gelesen_text, 10) then
      return null;
    end if;
  end if;
  if jsonb_typeof(v_stand->'positionen') is distinct from 'array'
     or jsonb_array_length(v_stand->'positionen') > 12
     or jsonb_typeof(v_stand->'positionenVollstaendig') is distinct from 'boolean'
     or jsonb_typeof(v_stand->'anzahlPositionen') is distinct from 'number'
     or (v_stand->>'anzahlPositionen') !~ '^[0-9]{1,9}$' then
    return null;
  end if;

  v_stand_text := v_root->>'beratungsstand';
  v_typ := v_root->>'vorgangstyp';
  v_wp := (v_root->>'wahlperiode')::integer;
  if p_erwarteter_vorgangstyp is not null
     and v_typ is distinct from p_erwarteter_vorgangstyp then
    return null;
  end if;

  -- Starker amtlicher Beleg: gueltige BGBl-Verkündung bei WP21-Gesetzgebung.
  if v_wp = 21 and v_typ = 'Gesetzgebung' then
    select s.data
      into v_addon
      from public.helmut_store s
     where s.id = p_store_id || '-dipverkuendung-' || p_vorgang_id || '-' || (v_stand->>'hash');
    if v_addon is not null then
      if jsonb_typeof(v_addon) is distinct from 'object'
         or (v_addon - array['version', 'basisHash', 'verkuendungen', 'hash']) <> '{}'::jsonb
         or v_addon->'version' is distinct from '1'::jsonb
         or v_addon->>'basisHash' is distinct from (v_stand->>'hash')
         or jsonb_typeof(v_addon->'hash') is distinct from 'string'
         or (v_addon->>'hash') !~ '^[a-f0-9]{64}$'
         or encode(sha256(convert_to(public.helmut_quellenfassung_json(v_addon - 'hash'), 'UTF8')), 'hex')
            is distinct from v_addon->>'hash'
         or jsonb_typeof(v_addon->'verkuendungen') is distinct from 'array'
         or jsonb_array_length(v_addon->'verkuendungen') not between 1 and 4 then
        return null;
      end if;
      select count(distinct (e->>'jahrgang', e->>'heftnummer'))
        into v_cnt
        from jsonb_array_elements(v_addon->'verkuendungen') e;
      if v_cnt <> jsonb_array_length(v_addon->'verkuendungen') then
        return null;
      end if;
      for v_item in select value from jsonb_array_elements(v_addon->'verkuendungen') loop
        if jsonb_typeof(v_item) is distinct from 'object'
           or (v_item - array['verkuendungsdatum', 'jahrgang', 'heftnummer', 'originalUrl']) <> '{}'::jsonb
           or jsonb_typeof(v_item->'verkuendungsdatum') is distinct from 'string'
           or (v_item->>'verkuendungsdatum') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           or not coalesce(pg_input_is_valid(v_item->>'verkuendungsdatum', 'date'), false)
           or (v_item->>'verkuendungsdatum') < '2025-03-25'
           or (v_item->>'verkuendungsdatum') > left(v_gelesen_text, 10)
           or jsonb_typeof(v_item->'jahrgang') is distinct from 'string'
           or (v_item->>'jahrgang') is distinct from left(v_item->>'verkuendungsdatum', 4)
           or jsonb_typeof(v_item->'heftnummer') is distinct from 'string'
           or (v_item->>'heftnummer') !~ '^[1-9][0-9]{0,7}$'
           or jsonb_typeof(v_item->'originalUrl') is distinct from 'string' then
          return null;
        end if;
        v_fund := (v_item->>'jahrgang') || '/' || (v_item->>'heftnummer');
        v_url := v_item->>'originalUrl';
        if v_url not in (
          'https://www.recht.bund.de/bgbl/1/' || v_fund || '/VO.html',
          'https://www.recht.bund.de/eli/bund/BGBl_1/' || v_fund,
          'https://www.recht.bund.de/eli/bund/bgbl-1/' || v_fund,
          'https://recht.bund.de/bgbl/1/' || v_fund || '/VO.html',
          'https://recht.bund.de/eli/bund/BGBl_1/' || v_fund,
          'https://recht.bund.de/eli/bund/bgbl-1/' || v_fund
        ) then
          return null;
        end if;
        v_dates := case when v_dates = '' then (v_item->>'verkuendungsdatum') || ':' || v_fund
          else v_dates || ',' || (v_item->>'verkuendungsdatum') || ':' || v_fund end;
      end loop;
      v_grund := 'verkuendung:' || v_dates;
    end if;
  end if;

  -- Enge, ausdrueckliche amtliche DIP-Beratungsstaende. Weitere Werte bleiben
  -- fail closed, bis sie als terminal belegt sind.
  if v_grund is null then
    if v_stand_text in ('Verkündet', 'Abgeschlossen') then
      v_grund := 'beratungsstand:' || v_stand_text;
    elsif v_stand_text = 'Beantwortet' and v_typ = 'Kleine Anfrage' then
      v_grund := 'beratungsstand:Beantwortet';
    end if;
  end if;
  if v_grund is null then
    return null;
  end if;

  return 'vorgang=' || p_vorgang_id
    || ';beleg=' || (v_stand->>'hash')
    || ';gelesen=' || v_gelesen_text
    || ';grund=' || v_grund;
end $$;

comment on function public.helmut_ko_dip_abschlussbeleg(text, text, text) is
  'Gueltiger amtlicher DIP-Endbeleg eines Vorgangs aus gespeicherten, hashgebundenen Staenden (Verkündung/BGBl oder enge beratungsstand-Allowlist); optional mit erwartetem Vorgangstyp; NULL sonst.';

-- Automatischer Abschluss: Standard ist Trockenlauf. Jeder Aufruf ist eine
-- Transaktion; Fehler rollen den gesamten Batch zurueck. p_max_vorgaenge begrenzt
-- die Zahl der Vorgangsfamilien je Aufruf (1..100).
create or replace function public.helmut_ko_automatisch_abschliessen(
  p_trockenlauf boolean default true,
  p_max_vorgaenge integer default 25,
  p_store_id text default 'main'
)
returns table(
  trockenlauf boolean,
  vorgang_id text,
  geaenderte_zeilen integer,
  abschluss_beleg text,
  regel text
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
begin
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
       where exists (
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

    if v_trocken then
      v_ergebnisse := v_ergebnisse + 1;
      return query select true, v_vid, 0, v_beleg, 'dip-amtlich-endbeleg-v1'::text;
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
    return query select false, v_vid, v_rows, v_beleg, 'dip-amtlich-endbeleg-v1'::text;
  end loop;
end $$;

comment on function public.helmut_ko_automatisch_abschliessen(boolean, integer, text) is
  'Automatischer belegter KO-Abschluss (Standard Trockenlauf): batchweise, atomar, idempotent, fail closed; setzt status=abgeschlossen nur mit gueltigem amtlichem DIP-Endbeleg und ohne offene/geschuetzte Bindungen. Keine Rueckdatierung.';

revoke all on function public.helmut_ko_quellenfassung_sperre() from public, anon, authenticated;
revoke all on function public.helmut_ko_dip_quellfelder_hash_v2(jsonb) from public, anon, authenticated;
revoke all on function public.helmut_ko_dip_abschlussbeleg(text, text, text) from public, anon, authenticated;
revoke all on function public.helmut_ko_automatisch_abschliessen(boolean, integer, text) from public, anon, authenticated;
revoke all on function public.helmut_ko_quellen_verknuepfe(jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.helmut_verstehen_speichere_mit_direktfassung(text, text, bigint, jsonb, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.helmut_verstehen_speichere_mit_breg_fassung(text, text, bigint, jsonb, text, jsonb) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.helmut_ko_quellenfassung_sperre() to service_role';
    execute 'grant execute on function public.helmut_ko_dip_quellfelder_hash_v2(jsonb) to service_role';
    execute 'grant execute on function public.helmut_ko_dip_abschlussbeleg(text, text, text) to service_role';
    execute 'grant execute on function public.helmut_ko_automatisch_abschliessen(boolean, integer, text) to service_role';
    execute 'grant execute on function public.helmut_ko_quellen_verknuepfe(jsonb, jsonb, jsonb) to service_role';
    execute 'grant execute on function public.helmut_verstehen_speichere_mit_direktfassung(text, text, bigint, jsonb, text, jsonb, jsonb) to service_role';
    execute 'grant execute on function public.helmut_verstehen_speichere_mit_breg_fassung(text, text, bigint, jsonb, text, jsonb) to service_role';
  end if;
end $$;

notify pgrst, 'reload schema';
commit;
