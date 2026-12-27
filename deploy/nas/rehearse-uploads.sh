#!/usr/bin/env bash
# Plays one editor's computer against the Gate 1 that runs on this server, as
# Gate 1 of the plan asks (docs/upgrade/07-delivery-plan.md): a number of named
# clips are brought in one by one, made into previews, and watched back.
#
#   sudo ./rehearse-uploads.sh [--count 100] [--parallel 2]
#
# CI does this after every installation, with fewer clips; on the NAS it is
# run once with a hundred before a meeting.
#
# Needs curl, jq, openssl, ffmpeg and Docker. What the rehearsal leaves behind
# has a name of its own, and nothing else is touched: an event
# REHEARSAL-<time>, an editor rehearsal-<time>@gate1.local and a QA
# rehearsal-qa-<time>@gate1.local, their clips and the files of those clips.
#
# The clips are registered in the database from here, because the route the
# agent will use for that comes with the tagging work of Phase 3. Everything
# else is the agent's own sequence of calls over HTTPS
# (docs/upgrade/03-api.md, sections 6 and 7).

set -euo pipefail

STACK_DIR=$(cd "$(dirname "$0")" && pwd)
ENV_FILE="$STACK_DIR/.env"

. "$STACK_DIR/lib.sh"

COUNT=100
PARALLEL=2
while [ $# -gt 0 ]; do
    case "$1" in
        --count) COUNT=${2:?--count needs a number}; shift 2 ;;
        --parallel) PARALLEL=${2:?--parallel needs a number}; shift 2 ;;
        *) die "Usage: sudo ./rehearse-uploads.sh [--count 100] [--parallel 2]" ;;
    esac
done
case "$COUNT$PARALLEL" in *[!0-9]*) die "--count and --parallel are numbers." ;; esac

need_root
need_docker
for tool in curl jq ffmpeg; do
    command -v "$tool" > /dev/null || die "$tool is not installed."
done

SITE=$(env_get GATE1_SITE)
CA=$(env_get GATE1_TLS_PATH)/ca.crt
[ -s "$CA" ] || die "Gate 1's authority is not at $CA: is Gate 1 installed here?"
BASE="https://$SITE"

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

# ---------------------------------------------------------------------------
# Calls

# One call: the answer's body, then its status on a line of its own.
call() { # method path [curl's arguments]
    local method=$1 path=$2 out
    shift 2
    out=$(curl --cacert "$CA" -sS -X "$method" "$BASE$path" -w '\n%{http_code}' "$@" 2>&1) || out="$out"$'\n''000'
    printf '%s' "$out"
}

status() { tail -n 1; }
body()   { sed '$d'; }

# A signed-in call that waits when told there were too many, as an agent must.
ask() { # method path token [curl's arguments]
    local method=$1 path=$2 token=$3 tries=0 reply
    shift 3
    while :; do
        reply=$(call "$method" "$path" -H "Authorization: Bearer $token" "$@")
        if [ "$(printf '%s' "$reply" | status)" = 429 ] && [ "$(printf '%s' "$reply" | body | jq -r '.error // empty' 2> /dev/null)" != upload_busy ] && [ "$tries" -lt 6 ]; then
            tries=$((tries + 1))
            sleep $((tries * 5))
            continue
        fi
        break
    done
    printf '%s' "$reply"
}

# ---------------------------------------------------------------------------
say "The rehearsal's editor and device"

STAMP=$(date +%Y%m%d%H%M%S)
EVENT="REHEARSAL-$STAMP"
EDITOR_EMAIL="rehearsal-$STAMP@gate1.local"
EDITOR_PASSWORD=$(openssl rand -hex 16)
# Whoever checks the footage itself may take it out; an editor may not, by design
QA_EMAIL="rehearsal-qa-$STAMP@gate1.local"
QA_PASSWORD=$(openssl rand -hex 16)

# ---------------------------------------------------------------------------
say "Making $COUNT clips (thirteen seconds each: a piece and a little more)"
START=$SECONDS

make_clip() {
    ffmpeg -loglevel error -y -f lavfi -i "testsrc2=duration=13:size=1280x720:rate=30" -f lavfi -i "sine=frequency=440:duration=13" \
        -c:v libx264 -preset veryfast -b:v 14M -minrate 12M -maxrate 16M -bufsize 28M -pix_fmt yuv420p -c:a aac \
        -metadata title="Rehearsal clip $1" "$WORK/clip-$1.mp4"
}
export -f make_clip
export WORK

