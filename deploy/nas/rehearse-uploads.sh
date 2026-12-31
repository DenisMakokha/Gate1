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
# Needs curl, jq, openssl, ffmpeg and Docker; where the host has no jq or ffmpeg
# that can do the work (DSM's ffmpeg on a Synology encodes no x264), the server's
# own image lends them. What the rehearsal leaves
# behind has a name of its own, and nothing else is touched: an event
# REHEARSAL-<time>, completed when the rehearsal is over (one left active by a
# rehearsal that failed is completed by the next); a group REH-<number> of it;
# accounts rehearsal-<time>,
# rehearsal-qa-<time>, rehearsal-leader-<time>, rehearsal-teamlead-<time>,
# rehearsal-qalead-<time>, rehearsal-backuplead-<time> and
# rehearsal-backup-<time> at gate1.local; a card REH-<number>; their clips and
# the files of those clips. One account more is made for the rehearsal alone,
# rehearsal-admin-<time>, and loses its role the moment the rehearsal ends,
# however it ends. A meeting that is not a rehearsal's, active, stops the
# rehearsal before anything is made.
#
# The accounts and the event are made here, for the rehearsal has no
# administrator of its own. Everything after that is the agent's own sequence
# of calls over HTTPS (docs/upgrade/03-api.md, sections 3 to 7): the card is
# seen and named, its copy is begun with the files on it and the server makes
# a record for each, every file is reported copied with its hash and then
# named, it goes up in pieces, and the copy is said to be over. Until 31
# December 2026 the clips were written into the database from here instead.
# Then every role's journey is walked through the calls the dashboard's pages
# make (web-dashboard/src): the coordinator's oversight and the closing of the
# meeting, a leader's nudge and sign-off, QA's report and the QA lead's
# correction, the backup team's settings and disk, the editor's own day, and
# the administrator's finish.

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
for tool in curl openssl; do
    command -v "$tool" > /dev/null || die "$tool is not installed."
