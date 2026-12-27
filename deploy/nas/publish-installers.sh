#!/usr/bin/env bash
# Puts the installers of the agent on this server, where the welcome page's installers page
# finds them (www/installers/index.html reads manifest.json beside them).
#
#   sudo ./publish-installers.sh /path/to/extracted/gate1-agent-installers-<version>
#
# The folder is what deploy/nas/bundle-installers.sh made: SHA256SUMS, the list of every file's
# hash; manifest.json; and the installers under installers/. Every file is checked against the
# list before anything is touched, and the copies again once they are made; each then takes the
# place of the file of its name, the list last, which is what the page goes by. The folder itself
# stays (install.sh made it, with the page in it); what is no longer listed goes. A release that
# does not check out leaves what is on the server as it was.
# docs/upgrade/04-editor-agent.md, section 13.

set -euo pipefail

STACK_DIR=$(cd "$(dirname "$0")" && pwd)
ENV_FILE="$STACK_DIR/.env"

. "$STACK_DIR/lib.sh"

need_root

RELEASE=${1:-}
[ -n "$RELEASE" ] && [ -d "$RELEASE" ] || die "Usage: sudo ./publish-installers.sh <folder of the extracted agent release>"
[ -f "$ENV_FILE" ] || die "Gate 1 is not installed in $STACK_DIR: there is no settings file."
[ -f "$RELEASE/SHA256SUMS" ] && [ -f "$RELEASE/installers/manifest.json" ] || die "$RELEASE is not an extracted agent release: SHA256SUMS or installers/manifest.json is missing."

WWW=$(env_get GATE1_WWW_PATH)
[ -n "$WWW" ] && [ -d "$WWW" ] || die "The folder of the welcome page (GATE1_WWW_PATH) is not on this server: ${WWW:-not set}"

# Checks every file of a folder against the list in it: every line of the list must be found
# good, and what is not is said here (a check that could not run to its end counts as not good)
check_sums() {
    local folder=$1 out ok rest
    if command -v sha256sum > /dev/null; then
        out=$(cd "$folder" && sha256sum -c SHA256SUMS 2>&1) || true
    else
        out=$(cd "$folder" && shasum -a 256 -c SHA256SUMS 2>&1) || true
    fi
    ok=$(printf '%s\n' "$out" | grep -c ': OK$' || true)
    [ "$ok" = "$(wc -l < "$folder/SHA256SUMS" | tr -d ' ')" ] && return 0
    rest=$(printf '%s\n' "$out" | grep -v ': OK$' || true)
    die "These files are not as the release's list says they are; the installers on this server were not touched:
${rest:-The check did not run to its end: $out}"
}

# The names in a list of lines "<hash>  <name>", one a line (the names have spaces in them)
listed_names() {
    while IFS= read -r line; do printf '%s\n' "${line#*  }"; done < "$1"
}

version_of() {
    sed -n 's/^  "version": "\([^"]*\)",$/\1/p' "$1" 2>/dev/null || true
}

INCOMING=""
clean_up() {
    # Only what this run made and did not put in place
    [ -z "$INCOMING" ] || rm -rf "$INCOMING"
}
trap clean_up EXIT

# ---------------------------------------------------------------------------
say "Checking the release"
check_sums "$RELEASE"

VERSION=$(version_of "$RELEASE/installers/manifest.json")
[ -n "$VERSION" ] || die "The list of the installers does not say what version they are."
PREVIOUS=$(version_of "$WWW/installers/manifest.json")

# The copies are made in the folder itself, beside what is there, on the same disk; each then
# takes the place of the file of its name by one rename
[ -d "$WWW/installers" ] || mkdir "$WWW/installers"
INCOMING=$(mktemp -d "$WWW/installers/.incoming.XXXXXX")

say "Copying the installers of Gate 1 Agent $VERSION"
[ -z "$PREVIOUS" ] || note "On the server until now: $PREVIOUS"
# What goes to the page is what the release's list names under installers/, and nothing else
grep '  installers/' "$RELEASE/SHA256SUMS" | sed 's#  installers/#  #' > "$INCOMING/SHA256SUMS" || true
[ -s "$INCOMING/SHA256SUMS" ] || die "The release's list names nothing under installers/."
while IFS= read -r name; do
    cp "$RELEASE/installers/$name" "$INCOMING/$name"
done < <(listed_names "$INCOMING/SHA256SUMS")
check_sums "$INCOMING"
chown -R 0:0 "$INCOMING"
find "$INCOMING" -type f -exec chmod 644 {} +

# The page itself comes with the server's files (it changes with the server, not with the agent)
if [ ! -f "$WWW/installers/index.html" ] && [ -f "$STACK_DIR/www/installers/index.html" ]; then
    cp "$STACK_DIR/www/installers/index.html" "$WWW/installers/index.html"
    chown 0:0 "$WWW/installers/index.html"
    chmod 644 "$WWW/installers/index.html"
fi

# ---------------------------------------------------------------------------
say "Putting them in place"
# The installers first, the list last: the page goes by the list
while IFS= read -r name; do
    [ "$name" != "manifest.json" ] || continue
    mv -f "$INCOMING/$name" "$WWW/installers/$name"
done < <(listed_names "$INCOMING/SHA256SUMS")
[ ! -f "$INCOMING/manifest.json" ] || mv -f "$INCOMING/manifest.json" "$WWW/installers/manifest.json"
rm "$INCOMING/SHA256SUMS"
rmdir "$INCOMING"
INCOMING=""

# The installers of the version before, and anything else that is not listed, make room
while IFS= read -r path; do
    name=${path##*/}
    if [ "$name" != "manifest.json" ] && ! grep -qF "  installers/$name" "$RELEASE/SHA256SUMS"; then
        rm -f "$path"
        note "Removed $name, which the list does not name"
    fi
done < <(find "$WWW/installers" -mindepth 1 -maxdepth 1 ! -name '.*' ! -name index.html)
chown 0:0 "$WWW/installers"
chmod 755 "$WWW/installers"

# ---------------------------------------------------------------------------
say "The installers of Gate 1 Agent $VERSION are on the welcome page"
note "$WWW/installers"
while IFS= read -r name; do note "  $name"; done < <(listed_names "$RELEASE/SHA256SUMS" | sed -n 's/^installers\///p')
note "People get them at https://$(env_get GATE1_SITE)/installers/"
