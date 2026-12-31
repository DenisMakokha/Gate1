#!/usr/bin/env bash
# Installs Gate 1 on its own server, from an extracted release bundle.
#
#   sudo ./install.sh
#
# Can be run again at any time: what exists already (the settings file, the
# certificate authority, an administrator) is kept.
#
# Without questions, for a test or a scripted installation (the settings are
# named on the command line, because sudo does not carry every environment):
#   sudo env GATE1_SITE=localhost GATE1_ADDRESS=127.0.0.1 \
#     GATE1_ADMIN_NAME="..." GATE1_ADMIN_EMAIL="..." GATE1_ADMIN_PASSWORD="..." ./install.sh
#
# GATE1_BIND_ADDRESS names the interface the server is reached on; unset, it is
# every interface of the server. CI's rehearsal names one, because a GitHub
# machine has a proxy of its own listening on the loopback's port 443.
#
# GATE1_HTTP_PORT and GATE1_HTTPS_PORT are the ports people reach the server on
# (80 and 443 as they are). On a Synology, whose DSM keeps both for itself, a
# fresh settings file is given 8080 and 8443, and one that names 80 or 443 is
# refused with the reason. There too the preview workers get no CPU cap
# (GATE1_MEDIA_CPUS=0), for its kernel has none to set.
#
# docs/upgrade/06-infrastructure-security-testing.md, sections 3.5 and 4.

set -euo pipefail

STACK_DIR=$(cd "$(dirname "$0")" && pwd)
ENV_FILE="$STACK_DIR/.env"
LAST_DUMP=

. "$STACK_DIR/lib.sh"

need_root
need_docker
command -v openssl > /dev/null || die "openssl is not installed."

GATE1_SITE=${GATE1_SITE:-}
GATE1_ADDRESS=${GATE1_ADDRESS:-}
GATE1_BIND_ADDRESS=${GATE1_BIND_ADDRESS:-}
GATE1_HTTP_PORT=${GATE1_HTTP_PORT:-}
GATE1_HTTPS_PORT=${GATE1_HTTPS_PORT:-}

# ---------------------------------------------------------------------------
say "Reading the settings"

FRESH=0
if [ ! -f "$ENV_FILE" ]; then
    cp "$STACK_DIR/.env.example" "$ENV_FILE"
    chmod 600 "$ENV_FILE"
    FRESH=1
    note "The settings file was made from the template."
fi
[ -s "$ENV_FILE" ] || die "The settings file $ENV_FILE is empty."

if [ -n "$GATE1_SITE" ]; then
    env_set GATE1_SITE "$GATE1_SITE"
fi
if [ -n "$GATE1_ADDRESS" ]; then
    env_set GATE1_ADDRESS "$GATE1_ADDRESS"
fi
if [ -n "$GATE1_BIND_ADDRESS" ]; then
    env_set GATE1_BIND_ADDRESS "$GATE1_BIND_ADDRESS"
fi
if [ -n "$GATE1_HTTP_PORT" ]; then
    env_set GATE1_HTTP_PORT "$GATE1_HTTP_PORT"
fi
if [ -n "$GATE1_HTTPS_PORT" ]; then
    env_set GATE1_HTTPS_PORT "$GATE1_HTTPS_PORT"
fi

check_ports
synology_settings "$FRESH"
# The server's address on the network, named on the command line above or found now, is written to
# the settings: the reverse proxy answers by it as by the name
ensure_address
note "People will reach the server at $(site_url)."

for name in APP_KEY JWT_SECRET POSTGRES_PASSWORD REDIS_PASSWORD; do
    secret "$name"
done

# The image that came with the bundle, unless the settings name another
if [ -s "$STACK_DIR/images.tar" ]; then
    VERSION=$(cat "$STACK_DIR/VERSION" 2>/dev/null || echo latest)
    env_set GATE1_VERSION "$VERSION"
else
    VERSION=$(env_get GATE1_VERSION latest)
fi

# ---------------------------------------------------------------------------
say "Checking this server"

# The images the stack needs. A new server has none: the bundle's are loaded into Docker here, as
# upgrade.sh loads a release's (until 31 December 2026 this script only looked for the image and
# stopped without it, which CI never saw, for its machine still held the images it had built)
IMAGES="gate1-app:$VERSION caddy:2-alpine postgres:15-alpine redis:7-alpine"
have_images() {
    local image
    for image in $IMAGES; do
        docker image inspect "$image" > /dev/null 2>&1 || return 1
    done
}
if ! have_images && [ -s "$STACK_DIR/images.tar" ]; then
    say "Loading the images of the bundle"
    docker load -i "$STACK_DIR/images.tar" > /dev/null
fi
for image in $IMAGES; do
    docker image inspect "$image" > /dev/null 2>&1 || die "The image $image is not on this server and the bundle has none."
done

CPUS=$(nproc 2>/dev/null || echo 0)
MEM_GB=$(( $(awk '/MemTotal/ { print $2 }' /proc/meminfo 2>/dev/null || echo 0) / 1024 / 1024 ))
note "$CPUS processors, $MEM_GB GB of memory."
[ "$CPUS" -ge 4 ] || warn "Fewer than 4 processors. Previews will be slow; lower GATE1_MEDIA_CPUS in .env if the pages become slow too."
[ "$MEM_GB" -ge 8 ] || warn "Less than 8 GB of memory. 16 GB is the recommendation for a meeting."

