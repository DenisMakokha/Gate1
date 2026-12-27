#!/usr/bin/env bash
# Makes a release bundle from images that are built (or pulled) on this machine.
#
#   ./bundle.sh <version> [output folder]
#
# The bundle holds every image the stack needs, the stack's files and the
# scripts, so that the server needs no internet to install or upgrade:
#
#   gate1-release-<version>.tar.gz
#     images.tar   gate1-app:<version>, caddy:2-alpine, postgres:15-alpine, redis:7-alpine
#     docker-compose.yml  Caddyfile  .env.example
#     install.sh  upgrade.sh  rollback.sh  backup.sh  rehearse-uploads.sh  publish-installers.sh  lib.sh  README.md
#     www/  (with www/installers/)  VERSION  SHA256SUMS
#
# The installers of the agent are not in it: they have a bundle of their own (bundle-installers.sh).
#
# Build the server image first:
#   docker build --file backend/Dockerfile --tag gate1-app:<version> .
# docs/upgrade/06-infrastructure-security-testing.md, section 3.5.

set -euo pipefail

VERSION=${1:?Usage: bundle.sh <version> [output folder]}
OUT=${2:-.}
HERE=$(cd "$(dirname "$0")" && pwd)

command -v docker > /dev/null || { echo "Error: Docker is not installed." >&2; exit 1; }

IMAGES="gate1-app:$VERSION caddy:2-alpine postgres:15-alpine redis:7-alpine"
for image in $IMAGES; do
    docker image inspect "$image" > /dev/null 2>&1 || { echo "Error: $image is not on this machine. Build or pull it first." >&2; exit 1; }
done

STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT

echo "Saving the images"
docker save -o "$STAGE/images.tar" $IMAGES

# -p keeps the executable bit of the scripts, whichever system makes the bundle
for file in docker-compose.yml Caddyfile .env.example install.sh upgrade.sh rollback.sh backup.sh rehearse-uploads.sh publish-installers.sh lib.sh README.md; do
    cp -p "$HERE/$file" "$STAGE/$file"
done
chmod 755 "$STAGE"/*.sh
cp -R "$HERE/www" "$STAGE/www"
printf '%s\n' "$VERSION" > "$STAGE/VERSION"

(
    cd "$STAGE"
    if command -v sha256sum > /dev/null; then
        sha256sum images.tar docker-compose.yml Caddyfile .env.example *.sh README.md VERSION www/index.html www/installers/index.html > SHA256SUMS
    else
        shasum -a 256 images.tar docker-compose.yml Caddyfile .env.example *.sh README.md VERSION www/index.html www/installers/index.html > SHA256SUMS
    fi
)

mkdir -p "$OUT"
BUNDLE="$OUT/gate1-release-$VERSION.tar.gz"
tar czf "$BUNDLE" -C "$STAGE" .

echo "Made $BUNDLE ($(du -h "$BUNDLE" | cut -f1))"
echo "On the server, in the folder where it was unpacked: sudo ./install.sh (the first time) or sudo ./upgrade.sh . (after)"
