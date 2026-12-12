begin;
set local lock_timeout = '2s';

-- An irreversible barrier must not disappear as part of a code rollback.
lock table helmut_loeschschutz.sperren,helmut_loeschschutz.ausfuehrungen in access exclusive mode;
do $$ begin
  if exists (select from helmut_loeschschutz.sperren)
      or exists (select from helmut_loeschschutz.ausfuehrungen) then
    raise exception 'Rueckbau verweigert: Mandatssperren oder ungeklaerte Handler vorhanden';
  end if;
end $$;

drop trigger helmut_mandatsloeschung_auftrag on public.helmut_jobs;
drop trigger helmut_mandatsloeschung_storeschutz on public.helmut_store;
drop index public.helmut_mandatsloeschung_rohstand_schluessel;
drop trigger helmut_mandatsloeschung_quellenbeleg on public.helmut_store;
drop trigger helmut_mandatsloeschung_quellenzeiten on public.source_crawl_telemetry;
drop trigger helmut_mandatsloeschung_kosten on public.llm_usage;
do $$
declare name text;
begin
  foreach name in array helmut_loeschschutz.mandatstabellen() || array['profiles','raw_documents']
  loop
    execute format('drop trigger helmut_mandatsloeschung_schreiber on public.%I',name);
  end loop;
end $$;
drop function public.helmut_mandatsloeschung_plaene(text,text),public.helmut_mandatsloeschung_vollzug(text,text);

drop function public.helmut_claim_job_by_id(uuid,text,bigint);
alter function helmut_loeschschutz.helmut_claim_job_by_id(uuid,text,bigint) set schema public;
grant execute on function public.helmut_claim_job_by_id(uuid,text,bigint) to service_role;

drop function public.helmut_mandatsarbeit_start(uuid,text,uuid,text,integer),
  public.helmut_mandatsarbeit_ende(uuid,text,uuid),public.helmut_mandatsloeschung_sperren(text,text),
  public.helmut_mandatsloeschung_gesperrte(text[]),public.helmut_mandatsloeschung_warteschlange(text);

drop schema helmut_loeschschutz cascade;
delete from public.helmut_store where id='helmut-mandatsloeschung-vertrag-v1';
commit;
