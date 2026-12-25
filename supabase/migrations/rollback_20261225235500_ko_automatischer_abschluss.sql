-- Helmut — ROLLBACK zu 20261225235500_ko_automatischer_abschluss.sql
-- Entfernt die Automatik-Funktionen und die Automatik-Kennzeichnung; bestehende
-- Abschlussdaten (status/abgeschlossen_am/abschluss_beleg/Korrekturfelder) sowie
-- die Funktionen aus 20261225120000_speicher_retention.sql bleiben unangetastet.
begin;

do $$
begin
  if to_regprocedure('public.helmut_ko_quellen_verknuepfe_ohne_sperre(jsonb,jsonb,jsonb)') is not null then
    drop function if exists public.helmut_ko_quellen_verknuepfe(jsonb, jsonb, jsonb);
    alter function public.helmut_ko_quellen_verknuepfe_ohne_sperre(jsonb, jsonb, jsonb)
      rename to helmut_ko_quellen_verknuepfe;
  end if;
  if to_regprocedure('public.helmut_verstehen_speichere_mit_direktfassung_ohne_sperre(text,text,bigint,jsonb,text,jsonb,jsonb)') is not null then
    drop function if exists public.helmut_verstehen_speichere_mit_direktfassung(text, text, bigint, jsonb, text, jsonb, jsonb);
    alter function public.helmut_verstehen_speichere_mit_direktfassung_ohne_sperre(text, text, bigint, jsonb, text, jsonb, jsonb)
      rename to helmut_verstehen_speichere_mit_direktfassung;
  end if;
end $$;
drop function if exists public.helmut_ko_automatisch_abschliessen(boolean, integer, text);
drop function if exists public.helmut_ko_dip_abschlussbeleg(text, text);
drop function if exists public.helmut_ko_dip_quellfelder_hash_v2(jsonb);
drop trigger if exists helmut_ko_quellenfassung_sperre on public.helmut_ko_quellenfassungen;
drop function if exists public.helmut_ko_quellenfassung_sperre();
alter table public.knowledge_objects drop column if exists abschluss_automatik;

notify pgrst, 'reload schema';
commit;
