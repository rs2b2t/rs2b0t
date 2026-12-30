#!/bin/sh
# Build the live client with the current login key, start the local proxy, and open the bot wall.
# Use registered rs2b2t accounts; the server does not create accounts on login.
# Viewer env:
#   B0T_VIEWER=electron|chrome|firefox|none (default electron)
#   B0T_NO_OPEN=1                         legacy alias for B0T_VIEWER=none
#   B0T_RESOURCE_PID=<pid>                monitor an already-dedicated external viewer
#   B0T_CDP_PORT=9223                     Chrome DevTools/MCP attachment port
#   B0T_PROFILE_DIR=<path>                managed browser profile override
# General env: PORT (first free from 8081), RS2B2T_WS (wss://w1.rs2b2t.com).
set -e

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
[ "${B0T_NO_OPEN:-0}" = "1" ] && VIEWER=none || VIEWER="${B0T_VIEWER:-electron}"
case "$VIEWER" in
    electron|chrome|firefox|none) ;;
    *) echo "ERROR: unknown B0T_VIEWER '$VIEWER' (use electron, chrome, firefox, or none)." >&2; exit 1 ;;
esac

if [ "${B0T_GAME:-}" = nextgen ]; then
    if command -v lsof >/dev/null && lsof -nP -iTCP:18889 -sTCP:LISTEN >/dev/null; then
        echo "NextGen WALL port 18889 is already in use." >&2
        exit 1
    fi
fi

CHECK_NEXTGEN=0
if [ "${B0T_GAME:-}" = nextgen ] && [ "${1:-}" = --check ]; then
    CHECK_NEXTGEN=1
    export B0T_AUTO_REPAIR=0 B0T_NEXTGEN_ACCOUNT=
    VIEWER=none
    shift
fi
[ "$#" -eq 0 ] || { echo 'ERROR: choose a world per profile in the wall; b0t takes no command-line options.' >&2; exit 1; }
AUTO_PORT=1
[ -z "${PORT:-}" ] || AUTO_PORT=0
PORT="${PORT:-8081}"
case "$PORT" in ''|*[!0-9]*) echo 'ERROR: PORT must be an integer from 1 to 65535.' >&2; exit 1 ;; esac
[ "$PORT" -ge 1 ] && [ "$PORT" -le 65535 ] || { echo 'ERROR: PORT must be an integer from 1 to 65535.' >&2; exit 1; }
case "${RS2B2T_WS:-wss://w1.rs2b2t.com}" in
    wss://w1.rs2b2t.com|wss://w1.rs2b2t.com/|wss://w1.rs2b2t.com:443|wss://w1.rs2b2t.com:443/) DEFAULT_WORLD=1 ;;
    wss://w2.rs2b2t.com|wss://w2.rs2b2t.com/|wss://w2.rs2b2t.com:443|wss://w2.rs2b2t.com:443/) DEFAULT_WORLD=2 ;;
    wss://w3.rs2b2t.com|wss://w3.rs2b2t.com/|wss://w3.rs2b2t.com:443|wss://w3.rs2b2t.com:443/) DEFAULT_WORLD=3 ;;
    *) echo 'ERROR: RS2B2T_WS must be the official secure W1, W2 or W3 endpoint. Custom worlds are unsupported by the live wall.' >&2; exit 1 ;;
esac
HOST="w$DEFAULT_WORLD.rs2b2t.com"

RUN_DIR=''
RESOURCE_PID_FILE=''
VIEWER_PID=''
PROXY_PID=''
VIEWER_SCOPE_UNIT=''

# Set CHILD_STATE to running, zombie, gone, or not-owned; check parent PID before signalling.
child_state() {
    CHILD_STATE=gone
    [ -n "$1" ] || return 0
    if CHILD_INFO=$(ps -o ppid= -o stat= -p "$1" 2>/dev/null); then
        set -- $CHILD_INFO
        [ "$#" -ge 2 ] || return 0
        if [ "$1" != "$$" ]; then
            CHILD_STATE=not-owned
            return 0
        fi
        case "$2" in
            Z*) CHILD_STATE=zombie ;;
            *) CHILD_STATE=running ;;
        esac
    fi
}

signal_owned_child() {
    SIGNAL_PID="$1"
    SIGNAL_NAME="$2"
    child_state "$SIGNAL_PID"
    if [ "$CHILD_STATE" = "running" ]; then
        kill -TERM "$SIGNAL_PID" 2>/dev/null || true
    elif [ "$CHILD_STATE" = "not-owned" ]; then
        echo "WARNING: refusing to signal stale $SIGNAL_NAME PID $SIGNAL_PID." >&2
    fi
}

