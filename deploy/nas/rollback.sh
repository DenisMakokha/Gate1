#!/usr/bin/env bash
# Returns to a version that ran on this server before.
#
#   sudo ./rollback.sh <version>                    the previous program, the database as it is now
#   sudo ./rollback.sh <version> --restore-dump <file>   and the database from that copy
#
# The image of the version must be on the server (it stays there after an
# upgrade; otherwise load it from its release: docker load -i images.tar).
# Restoring a copy replaces everything recorded since it was taken, which is
# why it is never done without being asked for.

set -euo pipefail

STACK_DIR=$(cd "$(dirname "$0")" && pwd)
ENV_FILE="$STACK_DIR/.env"

. "$STACK_DIR/lib.sh"

need_root
need_docker

VERSION=${1:-}
DUMP=
[ -n "$VERSION" ] || die "Usage: sudo ./rollback.sh <version> [--restore-dump <database copy>]"
if [ "${2:-}" = "--restore-dump" ]; then
    DUMP=${3:?Give the database copy to put back.}
fi

docker image inspect "gate1-app:$VERSION" > /dev/null 2>&1 || die "The image of version $VERSION is not on this server."

if [ -n "$DUMP" ]; then
    backup_database
    restore_database "$DUMP"
fi

say "Starting version $VERSION"
ensure_address
env_set GATE1_VERSION "$VERSION"
compose up -d --remove-orphans > /dev/null 2>&1 || true
wait_healthy app 300 || die "Version $VERSION did not answer in five minutes. Look at: docker compose logs app"

compose exec -T app php artisan config:cache > /dev/null
compose exec -T app php artisan route:cache > /dev/null
publish_welcome_page

say "Version $VERSION is running"
if [ -n "$DUMP" ]; then
    note "The database is as it was in $DUMP. A copy of what it was just before is at $LAST_DUMP."
fi
