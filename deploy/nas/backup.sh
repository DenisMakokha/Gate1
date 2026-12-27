#!/usr/bin/env bash
# Saves one copy of the database and of the settings file.
#
#   sudo ./backup.sh
#
# The copies are in GATE1_DB_BACKUPS_PATH (.env), named with the time; the
# newest thirty are kept. upgrade.sh makes one before it changes anything.

set -euo pipefail

STACK_DIR=$(cd "$(dirname "$0")" && pwd)
ENV_FILE="$STACK_DIR/.env"

. "$STACK_DIR/lib.sh"

need_docker

backup_database
note "Done."
