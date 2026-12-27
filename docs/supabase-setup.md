# Supabase und lokale Einarbeitung

## Lokaler Einstieg

Für den Einstieg einen getrennten Checkout mit leerem lokalem Bestand oder
synthetischen Testdaten verwenden. Die lokale `.env.local` bleibt frei von
produktiven Zugangsdaten. Der [kanonische Schutzstarter](betrieb/lokaler-production-schutz.md#4--der-starter)
entfernt Produktionskennungen aus der Kindumgebung, erzwingt lokalen
Dateispeicher und `HELMUT_SOURCE_MODE=off` und lädt den lokalen Netzschutz.

Im Projektverzeichnis starten und die Startseite in einem zweiten Terminal
über die Loopback-Adresse lesen:

```sh
PORT=3344 node scripts/lokal.js -- node server.js
```

```sh
curl -fsS http://127.0.0.1:3344/
```

Die Übergabeprobe erhielt für diesen GET HTTP 200 und die HELMUT-Startseite.
Für gezielte Start- und Prüfstandstests aus dem Projektverzeichnis:

```sh
node scripts/lokal.js -- node scripts/app-start-ausfall-test.js
node scripts/lokal.js -- node scripts/helmut-lokal-test.js
```

Fehlen im frischen Checkout die Node-Abhängigkeiten für die Tests, installiert
`npm ci` die Versionen aus dem vorhandenen Lockfile. Wer den isolierten
PostgreSQL-/PostgREST-Prüfstand braucht, beginnt mit `node scripts/helmut-lokal.js doctor`
und folgt dem [Voraussetzungs- und Bedienpfad](betrieb/lokale-produktionsumgebung-20261209.md#bedienung).
Bei fehlenden Werkzeugen oder fehlender Netzsperre dort den Vorflug klären.

## Historisches V1-Schema und gehosteter Betrieb

[`supabase/schema.sql`](../supabase/schema.sql) beschreibt unter anderem den
historischen JSONB-Speicher `public.helmut_store`. Die lokale Einarbeitung oben
kommt ohne SQL und ohne gehostete Einrichtung aus.

Die gehostete Einrichtung und Änderungen an Schema oder Dienstkonfiguration
brauchen eine eigene Freigabe. Die Zuordnung zu den geschützten
Hetzner-Dienstumgebungen steht im [Env-Inventar](betrieb/env-inventar.md).
