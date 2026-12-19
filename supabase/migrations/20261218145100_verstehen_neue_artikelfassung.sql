-- Fuehrt den bestehenden Vorgangs-CAS mit archivgebundenen Artikelfassungen fort.
-- Keine Altzeile wird umgeschrieben. Ein unklarer Abschluss sperrt jeden Folgeaufruf.
begin;

alter table public.helmut_verstehen_reservierungen
  add column if not exists artikel_inhalt text,
  add column if not exists artikel_archiviert_am timestamptz,
  add column if not exists verworfene_alt_belege_bis timestamptz,
  add column if not exists verworfene_eingabe_hashes text[] not null default '{}',
  add column if not exists verworfene_artikelinhalte text[] not null default '{}';

-- Aus dem bereits gebundenen Archivtext. Abrufweg, Datumskorrektur, URL und
-- Herausgeberalias erzeugen für denselben Artikel keine neue Texteingabe.
create or replace function public.helmut_verstehen_artikelinhalt(d jsonb)
returns text language sql immutable strict security invoker set search_path = pg_catalog, public
as $$
  select case when d->>'id' ~ '^rd-[a-f0-9]{64}$' and nullif(btrim(d->>'summary'), '') is not null
    then encode(sha256(convert_to(jsonb_build_array(d->>'id', d->>'summary',
      d#>'{raw,helmutDipQuellfelder,vorgangsbezug}', d#>'{raw,helmutDipQuellfelder,ressort}',
      d#>'{raw,helmutDipQuellfelder,urheber}', d#>'{raw,helmutPardokBeleg}',
      d#>'{raw,parlamentsdatenHerkunft}', d#>'{raw,sachsenMedienservice}')::text, 'UTF8')), 'hex') end;
$$;

create or replace function public.helmut_verstehen_reserviere(
  p_vorgang_id   text,
  p_eingabe_hash text,
  p_besitzer     text,
  p_ttl_ms       bigint,
  p_artikelfassung jsonb
)
returns table(
  erlaubt        boolean,
  fencing        bigint,
  zustand        text,
  grund          text,
  ergebnis_hash  text,
  versuche       integer
)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  r          public.helmut_verstehen_reservierungen%rowtype;
  v_ttl      interval;
  v_ergebnis boolean;
  v_archiv   public.helmut_store%rowtype;
  v_dokument jsonb;
  v_inhalt   text;
  v_verworfen boolean := false;
  v_vorgaenger boolean := false;
  v_bekannter_text boolean := false;
  v_parked boolean := coalesce(p_artikelfassung->'neufassung_erforderlich' = 'true'::jsonb, false);
begin
  if p_vorgang_id is null or length(trim(p_vorgang_id)) = 0 then
    raise exception 'helmut_verstehen_reserviere: p_vorgang_id ist Pflicht';
  end if;
  if p_besitzer is null or length(trim(p_besitzer)) = 0 then
    raise exception 'helmut_verstehen_reserviere: p_besitzer ist Pflicht';
  end if;
  if p_eingabe_hash is null or length(trim(p_eingabe_hash)) = 0 then
    raise exception 'helmut_verstehen_reserviere: p_eingabe_hash ist Pflicht';
  end if;

  v_ttl := greatest(coalesce(p_ttl_ms, 300000), 1000) * interval '1 millisecond';

  -- Ankerzeile anlegen (idempotent) und sperren: ab hier ist dieser Vorgang
  -- serialisiert — und NUR dieser.
  insert into public.helmut_verstehen_reservierungen (vorgang_id)
  values (p_vorgang_id)
  on conflict (vorgang_id) do nothing;

  select * into r
    from public.helmut_verstehen_reservierungen res
   where res.vorgang_id = p_vorgang_id
     for update;

  -- (a) Endgueltig aufgegeben — nie wieder automatisch.
  if r.zustand = 'aufgegeben' then
    return query select false, r.fencing, r.zustand, 'aufgegeben'::text, r.ergebnis_hash, r.versuche;
    return;
  end if;

  -- Ein belegter Abschluss ohne verwertbare Antwort nutzt dieselbe Sperrzeile
  -- wie bisher. Nur bei diesen Endgründen ist ein anderer Auftrag zulässig.
  if r.zustand = 'unbekannt' then
    v_verworfen := r.letzter_grund in ('validierung-fehlgeschlagen', 'ki-antwort-nicht-verwertbar')
      and r.eingabe_hash is not null and r.ki_aufrufe > 0 and r.fencing > 0
      and r.besitzer is null and r.lease_bis is null
      and coalesce(r.ergebnis_fencing, 0) < r.fencing;
    if not coalesce(v_verworfen, false) then
      return query select false, r.fencing, r.zustand, 'ausgang-unbekannt'::text, r.ergebnis_hash, r.versuche;
      return;
    end if;
  end if;

  if p_artikelfassung is not null then
    select * into v_archiv from public.helmut_store s where s.id = p_artikelfassung->>'archiv_id';
    if found then
      v_dokument := public.helmut_quellenfassung_dokument(
        p_artikelfassung->>'roh_id', v_archiv.id, p_artikelfassung->>'archiv_sha256', v_archiv.data);
      v_inhalt := public.helmut_verstehen_artikelinhalt(v_dokument);
    else
      return query select false, r.fencing, r.zustand, 'artikelfassung-nicht-belegt'::text, r.ergebnis_hash, r.versuche;
      return;
    end if;
  end if;

  if p_eingabe_hash = any(r.verworfene_eingabe_hashes)
     or v_inhalt = any(r.verworfene_artikelinhalte)
     or v_archiv.updated_at <= r.verworfene_alt_belege_bis then
    return query select false, r.fencing, r.zustand, 'antwort-verworfen'::text, r.ergebnis_hash, r.versuche;
    return;
  end if;

  if v_verworfen then
    -- Die frühere Fassung muss zur selben archivierten Rohkennung gehören.
    -- Bei Altzeilen belegt zusätzlich die bereits vorhandene Vorgangsquelle
    -- die Zuordnung vor der Sperre. Nur ein späterer Zeitstempel reicht nicht.
    if v_inhalt is not null
       and v_archiv.updated_at > coalesce(r.artikel_archiviert_am, r.updated_at)
       and (r.artikel_inhalt is not null or exists (
         select 1 from public.knowledge_objects k
         join public.ko_document_links l on l.knowledge_object_id = k.id
         where k.vorgang_id = p_vorgang_id
           and l.raw_document_id = p_artikelfassung->>'roh_id'
           and l.created_at <= r.updated_at)) then
      select coalesce(bool_or(inhalt is not null and (r.artikel_inhalt is null or inhalt = r.artikel_inhalt)), false),
             coalesce(bool_or(inhalt = v_inhalt), false)
        into v_vorgaenger, v_bekannter_text
        from (
          select public.helmut_verstehen_artikelinhalt(a.data->'dokument') as inhalt
            from public.helmut_store a
           where a.id like left(v_archiv.id, -64) || '%'
             and starts_with(a.id, left(v_archiv.id, -64))
             and a.data#>>'{dokument,id}' = p_artikelfassung->>'roh_id'
             and a.updated_at <= coalesce(r.artikel_archiviert_am, r.updated_at)
        ) alt;
    end if;
    if r.eingabe_hash = p_eingabe_hash or not v_vorgaenger or v_bekannter_text then
      return query select false, r.fencing, r.zustand,
        case when p_artikelfassung is null then 'ausgang-unbekannt' else 'antwort-verworfen' end,
        r.ergebnis_hash, r.versuche;
      return;
    end if;
  end if;

  -- Ein als fehlgeschlagen markiertes KO ohne belegten vorherigen Abschluss
  -- darf auch bei anderem Archivinhalts-Hash kein Modellbudget beanspruchen.
  -- Die leere Reservierung nach einer belegten Nichtabsendung bleibt nachholbar.
  if v_parked and not coalesce(v_verworfen, false)
     and cardinality(r.verworfene_eingabe_hashes) = 0 then
    return query select false, r.fencing, r.zustand, 'neufassung-nicht-freigegeben'::text, r.ergebnis_hash, r.versuche;
    return;
  end if;

  -- (c) Idempotenz: dieselbe Eingabe ist bereits fertig verstanden.
  if r.zustand = 'fertig' and r.eingabe_hash is not distinct from p_eingabe_hash then
    return query select false, r.fencing, r.zustand, 'bereits-fertig'::text, r.ergebnis_hash, r.versuche;
    return;
  end if;

  -- (d) Lebendes Lease.
  if r.zustand in ('reserviert', 'modell-laeuft')
     and r.lease_bis is not null and r.lease_bis > now() then
    if r.besitzer is not distinct from p_besitzer then
      -- Derselbe Besitzer fragt erneut (Wiedereintritt): Lease auffrischen,
      -- FENCING NICHT erhoehen — sonst entwertete er sein eigenes Schreibrecht.
      update public.helmut_verstehen_reservierungen res
         set lease_bis = now() + v_ttl, updated_at = now()
       where res.vorgang_id = p_vorgang_id;
      return query select true, r.fencing, r.zustand, 'wiedereintritt'::text, r.ergebnis_hash, r.versuche;
      return;
    end if;
    return query select false, r.fencing, r.zustand, 'belegt'::text, r.ergebnis_hash, r.versuche;
    return;
  end if;

  -- (e) Abgelaufenes Lease AUS 'modell-laeuft': der Ausgang eines bezahlten
  --     Modellaufrufs ist unbekannt. Genau EINE sichere automatische
  --     Aufloesung: liegt das Ergebnis nachweislich in knowledge_objects
  --     (Fencing >= dem des Abgestuerzten), lag der Absturz NACH dem
  --     Speichern — dann ist der Ausgang belegt bekannt.
  if r.zustand = 'modell-laeuft' then
    select exists (
      select 1 from public.knowledge_objects k
       where k.vorgang_id = p_vorgang_id
         and coalesce(k.verstehen_fencing, -1) >= r.fencing
    ) into v_ergebnis;

    if v_ergebnis then
      update public.helmut_verstehen_reservierungen res
         set zustand = 'fertig', ergebnis_fencing = r.fencing, besitzer = null,
             lease_bis = null, letzter_grund = 'ausgang-aus-ergebnis-belegt', updated_at = now()
       where res.vorgang_id = p_vorgang_id;
      -- Der Ausgang ist damit derselbe wie bei (c): fertig, dieselbe Eingabe.
      if r.eingabe_hash is not distinct from p_eingabe_hash then
        return query select false, r.fencing, 'fertig'::text, 'bereits-fertig'::text, r.ergebnis_hash, r.versuche;
        return;
      end if;
      -- Neue Eingabe zu einem jetzt belegt fertigen Vorgang: normal weiterreichen.
      r.zustand := 'fertig';
      r.besitzer := null;
    else
      update public.helmut_verstehen_reservierungen res
         set zustand = 'unbekannt', besitzer = null, lease_bis = null,
             letzter_grund = 'absturz-nach-modellstart', updated_at = now()
       where res.vorgang_id = p_vorgang_id;
      return query select false, r.fencing, 'unbekannt'::text, 'ausgang-unbekannt'::text, r.ergebnis_hash, r.versuche;
      return;
    end if;
  end if;

  -- (f) Belegbar verworfen mit neuer Fassung / frei / abgelaufen aus 'reserviert' (Absturz VOR dem Modellaufruf —
  --     sicher wiederholbar) / fertig mit ANDERER Eingabe: uebernehmen.
  --     Der Fencing-Wert steigt monoton; damit verliert jeder frühere Besitzer
  --     sein Schreibrecht endgueltig.
  update public.helmut_verstehen_reservierungen res
     set fencing      = res.fencing + 1,
         besitzer     = p_besitzer,
         lease_bis    = now() + v_ttl,
         zustand      = 'reserviert',
         eingabe_hash = p_eingabe_hash,
         artikel_inhalt = v_inhalt,
         artikel_archiviert_am = v_archiv.updated_at,
         verworfene_alt_belege_bis = case when v_verworfen and r.artikel_inhalt is null
           then greatest(res.verworfene_alt_belege_bis, r.updated_at) else res.verworfene_alt_belege_bis end,
         verworfene_eingabe_hashes = case when v_verworfen
           then array_append(res.verworfene_eingabe_hashes, r.eingabe_hash) else res.verworfene_eingabe_hashes end,
         verworfene_artikelinhalte = case when v_verworfen and r.artikel_inhalt is not null
           then array_append(res.verworfene_artikelinhalte, r.artikel_inhalt) else res.verworfene_artikelinhalte end,
         versuche     = res.versuche + 1,
         letzter_grund = null,
         updated_at   = now()
   where res.vorgang_id = p_vorgang_id
   returning res.fencing, res.versuche into r.fencing, r.versuche;

  return query select true, r.fencing, 'reserviert'::text, 'uebernommen'::text, null::text, r.versuche;
end;
$$;

-- Die Vier-Argument-Schnittstelle bleibt für die bisherigen Aufrufer erhalten.
create or replace function public.helmut_verstehen_reserviere(
  p_vorgang_id text, p_eingabe_hash text, p_besitzer text, p_ttl_ms bigint)
returns table(erlaubt boolean, fencing bigint, zustand text, grund text, ergebnis_hash text, versuche integer)
language sql security invoker set search_path = public, pg_temp as $$
  select * from public.helmut_verstehen_reserviere(p_vorgang_id, p_eingabe_hash, p_besitzer, p_ttl_ms, null::jsonb);
$$;

revoke all on function public.helmut_verstehen_artikelinhalt(jsonb),
  public.helmut_verstehen_reserviere(text, text, text, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.helmut_verstehen_artikelinhalt(jsonb),
  public.helmut_verstehen_reserviere(text, text, text, bigint, jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
