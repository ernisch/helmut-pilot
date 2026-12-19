-- Zuerst den vorherigen App-/Worker-Stand aktivieren. Historische Nachweise
-- auf den CAS-Zeilen bleiben erhalten, ebenso alle offenen Reservierungen.
begin;

create or replace function public.helmut_verstehen_reserviere(
  p_vorgang_id   text,
  p_eingabe_hash text,
  p_besitzer     text,
  p_ttl_ms       bigint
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

  -- (b) Unbekannter Ausgang: geschlossen blockiert (Auftrag §8). Kein
  --     automatischer zweiter Modellaufruf. Aufloesbar ueber
  --     helmut_verstehen_ausgang_aufloesen (ausdrueckliche Entscheidung).
  if r.zustand = 'unbekannt' then
    return query select false, r.fencing, r.zustand, 'ausgang-unbekannt'::text, r.ergebnis_hash, r.versuche;
    return;
  end if;

  if p_eingabe_hash = any(r.verworfene_eingabe_hashes) then
    return query select false, r.fencing, r.zustand, 'ausgang-unbekannt'::text, r.ergebnis_hash, r.versuche;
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

  -- (f) Frei / abgelaufen aus 'reserviert' (Absturz VOR dem Modellaufruf —
  --     sicher wiederholbar) / fertig mit ANDERER Eingabe: uebernehmen.
  --     Der Fencing-Wert steigt monoton; damit verliert jeder frühere Besitzer
  --     sein Schreibrecht endgueltig.
  update public.helmut_verstehen_reservierungen res
     set fencing      = res.fencing + 1,
         besitzer     = p_besitzer,
         lease_bis    = now() + v_ttl,
         zustand      = 'reserviert',
         eingabe_hash = p_eingabe_hash,
         -- Der alte Aufruf kann seine Eingabe an kein Originalarchiv binden.
         artikel_inhalt = null,
         artikel_archiviert_am = null,
         versuche     = res.versuche + 1,
         letzter_grund = null,
         updated_at   = now()
   where res.vorgang_id = p_vorgang_id
   returning res.fencing, res.versuche into r.fencing, r.versuche;

  return query select true, r.fencing, 'reserviert'::text, 'uebernommen'::text, null::text, r.versuche;
end;
$$;

drop function if exists public.helmut_verstehen_reserviere(text, text, text, bigint, jsonb);
drop function if exists public.helmut_verstehen_artikelinhalt(jsonb);
notify pgrst, 'reload schema';
commit;