# How fast this machine hashes: the server hashes every clip stored
SHA_SPEED=$(openssl speed -seconds 1 sha256 2> /dev/null | awk '$1 == "sha256" { print $NF }' | tr -d 'k')
if [ -n "$SHA_SPEED" ]; then
    SHA_MBPS=$(awk -v k="$SHA_SPEED" 'BEGIN { printf "%d", k / 1000 }')
    note "Hashing: about $SHA_MBPS MB per second."
    if [ "$SHA_MBPS" -lt 480 ]; then
        warn "Fewer than 480 MB per second. After installing, lower upload.slots and upload.per_editor_mb_s in the settings (8 slots at 60 MB/s need 480 MB/s)."
    fi
else
    note "The hashing speed could not be measured."
fi

# ---------------------------------------------------------------------------
say "Making the folders"

# Under volumes that are here already: a path under one that is not would go to the system disk
check_paths

APP_UID=$(uid_in_image "gate1-app:$VERSION" www-data)
PG_UID=$(uid_in_image postgres:15-alpine postgres)
REDIS_UID=$(uid_in_image redis:7-alpine redis)

make_folder() { # path owner mode
    local path=$1 owner=$2 mode=$3 free
    mkdir -p "$path"
    chown "$owner" "$path"
    chmod "$mode" "$path"
    free=$(df -Pk "$path" | awk 'NR == 2 { print int($4 / 1024 / 1024) }')
    note "$path ($free GB free)"
    if [ "$path" = "$(env_get GATE1_MASTERS_PATH)" ] || [ "$path" = "$(env_get GATE1_LANDING_PATH)" ]; then
        [ "$free" -ge 100 ] || warn "Less than 100 GB free on $path. One meeting day can be a few terabytes."
    fi
}

make_folder "$(env_get GATE1_MASTERS_PATH)" "$APP_UID:$APP_UID" 775
make_folder "$(env_get GATE1_LANDING_PATH)" "$APP_UID:$APP_UID" 775
make_folder "$(env_get GATE1_PROXIES_PATH)" "$APP_UID:$APP_UID" 775
make_folder "$(env_get GATE1_THUMBS_PATH)" "$APP_UID:$APP_UID" 775
make_folder "$(env_get GATE1_DB_BACKUPS_PATH)" "0:0" 700
make_folder "$(env_get GATE1_POSTGRES_PATH)" "$PG_UID:$PG_UID" 700
make_folder "$(env_get GATE1_REDIS_PATH)" "$REDIS_UID:$REDIS_UID" 700
make_folder "$(env_get GATE1_WWW_PATH)" "0:0" 755

# ---------------------------------------------------------------------------
TLS=$(env_get GATE1_TLS_PATH)
make_authority "$TLS"
if [ -s "$TLS/server.crt" ]; then
    # The certificate lives two years; running this again is how it is renewed
    renew_server_certificate "$TLS"
else
    make_server_certificate "$TLS"
fi
print_fingerprints "$TLS"

# The welcome page offers the authority's certificate and shows its fingerprint
publish_welcome_page

# ---------------------------------------------------------------------------
say "Starting the stack"
compose up -d --remove-orphans

say "Waiting for the server to answer"
wait_healthy app 300 || {
    compose ps 2>&1 | sed 's/^/    /' || true
    compose logs --tail 40 app 2>&1 | tail -40 | cut -c1-200 | sed 's/^/    /' || true
    die "The server did not become healthy in five minutes. More is in: docker compose logs app"
}

# ---------------------------------------------------------------------------
say "Preparing the database"
compose exec -T app php artisan migrate --force
compose exec -T app php artisan db:seed --force
compose exec -T app php artisan config:cache
compose exec -T app php artisan route:cache

# ---------------------------------------------------------------------------
say "The first administrator"

ADMIN_COUNT=$(compose exec -T app php artisan tinker --execute='echo \App\Models\User::whereHas("roles", fn ($q) => $q->where("slug", "admin"))->count();' 2> /dev/null | tail -1)
case "$ADMIN_COUNT" in ''|*[!0-9]*) ADMIN_COUNT=0 ;; esac   # nothing readable came back: look, do not assume
if [ "$ADMIN_COUNT" = "0" ]; then
    ARGS=(--name="${GATE1_ADMIN_NAME:-Administrator}" --email="${GATE1_ADMIN_EMAIL:-admin@gate1.local}")
    if [ -n "${GATE1_ADMIN_PASSWORD:-}" ]; then
        ARGS+=(--password="$GATE1_ADMIN_PASSWORD")
    else
        warn "No password was given: one is made up and printed below, once."
    fi

    # The command prints a made-up password once; it is shown here and nowhere else
    set +e
    OUTPUT=$(compose exec -T app php artisan gate1:admin:create "${ARGS[@]}" 2>&1)
    set -e
    printf '%s\n' "$OUTPUT" | sed 's/^/    /'
else
    note "An administrator exists already ($ADMIN_COUNT)."
fi

# ---------------------------------------------------------------------------
say "Gate 1 is running"
URL=$(site_url)
note "Dashboard:   $URL/dashboard/"
note "Welcome page: $URL/"
case "$URL" in
    https://*:*) note "The port is part of the address: people type $URL, and the agent is given it with the port." ;;
esac
note "Settings:     $ENV_FILE"
note "Save the two fingerprints above: the agent asks people to compare the public key one."
