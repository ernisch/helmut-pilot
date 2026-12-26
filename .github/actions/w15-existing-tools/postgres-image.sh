#!/usr/bin/env bash
set -euo pipefail

context=$1
digest=sha256:f3bd19c606e442c3d7bdfa8002e03fe260a1023351e0ea4598032022b68dd6e3
ecr="public.ecr.aws/docker/library/postgres:17.6-bookworm@$digest"
hub="docker.io/library/postgres:17.6-bookworm@$digest"
tag=helmut-w15-existing:20261029
build_log="$context/../w15-docker-build.log"

build_image() {
  docker build --progress=plain --build-arg "W15_POSTGRES_REF=$1" -t "$tag" "$context" 2>&1 | tee "$build_log"
}

# Beide bestehenden Registries liefern denselben gepinnten OCI-Index.
ref=$ecr
if ! timeout 80s docker pull "$ref"; then
  echo '::warning::ECR-Abruf fehlgeschlagen. Prüfe denselben Digest bei Docker Hub.'
  ref=$hub
  timeout 80s docker pull "$ref"
fi

if ! build_image "$ref"; then
  # BuildKit kann trotz erfolgreichem Pull erneut das Manifest anfragen.
  # Nur dieser Registryfehler erlaubt den Wechsel, kein Build- oder Prüffehler.
  [[ "$ref" = "$ecr" ]]
  grep -F "public.ecr.aws/v2/docker/library/postgres/manifests/$digest" "$build_log" | grep -F '429 Too Many Requests' >/dev/null
  echo '::warning::ECR-Manifest im Build gedrosselt. Verwende denselben Digest bei Docker Hub.'
  ref=$hub
  timeout 80s docker pull "$ref"
  build_image "$ref"
fi

base_id=$(docker image inspect --format '{{.Id}}' "$ref")
image_id=$(docker image inspect --format '{{.Id}}' "$tag")
[[ "$base_id" =~ ^sha256:[a-f0-9]{64}$ && "$image_id" =~ ^sha256:[a-f0-9]{64}$ ]]
printf 'W15_POSTGRES_BASE_ID=%s\nW15_IMAGE_ID=%s\n' "$base_id" "$image_id" >> "$GITHUB_ENV"
