#!/bin/bash
# Einmalige Umstellung des bestehenden Hetzner-Betriebs auf versionierte Releases.
# Nur mit gesonderter Betreiberfreigabe, außerhalb 06:30–07:35 Berlin und ohne
# offene Ausgabesperre. Kopiert den laufenden Stand, löscht nichts, startet nichts
# neu und ändert weder Apache noch Timer.
set -euo pipefail

if [[ $EUID != 0 ]]; then
  echo "Umstellung bitte mit sudo ausführen." >&2
  exit 1
fi
release_commit=${1:-}
website_root=${2:-}
[[ $# == 2 && "$release_commit" =~ ^[0-9a-f]{40}$ && "$website_root" == /* ]] || {
  echo "Aufruf: migrate-release-layout.sh <laufender-App-Commit> <bisheriger-Website-DocumentRoot>" >&2; exit 1; }

app_dir=/opt/helmut/app
app_env=/etc/helmut/app.env
briefing_env=/etc/helmut/briefing.env
releases=/opt/helmut/releases
website_releases=/opt/helmut/website-releases
stempel=$(date +%Y%m%d%H%M%S)

[[ -d "$app_dir" && ! -L "$app_dir" && $(stat -c %u "$app_dir") == 0 ]] || {
  echo "$app_dir ist bereits umgestellt oder kein root-eigenes Verzeichnis." >&2; exit 1; }
[[ -d "$website_root" && ! -L "$website_root" && $(stat -c %u "$website_root") == 0 ]] || {
  echo "Website-DocumentRoot muss ein root-eigenes Verzeichnis sein." >&2; exit 1; }
test -f "$website_root/index.html"
[[ ! -e /opt/helmut/website && ! -e "$releases/$release_commit" && ! -e "$website_releases/$release_commit" ]] || {
  echo "Ziel des Release-Layouts existiert bereits." >&2; exit 1; }
[[ ! -e /var/lib/helmut-briefing/ausgabe-offen ]] || { echo "Ausgabesperre besteht; erst klären." >&2; exit 1; }
for datei in "$app_env" "$briefing_env"; do
  ist=$(awk -F= '$1 == "HELMUT_COMMIT_SHA" { sub(/^[^=]*=/, ""); print }' "$datei")
  [[ "$ist" == "$release_commit" ]] || {
    echo "$(basename -- "$datei") nennt nicht den angegebenen laufenden Commit." >&2; exit 1; }
done

versiegeln() {
  chown -R root:root "$1"
  chmod -R go-w "$1"
  chmod 0755 "$1"
}

install -d -m 0755 "$releases" "$website_releases"
arbeit=$(mktemp -d "$releases/.$release_commit-XXXXXX")
cp -a "$app_dir/." "$arbeit/"
printf 'HELMUT_COMMIT_SHA=%s\nHELMUT_PRODUCTION_COMMIT=%s\nHELMUT_ASSET_VERSION=%s\n' \
  "$release_commit" "$release_commit" "$release_commit" > "$arbeit/release.env"
chmod 0644 "$arbeit/release.env"
versiegeln "$arbeit"
mv -T "$arbeit" "$releases/$release_commit"

arbeit=$(mktemp -d "$website_releases/.$release_commit-XXXXXX")
cp -a "$website_root/." "$arbeit/"
versiegeln "$arbeit"
mv -T "$arbeit" "$website_releases/$release_commit"
ln -s "$website_releases/$release_commit" /opt/helmut/website

# Release-Kennungen wandern nach release.env. Root-only-Sicherung bleibt lokal.
for datei in "$app_env" "$briefing_env"; do
  install -m 0600 -o root -g root "$datei" "$datei.vor-release-layout-$stempel"
  sed -i -E '/^(HELMUT_COMMIT_SHA|HELMUT_PRODUCTION_COMMIT|HELMUT_ASSET_VERSION)=/d' "$datei"
done

# Laufende Prozesse behalten ihr Arbeitsverzeichnis; der bisherige Stand bleibt erhalten.
mv -T "$app_dir" "/opt/helmut/app-vor-release-layout-$stempel"
ln -s "$releases/$release_commit" "$app_dir"

echo "Release-Layout eingerichtet: $release_commit."
echo "Weiter nur nach Runbook: Einheiten installieren, App und Listener im Updatefenster neu starten,"
echo "Apache-DocumentRoot auf /opt/helmut/website umstellen, Updater installieren, Freischaltung gesondert."