JOBS=$(( $(nproc 2> /dev/null || echo 2) / 2 ))
[ "$JOBS" -ge 1 ] || JOBS=1
seq 1 "$COUNT" | xargs -P "$JOBS" -I{} bash -c 'make_clip {}'

MANIFEST=$(
    for i in $(seq 1 "$COUNT"); do
        printf '%s|%s|%s\n' "$i" "$(openssl dgst -sha256 -r "$WORK/clip-$i.mp4" | cut -d' ' -f1)" "$(wc -c < "$WORK/clip-$i.mp4" | tr -d ' ')"
    done
)
TOTAL_BYTES=$(printf '%s\n' "$MANIFEST" | awk -F'|' '{ sum += $3 } END { print sum + 0 }')
note "$(awk -v b="$TOTAL_BYTES" 'BEGIN { printf "%.1f", b / 1048576 }') MB in $((SECONDS - START)) seconds."

# ---------------------------------------------------------------------------
# The clips are registered as Phase 3 will leave them: copied, verified and named.
# This runs in the app container, through tinker.
REGISTER='
$editor = \App\Models\User::create([
    "name" => "Rehearsal",
    "email" => getenv("REHEARSAL_EDITOR_EMAIL"),
    "password" => \Illuminate\Support\Facades\Hash::make(getenv("REHEARSAL_EDITOR_PASSWORD")),
    "email_verified_at" => now(),
    "is_active" => true,
    "approval_status" => "approved",
    "approved_at" => now(),
]);
$editor->roles()->attach(\App\Models\Role::where("slug", "editor")->value("id"));
$qa = \App\Models\User::create([
    "name" => "Rehearsal QA",
    "email" => getenv("REHEARSAL_QA_EMAIL"),
    "password" => \Illuminate\Support\Facades\Hash::make(getenv("REHEARSAL_QA_PASSWORD")),
    "email_verified_at" => now(),
    "is_active" => true,
    "approval_status" => "approved",
    "approved_at" => now(),
]);
$qa->roles()->attach(\App\Models\Role::where("slug", "qa")->value("id"));
$event = \App\Models\Event::create([
    "name" => "Rehearsal of " . now()->toDateTimeString(),
    "code" => getenv("REHEARSAL_EVENT"),
    "start_date" => today(),
    "created_by" => $editor->id,
    "status" => "active",
]);
foreach (json_decode(getenv("REHEARSAL_CLIPS"), true) as $clip) {
    $id = "MED-" . \Illuminate\Support\Str::random(8);
    $name = "REHEARSAL_PATIENT_30_REHEARSAL_NAIROBI__" . substr($id, 4) . ".mp4";
    \App\Models\Media::create([
        "media_id" => $id,
        "clip_tag" => substr($id, 4),
        "filename" => $name,
        "original_filename" => $name,
        "display_filename" => $name,
        "file_path" => "D:/Gate1/" . $name,
        "size_bytes" => (int) $clip["size"],
        "event_id" => $event->id,
        "editor_id" => $editor->id,
        "status" => "indexed",
        "ingest_state" => \App\Models\Media::INGEST_LOCAL_VERIFIED,
        "tag_status" => \App\Models\Media::TAG_TAGGED,
        "tagged_at" => now(),
        "renamed_at" => now(),
    ]);
    echo $clip["i"], " ", $id, PHP_EOL;
}
'

say "Registering the clips for the editor"
CLIPS_JSON=$(printf '%s\n' "$MANIFEST" | jq -Rn '[inputs | split("|") | {i: (.[0] | tonumber), sha256: .[1], size: (.[2] | tonumber)}]')
REGISTERED=$(compose exec -T \
    -e REHEARSAL_EDITOR_EMAIL="$EDITOR_EMAIL" -e REHEARSAL_EDITOR_PASSWORD="$EDITOR_PASSWORD" \
    -e REHEARSAL_QA_EMAIL="$QA_EMAIL" -e REHEARSAL_QA_PASSWORD="$QA_PASSWORD" \
    -e REHEARSAL_EVENT="$EVENT" -e REHEARSAL_CLIPS="$CLIPS_JSON" \
    app php artisan tinker --execute="$REGISTER" 2> /dev/null) || die "The clips could not be registered."
[ "$(printf '%s\n' "$REGISTERED" | grep -c '^ *[0-9]* MED-')" = "$COUNT" ] || die "Not every clip was registered:
$REGISTERED"