reap_owned_child() {
    REAP_PID="$1"
    REAP_NAME="$2"
    REAP_TRIES=0
    child_state "$REAP_PID"
    while [ "$CHILD_STATE" = "running" ] && [ "$REAP_TRIES" -lt 50 ]; do
        sleep 0.1
        REAP_TRIES=$((REAP_TRIES + 1))
        child_state "$REAP_PID"
    done
    if [ "$CHILD_STATE" = "running" ]; then
        echo "WARNING: $REAP_NAME PID $REAP_PID did not stop; sending KILL." >&2
        # Re-check ownership immediately before escalation.
        child_state "$REAP_PID"
        [ "$CHILD_STATE" != "running" ] || kill -KILL "$REAP_PID" 2>/dev/null || true
    fi
    # Reap this child or read its saved status; wait cannot signal a reused PID.
    wait "$REAP_PID" 2>/dev/null || true
}

cleanup() {
    CLEANUP_STATUS=$?
    # Cleanup must finish even if a second terminal signal arrives.
    trap - 0
    trap '' HUP INT QUIT TERM
    set +e

    CLEANUP_VIEWER_PID="$VIEWER_PID"
    CLEANUP_PROXY_PID="$PROXY_PID"
    VIEWER_PID=''
    PROXY_PID=''

    [ -z "$RESOURCE_PID_FILE" ] || rm -f "$RESOURCE_PID_FILE"

    # Signal both owned children before waiting on either.
    [ -z "$CLEANUP_VIEWER_PID" ] || signal_owned_child "$CLEANUP_VIEWER_PID" viewer
    [ -z "$CLEANUP_PROXY_PID" ] || signal_owned_child "$CLEANUP_PROXY_PID" proxy
    [ -z "$CLEANUP_VIEWER_PID" ] || reap_owned_child "$CLEANUP_VIEWER_PID" viewer
    [ -z "$CLEANUP_PROXY_PID" ] || reap_owned_child "$CLEANUP_PROXY_PID" proxy

    if [ -n "$VIEWER_SCOPE_UNIT" ]; then
        # Browser children can outlive their root; stop the launcher's cgroup too.
        systemctl --user stop "$VIEWER_SCOPE_UNIT" 2>/dev/null || true
        VIEWER_SCOPE_UNIT=''
    fi

    [ -z "$RUN_DIR" ] || rm -rf -- "$RUN_DIR"
    exit "$CLEANUP_STATUS"
}

prepare_viewer_scope() {
    [ "$(uname -s)" = "Linux" ] || return 0
    [ -r /sys/fs/cgroup/cgroup.controllers ] || {
        echo "ERROR: exact Linux browser telemetry requires cgroup v2." >&2
        return 1
    }
    command -v systemd-run >/dev/null 2>&1 && command -v systemctl >/dev/null 2>&1 || {
        echo "ERROR: exact Linux browser telemetry requires systemd-run and systemctl." >&2
        return 1
    }
    systemctl --user show-environment >/dev/null 2>&1 || {
        echo "ERROR: exact Linux browser telemetry requires a running user systemd manager." >&2
        return 1
    }
    VIEWER_SCOPE_UNIT="rs2b0t-viewer-$$.scope"
    if systemctl --user is-active --quiet "$VIEWER_SCOPE_UNIT"; then
        echo "ERROR: dedicated browser scope $VIEWER_SCOPE_UNIT already exists." >&2
        VIEWER_SCOPE_UNIT=''
        return 1
    fi
}

launch_managed_viewer() {
    VIEWER_CWD_ARG="$1"
    shift
    if [ -n "$VIEWER_SCOPE_UNIT" ]; then
        /bin/sh -c '
            viewer_scope=$1
            viewer_cwd=$2
            shift 2
            cd "$viewer_cwd" || exit 126
            exec systemd-run --user --scope --quiet \
                --unit="$viewer_scope" \
                --property=MemoryAccounting=yes \
                -- "$@"
        ' rs2b0t-viewer "$VIEWER_SCOPE_UNIT" "$VIEWER_CWD_ARG" "$@" &
    else
        ( cd "$VIEWER_CWD_ARG" && exec "$@" ) &
    fi
    VIEWER_PID=$!
}

