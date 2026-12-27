#!/usr/bin/env bash
# Makes the bundle of the agent's installers from a folder that holds the installers of one
# version, as CI keeps them (the artefacts "agent-installers-*" of a run), on a machine with
# the repository and Node.js:
#
#   deploy/nas/bundle-installers.sh <folder with the installers> [output folder] [--version <version>] [--built-at <time>]
#
#   gate1-agent-installers-<version>.tar.gz
#     publish-installers.sh  README.md  SOURCE.txt (where the folder has one: where the installers came from)
#     SHA256SUMS
#     installers/manifest.json  Gate 1 Agent-Setup-<version>-x64.exe  Gate 1 Agent-<version>-<arch>.dmg  ...
#
# --version refuses installers of another version than the one named (the version of the commit
# they were built from); --built-at is written in the list as the time of the build.
#
# On the server, in the folder where it was unpacked: sudo ./publish-installers.sh <that folder>
# (.github/workflows/agent-release.yml makes the bundle from a run of CI;
# docs/upgrade/04-editor-agent.md, section 13)

set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
LIST="$HERE/../../desktop-agent/scripts/release-manifest.mjs"

. "$HERE/lib.sh"

FOLDER=
OUT=.
OPTIONS=
while [ $# -gt 0 ]; do
    case "$1" in
        --version|--built-at)
            [ $# -ge 2 ] || die "$1 is followed by a value."
            OPTIONS="$OPTIONS $1 $2"
            shift 2
            ;;
        *)
            if [ -z "$FOLDER" ]; then FOLDER=$1; else OUT=$1; fi
            shift
            ;;
    esac
done
[ -n "$FOLDER" ] && [ -d "$FOLDER" ] || die "Usage: bundle-installers.sh <folder with the installers> [output folder] [--version <version>] [--built-at <time>]"
[ -f "$LIST" ] || die "The script that writes the list of the installers is not where this one expects it ($LIST)."
command -v node > /dev/null || die "Node.js is not installed: it writes the list the welcome page reads."
FOLDER=$(cd "$FOLDER" && pwd)

hash_of() {
    if command -v sha256sum > /dev/null; then
        sha256sum "$1" | cut -d' ' -f1
    else
        shasum -a 256 "$1" | cut -d' ' -f1
    fi
}

STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT

# ---------------------------------------------------------------------------
echo "Writing the list of the installers"
# From the files themselves: all three systems, one version (the values of the options have no spaces in them)
# shellcheck disable=SC2086
node "$LIST" "$FOLDER" --require-all $OPTIONS
VERSION=$(node "$LIST" "$FOLDER" --print version)

# ---------------------------------------------------------------------------
echo "Gathering the bundle"
mkdir "$STAGE/installers"
cp "$FOLDER/manifest.json" "$STAGE/installers/"
while IFS= read -r name; do
    cp "$FOLDER/$name" "$STAGE/installers/"
done < <(node "$LIST" "$FOLDER" --print files)
cp -p "$HERE/publish-installers.sh" "$HERE/README.md" "$STAGE/"
[ ! -f "$FOLDER/SOURCE.txt" ] || cp "$FOLDER/SOURCE.txt" "$STAGE/"
# The copies are the files the list names
node "$LIST" "$STAGE/installers" --check --require-all > /dev/null

# ---------------------------------------------------------------------------
echo "Writing the list of hashes"
: > "$STAGE/SHA256SUMS"
while IFS= read -r file; do
    printf '%s  %s\n' "$(hash_of "$STAGE/$file")" "$file" >> "$STAGE/SHA256SUMS"
done < <(cd "$STAGE" && find . -type f ! -name SHA256SUMS | sed 's#^\./##' | LC_ALL=C sort)
if command -v sha256sum > /dev/null; then
    (cd "$STAGE" && sha256sum -c SHA256SUMS) > /dev/null
else
    (cd "$STAGE" && shasum -a 256 -c SHA256SUMS) > /dev/null
fi

mkdir -p "$OUT"
BUNDLE="$OUT/gate1-agent-installers-$VERSION.tar.gz"
tar czf "$BUNDLE" -C "$STAGE" .

echo "Made $BUNDLE ($(du -h "$BUNDLE" | cut -f1))"
echo "The installers in it:"
sed -n 's#^.\{64\}  installers/##p' "$STAGE/SHA256SUMS" | sed 's/^/    /'
echo "Carry it to the server and unpack it there; in the folder where it was unpacked: sudo ./publish-installers.sh <that folder>"
