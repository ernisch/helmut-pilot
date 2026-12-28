-- Lokal vorbereiteter, gesondert freigabepflichtiger Pfad. Keine Aktivierung.
begin;

-- Ereignisse im vorhandenen Store bleiben auch gegen spätere normale
-- service_role-Updates und Löschungen geschützt. DDL-Rückwege bleiben separat.
create or replace function public.helmut_ko_wiedereroeffnung_audit_schuetzen()
returns trigger language plpgsql security invoker set search_path = pg_catalog, public as $$
begin
  if old.id ~ '^main-ko-wiedereroeffnung-[a-f0-9]{64}$' then
    raise exception 'ko-wiedereroeffnung: audit-unveraenderlich';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if new.id ~ '^main-ko-wiedereroeffnung-[a-f0-9]{64}$' then
    raise exception 'ko-wiedereroeffnung: audit-unveraenderlich';
  end if;
  return new;
end $$;
revoke all on function public.helmut_ko_wiedereroeffnung_audit_schuetzen() from public, anon, authenticated;
drop trigger if exists helmut_ko_wiedereroeffnung_audit_trg on public.helmut_store;
create trigger helmut_ko_wiedereroeffnung_audit_trg before update or delete on public.helmut_store
  for each row execute function public.helmut_ko_wiedereroeffnung_audit_schuetzen();

-- Der bestehende manuelle Abschluss darf die historische Bindung nach einer
-- Wiederöffnung nicht überschreiben. Eine spätere erneute Schließung braucht
-- einen eigenen fachlich geprüften Pfad.
create or replace function public.helmut_ko_wiedereroeffnung_spur_schuetzen()
returns trigger language plpgsql security invoker set search_path = pg_catalog, public as $$
declare v_id text;
begin
  if old.status <> 'abgeschlossen' and old.abschluss_beleg is not null then
    v_id := 'main-ko-wiedereroeffnung-' || encode(sha256(convert_to(old.vorgang_id, 'UTF8')), 'hex');
    if exists (select 1 from public.helmut_store s where s.id = v_id)
      and (new.vorgang_id is distinct from old.vorgang_id
        or new.abgeschlossen_am is distinct from old.abgeschlossen_am
        or new.abschluss_beleg is distinct from old.abschluss_beleg
        or new.abschluss_automatik is distinct from old.abschluss_automatik
        or new.abschluss_korrigiert_am is distinct from old.abschluss_korrigiert_am
        or new.abschluss_korrektur_grund is distinct from old.abschluss_korrektur_grund
        or new.status = 'abgeschlossen') then
      raise exception 'ko-wiedereroeffnung: historische-spur-geschuetzt';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.helmut_ko_wiedereroeffnung_spur_schuetzen() from public, anon, authenticated;
drop trigger if exists helmut_ko_wiedereroeffnung_spur_trg on public.knowledge_objects;
create trigger helmut_ko_wiedereroeffnung_spur_trg before update on public.knowledge_objects
  for each row execute function public.helmut_ko_wiedereroeffnung_spur_schuetzen();

-- p_erwartet ist der undurchsichtige Wert der privaten, lesenden Vorschau.
-- Vorschau und Schreibpfad teilen denselben Prüfkern; der Schreibpfad sperrt erneut.
-- Der aktuelle Legacy-Admin und seine Sitzung werden gegengeprüft.
create or replace function helmut_authz.ko_wiedereroeffnung_kern(
  p_vorgang text, p_erwartet jsonb, p_akteur text, p_sitzung_hash text, p_grund text, p_vorschau boolean
) returns table(vorgang_id text, geaenderte_zeilen integer, wiederholt boolean, bindung jsonb)
language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  v_auth jsonb; v_akteur jsonb; v_sitzung jsonb; v_zahl integer;
  v_ids text[]; v_raw text[]; v_ist jsonb; v_event jsonb; v_eventid text;
  v_rows integer; v_bindung jsonb;