wait_for_viewer_telemetry() {
    [ "$(uname -s)" = "Linux" ] || return 0
    VIEWER_TELEMETRY_TRIES=0
    while [ "$VIEWER_TELEMETRY_TRIES" -lt 50 ]; do
        child_state "$VIEWER_PID"
        [ "$CHILD_STATE" = "running" ] || break
        VIEWER_CGROUP_REL=$(awk -F: '$1 == "0" { print $3; exit }' "/proc/$VIEWER_PID/cgroup" 2>/dev/null || true)
        VIEWER_CGROUP_LEAF=${VIEWER_CGROUP_REL##*/}
        case "$VIEWER_CGROUP_LEAF" in
            rs2b0t-viewer-*.scope)
                VIEWER_CGROUP_DIR="/sys/fs/cgroup$VIEWER_CGROUP_REL"
                if [ -r "$VIEWER_CGROUP_DIR/cpu.stat" ] && [ -r "$VIEWER_CGROUP_DIR/memory.current" ]; then
                    return 0
                fi
                ;;
        esac
        sleep 0.1
        VIEWER_TELEMETRY_TRIES=$((VIEWER_TELEMETRY_TRIES + 1))
    done
    echo "ERROR: managed viewer did not enter a CPU+memory-accounted rs2b0t scope." >&2
    return 1
}

trap cleanup 0
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 131' QUIT
trap 'exit 143' TERM

if [ "$AUTO_PORT" = "0" ] && curl -s --max-time 1 -o /dev/null "http://localhost:$PORT/multibox.html" 2>/dev/null; then
    echo "ERROR: port :$PORT is in use; omit PORT to choose a free port automatically." >&2
    exit 1
fi

[ -d node_modules ] || { echo "→ installing deps…"; bun install; }
if [ "$VIEWER" = "electron" ]; then
    [ -d desktop/node_modules/electron ] && [ -d desktop/node_modules/proper-lockfile ] || { echo "→ installing the Electron wall dependencies…"; ( cd desktop && bun install ); }
fi

echo "→ checking all world login keys + building the local proxy client…"
MOD=''
for WORLD in 1 2 3; do
    HTTP="https://w$WORLD.rs2b2t.com"
    KEY=$(curl -fsS --max-time 15 "$HTTP/client/client.js" | grep -oE '[0-9]+' | awk 'length($0) >= 250 { print; exit }')
    [ -n "$KEY" ] || { echo "ERROR: could not fetch the World $WORLD login modulus from $HTTP/client/client.js" >&2; exit 1; }
    if [ -n "$MOD" ] && [ "$KEY" != "$MOD" ]; then
        echo 'ERROR: World 1, World 2 and World 3 login keys differ; refusing to build a mixed-world wall.' >&2
        exit 1
    fi
    MOD=$KEY
done
RUN_DIR=$(mktemp -d "${TMPDIR:-/tmp}/rs2b0t.XXXXXX")
if [ "$CHECK_NEXTGEN" = 1 ]; then export B0T_PROFILE_DIR="$RUN_DIR/check"; fi
RESOURCE_PID_FILE="$RUN_DIR/viewer.pid"
PORT_FILE="$RUN_DIR/port"
mkdir -p "$RUN_DIR/out" "$RUN_DIR/public-bot"
cp public-bot/bot.html public-bot/multibox.html "$RUN_DIR/public-bot/"
TARGET=proxy LIVE_RSAN="$MOD" B0T_OUT_DIR="$RUN_DIR/out" bun run build:bot >/dev/null
echo '  built one client for World 1, World 2 and World 3.'

for ASSET in out/collision.lcnav.gz out/worldmap*; do
    [ ! -f "$ASSET" ] || cp "$ASSET" "$RUN_DIR/out/"
done
if [ ! -f "$RUN_DIR/out/collision.lcnav.gz" ]; then
    echo "→ collision pack missing — baking it from the engine map cache…"
    bun tools/nav/build-collision.ts --engine "${ENGINE_DIR:-$HOME/code/rs2b2t-engine}" --out "$RUN_DIR/out/collision.lcnav"
fi
if [ ! -f "$RUN_DIR/out/worldmap-basemap.manifest.json" ]; then
    echo "→ worldmap basemap missing — baking from worldmap.jag…"
    bun tools/map/build-basemap.ts --engine "${ENGINE_DIR:-$HOME/code/rs2b2t-engine}" --out "$RUN_DIR/out"
fi
echo "  instance build: $RUN_DIR"

