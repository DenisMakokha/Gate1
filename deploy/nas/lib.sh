#!/usr/bin/env bash
# Shared by the scripts that install and run Gate 1 on its own server.
# Every script sets STACK_DIR to the folder that holds docker-compose.yml.

say()  { printf '\n==> %s\n' "$*"; }
note() { printf '    %s\n' "$*"; }
warn() { printf 'Warning: %s\n' "$*" >&2; }
die()  { printf 'Error: %s\n' "$*" >&2; exit 1; }

# The value of a key in the stack's settings file, or the default
env_get() {
    local value
    value=$(grep -E "^$1=" "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//') || true
    printf '%s' "${value:-${2:-}}"
}

# Sets a key in the settings file, or adds it. The file keeps its permissions.
env_set() {
    if grep -qE "^$1=" "$ENV_FILE" 2>/dev/null; then
        awk -v key="$1" -v value="$2" 'index($0, key "=") == 1 { print key "=" value; next } { print }' "$ENV_FILE" > "$ENV_FILE.tmp"
        cat "$ENV_FILE.tmp" > "$ENV_FILE"
        rm -f "$ENV_FILE.tmp"
    else
        printf '%s=%s\n' "$1" "$2" >> "$ENV_FILE"
    fi
}

compose() {
    docker compose --project-directory "$STACK_DIR" --env-file "$ENV_FILE" -f "$STACK_DIR/docker-compose.yml" "$@"
}

# A secret that is not in the settings file yet is made and written once
secret() {
    local have
    have=$(env_get "$1")
    if [ -z "$have" ]; then
        have=$(openssl rand -hex 32)
        [ "$1" = "APP_KEY" ] && have="base64:$(openssl rand -base64 32)"
        env_set "$1" "$have"
    fi
}

need_root() {
    [ "$(id -u)" -eq 0 ] || die "Run this with sudo: it creates folders, sets their owners and starts the stack."
}

need_docker() {
    command -v docker > /dev/null || die "Docker is not installed. Install Docker Engine and its compose plugin first."
    docker compose version > /dev/null 2>&1 || die "The Docker compose plugin (docker compose, version 2) is not installed."
    docker info > /dev/null 2>&1 || die "Docker is not running, or this account cannot use it."
}

# Waits until a service of the stack reports healthy
wait_healthy() {
    local service=$1 seconds=${2:-180} waited=0
    until compose ps "$service" 2>/dev/null | grep -q "(healthy)"; do
        [ "$waited" -ge "$seconds" ] && return 1
        sleep 3
        waited=$((waited + 3))
    done
}

# The id a user has inside an image, for giving a server folder to the service that writes in it
uid_in_image() {
    docker run --rm --entrypoint id "$1" -u "$2" | sed -E 's/^uid=([0-9]+).*/\1/'
}

# One database dump with a copy of the settings, named with the time
backup_database() {
    local folder user db stamp
    folder=$(env_get GATE1_DB_BACKUPS_PATH)
    user=$(env_get POSTGRES_USER gate1)
    db=$(env_get POSTGRES_DB gate1)
    stamp=$(date +%Y%m%d%H%M%S)

    mkdir -p "$folder"
    chmod 700 "$folder"

    say "Saving a copy of the database"
    compose exec -T postgres pg_dump -U "$user" -d "$db" -Fc > "$folder/gate1-$stamp.dump"
    [ -s "$folder/gate1-$stamp.dump" ] || die "The database copy is empty; nothing was saved."
    cp "$ENV_FILE" "$folder/gate1-$stamp.env"
    chmod 600 "$folder/gate1-$stamp.dump" "$folder/gate1-$stamp.env"
    note "$folder/gate1-$stamp.dump"

    # The newest thirty are kept
    ls -1t "$folder"/gate1-*.dump 2>/dev/null | tail -n +31 | while read -r old; do
        rm -f "$old" "${old%.dump}.env"
    done

    LAST_DUMP="$folder/gate1-$stamp.dump"
}

# Puts a database copy back. Everything recorded since it was taken is replaced.
restore_database() {
    local dump=$1 user db
    [ -s "$dump" ] || die "There is no database copy at $dump."
    user=$(env_get POSTGRES_USER gate1)
    db=$(env_get POSTGRES_DB gate1)

    say "Putting the database copy back"
    compose exec -T app php artisan down --retry=60 > /dev/null 2>&1 || true
    # --force ends whatever is still connected to the database
    compose exec -T postgres sh -c 'dropdb --if-exists --force -U "$1" "$2" && createdb -U "$1" "$2"' sh "$user" "$db"
    if ! compose exec -T postgres pg_restore -U "$user" -d "$db" --no-owner < "$dump"; then
        die "The database copy was not put back completely, so the server stays in maintenance mode. Read the lines above, then: docker compose exec -T app php artisan up"
    fi
    compose exec -T app php artisan up > /dev/null
}

# The seconds until a certificate ends, on Linux and on macOS
seconds_until() {
    local end
    end=$(openssl x509 -in "$1" -noout -enddate | cut -d= -f2-)
    if LC_ALL=C date -d "$end" +%s > /dev/null 2>&1; then
        echo $(( $(LC_ALL=C date -d "$end" +%s) - $(date +%s) ))
    else
        echo $(( $(LC_ALL=C date -j -u -f '%b %e %H:%M:%S %Y' "${end% GMT}" +%s) - $(date +%s) ))
    fi
}

# The server certificate is replaced when it has fewer than 90 days left.
# The authority stays, so devices keep trusting the server.
renew_server_certificate() {
    local tls=${1:-$(env_get GATE1_TLS_PATH)} cert days
    cert="$tls/server.crt"
    [ -s "$cert" ] || return 0

    days=$(( $(seconds_until "$cert") / 86400 ))
    if [ "$days" -lt 90 ]; then
        say "The server certificate has $days days left: a new one is made"
        make_server_certificate "$tls"
        # The reverse proxy read the old one when it started
        if [ -n "$(compose ps --status running -q caddy 2> /dev/null)" ]; then
            compose restart caddy > /dev/null
        fi
    else
        note "The server certificate has $days days left."
    fi
}

# Gate 1's own authority, once, and a server certificate signed by it
make_authority() {
    local tls=$1
    [ -s "$tls/ca.crt" ] && [ -s "$tls/ca.key" ] && return 0

    say "Making Gate 1's certificate authority"
    mkdir -p "$tls"
    chmod 700 "$tls"
    openssl req -x509 -newkey rsa:4096 -nodes -sha256 -days 3650 \
        -keyout "$tls/ca.key" -out "$tls/ca.crt" \
        -subj "/O=Gate 1/CN=Gate 1 CA" > /dev/null 2>&1
    chmod 600 "$tls/ca.key"
}

# Signs a new server certificate with the authority. The authority stays, so devices keep trusting the server.
make_server_certificate() {
    local tls=$1 site address sans
    site=$(env_get GATE1_SITE)
    address=${GATE1_ADDRESS:-$(env_get GATE1_ADDRESS)}
    address=${address:-$(hostname -I 2>/dev/null | awk '{print $1}')}

    # The names and addresses the certificate answers for, each once
    names="DNS:$site DNS:gate1.local DNS:localhost IP:127.0.0.1"
    case "$site" in
        *[!0-9.]*) ;;    # a name, not an address
        *) names="DNS:gate1.local DNS:localhost IP:$site IP:127.0.0.1" ;;
    esac
    [ -n "$address" ] && names="$names IP:$address"

    sans=
    for entry in $names; do
        case ",$sans," in *",$entry,"*) ;; *) sans="$sans${sans:+,}$entry" ;; esac
    done

    say "Making the server certificate for $site"
    openssl req -newkey rsa:2048 -nodes -sha256 -keyout "$tls/server.key" -out "$tls/server.csr" \
        -subj "/O=Gate 1/CN=$site" > /dev/null 2>&1
    printf 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=%s\n' "$sans" > "$tls/server.ext"
    openssl x509 -req -in "$tls/server.csr" -CA "$tls/ca.crt" -CAkey "$tls/ca.key" -CAcreateserial \
        -out "$tls/server.crt" -days 730 -sha256 -extfile "$tls/server.ext" > /dev/null 2>&1
    rm -f "$tls/server.csr" "$tls/server.ext"
    chmod 600 "$tls/server.key"
}