begin
  if p_vorgang is null or btrim(p_vorgang) <> p_vorgang or length(p_vorgang) not between 1 and 200
     or p_vorgang ~ '[[:cntrl:]]' or p_vorschau is null
     or (not p_vorschau and (jsonb_typeof(p_erwartet) is distinct from 'object'
       or p_erwartet - 'bindung' <> '{}'::jsonb or coalesce(p_erwartet->>'bindung','') !~ '^[a-f0-9]{64}$'))
     or p_akteur is null or p_akteur !~ '^[A-Za-z0-9][A-Za-z0-9-]{0,119}$'
     or p_sitzung_hash is null or p_sitzung_hash !~ '^[a-f0-9]{64}$'
     or p_grund is null or length(btrim(p_grund)) not between 1 and 500 or p_grund ~ '[[:cntrl:]]'
  then raise exception 'ko-wiedereroeffnung: argumente'; end if;
  if not p_vorschau then
  perform set_config('lock_timeout', '2s', true);
  -- Gemeinsame Reihenfolge mit Retention und Abschluss; keine parallele Auswahl.
  perform pg_advisory_xact_lock(7420261225::bigint);
  perform pg_advisory_xact_lock(7420261226::bigint);
  perform pg_advisory_xact_lock(7420261227::bigint);
  lock table public.helmut_verstehen_reservierungen in share mode;
  lock table public.ko_document_links in share mode;
  lock table public.ko_relations in share mode;
  lock table public.raw_documents in share mode;
  lock table public.decisions in share mode;
  lock table public.topic_memory in share mode;
  lock table public.interactions in share mode;
  lock table public.office_outputs in share mode;
  lock table public.matching_results in share mode;
  lock table public.helmut_jobs in share mode;
  lock table public.knowledge_objects in share mode;
  perform 1 from public.helmut_store where id = 'main-auth' for update;
  end if;
  select data into v_auth from public.helmut_auth_store_v2 where id = 'main-auth';
  if jsonb_typeof(v_auth->'users') is distinct from 'array'
     or jsonb_typeof(v_auth->'sessions') is distinct from 'array' then
    raise exception 'ko-wiedereroeffnung: auth-unbestaetigt';
  end if;
  select count(*), min(e::text)::jsonb into v_zahl, v_akteur
    from jsonb_array_elements(v_auth->'users') e where e->>'id' = p_akteur;
  if v_zahl <> 1 or v_akteur->>'role' is distinct from 'admin'
     or v_akteur->'active' is distinct from 'true'::jsonb
     or coalesce(v_akteur->>'status','') not in ('aktiv','testphase','pausiert')
     or coalesce(v_akteur->>'passwordHash','') = '' or coalesce(v_akteur->>'passwordSalt','') = ''
     or v_akteur->'op03Enrollment' = 'true'::jsonb
     or (v_akteur->'op03Transition' is not null and v_akteur->'op03Transition' <> 'null'::jsonb
       and coalesce(v_akteur#>>'{op03Transition,phase}','') not in ('preparing','pending','legacy')) then
    raise exception 'ko-wiedereroeffnung: akteur-nicht-befugt';
  end if;
  select count(*), min(e::text)::jsonb into v_zahl, v_sitzung
    from jsonb_array_elements(v_auth->'sessions') e
    where e->>'userId' = p_akteur and e->>'tokenHash' = p_sitzung_hash;
  if v_zahl <> 1 or coalesce(v_sitzung->>'expiresAt','') = ''
     or (v_sitzung->>'expiresAt')::timestamptz <= clock_timestamp() then
    raise exception 'ko-wiedereroeffnung: sitzung-unbestaetigt';
  end if;
  v_eventid := 'main-ko-wiedereroeffnung-' || encode(sha256(convert_to(p_vorgang, 'UTF8')), 'hex');
  select data into v_event from public.helmut_store where id = v_eventid;
  -- Unter der Tabellensperre zunächst höchstens ein Element über der Grenze lesen.
  -- So werden weder eine übergroße Familie gesperrt noch ihre Quellen aggregiert.
  select coalesce(array_agg(id order by id), '{}'::text[]) into v_ids
    from (select k.id from public.knowledge_objects k where k.vorgang_id = p_vorgang
      order by k.id limit 101) begrenzt;
  if cardinality(v_ids) = 0 or cardinality(v_ids) > 100 then
    raise exception 'ko-wiedereroeffnung: ziel-oder-abschluss-abweichung';
  end if;
  if not p_vorschau then
    perform 1 from public.knowledge_objects k where k.id = any(v_ids) and k.vorgang_id = p_vorgang order by k.id for update;
  end if;
  select coalesce(array_agg(k.id order by k.id), '{}'::text[]),
    coalesce(jsonb_agg(jsonb_build_object('id',k.id,'ko_version',k.ko_version,
      'status',case when v_event is not null and k.status = 'beobachtung' then 'abgeschlossen' else k.status end,
      'understanding_status',k.understanding_status,'abgeschlossen_am',k.abgeschlossen_am,
      'abschluss_beleg',k.abschluss_beleg,'abschluss_automatik',k.abschluss_automatik,
      'abschluss_korrigiert_am',k.abschluss_korrigiert_am,'abschluss_korrektur_grund',k.abschluss_korrektur_grund,
      'ko_hash',encode(sha256(convert_to((to_jsonb(k) || jsonb_build_object('status',
        case when v_event is not null and k.status = 'beobachtung' then 'abgeschlossen' else k.status end))::text,'UTF8')),'hex'),
      'quellen_hash',encode(sha256(convert_to(coalesce((select jsonb_agg(jsonb_build_array(to_jsonb(l),to_jsonb(r))
        order by l.raw_document_id) from public.ko_document_links l join public.raw_documents r on r.id=l.raw_document_id
        where l.knowledge_object_id=k.id),'[]'::jsonb)::text,'UTF8')),'hex'))
      order by k.id),'[]'::jsonb)
    into v_ids,v_ist from public.knowledge_objects k where k.vorgang_id = p_vorgang and k.id = any(v_ids);
  if cardinality(v_ids) = 0 or cardinality(v_ids) > 100 then
    raise exception 'ko-wiedereroeffnung: ziel-oder-abschluss-abweichung';
  end if;
  v_bindung := jsonb_build_object('bindung', encode(sha256(convert_to(jsonb_build_array(p_vorgang,v_ist)::text,'UTF8')),'hex'));
  if not p_vorschau and v_bindung is distinct from p_erwartet then
    raise exception 'ko-wiedereroeffnung: ziel-oder-abschluss-abweichung';
  end if;
  if p_vorschau and v_event is not null then
    raise exception 'ko-wiedereroeffnung: bereits-wiedereroeffnet';
  end if;
  if v_event is not null then
    if v_event->>'vorgang' is distinct from p_vorgang or v_event->'abschluss' is distinct from p_erwartet
       or v_event->>'akteur' is distinct from p_akteur or v_event->>'grund' is distinct from btrim(p_grund)
       or exists (select 1 from public.knowledge_objects k where k.id = any(v_ids) and k.status <> 'beobachtung') then
      raise exception 'ko-wiedereroeffnung: wiederholung-abweichend';
    end if;
    return query select p_vorgang, 0, true, null::jsonb; return;
  end if;
  if exists (select 1 from public.knowledge_objects k where k.id = any(v_ids)
    and (k.status <> 'abgeschlossen' or k.understanding_status is distinct from 'complete'
      or k.abgeschlossen_am is null or coalesce(btrim(k.abschluss_beleg),'') = '' or k.deadline is not null))
    or exists (select 1 from public.helmut_verstehen_reservierungen r where r.vorgang_id = p_vorgang and r.zustand is distinct from 'fertig')
    or exists (select 1 from public.helmut_ko_quellenfassungen q where q.knowledge_object_id = any(v_ids))
    or exists (select 1 from public.decisions d where d.knowledge_object_id = any(v_ids) or d.vorgang_id = p_vorgang)
    or exists (select 1 from public.topic_memory t where t.knowledge_object_id = any(v_ids) or t.vorgang_id = p_vorgang)
    or exists (select 1 from public.interactions i where i.knowledge_object_id = any(v_ids))
    or exists (select 1 from public.office_outputs o where o.knowledge_object_id = any(v_ids))
    or exists (select 1 from public.matching_results m where m.knowledge_object_id = any(v_ids) or m.vorgang_id = p_vorgang)
    or exists (select 1 from public.ko_relations r where (r.from_ko_id = any(v_ids) or r.to_ko_id = any(v_ids))
      and not (r.from_ko_id = any(v_ids) and r.to_ko_id = any(v_ids))) then
    raise exception 'ko-wiedereroeffnung: schutz';
  end if;
  select coalesce(array_agg(distinct l.raw_document_id order by l.raw_document_id),'{}'::text[])
    into v_raw from public.ko_document_links l where l.knowledge_object_id = any(v_ids);
  if exists (select 1 from public.helmut_jobs j where j.status <> 'erledigt' and
      (position(p_vorgang in j.payload::text) > 0
       or exists (select 1 from unnest(v_ids) x(id) where position(x.id in j.payload::text) > 0)
       or exists (select 1 from unnest(v_raw) x(id) where position(x.id in j.payload::text) > 0))) then
    raise exception 'ko-wiedereroeffnung: auftrag';
  end if;
  if p_vorschau then
    return query select p_vorgang, 0, false, v_bindung; return;
  end if;
  -- Die Auth-Zeile bleibt gesperrt; ihre Zeitgrenze kann dennoch verstrichen sein.
  if (v_sitzung->>'expiresAt')::timestamptz <= clock_timestamp() then
    raise exception 'ko-wiedereroeffnung: sitzung-unbestaetigt';
  end if;
  insert into public.helmut_store(id, data) values (v_eventid,
    jsonb_build_object('version',1,'aktion','ko-wiedereroeffnung','vorgang',p_vorgang,
      'abschluss',p_erwartet,'akteur',p_akteur,'grund',btrim(p_grund),'zeitpunkt',clock_timestamp()));
  update public.knowledge_objects k set status = 'beobachtung'
    where k.id = any(v_ids) and k.vorgang_id = p_vorgang and k.status = 'abgeschlossen';
  get diagnostics v_rows = row_count;
  if v_rows <> cardinality(v_ids) then raise exception 'ko-wiedereroeffnung: unvollstaendige-familie'; end if;
  return query select p_vorgang,v_rows,false,null::jsonb;
end $$;
revoke all on function helmut_authz.ko_wiedereroeffnung_kern(text,jsonb,text,text,text,boolean) from public, anon, authenticated;
grant execute on function helmut_authz.ko_wiedereroeffnung_kern(text,jsonb,text,text,text,boolean) to service_role;
create or replace function helmut_authz.ko_wiedereroeffnung_vorschau(p_vorgang text,p_akteur text,p_sitzung_hash text,p_grund text)
returns table(vorgang_id text, bindung jsonb) language sql security invoker set search_path = pg_catalog, public, helmut_authz as $$
  select k.vorgang_id,k.bindung from helmut_authz.ko_wiedereroeffnung_kern(p_vorgang,null,p_akteur,p_sitzung_hash,p_grund,true) k;
$$;
revoke all on function helmut_authz.ko_wiedereroeffnung_vorschau(text,text,text,text) from public, anon, authenticated;
grant execute on function helmut_authz.ko_wiedereroeffnung_vorschau(text,text,text,text) to service_role;
create or replace function public.helmut_ko_gezielt_wiedereroeffnen(p_vorgang text,p_erwartet jsonb,p_akteur text,p_sitzung_hash text,p_grund text)
returns table(vorgang_id text, geaenderte_zeilen integer, wiederholt boolean)
language sql security invoker set search_path = pg_catalog, public, helmut_authz as $$
  select k.vorgang_id,k.geaenderte_zeilen,k.wiederholt from helmut_authz.ko_wiedereroeffnung_kern(p_vorgang,p_erwartet,p_akteur,p_sitzung_hash,p_grund,false) k;
$$;
revoke all on function public.helmut_ko_gezielt_wiedereroeffnen(text,jsonb,text,text,text) from public, anon, authenticated;
grant execute on function public.helmut_ko_gezielt_wiedereroeffnen(text,jsonb,text,text,text) to service_role;
notify pgrst, 'reload schema';
commit;
