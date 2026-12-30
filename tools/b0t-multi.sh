#!/bin/sh
set -eu

usage() { echo "Usage: sh tools/b0t-multi.sh [number-of-walls] [og|nextgen] [--check] (default 3 og)"; }
if [ "$#" -eq 1 ] && [ "$1" = "--help" ]; then usage; exit 0; fi
B0T_WALL_COUNT=${1-3}
B0T_GAME=${2-og}
case "$B0T_WALL_COUNT" in ''|0*|*[!0-9]*) usage >&2; exit 2 ;; esac
if ! [ "$B0T_WALL_COUNT" -le 9007199254740991 ] 2>/dev/null; then usage >&2; exit 2; fi
case "$B0T_GAME" in
    og) if [ "$#" -gt 2 ]; then usage >&2; exit 2; fi ;;
    nextgen)
        if [ "$B0T_WALL_COUNT" != 1 ]; then echo 'NextGen supports one WALL.' >&2; exit 2; fi
        if [ "$#" -gt 3 ] || { [ "$#" = 3 ] && [ "$3" != --check ]; }; then usage >&2; exit 2; fi
        ;;
    *) usage >&2; exit 2 ;;
esac
if [ "${B0T_VIEWER:-electron}" != electron ] || [ "${B0T_NO_OPEN:-0}" = 1 ]; then
    echo 'The multi-wall launcher requires the Electron viewer.' >&2
    exit 2
fi
export B0T_WALL_COUNT B0T_GAME
cd "$(dirname "$0")/.."
if [ "$#" -eq 3 ]; then exec sh tools/b0t.sh --check; fi
exec sh tools/b0t.sh
