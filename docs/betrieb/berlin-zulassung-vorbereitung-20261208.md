# Berlin-Abnahmemandat im Geldvertrag zulassen — Vorbereitung (08.12.2026)

Status: **vorbereitet, nicht ausgeführt.** Jeder Schritt unten braucht die Freigabe des Betreibers
(Worker-Env, Mandat aktivieren).

## Warum
Das Landesmodul Berlin öffnet nur mit Flag `HELMUT_LANDESMODULE=berlin` (gesetzt, PR 1585) **und** einem
aktiven Berliner Landtagsmandat. Ohne `HELMUT_BETRIEBSZULASSUNG_JSON` erlaubt `pruefeProfile`
(`lib/helmut/betriebskosten-budget.js`) genau **ein** aktives Mandat (`pilotmandat`, Vertragsprofil). Ein zweites
aktives Mandat bricht mit `aktive-profile-abweichend` ab. Belegt am 08.12.: mit aktivem
`helmut-abnahme-berlin` scheiterte das Worker-Update (`docker compose fehlgeschlagen (1)`) alle 15 Minuten;
das Mandat wurde deshalb deaktiviert.

## Lesender Stand (Production, 08.12.)
`mandate_profiles`: `pilotmandat` aktiv; `helmut-abnahme-berlin` und die `test-kohorte-synthetik-bb-*` inaktiv.

## Zielwert
Der Hash ist der bestehende Vertragshash aus [gelddeckel-20261129.md](gelddeckel-20261129.md) §3
(Vertrag bleibt unverändert, kein neues Budget; beide Mandate teilen 2,00 USD/Tag und 60,00 USD gesamt).
Die Kennungen müssen **sortiert** sein. **Nicht so einsetzen:** `pilotmandat` ist seit 01.01.2027 ein Platzhalter, die echte
Kennung steht nur in der geschützten Umgebung:

```
HELMUT_BETRIEBSZULASSUNG_JSON={"version":1,"budgetContractHash":"e1643db61c2a6dd059ff2941b3ffe41cb50aafee965ccf51ad742600d54f1e69","profileIds":["pilotmandat","helmut-abnahme-berlin"]}
```

Vorab prüfen, dass der Hash dem Wert in `HELMUT_BETRIEBSKOSTENVERTRAG_JSON` auf dem Worker entspricht
(sonst `zulassung-ungueltig`, fail closed).

## Ablauf (nur mit Betreiber-Freigabe)
1. In `/etc/helmut/worker.env` und in Vercel Production **beide** dieselbe Zeile setzen (ungleiche Umgebungen
   sind der Fehlerfall). Zulassung zuerst, Mandat danach: bei gesetzter Zulassung und nur `pilotmandat` aktiv
   scheitert die Prüfung ebenfalls, wenn die Liste nicht dem Bestand entspricht — deshalb Schritt 2 direkt anschließen.
2. Worker neu starten (`sudo docker compose up -d` in `~/helmut-pilot`); im Journal `bereit` lesen.
3. Mandat aktivieren: `update public.mandate_profiles set aktiv = true where user_id = 'helmut-abnahme-berlin';`
4. Verifikation (lesend): Worker `--check` grün, `process_runs.commit_ref` auf aktuellem `main`, keine neuen
   `docker compose fehlgeschlagen`, Berliner Quellenläufe mit `last_success_at`, `error_streak 0`, Dokumente von
   `www.berlin.de` unter `/sen/` oder `/rbmskzl/`.

## Rückweg
Mandat wieder `aktiv = false`, danach Zulassungszeile entfernen oder belassen (Liste mit nur `pilotmandat` ist
ebenfalls gültig). Flag bleibt wirkungslos ohne aktives Berliner Mandat.

## Offen
Quellenkosten: ein zweites aktives Mandat verbraucht aus demselben Tagesdeckel; Betreiber bestätigt, dass
2,00 USD/Tag für beide genügen.
