#!/usr/bin/env bash
# Brings a new release to a server where Gate 1 runs.
#
#   sudo ./upgrade.sh /path/to/extracted/release
#
# In order: a copy of the database and of the settings, the images of the
# release, the new version in the settings, the stack started again, the
# migrations, the caches. If the new version does not answer, or the
# migrations fail, the previous version is started again and, where the
# migrations had begun, the database copy is put back.
#
# The previous image stays on the server, so rollback.sh can return to it.
# docs/upgrade/06-infrastructure-security-testing.md, section 3.5.

set -euo pipefail

STACK_DIR=$(cd "$(dirname "$0")" && pwd)
ENV_FILE="$STACK_DIR/.env"

. "$STACK_DIR/lib.sh"

need_root
need_docker

RELEASE=${1:-}
[ -n "$RELEASE" ] && [ -d "$RELEASE" ] || die "Usage: sudo ./upgrade.sh <folder of the extracted release>"
[ -f "$ENV_FILE" ] || die "Gate 1 is not installed in $STACK_DIR: there is no settings file."
[ -f "$RELEASE/docker-compose.yml" ] || die "$RELEASE is not an extracted release: docker-compose.yml is missing."

OLD_VERSION=$(env_get GATE1_VERSION)
MIGRATED=0

go_back() {
    warn "Going back to version $OLD_VERSION."
    env_set GATE1_VERSION "$OLD_VERSION"
    compose up -d --remove-orphans > /dev/null 2>&1 || true
    wait_healthy app 300 || die "The previous version does not answer either. The database copy made before the upgrade is at $LAST_DUMP."
    if [ "$MIGRATED" = "1" ]; then
        restore_database "$LAST_DUMP"
    fi
    warn "Version $OLD_VERSION is running again. Nothing from the new version was kept."
}

# ---------------------------------------------------------------------------
say "Loading the images of the release"
if [ -s "$RELEASE/images.tar" ]; then
    docker load -i "$RELEASE/images.tar" > /dev/null
fi
NEW_VERSION=$(cat "$RELEASE/VERSION" 2>/dev/null || echo "$OLD_VERSION")
docker image inspect "gate1-app:$NEW_VERSION" > /dev/null 2>&1 || die "The image gate1-app:$NEW_VERSION is neither on this server nor in the release."

# The release's files replace the old ones; the settings file stays. Each file
# is put in place under its name at the end, never written where it lies: this
# script too is among them, and a running script must not change under bash.
for file in docker-compose.yml Caddyfile .env.example install.sh upgrade.sh rollback.sh backup.sh rehearse-uploads.sh publish-installers.sh lib.sh README.md; do
    if [ -f "$RELEASE/$file" ]; then
        cp "$RELEASE/$file" "$STACK_DIR/$file.new"
        mv -f "$STACK_DIR/$file.new" "$STACK_DIR/$file"
    fi
done
chmod +x "$STACK_DIR"/*.sh

# ---------------------------------------------------------------------------
backup_database

# ---------------------------------------------------------------------------
say "Starting version $NEW_VERSION"
# A settings file from before the proxy answered by address has none: written before the stack starts
ensure_address
env_set GATE1_VERSION "$NEW_VERSION"
if ! compose up -d --remove-orphans > /dev/null 2>&1; then
    warn "The stack of version $NEW_VERSION did not start."
    go_back
    die "Version $NEW_VERSION did not start. Look at: docker compose up -d"
fi

if ! wait_healthy app 300; then
    compose logs --tail 40 app 2>&1 | tail -40 | sed 's/^/    /' || true
    go_back
    die "Version $NEW_VERSION did not answer in five minutes."
fi

say "Running the migrations"
MIGRATED=1
if ! compose exec -T app php artisan migrate --force; then
    go_back
    die "The migrations of version $NEW_VERSION failed."
fi

compose exec -T app php artisan config:cache > /dev/null
compose exec -T app php artisan route:cache > /dev/null

# ---------------------------------------------------------------------------
renew_server_certificate "$(env_get GATE1_TLS_PATH)"
publish_welcome_page

say "Version $NEW_VERSION is running"
note "The copy of the database made before the upgrade: $LAST_DUMP"
note "To return to version $OLD_VERSION: sudo ./rollback.sh $OLD_VERSION"
