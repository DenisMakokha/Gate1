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
#     www/  (with www/installers/, and www/manuals/ made from docs/ by build-manuals.mjs)  VERSION  SHA256SUMS
#
# The installers of the agent are not in it: they have a bundle of their own (bundle-installers.sh).
# The manuals are made when bundle.sh runs, from the documents of the commit it is run on, when Node
# is on the machine; without Node the bundle has no manuals, and the welcome page leaves out that part.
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
# The manuals, as pages of the welcome page, from the documents of this commit
if command -v node > /dev/null; then
    node "$HERE/build-manuals.mjs" --docs "$HERE/../../docs" "$STAGE/www"
else
    echo "Note: Node is not on this machine, so the bundle has no manuals; the welcome page will leave out its Manuals part."
fi
printf '%s\n' "$VERSION" > "$STAGE/VERSION"

(
    cd "$STAGE"
    # Every file of the bundle is summed: the scripts, the stack's files, and everything under www/
    { printf '%s\n' images.tar docker-compose.yml Caddyfile .env.example README.md VERSION; ls -1 *.sh; find www -type f | LC_ALL=C sort; } > "$STAGE/files"
    if command -v sha256sum > /dev/null; then
        xargs sha256sum < "$STAGE/files" > SHA256SUMS
    else
        xargs shasum -a 256 < "$STAGE/files" > SHA256SUMS
    fi
    rm "$STAGE/files"
)

# Everything in the bundle is root's and plainly readable, whoever made it: a server unpacks it as
# root, and the maker's account (a CI machine's runner) owned what it had written into it until
# 31 December 2026, as the real NAS showed
chmod 755 "$STAGE"
chmod 644 "$STAGE/images.tar"
mkdir -p "$OUT"
BUNDLE="$OUT/gate1-release-$VERSION.tar.gz"
if tar --version 2> /dev/null | grep -q GNU; then
    tar czf "$BUNDLE" --owner=0 --group=0 -C "$STAGE" .
else
    tar czf "$BUNDLE" --uid 0 --gid 0 -C "$STAGE" .
fi

echo "Made $BUNDLE ($(du -h "$BUNDLE" | cut -f1))"
echo "On the server, in the folder where it was unpacked: sudo ./install.sh (the first time) or sudo ./upgrade.sh . (after)"