reap_proxy() {
    REAPED_PROXY_PID="$PROXY_PID"
    PROXY_EXIT_STATUS=0
    if wait "$REAPED_PROXY_PID"; then
        PROXY_EXIT_STATUS=0
    else
        PROXY_EXIT_STATUS=$?
    fi
    # Clear only after wait has consumed this exact child's status.
    PROXY_PID=''
}

reap_viewer() {
    REAPED_VIEWER_PID="$VIEWER_PID"
    VIEWER_EXIT_STATUS=0
    if wait "$REAPED_VIEWER_PID"; then
        VIEWER_EXIT_STATUS=0
    else
        VIEWER_EXIT_STATUS=$?
    fi
    # External telemetry PIDs are never stored here, so cleanup can't reach them.
    VIEWER_PID=''
}

supervise_managed_viewer() {
    SUPERVISED_VIEWER_KIND="$1"
    while :; do
        # Report proxy failure first if both children exit between polls.
        child_state "$PROXY_PID"
        SUPERVISED_PROXY_STATE="$CHILD_STATE"
        if [ "$SUPERVISED_PROXY_STATE" != "running" ]; then
            reap_proxy
            echo "ERROR: proxy exited while the $SUPERVISED_VIEWER_KIND viewer was running (status $PROXY_EXIT_STATUS)." >&2
            echo "       The owned viewer will be closed; no external PID will be signalled." >&2
            [ "$PROXY_EXIT_STATUS" -ne 0 ] && return "$PROXY_EXIT_STATUS"
            return 1
        fi

        child_state "$VIEWER_PID"
        SUPERVISED_VIEWER_STATE="$CHILD_STATE"
        if [ "$SUPERVISED_VIEWER_STATE" != "running" ]; then
            reap_viewer
            if [ "$SUPERVISED_VIEWER_KIND" = electron ] && { [ "${B0T_GAME:-}" = nextgen ] || [ -d "$RUN_DIR/nextgen" ]; }; then
                echo "→ NextGen WALL closed (status $VIEWER_EXIT_STATUS). Stopping its proxy."
                return "$VIEWER_EXIT_STATUS"
            fi
            rm -f "$RESOURCE_PID_FILE" || true
            echo "→ $SUPERVISED_VIEWER_KIND viewer exited (status $VIEWER_EXIT_STATUS); CPU/RAM telemetry is unavailable."
            echo "→ proxy remains up at $URL; waiting for Ctrl-C/TERM or proxy exit."

            # Reap the proxy after the viewer exits; report proxy failure before viewer failure.
            reap_proxy
            [ "$PROXY_EXIT_STATUS" -eq 0 ] || return "$PROXY_EXIT_STATUS"
            [ "$VIEWER_EXIT_STATUS" -eq 0 ] || return "$VIEWER_EXIT_STATUS"
            return 0
        fi

        sleep 0.25
    done
}

echo "→ starting a local proxy for World 1 + World 2 + World 3 …"
PROXY_RESOURCE_PID=''
if [ "$VIEWER" = "none" ]; then
    PROXY_RESOURCE_PID="${B0T_RESOURCE_PID:-}"
fi
LIVE_RSAN="$MOD" PORT="$PORT" LIVE_HOST="$HOST" B0T_AUTO_PORT="$AUTO_PORT" B0T_PORT_FILE="$PORT_FILE" B0T_INSTANCE_DIR="$RUN_DIR" B0T_RESOURCE_PID_FILE="$RESOURCE_PID_FILE" B0T_RESOURCE_PID="$PROXY_RESOURCE_PID" bun tools/live-proxy.ts &
PROXY_PID=$!

i=0
PROXY_READY=0
while [ "$i" -lt 40 ]; do
    child_state "$PROXY_PID"
    if [ "$CHILD_STATE" != "running" ]; then
        reap_proxy
        echo "ERROR: owned proxy exited during startup (status $PROXY_EXIT_STATUS)." >&2
        if [ "$PROXY_EXIT_STATUS" -eq 0 ]; then
            exit 1
        fi
        exit "$PROXY_EXIT_STATUS"
    fi
    if [ -s "$PORT_FILE" ]; then
        PORT=$(cat "$PORT_FILE")
        PROXY_READY=1
        break
    fi
    i=$((i + 1))
    sleep 0.3
done
[ "$PROXY_READY" = "1" ] || { echo "ERROR: proxy did not come up on :$PORT" >&2; exit 1; }