done
IMAGE="gate1-app:$(env_get GATE1_VERSION)"
# The host's jq and ffmpeg, or the image's. A tool is taken from the host only when it is there and it
# can do what is asked of it here: DSM's ffmpeg (a Synology) is there and decodes, but has no x264 and
# no aac encoder, so it cannot make the clips (the real NAS showed it on 31 December 2026). Each call
# through the image is a container of a moment, slower than the host's own tool and the same tool.
# The folders of the work are given to the container where the host sees them.
LENT=
for tool in jq ffmpeg; do
    case "$tool" in
        jq)     command -v jq > /dev/null && printf '{}' | jq -e 'type' > /dev/null 2>&1 && continue ;;
        ffmpeg) command -v ffmpeg > /dev/null && ffmpeg -hide_banner -encoders 2> /dev/null | grep -q ' libx264 ' \
                    && ffmpeg -hide_banner -encoders 2> /dev/null | grep -q ' aac ' && continue ;;
    esac
    docker image inspect "$IMAGE" > /dev/null 2>&1 || die "The host has no $tool that can do this, nor is the image $IMAGE here."
    case "$tool" in
        jq)
            jq() { docker run --rm -i --entrypoint jq "$IMAGE" "$@"; }
            ;;
        ffmpeg)
            ffmpeg() {
                local args=() a
                for a in "$@"; do
                    case "$a" in "$WORK"/*) a="/work${a#"$WORK"}" ;; esac
                    args+=("$a")
                done
                docker run --rm --entrypoint ffmpeg -v "$WORK:/work" -w /work "$IMAGE" "${args[@]}"
            }
            ;;
    esac
    LENT="$LENT $tool"
done
[ -z "$LENT" ] || note "${LENT# } come from the image: the host has none, or none that can do this."

CA=$(env_get GATE1_TLS_PATH)/ca.crt
[ -s "$CA" ] || die "Gate 1's authority is not at $CA: is Gate 1 installed here?"
# Before a clip is made: the server must answer from here, by its name or, where its own shell cannot
# say its name (a Synology), by its address
BASE=$(base_for_rehearsal)

# The clips are made on the volume where the footage goes, not in the system's temporary folder:
# a hundred of them are more than a NAS keeps there. Gone when the rehearsal ends, however it ends.
WORK=$(mktemp -d "$(dirname "$(env_get GATE1_LANDING_PATH)")/rehearsal.XXXXXX")
trap 'rm -rf "$WORK"; unmake_admin' EXIT

# The rehearsal's administrator loses its role when the rehearsal ends, however it ends
ADMIN_UNMADE=0
unmake_admin() {
    [ "$ADMIN_UNMADE" = 1 ] || return 0
    ADMIN_UNMADE=0
    compose exec -T -e REHEARSAL_ADMIN_EMAIL="$ADMIN_EMAIL" \
        app php artisan tinker --execute='
            $user = \App\Models\User::where("email", getenv("REHEARSAL_ADMIN_EMAIL"))->first();
            if ($user) { $user->roles()->detach(); $user->update(["is_active" => false, "approval_status" => "rejected"]); }
        ' > /dev/null 2>&1 || warn "The rehearsal's administrator $ADMIN_EMAIL could not be unmade: take its role away on Users."
}

# ---------------------------------------------------------------------------
# Calls

# One call: the answer's body, then its status on a line of its own.
call() { # method path [curl's arguments]
    local method=$1 path=$2 out
    shift 2
    # Every answer in JSON, as the agent asks: a refusal then says what is wrong with the ask, where a
    # client that does not say so is answered with a redirect to the page (Laravel's way with a form
    # that failed its checks), which says nothing
    out=$(curl --cacert "$CA" -sS -X "$method" "$BASE$path" -H 'Accept: application/json' -w '\n%{http_code}' "$@" 2>&1) || out="$out"$'\n''000'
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
# The other roles, whose journeys are walked once the clips are in
for WHO in leader teamlead qalead backuplead backup; do
    eval "${WHO}_EMAIL=\$(printf 'rehearsal-%s-%s@gate1.local' "$WHO" "$STAMP"); ${WHO}_PASSWORD=\$(openssl rand -hex 16)"
done
ADMIN_EMAIL="rehearsal-admin-$STAMP@gate1.local"
ADMIN_PASSWORD=$(openssl rand -hex 16)

# ---------------------------------------------------------------------------
say "Making $COUNT clips (thirteen seconds each: a piece and a little more)"
START=$SECONDS

make_clip() {
    ffmpeg -loglevel error -y -f lavfi -i "testsrc2=duration=13:size=1280x720:rate=30" -f lavfi -i "sine=frequency=440:duration=13" \
        -c:v libx264 -preset veryfast -b:v 14M -minrate 12M -maxrate 16M -bufsize 28M -pix_fmt yuv420p -c:a aac \
        -metadata title="Rehearsal clip $1" "$WORK/clip-$1.mp4"
}

JOBS=$(( $(nproc 2> /dev/null || echo 2) / 2 ))
[ "$JOBS" -ge 1 ] || JOBS=1
# A few at a time, in this shell: every clip is checked for afterwards, whoever made it
i=1
while [ "$i" -le "$COUNT" ]; do
    while [ "$(jobs -rp | wc -l)" -ge "$JOBS" ]; do sleep 1; done
    make_clip "$i" &
    i=$((i + 1))
done
wait
for i in $(seq 1 "$COUNT"); do
    [ -s "$WORK/clip-$i.mp4" ] || die "Clip $i was not made."
done

MANIFEST=$(
    for i in $(seq 1 "$COUNT"); do
        printf '%s|%s|%s\n' "$i" "$(openssl dgst -sha256 -r "$WORK/clip-$i.mp4" | cut -d' ' -f1)" "$(wc -c < "$WORK/clip-$i.mp4" | tr -d ' ')"
    done
)
TOTAL_BYTES=$(printf '%s\n' "$MANIFEST" | awk -F'|' '{ sum += $3 } END { print sum + 0 }')
note "$(awk -v b="$TOTAL_BYTES" 'BEGIN { printf "%.1f", b / 1048576 }') MB in $((SECONDS - START)) seconds."

# ---------------------------------------------------------------------------
# The rehearsal's accounts, its group and its meeting, through tinker in the app container.
say "Making the rehearsal's accounts, group and meeting"
# The server has one active meeting, and finds it by its date. A rehearsal that failed may have left
# its own active: it is completed here, as a coordinator completes a meeting, and what it made stays
# under its name. A meeting that is not a rehearsal's, active, stops this one, for the rehearsal
# makes its own meeting active and the server would take its clips for that one (the real NAS showed
# it on 31 December 2026: twenty clips went to the rehearsal before, and nothing was counted).
OTHER=$(compose exec -T app php artisan tinker --execute='
    \App\Models\Event::where("status", "active")->where("code", "like", "REHEARSAL-%")->update(["status" => "completed"]);
    echo "OTHER:" . (\App\Models\Event::where("status", "active")->where("code", "not like", "REHEARSAL-%")->value("code") ?? "");
' 2> /dev/null | tail -1 | tr -d '[:space:]')
case "$OTHER" in
    OTHER:) ;;
    OTHER:*) die "The meeting ${OTHER#OTHER:} is active. The server has one active meeting and the rehearsal makes its own: complete it first (Meetings on the dashboard, as an administrator), then run this again." ;;
    *) die "The server's active meeting could not be read. Is the stack running? docker compose ps" ;;
esac
REGISTER='
$people = [];
foreach (["editor", "qa", "leader", "teamlead", "qalead", "backuplead", "backup", "admin"] as $who) {
    $slug = ["leader" => "group-leader", "teamlead" => "team-lead", "qalead" => "qa-lead", "backuplead" => "backup-lead"][$who] ?? $who;
    if (\App\Models\Role::where("slug", $slug)->doesntExist()) { throw new \RuntimeException("No role is called {$slug}."); }
    $key = "REHEARSAL_" . strtoupper($who);
    $user = \App\Models\User::create([
        "name" => "Rehearsal " . $who,
        "email" => getenv($key . "_EMAIL"),
        "password" => \Illuminate\Support\Facades\Hash::make(getenv($key . "_PASSWORD")),
        "email_verified_at" => now(),
        "is_active" => true,
        "approval_status" => "approved",
        "approved_at" => now(),
    ]);
    $user->roles()->attach(\App\Models\Role::where("slug", $slug)->value("id"));
    $people[$who] = $user;
}
$event = \App\Models\Event::create([
    "name" => "Rehearsal of " . now()->toDateTimeString(),
    "code" => getenv("REHEARSAL_EVENT"),
    "start_date" => today(),
    "created_by" => $people["editor"]->id,
    "status" => "active",
]);
$group = \App\Models\Group::create([
    "group_code" => "REH-" . substr(getenv("REHEARSAL_EVENT"), -6),
    "name" => "Rehearsal " . now()->toDateTimeString(),
    "event_id" => $event->id,
    "leader_id" => $people["leader"]->id,
]);
\Illuminate\Support\Facades\DB::table("group_members")->insert([
    "group_id" => $group->id, "user_id" => $people["editor"]->id, "created_at" => now(), "updated_at" => now(),
]);
'
ENV_ARGS=()
for WHO in editor qa leader teamlead qalead backuplead backup admin; do
    KEY=$(printf '%s' "$WHO" | tr '[:lower:]' '[:upper:]')
    # The editor's and QA's variables were named first, in upper case
    case "$WHO" in editor) V=EDITOR ;; qa) V=QA ;; admin) V=ADMIN ;; *) V=$WHO ;; esac
    eval "EMAIL=\${${V}_EMAIL}; PASSWORD=\${${V}_PASSWORD}"
    ENV_ARGS+=(-e "REHEARSAL_${KEY}_EMAIL=$EMAIL" -e "REHEARSAL_${KEY}_PASSWORD=$PASSWORD")
done
compose exec -T "${ENV_ARGS[@]}" -e REHEARSAL_EVENT="$EVENT" app php artisan tinker --execute="$REGISTER" > /dev/null 2>&1 || die "The rehearsal's accounts could not be made."
ADMIN_UNMADE=1
# The meeting must carry the rehearsal's code, for everything later finds it by that
MADE=$(compose exec -T -e REHEARSAL_EVENT="$EVENT" app php artisan tinker --execute='echo \App\Models\Event::where("code", getenv("REHEARSAL_EVENT"))->count();' 2> /dev/null | tr -d '[:space:]')
[ "$MADE" = 1 ] || die "The rehearsal's meeting $EVENT was not made with its code ($MADE found)."

# ---------------------------------------------------------------------------
REPLY=$(call POST /api/auth/login -H 'Content-Type: application/json' -d "{\"email\":\"$EDITOR_EMAIL\",\"password\":\"$EDITOR_PASSWORD\"}")
TOKEN=$(printf '%s' "$REPLY" | body | jq -r '.authorization.token // empty' 2> /dev/null || true)
[ -n "$TOKEN" ] || die "The rehearsal's editor could not sign in: $(printf '%s' "$REPLY" | head -c 300)"

REPLY=$(ask POST /api/agent/enrol "$TOKEN" -H 'Content-Type: application/json' \
    -d "{\"device_id\":\"rehearsal-$STAMP\",\"device_name\":\"REHEARSAL\",\"os\":\"linux\",\"os_version\":\"rehearsal\",\"app_version\":\"rehearsal\",\"working_root\":\"/tmp/gate1-rehearsal\",\"disk_type\":\"ssd\",\"encryption_enabled\":false}")
AGENT=$(printf '%s' "$REPLY" | body | jq -r '.agent_id // empty')
[ -n "$AGENT" ] || die "The rehearsal's device could not join: $(printf '%s' "$REPLY" | head -c 300)"
note "Editor $EDITOR_EMAIL, device $AGENT."

# ---------------------------------------------------------------------------
# The card is seen and named, and its copy is begun with the files on it: the
# server makes a record for every file, as it does for the app.
CARD_LABEL="REH-$((STAMP % 100000))"
VOLUME="rehearsal-$STAMP"
REPLY=$(ask POST /api/agent/cards/seen "$TOKEN" -H "X-Agent-Id: $AGENT" -H 'Content-Type: application/json' \
    -d "{\"volume_id\":\"$VOLUME\",\"label\":\"$CARD_LABEL\",\"capacity_bytes\":$TOTAL_BYTES,\"free_bytes\":0,\"mount\":\"/Volumes/REHEARSAL\",\"filesystem\":\"exfat\"}")
CARD=$(printf '%s' "$REPLY" | body | jq -r '.card.id // empty' 2> /dev/null || true)
if [ -z "$CARD" ]; then
    REPLY=$(ask POST /api/agent/cards "$TOKEN" -H "X-Agent-Id: $AGENT" -H 'Content-Type: application/json' \
        -d "{\"label\":\"$CARD_LABEL\",\"camera_number\":null,\"volume_id\":\"$VOLUME\",\"capacity_bytes\":$TOTAL_BYTES}")
    CARD=$(printf '%s' "$REPLY" | body | jq -r '.card.id // empty' 2> /dev/null || true)
fi
[ -n "$CARD" ] || die "The rehearsal's card could not be named: $(printf '%s' "$REPLY" | head -c 300)"

# Every file by the path it has on the card, as the app lists the card
FILES=$(printf '%s\n' "$MANIFEST" | jq -Rn \
    '[inputs | split("|") | {path: ("/Volumes/REHEARSAL/PRIVATE/AVCHD/BMDV/clip-" + .[0] + ".mp4"), name: ("clip-" + .[0] + ".mp4"), size: (.[2] | tonumber), mtime: (now | floor)}]')
REPLY=$(ask POST /api/agent/ingest-sessions "$TOKEN" -H "X-Agent-Id: $AGENT" -H 'Content-Type: application/json' \
    -d "{\"sd_card_id\":$CARD,\"files\":$FILES}")
SESSION=$(printf '%s' "$REPLY" | body | jq -r '.session.id // empty' 2> /dev/null || true)
[ -n "$SESSION" ] || die "The copy of the card could not be begun: $(printf '%s' "$REPLY" | head -c 300)"
# The meeting the server copied into, for the journeys at the end
EID=$(printf '%s' "$REPLY" | body | jq -r --arg c "$EVENT" '.event | select(.code == $c) | .id // empty')

# The plan of the rehearsal: number, hash, size, clip, file. The clip is the one the server
# made for the file, found by its path on the card.
PLAN="$WORK/plan"
: > "$PLAN"
while IFS='|' read -r i sha size; do
    media_id=$(printf '%s' "$REPLY" | body | jq -r --arg p "/Volumes/REHEARSAL/PRIVATE/AVCHD/BMDV/clip-$i.mp4" '[.clips[] | select(.source_path == $p)][0].media_id // empty')
    [ -n "$media_id" ] || die "The server made no clip for clip-$i.mp4: $(printf '%s' "$REPLY" | body | head -c 300)"
    printf '%s|%s|%s|%s|%s\n' "$i" "$sha" "$size" "$media_id" "$WORK/clip-$i.mp4" >> "$PLAN"
done < <(printf '%s\n' "$MANIFEST")

# What the person at the desk names each clip with: the form's own first choices, as the
# server tells it to the app, and what the form asks for
REPLY=$(ask GET /api/agent/tag-form "$TOKEN" -H "X-Agent-Id: $AGENT")
# The answer must be the form itself, with what is asked for and the lists to choose from: an answer
# of another kind (a refusal, a page) would still give the name below, and every clip would then be
# named without the rest and refused, one by one (CI, run 52971709170: twenty redirects)
[ "$(printf '%s' "$REPLY" | status)" = 200 ] && printf '%s' "$REPLY" | body | jq -e '.tag_form | (.required | type == "object") and (.conditions | type == "array") and (.regions | type == "array")' > /dev/null 2>&1 \
    || die "The tag form could not be read: $(printf '%s' "$REPLY" | head -c 300)"
VALUES=$(printf '%s' "$REPLY" | body | jq -c '.tag_form
    | {full_name: "Rehearsal Patient"}
      + (if .required.age then {age: 30} else {} end)
      + (if .required.condition then {condition: .conditions[0].value} else {} end)
      + (if .required.region then {region: .regions[0].value} else {} end)
      + (if .required.consent then {consent_status: "yes"} else {} end)' 2> /dev/null || true)
[ -n "$VALUES" ] && [ "$VALUES" != "null" ] || die "The tag form could not be read: $(printf '%s' "$REPLY" | head -c 300)"
note "Card $CARD_LABEL, its copy session $SESSION, $COUNT clips to bring in."

REPLY=$(call POST /api/auth/login -H 'Content-Type: application/json' -d "{\"email\":\"$QA_EMAIL\",\"password\":\"$QA_PASSWORD\"}")
QA_TOKEN=$(printf '%s' "$REPLY" | body | jq -r '.authorization.token // empty' 2> /dev/null || true)
[ -n "$QA_TOKEN" ] || die "The rehearsal's QA could not sign in: $(printf '%s' "$REPLY" | head -c 300)"

# ---------------------------------------------------------------------------
# Bringing the clips in, as the agent does: begin, send in pieces, finish.

upload_one() { # number|hash|size|clip|file
    local i sha size media_id path reply code token chunk offset length wait waits=0
    IFS='|' read -r i sha size media_id path <<<"$1"
    local began=$SECONDS

    # The file is copied to this computer and read back, and the server is told with its hash
    reply=$(ask POST "/api/agent/clips/$media_id/copied" "$TOKEN" -H "X-Agent-Id: $AGENT" \
        -H 'Content-Type: application/json' -d "{\"sha256\":\"$sha\",\"size_bytes\":$size,\"local_path\":\"D:/Gate1/working/$media_id.mp4\"}")
    code=$(printf '%s' "$reply" | status)
    [ "$code" = 200 ] || { echo "FAIL $i $media_id copied: $code $(printf '%s' "$reply" | body | head -c 200 | tr '\n' ' ')"; return; }

    # And the person at the desk names it
    reply=$(ask POST "/api/agent/clips/$media_id/tag" "$TOKEN" -H "X-Agent-Id: $AGENT" \
        -H 'Content-Type: application/json' -d "{\"revision\":1,\"values\":$VALUES}")
    code=$(printf '%s' "$reply" | status)
    [ "$code" = 200 ] || { echo "FAIL $i $media_id named: $code $(printf '%s' "$reply" | body | head -c 200 | tr '\n' ' ')"; return; }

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

# Runs a function on every line of a file, a few at a time, as jobs of this shell: the functions, the
# accounts' tokens and the tools the image lends are all here, and a child started another way would
# have to be given each of them. What a job prints goes on as it is. As a child shell ran it before
# (31 December 2026): not stopped by a failing command or by a closed pipe, for the function says
# itself what became of its clip, and a piece cut short by head is a pipe closed on purpose.
few_at_a_time() { # at once function file
    local at=$1 fn=$2 file=$3 line
    while IFS= read -r line; do
        while [ "$(jobs -rp | wc -l)" -ge "$at" ]; do sleep 1; done
        { set +e +o pipefail; "$fn" "$line"; } &
    done < "$file"
    wait
}

say "Bringing in $COUNT clips, $PARALLEL at a time"
START=$SECONDS
rm -f "$WORK/brought-in"
few_at_a_time "$PARALLEL" upload_one "$PLAN" > "$WORK/brought-in"
BROUGHT=$(grep -c '^ok' "$WORK/brought-in" || true)
UPLOAD_SECONDS=$((SECONDS - START))
note "$BROUGHT of $COUNT stored in $UPLOAD_SECONDS seconds ($(awk -v b="$TOTAL_BYTES" -v s="$UPLOAD_SECONDS" 'BEGIN { printf "%.1f", (s > 0 ? b / 1048576 / s : 0) }') MB per second)."
grep '^FAIL' "$WORK/brought-in" | head -20 | sed 's/^/    /' || true

# ---------------------------------------------------------------------------
# The copy of the card is said to be over, with what became of every file,
# as the app says it when the last file is read back.
REPLY=$(ask POST "/api/agent/ingest-sessions/$SESSION/finish" "$TOKEN" -H "X-Agent-Id: $AGENT" \
    -H 'Content-Type: application/json' -d "{\"state\":\"$([ "$BROUGHT" = "$COUNT" ] && echo completed || echo partial)\",\"failed\":[]}")
[ "$(printf '%s' "$REPLY" | status)" = 200 ] || die "The copy of the card could not be said to be over: $(printf '%s' "$REPLY" | head -c 300)"
note "The copy of $CARD_LABEL is $(printf '%s' "$REPLY" | body | jq -r '.session.state // "?"'): $(printf '%s' "$REPLY" | body | jq -r '"\(.session.files_verified) verified, \(.session.files_failed) failed of \(.session.files_detected)"')."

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

say "Watching them back"
START=$SECONDS
WATCHERS=$((PARALLEL * 2))
rm -f "$WORK/watched"
few_at_a_time "$WATCHERS" watch_one "$PLAN" > "$WORK/watched"
WATCHED=$(grep -c '^ok' "$WORK/watched" || true)
note "$WATCHED of $COUNT watched back in $((SECONDS - START)) seconds."
grep '^FAIL' "$WORK/watched" | head -20 | sed 's/^/    /' || true

# ---------------------------------------------------------------------------
# ---------------------------------------------------------------------------
# Every role's journey through what the rehearsal made, by the calls the
# dashboard's pages make: what fails is said here, and the rehearsal fails with it.
say "Every role's journey"
JOURNEY_PASSED=0; JOURNEY_FAILED=0
journey() { # who method path wanted [curl's arguments]
    local who=$1 method=$2 path=$3 want=$4 reply code token said
    shift 4
    token=$(eval "printf '%s' \"\${T_$who}\"")
    reply=$(ask "$method" "$path" "$token" -H 'Accept: application/json' "$@")
    code=$(printf '%s' "$reply" | status)
    said=$(printf '%s' "$reply" | body | jq -r '.error // .message // empty' 2> /dev/null | head -c 120 | tr '\n' ' ' || true)
    if [ "$code" = "$want" ]; then
        JOURNEY_PASSED=$((JOURNEY_PASSED + 1))
        note "$who: $method $path, $code"
    else
        JOURNEY_FAILED=$((JOURNEY_FAILED + 1))
        warn "$who: $method $path gave $code, wanted $want: ${said:-$(printf '%s' "$reply" | body | head -c 160 | tr '\n' ' ' || true)}"
    fi
    REPLY=$reply
}
T_editor=$TOKEN; T_qa=$QA_TOKEN
for WHO in leader teamlead qalead backuplead backup ADMIN; do
    REPLY=$(call POST /api/auth/login -H 'Content-Type: application/json' \
        -d "{\"email\":\"$(eval "printf '%s' \"\${${WHO}_EMAIL}\"")\",\"password\":\"$(eval "printf '%s' \"\${${WHO}_PASSWORD}\"")\"}")
    eval "T_$(printf '%s' "$WHO" | tr '[:upper:]' '[:lower:]')=\$(printf '%s' \"\$REPLY\" | body | jq -r '.authorization.token // empty')"
done

# The rehearsal's meeting: the one the server copied into, found again by its code where that was not
# read, so that another meeting's is never touched
if [ -z "$EID" ]; then
    REPLY=$(ask GET /api/events/active "$TOKEN")
    EID=$(printf '%s' "$REPLY" | body | jq -r --arg c "$EVENT" '.event | select(.code == $c) | .id // empty' 2> /dev/null)
fi
if [ -z "$EID" ]; then
    FIRST=$REPLY
    REPLY=$(ask GET /api/events "$T_teamlead")
    EID=$(printf '%s' "$REPLY" | body | jq -r --arg c "$EVENT" '(.events // .data // .)[] | select(.code == $c) | .id' 2>/dev/null)
fi
[ -n "$EID" ] || die "The rehearsal's meeting $EVENT was not found for the journeys. The active meeting answered: $(printf '%s' "${FIRST:-}" | head -c 300 | tr '\n' ' ') The list answered: $(printf '%s' "$REPLY" | head -c 300 | tr '\n' ' ')"
REPLY=$(ask GET /api/auth/me "$TOKEN")
EDITOR_ID=$(printf '%s' "$REPLY" | body | jq -r '.user.id // empty' 2> /dev/null || true)
FIRST_CLIP=$(head -n 1 "$PLAN" | cut -d'|' -f4)

# The coordinator: the meeting as it stands, its exceptions, its editors, and the closing begun
journey teamlead GET "/api/oversight/overview?event_id=$EID" 200
journey teamlead GET "/api/oversight/exceptions?event_id=$EID" 200
journey teamlead GET "/api/oversight/editors?event_id=$EID" 200
journey teamlead GET "/api/closeout?event_id=$EID" 200
journey teamlead POST /api/closeout/start 200 -H 'Content-Type: application/json' -d "{\"event_id\":$EID}"
# The group leader: their editors, a nudge that reaches the editor, and the sign-off
journey leader GET "/api/oversight/editors?event_id=$EID" 200
journey leader POST "/api/oversight/editors/$EDITOR_ID/nudge?event_id=$EID" 201 -H 'Content-Type: application/json' \
    -d '{"message":"Your clips are all in. Thank you."}'
journey editor GET /api/notifications 200
NOTICED=$(printf '%s' "$REPLY" | body | jq -r '(.notifications // .) | length' 2> /dev/null || echo 0)
[ "${NOTICED:-0}" -ge 1 ] && note "The editor was told: $NOTICED notification(s)." || { warn "The nudge did not reach the editor."; JOURNEY_FAILED=$((JOURNEY_FAILED + 1)); }
journey editor GET /api/dashboard/my-day 200
REPLY=$(ask GET "/api/closeout?event_id=$EID" "$T_leader")
SIGNOFF=$(printf '%s' "$REPLY" | body | jq -r --arg e "$EDITOR_ID" '.editors[]? | select(.user_id == ($e | tonumber)) | .signoff.id // empty' 2> /dev/null || true)
if [ -z "$SIGNOFF" ]; then
    warn "The editor has no sign-off on the close-out: $(printf '%s' "$REPLY" | body | jq -r '.message // .error' 2> /dev/null | head -c 120 || true)"
    JOURNEY_FAILED=$((JOURNEY_FAILED + 1))
else
    # Ready when every clip is named, on the server and on a disk; no backup round comes in a rehearsal,
    # so where the leader's sign-off is refused for that, the administrator exempts the editor, as in a
    # meeting where the backup has not reached a desk
    journey leader POST "/api/closeout/signoffs/$SIGNOFF/sign-off" 200
    if [ "$(printf '%s' "$REPLY" | status)" = 409 ]; then
        note "The editor is not ready to be signed: $(printf '%s' "$REPLY" | body | jq -r '.message // .error' 2> /dev/null | head -c 120 || true)"
        journey admin POST "/api/closeout/signoffs/$SIGNOFF/exempt" 200 -H 'Content-Type: application/json' \
            -d '{"reason":"Rehearsal: no backup round has come."}'
    fi
fi
# QA: an issue on a clip, taken in hand and resolved by the QA lead; the day's quality
journey qa POST /api/issues/report 201 -H 'Content-Type: application/json' \
    -d "{\"media_id\":\"$FIRST_CLIP\",\"type\":\"blurry\",\"severity\":\"medium\",\"description\":\"Soft at the edges.\"}"
ISSUE=$(printf '%s' "$REPLY" | body | jq -r '.issue_id // empty' 2> /dev/null || true)
journey qalead POST "/api/issues/${ISSUE:-ISS-none}/acknowledge" 200
journey qalead POST "/api/issues/${ISSUE:-ISS-none}/resolve" 200 -H 'Content-Type: application/json' -d '{"resolution_notes":"Looked at again: as the camera made it."}'
journey qalead GET "/api/quality-control?event_id=$EID" 200
# The backup team: the board, a disk in service, the coverage
journey backuplead GET "/api/backup?event_id=$EID" 200
journey backuplead POST /api/backup/disks 201 -H 'Content-Type: application/json' \
    -d "{\"label\":\"REH-$STAMP\",\"capacity_bytes\":4000000000000,\"location\":\"Rehearsal\"}"
journey backup GET "/api/backup/coverage?event_id=$EID" 200
# The administrator: the meeting closed
journey admin POST /api/closeout/finish 200 -H 'Content-Type: application/json' -d "{\"event_id\":$EID}"
CLOSED=$(printf '%s' "$REPLY" | body | jq -r '.event.closeout_state // empty' 2> /dev/null || true)
note "$CLOSED"
if [ "$JOURNEY_FAILED" = 0 ]; then note "$JOURNEY_PASSED steps of every role's journey passed."; else warn "$JOURNEY_FAILED of $((JOURNEY_PASSED + JOURNEY_FAILED)) steps of the roles' journeys failed."; fi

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
# Its meeting is completed, as a coordinator completes one: the server is left with no active meeting,
# as it was found (a rehearsal that fails before this leaves its own, and the next one completes it)
compose exec -T -e REHEARSAL_EVENT="$EVENT" app php artisan tinker --execute='
    \App\Models\Event::where("code", getenv("REHEARSAL_EVENT"))->where("status", "active")->update(["status" => "completed"]);
' > /dev/null 2>&1 || warn "The rehearsal's meeting $EVENT could not be completed: complete it on Meetings, or the next rehearsal completes it."
note "Event $EVENT, editor $EDITOR_EMAIL: the meeting is completed; the clips stay, named, until the meeting's own work removes them."
if [ "$BROUGHT" = "$COUNT" ] && [ "$READY" = "$COUNT" ] && [ "$WATCHED" = "$COUNT" ] && [ "$NAMED" = 1 ] && [ "$JOURNEY_FAILED" = 0 ]; then
    note "All $COUNT clips came in, were made into previews, and were watched back; every role's journey passed."
else
    warn "Not every clip made it: $BROUGHT stored, $READY previews ready, $WATCHED watched back; $JOURNEY_FAILED steps of the roles' journeys failed."
    exit 1
fi