# The welcome page shows what people need to trust the server and to find it: the page, its stylesheet
# and script, the authority's certificate, and the manuals a release made of its documents
publish_welcome_page() {
    local tls www version
    tls=$(env_get GATE1_TLS_PATH)
    www=$(env_get GATE1_WWW_PATH)
    version=$(env_get GATE1_VERSION)

    mkdir -p "$www" "$www/installers"
    cp "$STACK_DIR/www/index.html" "$www/index.html"
    cp "$STACK_DIR/www/gate1.css" "$www/gate1.css"
    cp "$STACK_DIR/www/gate1.js" "$www/gate1.js"
    cp "$STACK_DIR/www/installers/index.html" "$www/installers/index.html"
    [ -s "$tls/ca.crt" ] && cp "$tls/ca.crt" "$www/gate1-ca.crt"
    [ -s "$tls/fingerprint.txt" ] && cp "$tls/fingerprint.txt" "$www/fingerprint.txt"
    printf 'gate1-app:%s\n' "$version" > "$www/version.txt"
    chmod 755 "$www" "$www/installers"
    # The files, not the folder of the installers (which may hold a release's files already)
    find "$www" -maxdepth 1 -type f -exec chmod 644 {} +
    [ ! -f "$www/installers/index.html" ] || chmod 644 "$www/installers/index.html"

    # The manuals (deploy/nas/build-manuals.mjs, run by bundle.sh). Only what an earlier release published
    # is taken away: the pages and the list, in the folder the list names
    if [ -f "$www/manuals/index.json" ]; then
        rm -f "$www/manuals/"*.html "$www/manuals/index.json"
    fi
    if [ -d "$STACK_DIR/www/manuals" ]; then
        mkdir -p "$www/manuals"
        cp "$STACK_DIR/www/manuals/"* "$www/manuals/"
        chmod 755 "$www/manuals"
        find "$www/manuals" -type f -exec chmod 644 {} +
    else
        rmdir "$www/manuals" 2> /dev/null || true
        note "No manual is in this release (Node was not on the machine that made the bundle, most likely): the welcome page leaves out its Manuals part."
    fi
    # The installers themselves are put there by a release (publish-installers.sh; deploy/nas/README.md); the page says so until then
    [ -s "$www/installers/manifest.json" ] || note "No agent installer is on this server yet: the welcome page's installers page will say so. A release brings them: sudo ./publish-installers.sh <folder>."
}

# The fingerprints people compare: of the authority's certificate, and of its public key
print_fingerprints() {
    local tls=$1 cert spki
    cert=$(openssl x509 -in "$tls/ca.crt" -noout -fingerprint -sha256 | cut -d= -f2)
    spki=$(openssl x509 -in "$tls/ca.crt" -noout -pubkey | openssl pkey -pubin -outform DER | openssl dgst -sha256 -binary | base64)
    printf '%s\n' "$cert" > "$tls/fingerprint-cert.txt"
    printf 'sha256/%s\n' "$spki" > "$tls/fingerprint.txt"
    note "Authority's certificate: $cert"
    note "Authority's public key:   sha256/$spki"
}