URL="http://localhost:$PORT/multibox.html?world=$DEFAULT_WORLD"
if [ "$CHECK_NEXTGEN" = 1 ]; then
    node e2e/nextgen-wall.mjs "$URL"
    exit 0
fi
if [ "${B0T_GAME:-}" = nextgen ]; then URL="$URL#nextgen"; fi
PROFILE_SUFFIX=''
[ "$PORT" = "8081" ] || PROFILE_SUFFIX="-$PORT"
STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/rs2b0t"
echo "  Add bots with REGISTERED rs2b2t accounts; they play on the live server."

case "$VIEWER" in
    none)
        if [ -n "${B0T_RESOURCE_PID:-}" ]; then
            printf '%s\n' "$B0T_RESOURCE_PID" > "$RESOURCE_PID_FILE"
            echo "→ proxy up at $URL  (monitoring dedicated viewer PID $B0T_RESOURCE_PID)"
        else
            echo "→ proxy up at $URL  (viewer not launched; CPU/RAM telemetry unavailable)"
        fi
        reap_proxy
        exit "$PROXY_EXIT_STATUS"
        ;;
    electron)
        B0T_RUNTIME_DIR="$RUN_DIR/electron"
        export B0T_RUNTIME_DIR
        echo "→ opening the Electron wall against LIVE rs2b2t: $URL"
        prepare_viewer_scope
        launch_managed_viewer "$ROOT/desktop" ./node_modules/.bin/electron . --server="$URL"
        wait_for_viewer_telemetry
        printf '%s\n' "$VIEWER_PID" > "$RESOURCE_PID_FILE"
        supervise_managed_viewer electron
        ;;
    chrome)
        CHROME_BIN="${B0T_CHROME_BIN:-}"
        if [ -z "$CHROME_BIN" ]; then
            for candidate in google-chrome-stable google-chrome chromium chromium-browser; do
                if command -v "$candidate" >/dev/null 2>&1; then
                    CHROME_BIN=$(command -v "$candidate")
                    break
                fi
            done
        fi
        [ -n "$CHROME_BIN" ] && [ -x "$CHROME_BIN" ] || { echo "ERROR: Chrome/Chromium not found; set B0T_CHROME_BIN." >&2; exit 1; }
        PROFILE_DIR="${B0T_PROFILE_DIR:-$STATE_DIR/chrome-profile$PROFILE_SUFFIX}"
        CDP_PORT="${B0T_CDP_PORT:-0}"
        [ -n "$PROFILE_SUFFIX" ] || CDP_PORT="${B0T_CDP_PORT:-9223}"
        mkdir -p "$PROFILE_DIR"
        echo "→ opening a dedicated Chrome wall (CDP port $CDP_PORT; 0 selects a free port, recorded in $PROFILE_DIR/DevToolsActivePort)"
        prepare_viewer_scope
        launch_managed_viewer "$ROOT" "$CHROME_BIN" \
            --user-data-dir="$PROFILE_DIR" \
            --remote-debugging-address=127.0.0.1 \
            --remote-debugging-port="$CDP_PORT" \
            --disable-background-timer-throttling \
            --disable-backgrounding-occluded-windows \
            --disable-renderer-backgrounding \
            --app="$URL"
        wait_for_viewer_telemetry
        printf '%s\n' "$VIEWER_PID" > "$RESOURCE_PID_FILE"
        supervise_managed_viewer chrome
        ;;
    firefox)
        FIREFOX_BIN="${B0T_FIREFOX_BIN:-}"
        if [ -z "$FIREFOX_BIN" ] && command -v firefox >/dev/null 2>&1; then
            FIREFOX_BIN=$(command -v firefox)
        fi
        [ -n "$FIREFOX_BIN" ] && [ -x "$FIREFOX_BIN" ] || { echo "ERROR: Firefox not found; set B0T_FIREFOX_BIN." >&2; exit 1; }
        PROFILE_DIR="${B0T_PROFILE_DIR:-$STATE_DIR/firefox-profile$PROFILE_SUFFIX}"
        mkdir -p "$PROFILE_DIR"
        echo "→ opening a dedicated Firefox wall against LIVE rs2b2t: $URL"
        prepare_viewer_scope
        launch_managed_viewer "$ROOT" "$FIREFOX_BIN" --no-remote --profile "$PROFILE_DIR" "$URL"
        wait_for_viewer_telemetry
        printf '%s\n' "$VIEWER_PID" > "$RESOURCE_PID_FILE"
        supervise_managed_viewer firefox
        ;;
esac
