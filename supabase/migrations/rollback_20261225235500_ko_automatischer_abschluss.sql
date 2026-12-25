-- Helmut — ROLLBACK zu 20261225235500_ko_automatischer_abschluss.sql
-- Entfernt die Automatik-Funktionen und die Automatik-Kennzeichnung; bestehende
-- Abschlussdaten (status/abgeschlossen_am/abschluss_beleg/Korrekturfelder) sowie
-- die Funktionen aus 20261225120000_speicher_retention.sql bleiben unangetastet.
begin;

drop function if exists public.helmut_ko_automatisch_abschliessen(boolean, integer, text);
drop function if exists public.helmut_ko_dip_abschlussbeleg(text, text);
drop function if exists public.helmut_ko_dip_quellfelder_hash_v2(jsonb);
drop trigger if exists helmut_ko_quellenfassung_sperre on public.helmut_ko_quellenfassungen;
drop function if exists public.helmut_ko_quellenfassung_sperre();
alter table public.knowledge_objects drop column if exists abschluss_automatik;

notify pgrst, 'reload schema';
commit;
