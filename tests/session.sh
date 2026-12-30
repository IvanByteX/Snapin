#!/bin/bash
set -euo pipefail
mkdir -p .work
export SNAPIN_TEST_DIR=$(mktemp -d "$PWD/.work/session.XXXXXXXX")
echo "$SNAPIN_TEST_DIR"
export GSK_RENDERER=cairo
export SNAPIN_READER="$PWD/tests/read.js"
export SNAPIN_WINDOW="$PWD/tests/window.js"
export SNAPIN_PREFS_CHECK="$PWD/tests/prefs-check.js"
export HOME="$SNAPIN_TEST_DIR" XDG_RUNTIME_DIR="$SNAPIN_TEST_DIR/run"
export XDG_DATA_HOME="$HOME/data" XDG_CONFIG_HOME="$HOME/config" XDG_CACHE_HOME="$HOME/cache" XDG_STATE_HOME="$HOME/state"
unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS IBUS_ADDRESS IBUS_ADDRESS_FILE
export GSETTINGS_BACKEND=keyfile LIBGL_ALWAYS_SOFTWARE=1 XDG_SESSION_TYPE=wayland
mkdir -m700 "$XDG_RUNTIME_DIR"
mkdir -p "$XDG_CONFIG_HOME"
if [[ -n ${SNAPIN_TEST_OCR_RUNTIME:-} ]]; then
    mkdir -p "$XDG_DATA_HOME/snapin"
    ln -s "$SNAPIN_TEST_OCR_RUNTIME" "$XDG_DATA_HOME/snapin/ocr"
fi
cp "tests/monitors${SNAPIN_REVERSED:+-reversed}.xml" "$XDG_CONFIG_HOME/monitors.xml"
export SNAPIN_UUID="${SNAPIN_UUID:-$(node -p "require('./metadata.json').uuid")}"
dbus-run-session -- bash -eu <<'INNER'
uuid="$SNAPIN_UUID"
target="$XDG_DATA_HOME/gnome-shell/extensions/$uuid"
if [[ ${SNAPIN_EGO:-0} == 1 ]]; then
    version=$(node -p "require('./metadata.json')['version-name']")
    mkdir -p "$target"
    unzip -q "dist/v$version/$uuid.ego.zip" -d "$target"
    glib-compile-schemas --strict "$target/schemas"
else
    gnome-extensions install "dist/$uuid.shell-extension.zip"
fi
options=(--no-x11)
if [[ ${SNAPIN_FCITX:-0} == 1 ]]; then
    options=()
    command -v fcitx5 >/dev/null
    command -v fcitx5-remote >/dev/null
    mkdir -p "$XDG_CONFIG_HOME/fcitx5"
    printf '[Behavior]\nActiveByDefault=True\nShareInputState=All\n' > "$XDG_CONFIG_HOME/fcitx5/config"
    cp tests/fcitx-profile "$XDG_CONFIG_HOME/fcitx5/profile"
    cp tests/fcitx.js "$target/probe.js"
else
    cp tests/probe.js "$target/"
    if [[ ${SNAPIN_OCR:-0} == 1 ]]; then cp tests/ocr.js "$target/"; fi
    if [[ ${SNAPIN_V13:-0} == 1 || ${SNAPIN_V14:-0} == 1 || ${SNAPIN_V20:-0} == 1 ]]; then cp tests/qr-fixture.mjs "$target/"; fi
fi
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
gsettings set org.gnome.desktop.interface enable-hot-corners false 2>/dev/null || true
gsettings set org.gnome.mutter experimental-features "['scale-monitor-framebuffer']" 2>/dev/null || true
if [[ ${SNAPIN_FCITX:-0} != 1 ]]; then
    gsettings set org.gnome.desktop.input-sources sources "[('xkb', 'us')]" 2>/dev/null || true
fi
if [[ ${SNAPIN_TEST_DARK:-0} == 1 ]]; then
    gsettings set org.gnome.desktop.interface color-scheme prefer-dark
fi
ulimit -c 0
gnome-shell --headless "${options[@]}" --virtual-monitor 1920x1080@60 --virtual-monitor 3840x2160@60 >"$HOME/log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true' EXIT
for i in {1..300}; do
  grep -q 'SNAPIN_PASS' "$HOME/log" && { grep 'SNAPIN_' "$HOME/log"; exit 0; }
  if [[ ${SNAPIN_FCITX:-0} == 1 ]]; then
    # GNOME requests IBus.Engines during handover, which Fcitx does not implement.
    grep -- '-CRITICAL' "$HOME/log" | grep -v 'Unknown interface org.freedesktop.IBus or property Engines' && break
  else
    grep -q -- "-CRITICAL" "$HOME/log" && break
  fi
  kill -0 "$pid" 2>/dev/null || break
  sleep .2
done
tail -60 "$HOME/log"
exit 1
INNER
