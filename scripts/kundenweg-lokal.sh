#!/bin/sh
# Kompletter Kundenweg auf dem Mac: leere Umgebung, Netzsperre des Betriebssystems, lokale PostgreSQL.
# Voraussetzung: eine leere lokale PostgreSQL 17 auf PORT, Werkzeuge unter .helmut-lokal (docs/betrieb/lokale-produktionsumgebung-20261209.md).
# Aufruf: PORT=5470 scripts/kundenweg-lokal.sh
set -eu
wurzel=$(cd "$(dirname "$0")/.." && pwd)
cd "$wurzel"
exec env -i PATH="$wurzel/.helmut-lokal/prefix/bin:$(dirname "$(command -v node)"):/usr/bin:/bin" HOME="$wurzel/.helmut-lokal" TZ=UTC \
  HELMUT_LOKAL_PLATTFORM=mac NODE_OPTIONS="--require $wurzel/scripts/lokal-umgebung/eperm-wiederholung.js" \
  HELMUT_TEST_PG_HOST=127.0.0.1 HELMUT_TEST_PG_PORT="${PORT:-5470}" HELMUT_TEST_PG_USER=postgres PGPASSWORD="${PGPASSWORD:-lokal}" \
  HELMUT_TEST_POSTGREST_BIN="$wurzel/.helmut-lokal/bin/postgrest" \
  /usr/bin/sandbox-exec -f scripts/lokal-umgebung/netzsperre.sb node scripts/lokal.js -- node scripts/kundenweg-datenbank-test.js
