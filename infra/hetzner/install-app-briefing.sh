#!/bin/bash
set -euo pipefail

if [[ $EUID != 0 ]]; then
  echo "Einrichtung bitte mit sudo ausführen." >&2
  exit 1
fi

source_dir=$(cd -- "$(dirname -- "$0")" && pwd)
app_dir=/home/deploy/helmut-app
app_env=/etc/helmut/app.env
briefing_env=/etc/helmut/briefing.env
trigger_env=/etc/helmut/briefing-trigger.env

test -x /usr/bin/node
test -x /usr/bin/flock
node_version=$(/usr/bin/node --version)
[[ $node_version =~ ^v22\. ]] || { echo "Node 22 am Host erforderlich." >&2; exit 1; }

test -d "$app_dir"
test -f "$app_dir/server.js"
test -f "$app_dir/scripts/hetzner-app-direkt.js"
test -d "$app_dir/node_modules"
for datei in .env.local .env env.local env.local.html; do
  if [[ -e "$app_dir/$datei" ]]; then
    echo "Der App-Checkout enthält eine lokale Umgebungsdatei: $datei" >&2
    exit 1
  fi
done

for datei in "$app_env" "$briefing_env" "$trigger_env"; do
  test -s "$datei"
  mode=$(stat -c %a "$datei")
  if [[ ! $mode =~ ^[46]00$ ]]; then
    echo "Geschützte Dateirechte 0400 oder 0600 erforderlich: $(basename -- "$datei")" >&2
    exit 1
  fi
done

if grep -Eq '^[[:space:]]*(CRON_SECRET|OPENAI_API_KEY|VERCEL|VERCEL_ENV|VERCEL_URL|VERCEL_GIT_COMMIT_SHA|VERCEL_GIT_COMMIT_REF|HELMUT_OP03_LOCAL)=' "$app_env"; then
  echo "app.env enthält eine für den öffentlichen App-Prozess gesperrte Variable." >&2
  exit 1
fi
if grep -Eq '^[[:space:]]*(OPENAI_API_KEY|VERCEL|VERCEL_ENV|VERCEL_URL|VERCEL_GIT_COMMIT_SHA|VERCEL_GIT_COMMIT_REF|HELMUT_OP03_LOCAL)=' "$briefing_env"; then
  echo "briefing.env enthält eine gesperrte Variable." >&2
  exit 1
fi

wert() {
  awk -F= -v key="$2" '$1 == key { sub(/^[^=]*=/, ""); print; exit }' "$1"
}

erwarte() {
  local datei=$1 key=$2 soll=$3
  local ist
  ist=$(wert "$datei" "$key")
  if [[ "$ist" != "$soll" ]]; then
    echo "Unzulässiger Wert für $key in $(basename -- "$datei")." >&2
    exit 1
  fi
}

for datei in "$app_env" "$briefing_env"; do
  erwarte "$datei" NODE_ENV production
  erwarte "$datei" HELMUT_AUTH_MODE accounts
  erwarte "$datei" HELMUT_CRAWL_EXECUTOR hetzner
  erwarte "$datei" HELMUT_EXEC_LOCATION hetzner-de
  erwarte "$datei" HELMUT_PUBLIC_URL https://app.mithelmut.de
  erwarte "$datei" HELMUT_CANONICAL_HOST app.mithelmut.de
  [[ -n $(wert "$datei" HELMUT_ASSET_VERSION) ]] || { echo "HELMUT_ASSET_VERSION fehlt in $(basename -- "$datei")." >&2; exit 1; }
done

[[ -n $(wert "$briefing_env" CRON_SECRET) ]] || { echo "CRON_SECRET fehlt in briefing.env." >&2; exit 1; }

while IFS='=' read -r key rest; do
  [[ -z "$key" || "$key" == \#* ]] && continue
  if [[ "$key" != PORT && "$key" != CRON_SECRET ]]; then
    echo "briefing-trigger.env enthält eine unzulässige Variable: $key" >&2
    exit 1
  fi
done < "$trigger_env"
[[ -n $(wert "$trigger_env" CRON_SECRET) ]] || { echo "CRON_SECRET fehlt in briefing-trigger.env." >&2; exit 1; }
[[ "$(wert "$trigger_env" CRON_SECRET)" == "$(wert "$briefing_env" CRON_SECRET)" ]] || {
  echo "CRON_SECRET von briefing-trigger.env und briefing.env weicht ab." >&2
  exit 1
}

pruefe_port() {
  local datei=$1 port
  port=$(wert "$datei" PORT)
  if [[ ! $port =~ ^[0-9]{1,5}$ ]] || (( 10#$port < 1024 || 10#$port > 65535 )); then
    echo "Ungültiger privater PORT in $(basename -- "$datei")." >&2
    exit 1
  fi
  echo "$((10#$port))"
}

app_port=$(pruefe_port "$app_env")
briefing_port=$(pruefe_port "$briefing_env")
trigger_port=$(pruefe_port "$trigger_env")
if [[ $app_port == "$briefing_port" || $briefing_port != "$trigger_port" ]]; then
  echo "App- und Briefing-Port müssen getrennt sein; Trigger und Listener brauchen denselben Port." >&2
  exit 1
fi

install -m 0644 "$source_dir/helmut-app.service" \
  "$source_dir/helmut-briefing-listener.service" \
  "$source_dir/helmut-briefing-lage.service" "$source_dir/helmut-briefing-lage.timer" \
  "$source_dir/helmut-briefing-morgen.service" "$source_dir/helmut-briefing-morgen.timer" \
  /etc/systemd/system/
systemctl daemon-reload
echo "Einheiten installiert. Dienste und Timer werden nur nach gesonderter Freigabe aktiviert."