# The plan of the rehearsal: number, hash, size, clip, file
PLAN="$WORK/plan"
while read -r i media_id; do
    printf '%s|%s|%s|%s|%s\n' "$i" "$(printf '%s\n' "$MANIFEST" | awk -F'|' -v n="$i" '$1 == n { print $2 }')" \
        "$(printf '%s\n' "$MANIFEST" | awk -F'|' -v n="$i" '$1 == n { print $3 }')" "$media_id" "$WORK/clip-$i.mp4"
done < <(printf '%s\n' "$REGISTERED" | sed -n 's/^ *\([0-9]*\) \(MED-[A-Za-z0-9]*\)$/\1 \2/p') > "$PLAN"

# ---------------------------------------------------------------------------
REPLY=$(call POST /api/auth/login -H 'Content-Type: application/json' -d "{\"email\":\"$EDITOR_EMAIL\",\"password\":\"$EDITOR_PASSWORD\"}")
TOKEN=$(printf '%s' "$REPLY" | body | jq -r '.authorization.token // empty' 2> /dev/null || true)
[ -n "$TOKEN" ] || die "The rehearsal's editor could not sign in: $(printf '%s' "$REPLY" | head -c 300)"

REPLY=$(ask POST /api/agent/enrol "$TOKEN" -H 'Content-Type: application/json' \
    -d "{\"device_id\":\"rehearsal-$STAMP\",\"device_name\":\"REHEARSAL\",\"os\":\"linux\",\"os_version\":\"rehearsal\",\"app_version\":\"rehearsal\",\"working_root\":\"/tmp/gate1-rehearsal\",\"disk_type\":\"ssd\",\"encryption_enabled\":false}")
AGENT=$(printf '%s' "$REPLY" | body | jq -r '.agent_id // empty')
[ -n "$AGENT" ] || die "The rehearsal's device could not join: $(printf '%s' "$REPLY" | head -c 300)"
note "Editor $EDITOR_EMAIL, device $AGENT."

REPLY=$(call POST /api/auth/login -H 'Content-Type: application/json' -d "{\"email\":\"$QA_EMAIL\",\"password\":\"$QA_PASSWORD\"}")
QA_TOKEN=$(printf '%s' "$REPLY" | body | jq -r '.authorization.token // empty' 2> /dev/null || true)
[ -n "$QA_TOKEN" ] || die "The rehearsal's QA could not sign in: $(printf '%s' "$REPLY" | head -c 300)"

# ---------------------------------------------------------------------------
# Bringing the clips in, as the agent does: begin, send in pieces, finish.

