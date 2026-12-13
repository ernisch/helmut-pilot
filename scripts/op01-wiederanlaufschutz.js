"use strict";

const crypto = require("node:crypto");

const MAGIC = Buffer.from("HLOP01N1");
const SHA256 = /^[a-f0-9]{64}$/;
const MANDAT = /^[a-z0-9][a-z0-9_-]{0,199}$/;
const MAX_JOURNAL = 1024 * 1024;
// Deliberate list of tenant keys, including rows without a profile FK.
const MANDATSSPALTEN = {
  profiles: ["id"], mandate_profiles: ["user_id"], briefings: ["user_id"], decisions: ["user_id"],
  matching_results: ["user_id"], matching_runs: ["user_id"], profile_embeddings: ["user_id"],
  office_outputs: ["user_id"], matching_weights: ["user_id"], topic_memory: ["user_id"], interactions: ["user_id"],
  user_notes: ["user_id"], daily_tasks: ["user_id"], communication_drafts: ["user_id"],
  political_items: ["user_id"], personalized_recommendations: ["user_id"], priority_changes: ["user_id"],
  llm_usage: ["politician_id", "user_id"], helmut_jobs: ["tenant_id"]
};

function zeit(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(value)) {
    throw Error("Nachlaufzeitpunkt ungueltig");
  }
  const millis = Date.parse(value);
  if (!Number.isFinite(millis)) throw Error("Nachlaufzeitpunkt ungueltig");
  // Keep the precision reported by PostgreSQL for ordering around the snapshot.
  const part = value.match(/\.(\d{1,6})/);
  return BigInt(millis) * 1000n + BigInt(part?.[1].padEnd(6, "0").slice(3) || 0);
}

function bindung(eingabe, quittung) {
  if (!eingabe || Object.keys(eingabe).sort().join(",") !== "bis,loeschungen,von"
      || !Array.isArray(eingabe.loeschungen) || !SHA256.test(quittung.sha256)) {
    throw Error("Nachlaufjournal ungueltig");
  }
  const von = zeit(eingabe.von);
  const bis = zeit(eingabe.bis);
  if (von > zeit(quittung.snapshotZeit) || bis < zeit(quittung.snapshotZeit) || von > bis || bis > BigInt(Date.now()) * 1000n) {
    throw Error("Nachlaufjournal deckt den Snapshot nicht bis zum Bestaetigungsstand");
  }
  for (const entry of eingabe.loeschungen) {
    if (!entry || Object.keys(entry).sort().join(",") !== "mandat,zeit" || typeof entry.mandat !== "string"
        || !MANDAT.test(entry.mandat) || zeit(entry.zeit) < von || zeit(entry.zeit) > bis) {
      throw Error("Loeschvermerk ausserhalb des gebundenen Nachlaufs");
    }
  }
  return { version: 1, archivSha256: quittung.sha256, snapshotZeit: quittung.snapshotZeit, ...eingabe };
}

function journalKey(key) {
  return crypto.createSecretKey(crypto.createHmac("sha256", key.key).update("HELMUT OP01 Nachlaufjournal v1").digest());
}

function siegeln(eingabe, quittung, key) {
  const dokument = Buffer.from(JSON.stringify(bindung(eingabe, quittung)));
  if (dokument.length > MAX_JOURNAL) throw Error("Nachlaufjournal zu gross");
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", journalKey(key), nonce);
  cipher.setAAD(MAGIC);
  return Buffer.concat([MAGIC, nonce, cipher.update(dokument), cipher.final(), cipher.getAuthTag()]);
}

function oeffnen(bytes, quittung, key, erwarteterHash, erwartetesEnde) {
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  if (!SHA256.test(erwarteterHash) || sha256 !== erwarteterHash || bytes.length > MAX_JOURNAL + 36
      || bytes.length <= 36 || !bytes.subarray(0, 8).equals(MAGIC)) {
    throw Error("Bestaetigte Nachlauf-Pruefsumme oder Format stimmt nicht");
  }
  const cipher = crypto.createDecipheriv("aes-256-gcm", journalKey(key), bytes.subarray(8, 20));
  cipher.setAAD(MAGIC);
  cipher.setAuthTag(bytes.subarray(-16));
  const offen = Buffer.concat([cipher.update(bytes.subarray(20, -16)), cipher.final()]);
  let parsed;
  try { parsed = JSON.parse(offen.toString("utf8")); }
  catch { throw Error("Nachlaufjournal enthaelt kein gueltiges JSON"); }
  finally { offen.fill(0); }
  const { version, archivSha256, snapshotZeit, ...eingabe } = parsed;
  if (version !== 1 || archivSha256 !== quittung.sha256 || snapshotZeit !== quittung.snapshotZeit
      || zeit(eingabe.bis) !== zeit(erwartetesEnde)) {
    throw Error("Nachlauf passt nicht zum Archiv und bestaetigten Stichtag");
  }
  bindung(eingabe, quittung);
  const snapshot = zeit(quittung.snapshotZeit);
  const loeschungen = eingabe.loeschungen.filter(entry => zeit(entry.zeit) >= snapshot);
  return { sha256, bis: eingabe.bis, mandate: [...new Set(loeschungen.map(entry => entry.mandat))] };
}

