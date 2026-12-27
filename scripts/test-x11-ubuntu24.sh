#!/bin/bash
set -euo pipefail

# Containerized Ubuntu 24.04 (GNOME Shell 46.0) X11 compatibility test runner via Xvfb + xdotool.
ENGINE="${CONTAINER_ENGINE:-}"
if [[ -z $ENGINE ]]; then
    if command -v podman >/dev/null 2>&1; then ENGINE=podman
    elif command -v docker >/dev/null 2>&1; then ENGINE=docker
    else
        echo "Error: podman or docker is required." >&2
        exit 2
    fi
fi

SNAPIN_UUID=$(node -p "require('./metadata.json').uuid")
SNAPIN_VER=$(node -p "require('./metadata.json')['version-name']")
ZIP_REL="dist/v$SNAPIN_VER/$SNAPIN_UUID.shell-extension.zip"
if [[ ! -f "$ZIP_REL" ]]; then
    pnpm run package
fi

TAG="localhost/snapin-gnome-46-x11"
if ! "$ENGINE" image exists "$TAG" 2>/dev/null; then
    echo "=== Building cached image $TAG from ubuntu:24.04 ==="
    tmpdir=$(mktemp -d)
    trap 'rm -rf "$tmpdir"' EXIT
    cat >"$tmpdir/Containerfile" <<'EOF'
FROM docker.io/library/ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 LC_ALL=C.UTF-8
RUN apt-get update -qq && \
    apt-get install -y -qq --no-install-recommends \
        ca-certificates dbus gnome-shell gjs unzip \
        libglib2.0-bin gir1.2-gtk-3.0 gir1.2-gtk-4.0 gir1.2-adw-1 gir1.2-soup-3.0 \
        libgl1-mesa-dri librsvg2-common fonts-dejavu-core \
        xvfb x11-xserver-utils xdotool xauth && \
    rm -rf /var/lib/apt/lists/*
EOF
    "$ENGINE" build -t "$TAG" -f "$tmpdir/Containerfile" "$tmpdir"
fi

echo "=== Running Ubuntu 24.04 GNOME 46 X11 suite ($TAG) ==="
"$ENGINE" run --rm --shm-size=512m --security-opt label=disable \
    -e "SNAPIN_UUID=$SNAPIN_UUID" \
    -e "SNAPIN_ZIP=$ZIP_REL" \
    -v "$PWD/metadata.json:/work/metadata.json:ro" \
    -v "$PWD/dist:/work/dist:ro" \
    -v "$PWD/tests:/work/tests:ro" \
    "$TAG" bash -euo pipefail -c '
        gnome-shell --version
        export HOME=/tmp/home XDG_RUNTIME_DIR=/tmp/rt
        export XDG_DATA_HOME="$HOME/data" XDG_CONFIG_HOME="$HOME/config" XDG_CACHE_HOME="$HOME/cache" XDG_STATE_HOME="$HOME/state"
        mkdir -p "$HOME" "$XDG_RUNTIME_DIR" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" && chmod 700 "$XDG_RUNTIME_DIR"
        dbus-daemon --session --address=unix:path=/tmp/sysbus --fork
        export DBUS_SYSTEM_BUS_ADDRESS=unix:path=/tmp/sysbus

        Xvfb :99 -screen 0 1920x1080x24 +extension RANDR +extension GLX +extension Composite +extension DAMAGE -nolisten tcp >/tmp/xvfb.log 2>&1 &
        XVFB_PID=$!
        trap '\''kill "$XVFB_PID" 2>/dev/null || true'\'' EXIT
        sleep 0.5

        export DISPLAY=:99 XDG_SESSION_TYPE=x11 LIBGL_ALWAYS_SOFTWARE=1 GSETTINGS_BACKEND=keyfile GSK_RENDERER=cairo
        mkdir -p /tmp/snapin
        cp -a /work/metadata.json /work/dist /work/tests /tmp/snapin/
        cd /tmp/snapin
        export SNAPIN_WINDOW=/tmp/snapin/tests/window.js
        export SNAPIN_READER=/tmp/snapin/tests/read.js
        export SNAPIN_PREFS_CHECK=/tmp/snapin/tests/prefs-check.js

        dbus-run-session -- bash -eu <<INNER
gnome-extensions install "$SNAPIN_ZIP"
target="$XDG_DATA_HOME/gnome-shell/extensions/$SNAPIN_UUID"
cp /tmp/snapin/tests/x11-probe.js "\$target/probe.js"
cat >> "\$target/extension.js" <<'\''APPEND'\''
import {probe} from "./probe.js";
let probeStarted = false;
export default class Test extends Snapin {
 enable(){super.enable(); if(!probeStarted){probeStarted=true; probe(this).catch(e=>console.error(e));}}
}
APPEND
sed -i '\''s/export default class Snapin/class Snapin/'\'' "\$target/extension.js"
gsettings set org.gnome.shell enabled-extensions "['\''$SNAPIN_UUID'\'']"
gsettings set org.gnome.shell disable-user-extensions false
gsettings set org.gnome.desktop.interface enable-animations false
gsettings set org.gnome.desktop.interface enable-hot-corners false
gsettings set org.gnome.desktop.input-sources sources "[('\''xkb'\'', '\''us'\'')]"

gnome-shell --x11 --replace >"$HOME/log" 2>&1 &
pid=\$!
trap '\''kill "\$pid" 2>/dev/null || true; wait "\$pid" || true'\'' EXIT
for i in {1..300}; do
  if grep -q '\''SNAPIN_X11_PASS'\'' "$HOME/log"; then
    grep -E '\''SNAPIN_|CRITICAL|JS ERROR'\'' "$HOME/log" || true
    exit 0
  fi
  if grep -q -- '\''-CRITICAL'\'' "$HOME/log"; then
    break
  fi
  kill -0 "\$pid" 2>/dev/null || break
  sleep 0.2
done
echo "=== X11 TEST FAILED OR TIMED OUT ==="
cat "$HOME/log"
exit 1
INNER
    '
echo "=== PASS UBUNTU 24.04 GNOME 46 X11 ==="
