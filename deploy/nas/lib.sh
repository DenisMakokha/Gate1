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

# Whether this is a Synology NAS: DSM has its facts in a file of its own. A test names another file
# (SYNOLOGY_MARK) to stand in for it, for the installer's behaviour on a Synology is tried on a server
# that is not one.
is_synology() {
    [ -f "${SYNOLOGY_MARK:-/etc/synoinfo.conf}" ]
}

# Where the server is reached at a host: port 443 unless the settings name another
url_for() {
    local port
    port=$(env_get GATE1_HTTPS_PORT 443)
    case "$port" in ''|443) printf 'https://%s' "$1" ;; *) printf 'https://%s:%s' "$1" "$port" ;; esac
}

# Where people reach the server: its name, and the port when it is not the usual one
site_url() {
    url_for "$(env_get GATE1_SITE)"
}

# Whether the server answers at an address from here, with Gate 1's own certificate
server_answers_at() {
    curl --cacert "$(env_get GATE1_TLS_PATH)/ca.crt" -fsS -o /dev/null --max-time 10 "$1/api/health" 2> /dev/null
}

# The address for the rehearsal's calls to the server from the server itself. Its name is what people
# type, but the server may not answer its own name from its own shell: a Synology announces
# <name>.local to the network (mDNS) and does not resolve it itself, as the real NAS showed on
# 31 December 2026. Then its address is used, which the certificate covers as well.
base_for_rehearsal() {
    local base
    base=$(site_url)
    server_answers_at "$base" && { printf '%s' "$base"; return 0; }
    base=$(url_for "$(env_get GATE1_ADDRESS)")
    [ "$(env_get GATE1_ADDRESS)" != "" ] || die "The server does not answer at $(site_url) from its own shell, and its address is not set (GATE1_ADDRESS in $ENV_FILE) to try instead."
    server_answers_at "$base" || die "The server answers neither at $(site_url) nor at $base from its own shell. Is the stack running? docker compose ps"
    warn "The server does not answer its own name from its own shell, so the rehearsal speaks to it by its address: $base."
    printf '%s' "$base"
}

# The ports people reach the server on must be numbers, and not one and the same
check_ports() {
    local http=${GATE1_HTTP_PORT:-$(env_get GATE1_HTTP_PORT 80)} https=${GATE1_HTTPS_PORT:-$(env_get GATE1_HTTPS_PORT 443)}
    case "$http$https" in ''|*[!0-9]*) die "GATE1_HTTP_PORT and GATE1_HTTPS_PORT are port numbers (80 and 443 as they are, 8080 and 8443 on a Synology)." ;; esac
    [ "$http" != "$https" ] || die "GATE1_HTTP_PORT and GATE1_HTTPS_PORT are both $http: the plain and the secure port are two."
    for port in "$http" "$https"; do
        [ "$port" -ge 1 ] && [ "$port" -le 65535 ] || die "$port is not a port number."
    done
}

# On a Synology, DSM keeps ports 80 and 443 for itself: no other service can have them. The settings
# are given other ones when they are fresh, and refused when they name these on purpose. And its
# kernel has no CPU quota: Docker refuses a cap on a container's processors, so the preview workers
# have none there (GATE1_MEDIA_CPUS=0) and run at a lower priority instead (the compose file).
# Takes whether the settings file was made just now.
synology_settings() {
    local fresh=$1 http https cpus
    is_synology || return 0
    http=${GATE1_HTTP_PORT:-$(env_get GATE1_HTTP_PORT 80)}
    https=${GATE1_HTTPS_PORT:-$(env_get GATE1_HTTPS_PORT 443)}
    if [ "$http" = 80 ] || [ "$https" = 443 ]; then
        if [ "$fresh" != 1 ]; then
            die "This is a Synology, and its DSM keeps ports $http and $https for itself. Set GATE1_HTTP_PORT and GATE1_HTTPS_PORT in $ENV_FILE to other ones (8080 and 8443), or name them on the command line, and run this again."
        fi
        [ "$http" = 80 ] && env_set GATE1_HTTP_PORT 8080
        [ "$https" = 443 ] && env_set GATE1_HTTPS_PORT 8443
        note "This is a Synology: DSM keeps ports 80 and 443 for itself, so the settings were given $(env_get GATE1_HTTP_PORT) and $(env_get GATE1_HTTPS_PORT)."
    fi
    cpus=$(env_get GATE1_MEDIA_CPUS 1.5)
    case "$cpus" in ''|0) ;; *)
        env_set GATE1_MEDIA_CPUS 0
        note "This is a Synology, whose kernel has no CPU quota: GATE1_MEDIA_CPUS was $cpus and is 0 (no cap). The preview workers run at a lower priority instead, so the API keeps its share." ;;
    esac
}

# Every folder is made under a volume that is on this server already: the volume itself is not made
# here. A path under one that is not (/volumeNVMe on a NAS without an NVMe volume) would be made on
# the system's own small disk, where the footage must not go.
check_paths() {
    local name path top
    for name in GATE1_WWW_PATH GATE1_TLS_PATH GATE1_MASTERS_PATH GATE1_LANDING_PATH GATE1_PROXIES_PATH \
                GATE1_THUMBS_PATH GATE1_DB_BACKUPS_PATH GATE1_POSTGRES_PATH GATE1_REDIS_PATH; do
        path=$(env_get "$name")
        [ -n "$path" ] || die "$name is not set in $ENV_FILE."
        # The first folder of the path, with its slash: /volumeNVMe of /volumeNVMe/gate1/landing
        top=${path#/}
        top=/${top%%/*}
        [ -d "$top" ] || die "$path is not on this server: $top does not exist. The folders are made under a volume that is (df -h shows them). Set $name in $ENV_FILE to a path under one of them."
    done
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

# The server's address on the network, as far as it can tell: the first one its name gives (Linux
# with hostname -I), else the one its route to the internet goes from, else the first one it has.
# A Synology's hostname has no -I, and there the second and third are what answer.
server_address() {
    local found
    found=$(hostname -I 2> /dev/null | awk '{print $1}')
    [ -n "$found" ] || found=$(ip -4 route get 1 2> /dev/null | awk '{ for (i = 1; i < NF; i++) if ($i == "src") { print $(i + 1); exit } }')
    [ -n "$found" ] || found=$(ip -4 -o addr show scope global 2> /dev/null | awk '{ split($4, a, "/"); print a[1]; exit }')
    printf '%s' "$found"
}

# The server's address is written to the settings when it is not there yet: the reverse proxy
# answers for it as for the name (the Caddyfile names both), so it must be known before the stack starts
ensure_address() {
    local found
    [ -n "$(env_get GATE1_ADDRESS)" ] && return 0
    found=$(server_address)
    [ -n "$found" ] || die "The server's address on the network could not be found. Set GATE1_ADDRESS in $ENV_FILE to it (192.168.1.50, say) and run this again."
    env_set GATE1_ADDRESS "$found"
    note "The server's address is $found: written to the settings, for the server answers by it as by its name."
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
    address=${address:-$(server_address)}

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
