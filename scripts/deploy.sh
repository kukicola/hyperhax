#!/usr/bin/env bash
# Builds the production image on this machine and loads it into Dokku, so the (small) server never builds.
# Usage: scripts/deploy.sh   (env: DOKKU_SSH = ssh host alias of the Dokku server, DOKKU_APP = app name)
set -euo pipefail
cd "$(dirname "$0")/.."

REMOTE=${DOKKU_SSH:-hyperhax-dokku}
APP=${DOKKU_APP:-hyperhax}
PLATFORM=${PLATFORM:-linux/amd64}

if [ -n "$(git status --porcelain)" ]; then
  echo "Uncommitted changes: commit them first, so the deployed image matches a commit." >&2
  exit 1
fi
IMAGE="$APP:$(git rev-parse --short HEAD)"

docker build --platform "$PLATFORM" -t "$IMAGE" .
echo "Uploading $IMAGE ($(docker image inspect -f '{{.Size}}' "$IMAGE" | numfmt --to=iec))..."
docker save "$IMAGE" | gzip -1 | ssh "$REMOTE" git:load-image "$APP" "$IMAGE"
