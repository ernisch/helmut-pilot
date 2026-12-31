-- Zuerst Automatik ausgeschaltet bestätigen. Die private Tagesquittung bleibt
-- erhalten, damit ein erneutes Up dieselbe Berliner Tagesgrenze nicht zurücksetzt.
-- Der Rückweg stellt keine gelöschten Zeilen aus einer Sicherung wieder her.
begin;
drop function public.helmut_telemetrie_deploy_ausfuehren(uuid, text, text);
drop function public.helmut_telemetrie_deploy_reservieren(text, text);
drop function public.helmut_telemetrie_deploy_sperren();
drop function public.helmut_telemetrie_retention_ausfuehren(uuid);
drop function public.helmut_telemetrie_retention_reserviere();
-- Erst nach Rücknahme der App-Anbindung. Ungeklärte Arbeitsmarker bleiben.
drop function public.helmut_betriebsarbeit_beginne(text);
drop function public.helmut_betriebsarbeit_beende(text, uuid, uuid);
drop trigger telemetrie_retention_fenster on helmut_telemetrie_retention.tageslauf;
drop function helmut_telemetrie_retention.ausfuehren(uuid);
drop function helmut_telemetrie_retention.reserviere();
drop function helmut_telemetrie_retention.datenbankruhe();
drop function helmut_telemetrie_retention.laufdeckung_bestaetigt();
drop function helmut_telemetrie_retention.schliesse_ausserhalb_fenster();
drop function helmut_telemetrie_retention.berliner_fenster(timestamptz);
commit;
