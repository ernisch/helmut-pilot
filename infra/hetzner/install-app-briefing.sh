#!/bin/bash
set -euo pipefail

if [[ $EUID != 0 ]]; then
  echo "Einrichtung bitte mit sudo ausführen." >&2
  exit 1
fi
release_commit=${1:-}
[[ $# == 1 && "$release_commit" =~ ^[0-9a-f]{40}$ ]] || { echo "Geprüften Release-Commit als Argument übergeben." >&2; exit 1; }

source_dir=$(cd -- "$(dirname -- "$0")" && pwd -P)
app_dir=/opt/helmut/app
release_dir=/opt/helmut/releases/$release_commit
app_env=/etc/helmut/app.env
briefing_env=/etc/helmut/briefing.env
trigger_env=/etc/helmut/briefing-trigger.env

test -x /usr/bin/node
node_version=$(/usr/bin/node --version)
[[ $node_version =~ ^v(22|26)\. ]] || { echo "Node 22 oder 26 am Host erforderlich." >&2; exit 1; }

rootgeschuetzt() {
  local pfad=$1 rechte
  [[ ! -L "$pfad" && $(stat -c %u "$pfad") == 0 ]] || return 1
  rechte=$(stat -c %a "$pfad")
  (( (8#$rechte & 022) == 0 ))
}

[[ "$source_dir" == /opt/helmut/staging ]] || { echo "Root-Staging unter /opt/helmut/staging erforderlich." >&2; exit 1; }
for pfad in /opt /opt/helmut /opt/helmut/releases "$release_dir" "$source_dir" /etc /etc/helmut "$source_dir/install-app-briefing.sh" "$source_dir"/helmut-*.{service,timer}; do
  rootgeschuetzt "$pfad" || { echo "Ungeschützter Installationspfad: $pfad" >&2; exit 1; }
done
# /opt/helmut/app verweist atomar umschaltbar auf genau einen root-eigenen Release.
[[ -L "$app_dir" && $(stat -c %u "$app_dir") == 0 && $(readlink -- "$app_dir") == "$release_dir" ]] || {
  echo "/opt/helmut/app muss auf /opt/helmut/releases/<Release-Commit> verweisen." >&2; exit 1; }
test -d "$release_dir"
unsicher=$(find "$release_dir" \( ! -user root -o \( ! -type l -a -perm /022 \) \) -print -quit)
[[ -z "$unsicher" ]] || { echo "Der App-Release muss root-eigen und schreibgeschützt sein." >&2; exit 1; }
getent passwd helmut-briefing >/dev/null
getent group helmut-briefing >/dev/null
test -f "$release_dir/server.js"
test -f "$release_dir/scripts/hetzner-app-direkt.js"
test -d "$release_dir/node_modules"
printf -v release_soll 'HELMUT_COMMIT_SHA=%s\nHELMUT_PRODUCTION_COMMIT=%s\nHELMUT_ASSET_VERSION=%s\n' \
  "$release_commit" "$release_commit" "$release_commit"
[[ -f "$release_dir/release.env" && ! -L "$release_dir/release.env" && "$(cat -- "$release_dir/release.env"; printf x)" == "${release_soll}x" ]] || {
  echo "release.env des Releases fehlt oder nennt eine andere Kennung." >&2; exit 1; }
for datei in .env.local .env env.local env.local.html; do
  if [[ -e "$release_dir/$datei" ]]; then
    echo "Der App-Checkout enthält eine lokale Umgebungsdatei: $datei" >&2
    exit 1
  fi
done

for datei in "$app_env" "$briefing_env" "$trigger_env"; do
  test -s "$datei"
  rootgeschuetzt "$datei" || { echo "Root-eigene Env-Datei ohne Symlink erforderlich." >&2; exit 1; }
  mode=$(stat -c %a "$datei")
  if [[ ! $mode =~ ^[46]00$ ]]; then
    echo "Geschützte Dateirechte 0400 oder 0600 erforderlich: $(basename -- "$datei")" >&2
    exit 1
  fi
  # Beschränkt EnvironmentFile auf eine eindeutige Teilmenge seiner Syntax.
  if ! awk '/^($|#)/ { next }
    /^[A-Za-z_][A-Za-z0-9_]*=/ {
      key = substr($0, 1, index($0, "=") - 1)
      value = substr($0, length(key) + 2)
      # systemd preserves quotes inside unquoted values, including JSON.
      # Leading quotes, continuations and whitespace would change parsing.
      if (seen[key]++ || value ~ /(^[[:space:]"\047]|[[:space:]]$|[[:cntrl:]\\])/) exit 1
      next
    }
    { exit 1 }' "$datei"; then
    echo "Uneindeutige oder unzulässige Env-Syntax: $(basename -- "$datei")." >&2
    exit 1
  fi
done

if grep -Eq '^(CRON_SECRET|OPENAI_API_KEY|VERCEL[A-Za-z0-9_]*|HELMUT_OP03_[A-Za-z0-9_]*|NODE_OPTIONS|NODE_PATH|LD_[A-Za-z0-9_]*)=' "$app_env"; then
  echo "app.env enthält eine für den öffentlichen App-Prozess gesperrte Variable." >&2
  exit 1
fi
if grep -Eq '^(OPENAI_API_KEY|VERCEL[A-Za-z0-9_]*|HELMUT_OP03_[A-Za-z0-9_]*|NODE_OPTIONS|NODE_PATH|LD_[A-Za-z0-9_]*)=' "$briefing_env"; then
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
  erwarte "$datei" HELMUT_STORAGE_BACKEND supabase
  erwarte "$datei" HELMUT_V3_STORE 1
  # Release-Kennungen kommen ausschließlich aus release.env des aktiven Releases.
  if grep -Eq '^(HELMUT_COMMIT_SHA|HELMUT_PRODUCTION_COMMIT|HELMUT_ASSET_VERSION)=' "$datei"; then
    echo "$(basename -- "$datei") enthält eine Release-Kennung; sie gehört nach release.env." >&2
    exit 1
  fi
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
