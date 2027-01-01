#!/bin/bash
# Installiert den gemeinsamen Updater für Quellenworker, App, Website und privaten
# Briefing-Listener. Startet, stoppt und schaltet nichts frei: Ohne
# /etc/helmut/release-wartung.enabled wartet der neue Updater auf die Ersteinführung.
set -euo pipefail

if [[ $EUID != 0 ]]; then
  echo "Einrichtung bitte mit sudo ausführen." >&2
  exit 1
fi

source_dir=$(cd -- "$(dirname -- "$0")" && pwd -P)
ziel=/usr/local/lib/helmut-worker-deploy

rootgeschuetzt() {
  local pfad=$1 rechte
  [[ ! -L "$pfad" && $(stat -c %u "$pfad") == 0 ]] || return 1
  rechte=$(stat -c %a "$pfad")
  (( (8#$rechte & 022) == 0 ))
}

[[ "$source_dir" == /opt/helmut/staging ]] || { echo "Root-Staging unter /opt/helmut/staging erforderlich." >&2; exit 1; }
for pfad in /opt /opt/helmut "$source_dir" "$source_dir/install-release-deploy.sh" \
  "$source_dir/worker-deploy.py" "$source_dir/release-deploy.py" "$source_dir/helmut-app-probe.service" \
  "$source_dir/helmut-worker-deploy.service" "$source_dir/helmut-worker-deploy.timer" \
  "$source_dir/helmut-health-watch@.service"; do
  rootgeschuetzt "$pfad" || { echo "Ungeschützter Installationspfad: $pfad" >&2; exit 1; }
done

command -v git >/dev/null
command -v tar >/dev/null
docker compose version >/dev/null
/usr/bin/python3 -I -B -c 'from zoneinfo import ZoneInfo; ZoneInfo("Europe/Berlin")'
[[ $(/usr/bin/node --version) =~ ^v(22|26)\. ]] || { echo "Node 22 oder 26 am Host erforderlich." >&2; exit 1; }
npm_pfad=$(command -v npm) || { echo "npm am Host erforderlich." >&2; exit 1; }
rootgeschuetzt "$(readlink -f -- "$npm_pfad")" || { echo "npm muss root-eigen und schreibgeschützt sein." >&2; exit 1; }
test -s /etc/helmut/worker.env
test -f "$ziel/worker-deploy.py" || { echo "Die bestehende Worker-Automatik muss installiert sein." >&2; exit 1; }

# Beide Verweise zeigen auf je einen root-eigenen Release mit 40-stelliger Kennung.
for verweis in /opt/helmut/app:/opt/helmut/releases /opt/helmut/website:/opt/helmut/website-releases; do
  link=${verweis%%:*} ablage=${verweis#*:}
  ziel_release=$(readlink -- "$link" 2>/dev/null || true)
  if [[ ! -L "$link" || $(stat -c %u "$link") != 0 || ! "$ziel_release" =~ ^$ablage/[0-9a-f]{40}$ ]]; then
    echo "$link muss auf $ablage/<Release-Commit> verweisen (Release-Layout einrichten)." >&2
    exit 1
  fi
  for pfad in "$ablage" "$ziel_release"; do
    rootgeschuetzt "$pfad" || { echo "Ungeschützter Release-Pfad: $pfad" >&2; exit 1; }
  done
  unsicher=$(find "$ziel_release" \( ! -user root -o \( ! -type l -a -perm /022 \) \) -print -quit)
  [[ -z "$unsicher" ]] || { echo "Release unter $ziel_release ist nicht root-eigen und schreibgeschützt." >&2; exit 1; }
done
app_release=$(basename -- "$(readlink -- /opt/helmut/app)")
printf -v release_soll 'HELMUT_COMMIT_SHA=%s\nHELMUT_PRODUCTION_COMMIT=%s\nHELMUT_ASSET_VERSION=%s\n' \
  "$app_release" "$app_release" "$app_release"
[[ "$(cat -- "/opt/helmut/app/release.env"; printf x)" == "${release_soll}x" ]] || {
  echo "release.env des aktiven App-Releases ist unstimmig." >&2; exit 1; }
test -f "$(readlink -- /opt/helmut/website)/index.html"

# Die eingerichteten App-Einheiten müssen dem geprüften Stand entsprechen.
for einheit in helmut-app.service helmut-briefing-listener.service; do
  cmp -s "$source_dir/$einheit" "/etc/systemd/system/$einheit" || {
    echo "$einheit ist nicht auf dem geprüften Stand (install-app-briefing.sh zuerst)." >&2; exit 1; }
done
for datei in /etc/helmut/app.env /etc/helmut/briefing.env; do
  if grep -Eq '^(HELMUT_COMMIT_SHA|HELMUT_PRODUCTION_COMMIT|HELMUT_ASSET_VERSION)=' "$datei"; then
    echo "$(basename -- "$datei") enthält noch eine Release-Kennung." >&2
    exit 1
  fi
done

port() {
  local werte
  werte=$(awk -F= '$1 == "PORT" { sub(/^[^=]*=/, ""); print }' "$1")
  [[ $werte =~ ^[0-9]{4,5}$ ]] && (( 10#$werte >= 1024 && 10#$werte <= 65535 )) || {
    echo "Ungültiger privater PORT in $(basename -- "$1")." >&2; exit 1; }
  echo "$((10#$werte))"
}
probe_env=/etc/helmut/app-probe.env
rootgeschuetzt "$probe_env" && [[ $(stat -c %a "$probe_env") =~ ^[46]00$ ]] || {
  echo "app-probe.env muss root-eigen mit 0400 oder 0600 vorliegen." >&2; exit 1; }
if grep -Ev '^(PORT=[0-9]+)?$' "$probe_env" >/dev/null; then
  echo "app-probe.env darf ausschließlich PORT enthalten." >&2
  exit 1
fi
probe_port=$(port "$probe_env")
app_port=$(port /etc/helmut/app.env)
briefing_port=$(port /etc/helmut/briefing.env)
if [[ $probe_port == "$app_port" || $probe_port == "$briefing_port" ]]; then
  echo "Der Prüfport muss von App und Listener getrennt sein." >&2
  exit 1
fi

# Ein gemeinsamer, dauerhafter Hostpfad. Container-UID 1000 entspricht
# USER node im vorhandenen Image. Keine gemeinsam beschreibbare Sperrdatei.
wartung=/var/lib/helmut-release
for pfad in "$wartung" "$wartung/arbeit"; do
  [[ ! -e "$pfad" && ! -L "$pfad" ]] || rootgeschuetzt "$pfad"
  install -d -o 0 -g 0 -m 0755 "$pfad"
done
test -f /sys/fs/cgroup/cgroup.controllers
for uid in 0 "$(id -u deploy)" "$(id -u helmut-briefing)" 1000; do
  pfad=$wartung/arbeit/$uid
  [[ ! -L "$pfad" && ( ! -e "$pfad" || $(stat -c %u "$pfad") == "$uid" ) ]]
  install -d -o "$uid" -m 0700 "$pfad"
done
if [[ -e "$wartung/protokoll" || -L "$wartung/protokoll" ]]; then
  rootgeschuetzt "$wartung/protokoll" && [[ $(cat "$wartung/protokoll") == 1 ]]
else
  printf '1\n' > "$wartung/protokoll"
  chmod 0644 "$wartung/protokoll"
fi

install -d -m 0755 "$ziel"
install -m 0644 "$source_dir/worker-deploy.py" "$source_dir/release-deploy.py" "$ziel/"
install -m 0644 "$source_dir/helmut-app-probe.service" "$source_dir/helmut-worker-deploy.service" \
  "$source_dir/helmut-worker-deploy.timer" "$source_dir/helmut-health-watch@.service" /etc/systemd/system/
systemctl daemon-reload
echo "Release-Automatik installiert. Freischaltung der Wartungsübernahme erst nach belegtem Protokollpaar."