upload_one() { # number|hash|size|clip|file
    local i sha size media_id path reply code token chunk offset length wait waits=0
    IFS='|' read -r i sha size media_id path <<<"$1"
    local began=$SECONDS

    while :; do
        reply=$(ask POST "/api/agent/clips/$media_id/upload/init" "$TOKEN" -H "X-Agent-Id: $AGENT" \
            -H 'Content-Type: application/json' -d "{\"size_bytes\":$size,\"sha256\":\"$sha\"}")
        code=$(printf '%s' "$reply" | status)
        case "$code" in
            201) ;;    # the upload began
            200)       # stored already, or begun before and to be continued
                if [ "$(printf '%s' "$reply" | body | jq -r '.storage_state // empty' 2> /dev/null)" = stored ]; then
                    echo "ok $i $media_id $((SECONDS - began)) stored before"
                    return
                fi ;;
            429|503)   # every slot is taken, the device is ahead of its share, or the storage needs a moment
                waits=$((waits + 1))
                if [ "$waits" -gt 60 ]; then echo "FAIL $i $media_id begin: $(printf '%s' "$reply" | head -c 200 | tr '\n' ' ')"; return; fi
                wait=$(printf '%s' "$reply" | body | jq -r '.retry_after // 5' 2> /dev/null || true)
                case "$wait" in ''|*[!0-9]*) wait=5 ;; esac
                sleep "$wait"
                continue ;;
            *) echo "FAIL $i $media_id begin: $code $(printf '%s' "$reply" | head -c 200 | tr '\n' ' ')"; return ;;
        esac

        token=$(printf '%s' "$reply" | body | jq -r '.token // empty' 2> /dev/null || true)
        offset=$(printf '%s' "$reply" | body | jq -r '.offset // 0' 2> /dev/null || echo 0)
        chunk=$(printf '%s' "$reply" | body | jq -r '.chunk_bytes // 16777216' 2> /dev/null || echo 16777216)
        case "$offset$chunk" in *[!0-9]*) offset=0; chunk=16777216 ;; esac
        [ -n "$token" ] || { echo "FAIL $i $media_id begin: no token came back"; return; }

        while [ "$offset" -lt "$size" ]; do
            length=$((size - offset))
            [ "$length" -le "$chunk" ] || length=$chunk
            # A piece of known length: the server's nginx does not take a request without one
            tail -c +"$((offset + 1))" "$path" | head -c "$length" > "$WORK/piece-$i"
            reply=$(ask PUT "/api/agent/clips/$media_id/upload" "$TOKEN" -H "X-Agent-Id: $AGENT" -H "X-Upload-Token: $token" \
                -H "X-Upload-Offset: $offset" -H 'Content-Type: application/octet-stream' --data-binary "@$WORK/piece-$i")
            code=$(printf '%s' "$reply" | status)
            case "$code" in
                200)
                    offset=$(printf '%s' "$reply" | body | jq -r '.offset // -1' 2> /dev/null || echo -1) ;;
                429|503) # faster than the device's share, every slot taken, or the storage needs a moment: nothing was written
                    waits=$((waits + 1))
                    if [ "$waits" -gt 200 ]; then echo "FAIL $i $media_id piece at $offset: kept waiting ($code)"; return; fi
                    wait=$(printf '%s' "$reply" | body | jq -r '.retry_after // 5' 2> /dev/null || true)
                    case "$wait" in ''|*[!0-9]*) wait=5 ;; esac
                    sleep "$wait" ;;
                409) # the server's offset decides: a piece sent again, or one whose answer was lost
                    offset=$(printf '%s' "$reply" | body | jq -r 'if .error == "offset_mismatch" then .offset else -1 end' 2> /dev/null || echo -1)
                    if [ "$offset" = -1 ] || [ "$offset" = "-1" ]; then
                        echo "FAIL $i $media_id piece at $offset: $(printf '%s' "$reply" | head -c 200 | tr '\n' ' ')"
                        return
                    fi ;;
                *)
                    echo "FAIL $i $media_id piece at $offset: $(printf '%s' "$reply" | head -c 200 | tr '\n' ' ')"
                    return ;;
            esac
        done
        break
    done

    reply=$(ask POST "/api/agent/clips/$media_id/upload/complete" "$TOKEN" -H "X-Agent-Id: $AGENT" -H "X-Upload-Token: $token")
    if [ "$(printf '%s' "$reply" | status)" = 200 ] && [ "$(printf '%s' "$reply" | body | jq -r '.storage_state // empty' 2> /dev/null)" = stored ]; then
        echo "ok $i $media_id $((SECONDS - began))"
    else
        echo "FAIL $i $media_id finish: $(printf '%s' "$reply" | head -c 200 | tr '\n' ' ')"
    fi
}
export -f upload_one call ask status body
export TOKEN AGENT BASE CA

say "Bringing in $COUNT clips, $PARALLEL at a time"
START=$SECONDS
rm -f "$WORK/brought-in"
xargs -P "$PARALLEL" -I{} bash -c 'upload_one "$1"' _ {} < "$PLAN" > "$WORK/brought-in" || true
BROUGHT=$(grep -c '^ok' "$WORK/brought-in" || true)
UPLOAD_SECONDS=$((SECONDS - START))
note "$BROUGHT of $COUNT stored in $UPLOAD_SECONDS seconds ($(awk -v b="$TOTAL_BYTES" -v s="$UPLOAD_SECONDS" 'BEGIN { printf "%.1f", (s > 0 ? b / 1048576 / s : 0) }') MB per second)."
grep '^FAIL' "$WORK/brought-in" | head -20 | sed 's/^/    /' || true

# ---------------------------------------------------------------------------
# The previews are made by the stack's own workers, from the queue.

PG_USER=$(env_get POSTGRES_USER gate1)
PG_DB=$(env_get POSTGRES_DB gate1)
previews_in() { # state
    compose exec -T postgres psql -U "$PG_USER" -d "$PG_DB" -tAc \
        "select count(*) from media m join events e on e.id = m.event_id where e.code = '$EVENT' and m.proxy_state = '$1'" | tr -d '[:space:]'
}