// Executes only inside the freshly restored, private socket cluster. All restored
// credentials are disabled. Re-enrolment always comes from a separately verified
// current identity, never from passwords or sessions in a database snapshot.
function nachlaufSql({ mandate }) {
  if (!mandate.every(id => typeof id === "string" && MANDAT.test(id))) throw Error("Ungueltige Mandatskennung");
  const schluessel = Object.entries(MANDATSSPALTEN).flatMap(([table, columns]) =>
    columns.map(column => `('${table}', '${column}')`));
  return `
begin;
set local search_path = pg_catalog, pg_temp;
create temp table op01_mandate (id text primary key) on commit drop;
insert into op01_mandate select jsonb_array_elements_text('${JSON.stringify(mandate)}');
create temp table op01_konten (id text primary key) on commit drop;
create temp table op01_auth_ids (id uuid primary key) on commit drop;
do $op01$
declare
  eintrag record;
  rest boolean;
  felder text[] := array['assignments','dailyInputs','auditEvents','systemErrors'];
  -- Same permitted receipt fields as deleteAuthDataForPolitician(kostenErhalten).
  kostenfelder constant text[] := array['id','createdAt','model','callType','promptTokens','completionTokens',
    'totalTokens','estimatedCost','durationMs','success','keinAufruf','serviceContractHash','tariffId',
    'budgetTicketId','costIntentId','costPlanHash','costRequestHash','costPhase','costBasis'];
  feld text;
  authdaten jsonb;
  authrevision text;
  authBudget jsonb;
  nutzungsbelege jsonb;
  gefunden text;
  mandat text;
  vollzugVorhanden boolean := to_regprocedure('public.helmut_mandatsloeschung_vollzug(text,text)') is not null;
begin
  if current_setting('listen_addresses') <> '' or current_database() <> 'op01_wiederherstellung' then
    raise exception 'OP 01 braucht den isolierten Wiederherstellungscluster';
  end if;
  if to_regclass('public.helmut_store') is null or to_regclass('public.profiles') is null
      or not exists(select 1 from public.helmut_store where id='main' and jsonb_typeof(data)='object')
      or exists(select 1 from public.helmut_store where id like '%-auth' and id <> 'main-auth') then
    raise exception 'OP 01: unbekanntes Anwendungs- oder Kontoinventar';
  end if;

  -- Use the same ownership checks as the normal deletion path before
  -- changing restored data. An old running job stays unresolved.
  if vollzugVorhanden then
    for mandat in select id from op01_mandate order by id loop
      if public.helmut_mandatsloeschung_sperren(mandat,'main') is distinct from 'gesperrt' then
        raise exception 'OP 01: Quellen- oder Sperrbindung nicht bestaetigt';
      end if;
      if public.helmut_mandatsloeschung_warteschlange(mandat)->>'status' is distinct from 'bereit' then
        raise exception 'OP 01: Warteschlange nicht freigegeben';
      end if;
      if public.helmut_mandatsloeschung_plaene(mandat,'main')->>'status' is distinct from 'bereinigt' then
        raise exception 'OP 01: Tagesplan nicht bereinigt';
      end if;
    end loop;
  end if;

  insert into op01_konten
    select distinct u->>'id' from public.helmut_store s
    cross join lateral jsonb_array_elements(coalesce(s.data->'users','[]')) u
    where s.id='main-auth' and (u->>'politicianId') in (select id from op01_mandate);
  if to_regclass('helmut_authz.accounts') is not null then
    if to_regclass('helmut_authz.memberships') is null or to_regclass('auth.sessions') is null
        or to_regclass('auth.users') is null then raise exception 'OP 01: unvollstaendige OP-03-Bindung'; end if;
    insert into op01_konten select distinct account_id from helmut_authz.memberships
      where role='owner' and mandate_id in (select id from op01_mandate) on conflict do nothing;
    if exists(select from helmut_authz.memberships m
      where m.account_id in (select id from op01_konten) and m.mandate_id not in (select id from op01_mandate)) then
      raise exception 'OP 01: geloeschtes OP-03-Konto noch an anderes Mandat gebunden';
    end if;
    insert into op01_auth_ids
      select auth_user_id from helmut_authz.accounts where account_id in (select id from op01_konten);
    delete from helmut_authz.memberships where mandate_id in (select id from op01_mandate)
      or account_id in (select id from op01_konten);
    if to_regclass('helmut_authz.export_receipts') is not null then
      delete from helmut_authz.export_receipts where mandate_id in (select id from op01_mandate)
        or account_id in (select id from op01_konten);
    end if;
    if to_regclass('helmut_authz.revoked_sessions') is not null then
      delete from helmut_authz.revoked_sessions where auth_user_id in (select id from op01_auth_ids);
    end if;
    delete from helmut_authz.accounts where account_id in (select id from op01_konten);
    update helmut_authz.accounts
       set status='suspended', sessions_valid_after=greatest(sessions_valid_after, clock_timestamp()),
           revision=revision+1, updated_at=clock_timestamp();
    update helmut_authz.memberships set active=false, can_write=false;
    if exists(select from helmut_authz.accounts where status <> 'suspended')
       or exists(select from helmut_authz.memberships where active or can_write) then
      raise exception 'OP 01: OP-03-Sperre nicht bestaetigt';
    end if;
  end if;

  if to_regclass('public.helmut_auth_store_v2') is not null then
    select v.data,v.auth_revision into authdaten,authrevision from public.helmut_auth_store_v2 v where v.id='main-auth';
  else
    select s.data into authdaten from public.helmut_store s where s.id='main-auth';
  end if;
  if authdaten is not null then
    authBudget := authdaten->'betriebskostenBudget';
    authdaten := authdaten || jsonb_build_object(
    'users', (select coalesce(jsonb_agg(
      (u - 'passwordHash' - 'passwordSalt' - 'op03Transition') ||
      '{"active":false,"status":"deaktiviert"}'::jsonb order by ord), '[]')
      from jsonb_array_elements(coalesce(authdaten->'users','[]')) with ordinality as a(u,ord)
      where not exists(select 1 from op01_konten k where k.id=u->>'id')),
    'sessions', '[]'::jsonb, 'passwordTokens', '[]'::jsonb);
    foreach feld in array felder loop
      if jsonb_typeof(authdaten->feld) is null then continue; end if;
      authdaten := jsonb_set(authdaten, array[feld], (select coalesce(jsonb_agg(item order by ord),'[]')
        from jsonb_array_elements(authdaten->feld) with ordinality as a(item,ord)
        where not exists(select 1 from op01_mandate m where m.id in
            (item->>'politicianId',item->>'profileId',item->>'mandateId',item->>'userId'))
          and not exists(select 1 from op01_konten k where k.id=item->>'userId')));
    end loop;
    if authdaten ? 'llmUsage' then
      select coalesce(jsonb_agg(case when exists(select from op01_mandate m where m.id in
          (item->>'politicianId',item->>'profileId',item->>'mandateId',item->>'tenantId',item->>'userId'))
        or exists(select from op01_konten k where k.id=item->>'userId') then
          (select coalesce(jsonb_object_agg(k,v),'{}') from jsonb_each(item) e(k,v) where k=any(kostenfelder))
        else item end order by ord),'[]') into nutzungsbelege
      from jsonb_array_elements(authdaten->'llmUsage') with ordinality as a(item,ord);
      authdaten := jsonb_set(authdaten,'{llmUsage}',nutzungsbelege);
    end if;
    if to_regclass('public.helmut_auth_store_v2') is not null then
      select u.id into strict gefunden from public.helmut_auth_cas_patch_v2(
        'main-auth',authrevision,gen_random_uuid(),authdaten - '_authStoreRevision',array[]::text[]) u;
      select v.data into strict authdaten from public.helmut_auth_store_v2 v where v.id=gefunden;
    else
      update public.helmut_store s set data=authdaten where s.id='main-auth' returning s.data into strict authdaten;
    end if;
    if exists(select 1 from jsonb_array_elements(authdaten->'users') u
        where u ? 'passwordHash' or u ? 'passwordSalt' or u->>'active' is distinct from 'false')
        or authdaten->'sessions' is distinct from '[]'::jsonb
        or authdaten->'passwordTokens' is distinct from '[]'::jsonb then
      raise exception 'OP 01: Altzugang nicht sicher entfernt';
    end if;
    if authBudget is distinct from (authdaten->'betriebskostenBudget') then
      raise exception 'OP 01: Budgetstand unerwartet geaendert';
    end if;
    if nutzungsbelege is distinct from (authdaten->'llmUsage') then
      raise exception 'OP 01: Auth-Kostenbelege nicht bestaetigt';
    end if;
    foreach feld in array felder loop
      if exists(select 1 from jsonb_array_elements(coalesce(authdaten->feld,'[]')) item
        where exists(select 1 from op01_mandate m where m.id in
            (item->>'politicianId',item->>'profileId',item->>'mandateId',item->>'userId'))
          or exists(select 1 from op01_konten k where k.id=item->>'userId')) then
        raise exception 'OP 01: geloeschte Auth-Daten wiedergefunden';
      end if;
    end loop;
  end if;

  if to_regclass('auth.users') is not null then
    if not exists(select from pg_attribute where attrelid='auth.users'::regclass
        and attname='banned_until' and not attisdropped)
      or not exists(select from pg_attribute where attrelid='auth.users'::regclass
        and attname='encrypted_password' and not attisdropped) then
      raise exception 'OP 01: unbekannte Auth-Benutzerversion';
    end if;
    update auth.users set banned_until='infinity', encrypted_password=null;
    if exists(select from auth.users where banned_until is distinct from 'infinity'::timestamptz
        or encrypted_password is not null) then raise exception 'OP 01: Auth-Sperre nicht bestaetigt'; end if;
  end if;
  for eintrag in select oid::regclass as relation from pg_class where oid in
    (to_regclass('auth.sessions'),to_regclass('auth.refresh_tokens'),to_regclass('auth.one_time_tokens'),
     to_regclass('auth.flow_state')) loop
    execute format('delete from %s',eintrag.relation);
    execute format('select exists(select from %s)',eintrag.relation) into rest;
    if rest then raise exception 'OP 01: Auth-Alttoken verblieben'; end if;
  end loop;
  if to_regclass('auth.users') is not null then
    delete from auth.users where id in (select id from op01_auth_ids);
    if exists(select from auth.users where id in (select id from op01_auth_ids)) then
      raise exception 'OP 01: geloeschte Auth-Bindung verblieben';
    end if;
  end if;

  update public.helmut_store s set data =
    case when s.data ? 'profiles' then jsonb_set(s.data,'{profiles}',(s.data->'profiles') - ids.mandate)
      else s.data end
    from (select array(select id from op01_mandate) mandate) ids where s.id='main';
  update public.helmut_store s set data=jsonb_set(s.data,'{mandateProfiles}',(s.data->'mandateProfiles') - ids.mandate)
    from (select array(select id from op01_mandate) mandate) ids where s.id='main' and s.data ? 'mandateProfiles';
  if not vollzugVorhanden then
    if exists(select from public.helmut_store s
      cross join lateral jsonb_array_elements(coalesce(s.data->'rawItems','[]')) item
      cross join lateral (select array_remove(array[nullif(item->>'politicianId',''),
        nullif(item->>'profileId',''),nullif(item->>'user_id','')],null) ids) x
      where s.id='main' and exists(select from op01_mandate m where m.id=any(x.ids))
        and exists(select from unnest(x.ids) bound(id) where bound.id not in (select id from op01_mandate))) then
      raise exception 'OP 01: widerspruechliche Mandatsbindung eines Rohbelegs';
    end if;
    update public.helmut_store s set data=jsonb_set(s.data,'{rawItems}',(
      select coalesce(jsonb_agg(item order by ord),'[]')
      from jsonb_array_elements(s.data->'rawItems') with ordinality as a(item,ord)
      where not exists(select 1 from op01_mandate m
        where m.id in (item->>'politicianId',item->>'profileId',item->>'user_id')
          or (coalesce(nullif(item->>'politicianId',''),nullif(item->>'profileId',''),nullif(item->>'user_id','')) is null
            and lower(item->>'sourceId') in (m.id||'-news','rp-'||m.id||'-news')))))
      where s.id='main' and s.data ? 'rawItems';
  end if;
  delete from public.helmut_store where id in (select 'main-p-'||id from op01_mandate);

  update public.helmut_store s set data=jsonb_set(s.data,'{crons}',(
    select coalesce(jsonb_object_agg(name, bucket - ids.mandate),'{}')
    from jsonb_each(s.data->'crons') as a(name,bucket)))
    from (select array(select id from op01_mandate) mandate) ids
    where s.id='main-cron-fairness' and s.data ? 'crons';
  update public.helmut_store s set data=jsonb_set(s.data,'{laeufe}',(
    select coalesce(jsonb_object_agg(name, lauf || jsonb_build_object(
      'geplant', coalesce((select jsonb_agg(item order by ord)
         from jsonb_array_elements_text(coalesce(lauf->'geplant','[]')) with ordinality a(item,ord)
         where item <> all(ids.mandate)),'[]'),
      'blockiert', coalesce((select jsonb_agg(item order by ord)
         from jsonb_array_elements_text(coalesce(lauf->'blockiert','[]')) with ordinality a(item,ord)
         where item <> all(ids.mandate)),'[]'),
      'ausgaenge', coalesce(lauf->'ausgaenge','{}') - ids.mandate)), '{}')
    from jsonb_each(s.data->'laeufe') as a(name,lauf)))
    from (select array(select id from op01_mandate) mandate) ids
    where s.id='main-cron-fairness' and s.data ? 'laeufe';

  -- A restored snapshot also needs the durable stop entries that were
  -- created after its cutoff. The later operating procedure still owns the
  -- shared source and queue checks for old snapshots, which certify a stop only.
  if not vollzugVorhanden and to_regclass('helmut_loeschschutz.sperren') is not null then
    insert into helmut_loeschschutz.sperren(mandat_hash)
      select sha256(convert_to(id,'UTF8')) from op01_mandate
      on conflict do nothing;
    if exists (select sha256(convert_to(id,'UTF8')) from op01_mandate
        except select mandat_hash from helmut_loeschschutz.sperren) then
      raise exception 'OP 01: bestaetigte Mandatssperre fehlt';
    end if;
  end if;

  if not vollzugVorhanden and to_regclass('public.helmut_jobs') is not null
      and to_regclass('public.helmut_quellen_dlq') is not null then
    delete from public.helmut_quellen_dlq d using public.helmut_jobs j
      where d.job_id=j.id and j.tenant_id in (select id from op01_mandate);
  end if;

  for eintrag in select c.oid::regclass as relation, a.attname as attr, known.nspalte is not null as freigegeben
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
    left join (values ${schluessel.join(",")}) known(ntabelle,nspalte)
      on known.ntabelle=c.relname and known.nspalte=a.attname
    where n.nspname='public' and c.relkind in ('r','p')
      -- The canonical purge needs the original jobs to bind all receipts
      -- and preserves monetary amounts while dropping the personal links.
      and (not vollzugVorhanden or c.relname not in ('helmut_jobs','llm_usage'))
      and ((c.relname='profiles' and a.attname='id')
        or (a.attname in ('user_id','politician_id','mandate_id','tenant_id')
          and a.atttypid in ('text'::regtype,'varchar'::regtype)))
    order by (c.relname='profiles'),c.relname,a.attname loop
    if eintrag.freigegeben then
      execute format('delete from %s where %I in (select id from op01_mandate)',eintrag.relation,eintrag.attr);
    end if;
    execute format('select exists(select from %s where %I in (select id from op01_mandate))',
       eintrag.relation,eintrag.attr) into rest;
    if rest then raise exception 'OP 01: geloeschte Mandatsbindung verblieben'; end if;
  end loop;
  if vollzugVorhanden then
    for mandat in select id from op01_mandate order by id loop
      if public.helmut_mandatsloeschung_vollzug(mandat,'main')->>'status' is distinct from 'vollzogen' then
        raise exception 'OP 01: vollstaendiger Loeschvollzug nicht bestaetigt';
      end if;
    end loop;
  end if;

  if exists(select 1 from public.helmut_store s cross join op01_mandate m
      where s.id='main-p-'||m.id or (s.id='main'
        and ((s.data->'profiles') ? m.id or (s.data->'mandateProfiles') ? m.id))) then
    raise exception 'OP 01: geloeschter Mandatsblob verblieben';
  end if;
end
$op01$;
select jsonb_build_object('mandate', count(*), 'profileVerbleibend', (select count(*) from public.profiles),
  'rohobjekteVerbleibend', (select jsonb_array_length(coalesce(data->'rawItems','[]')) from public.helmut_store where id='main'),
  'mandatssperren', case when to_regclass('helmut_loeschschutz.sperren') is not null
    then 'nachgefuehrt' else 'sperrschema-fehlt' end,
  'loeschvollzug', case when count(*)=0 then 'kein-nachlauf'
    when to_regprocedure('public.helmut_mandatsloeschung_vollzug(text,text)') is not null then 'vollzogen'
    else 'altbestand-teilnachweis' end,
  'altzugangGesperrt', true, 'wiederfreigabe', false)
from op01_mandate;
commit;
`;
}

module.exports = { MAX_JOURNAL, siegeln, oeffnen, nachlaufSql };
