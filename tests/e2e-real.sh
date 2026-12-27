#!/bin/bash
set -euo pipefail

# Real end-to-end verification on isolated GNOME Shell 50 + private PipeWire/WirePlumber + real GTK4 FileDialog + real ffmpeg + local Mock Vision HTTP server.
mkdir -p .work
export SNAPIN_TEST_DIR=$(mktemp -d "$PWD/.work/e2e-real.XXXXXXXX")
echo "SNAPIN_E2E_DIR=$SNAPIN_TEST_DIR"

export GSK_RENDERER=cairo
export HOME="$SNAPIN_TEST_DIR"
export XDG_RUNTIME_DIR="$SNAPIN_TEST_DIR/run"
export XDG_DATA_HOME="$HOME/data"
export XDG_CONFIG_HOME="$HOME/config"
export XDG_CACHE_HOME="$HOME/cache"
export XDG_STATE_HOME="$HOME/state"
export SNAPIN_E2E_SAVE_DIR="$HOME/saved"
export SNAPIN_E2E_MOCK_STATE="$HOME/mock-vision.json"
unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS IBUS_ADDRESS IBUS_ADDRESS_FILE PIPEWIRE_RUNTIME_DIR PIPEWIRE_REMOTE
export GSETTINGS_BACKEND=keyfile LIBGL_ALWAYS_SOFTWARE=1 XDG_SESSION_TYPE=wayland
mkdir -m700 "$XDG_RUNTIME_DIR"
mkdir -p "$XDG_CONFIG_HOME" "$SNAPIN_E2E_SAVE_DIR"
cp tests/monitors.xml "$XDG_CONFIG_HOME/monitors.xml"

export SNAPIN_UUID=$(node -p "require('./metadata.json').uuid")

cleanup_all() {
    if [[ -n ${MOCK_PID:-} ]]; then kill "$MOCK_PID" 2>/dev/null || true; fi
    fusermount3 -u "$XDG_RUNTIME_DIR/doc" 2>/dev/null || true
    # Check no lingering ffmpeg processes reference this test directory
    if pgrep -f "$SNAPIN_TEST_DIR" >/dev/null 2>&1; then
        pkill -9 -f "$SNAPIN_TEST_DIR" 2>/dev/null || true
    fi
}
trap cleanup_all EXIT

# Start local loopback OpenAI-compatible Vision mock server
mock_port_file="$HOME/mock-port"
node tests/e2e-mock-vision.mjs "$SNAPIN_E2E_MOCK_STATE" >"$mock_port_file" 2>&1 &
MOCK_PID=$!
for _ in {1..50}; do
    if grep -q 'MOCK_VISION_PORT=' "$mock_port_file" 2>/dev/null; then break; fi
    sleep 0.1
done
export SNAPIN_E2E_MOCK_PORT=$(sed -n 's/^MOCK_VISION_PORT=//p' "$mock_port_file" | head -n 1)
if [[ -z $SNAPIN_E2E_MOCK_PORT ]]; then
    cat "$mock_port_file" >&2
    exit 1
fi
echo "SNAPIN_E2E_MOCK_PORT=$SNAPIN_E2E_MOCK_PORT"

dbus-run-session -- bash -eu <<'INNER'
uuid="$SNAPIN_UUID"
pipewire >"$HOME/pipewire.log" 2>&1 &
pw_pid=$!
sleep 0.4
wireplumber >"$HOME/wireplumber.log" 2>&1 &
wp_pid=$!
sleep 0.5

gnome-extensions install "dist/$uuid.shell-extension.zip"
target="$XDG_DATA_HOME/gnome-shell/extensions/$uuid"
cp tests/e2e-real-probe.js "$target/probe.js"
echo '
import {probe} from "./probe.js";
let probeStarted = false;
export default class Test extends Snapin {
 enable(){super.enable(); if(!probeStarted){probeStarted=true; probe(this).catch(e=>console.error(e));}}
}' >> "$target/extension.js"
sed -i 's/export default class Snapin/class Snapin/' "$target/extension.js"

gsettings set org.gnome.shell enabled-extensions "['$uuid']"
gsettings set org.gnome.shell disable-user-extensions false
gsettings set org.gnome.desktop.interface enable-animations false
ulimit -c 0

gnome-shell --headless --no-x11 --virtual-monitor 1920x1080@60 --virtual-monitor 3840x2160@60 >"$HOME/log" 2>&1 &
gs_pid=$!
trap 'kill "$gs_pid" "$wp_pid" "$pw_pid" 2>/dev/null || true; wait "$gs_pid" "$wp_pid" "$pw_pid" 2>/dev/null || true' EXIT

for i in {1..450}; do
    if grep -q 'SNAPIN_PASS' "$HOME/log"; then
        grep 'SNAPIN_' "$HOME/log"
        # Verify zero leftover ffmpeg processes referencing this isolated session
        if pgrep -f "ffmpeg.*$SNAPIN_TEST_DIR" >/dev/null 2>&1; then
            echo "ERROR: lingering ffmpeg process detected" >&2
            exit 1
        fi
        exit 0
    fi
    if grep -q -- '-CRITICAL' "$HOME/log"; then
        break
    fi
    kill -0 "$gs_pid" 2>/dev/null || break
    sleep 0.2
done
tail -80 "$HOME/log"
exit 1
INNER