say "Waiting for the previews"
START=$SECONDS
DEADLINE=$((SECONDS + BROUGHT * 15 + 120))
while :; do
    READY=$(previews_in ready)
    FAILED=$(previews_in failed)
    [ "$((READY + FAILED))" -ge "$BROUGHT" ] && break
    [ "$SECONDS" -lt "$DEADLINE" ] || break
    sleep 5
done
PREVIEW_SECONDS=$((SECONDS - START))
note "$READY previews are ready, $FAILED failed, in $PREVIEW_SECONDS seconds."

# ---------------------------------------------------------------------------
# Watching them back as QA, who gets a link to the preview, one to the
# thumbnail and one to the footage itself. What comes back of the footage
# must be what was sent.

watch_one() { # number|hash|size|clip|file
    local i sha size media_id path reply proxy thumb original code got
    IFS='|' read -r i sha size media_id path <<<"$1"

    reply=$(ask GET "/api/clips/$media_id/stream-url" "$QA_TOKEN")
    [ "$(printf '%s' "$reply" | status)" = 200 ] || { echo "FAIL $i $media_id links: $(printf '%s' "$reply" | head -c 300 | tr '\n' ' ')"; return; }
    proxy=$(printf '%s' "$reply" | body | jq -r '.proxy_url // empty')
    thumb=$(printf '%s' "$reply" | body | jq -r '.thumb_url // empty')
    original=$(printf '%s' "$reply" | body | jq -r '.original_url // empty')
    [ -n "$proxy" ] && [ -n "$thumb" ] && [ -n "$original" ] || { echo "FAIL $i $media_id a link is missing"; return; }

    code=$(curl --cacert "$CA" -sS -o /dev/null -w '%{http_code} %{content_type}' "$proxy" 2>&1 || true)
    case "$code" in '200 video/mp4'*) ;; *) echo "FAIL $i $media_id preview: $code"; return ;; esac
    code=$(curl --cacert "$CA" -sS -o /dev/null -w '%{http_code} %{content_type}' "$thumb" 2>&1 || true)
    case "$code" in '200 image/jpeg'*) ;; *) echo "FAIL $i $media_id thumbnail: $code"; return ;; esac

    got=$(curl --cacert "$CA" -sS "$original" 2> /dev/null | openssl dgst -sha256 -r | cut -d' ' -f1)
    [ "$got" = "$sha" ] || { echo "FAIL $i $media_id footage: what came back does not hash as what was sent"; return; }
    echo "ok $i $media_id"
}
export -f watch_one
export QA_TOKEN

say "Watching them back"
START=$SECONDS
WATCHERS=$((PARALLEL * 2))
rm -f "$WORK/watched"
xargs -P "$WATCHERS" -I{} bash -c 'watch_one "$1"' _ {} < "$PLAN" > "$WORK/watched" || true
WATCHED=$(grep -c '^ok' "$WORK/watched" || true)
note "$WATCHED of $COUNT watched back in $((SECONDS - START)) seconds."
grep '^FAIL' "$WORK/watched" | head -20 | sed 's/^/    /' || true

# ---------------------------------------------------------------------------
# The records must name the person who asked, not the proxy that passed them on:
# the server believes the proxy about who asked, and nobody else.
PROXY_ADDRESS=$(compose exec -T caddy hostname -i 2> /dev/null | tr ' ' '\n' | head -1)
RECORDED=$(compose exec -T postgres psql -U "$PG_USER" -d "$PG_DB" -tAc \
    "select ip_address from audit_logs where action = 'media.original_url_issued' order by id desc limit 1" | tr -d '[:space:]')
if [ -n "$PROXY_ADDRESS" ] && [ "$RECORDED" = "$PROXY_ADDRESS" ]; then
    NAMED=0
    warn "The records name the proxy ($PROXY_ADDRESS) as the one who asked."
else
    NAMED=1
    note "The records name who asked ($RECORDED), not the proxy ($PROXY_ADDRESS)."
fi

# ---------------------------------------------------------------------------
say "The rehearsal is over"
note "Event $EVENT, editor $EDITOR_EMAIL: the clips stay, named, until the meeting's own work removes them."
if [ "$BROUGHT" = "$COUNT" ] && [ "$READY" = "$COUNT" ] && [ "$WATCHED" = "$COUNT" ] && [ "$NAMED" = 1 ]; then
    note "All $COUNT clips came in, were made into previews, and were watched back."
else
    warn "Not every clip made it: $BROUGHT stored, $READY previews ready, $WATCHED watched back."
    exit 1
fi
