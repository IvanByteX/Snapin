#!/bin/bash
set -euo pipefail
mkdir -p .work
export SNAPIN_TEST_DIR=$(mktemp -d "$PWD/.work/session.XXXXXXXX")
echo "$SNAPIN_TEST_DIR"
export GSK_RENDERER=cairo
export SNAPIN_READER="$PWD/tests/read.js"
export HOME="$SNAPIN_TEST_DIR" XDG_RUNTIME_DIR="$SNAPIN_TEST_DIR/run"
export XDG_DATA_HOME="$HOME/data" XDG_CONFIG_HOME="$HOME/config" XDG_CACHE_HOME="$HOME/cache" XDG_STATE_HOME="$HOME/state"
unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS
export GSETTINGS_BACKEND=keyfile LIBGL_ALWAYS_SOFTWARE=1 XDG_SESSION_TYPE=wayland
mkdir -m700 "$XDG_RUNTIME_DIR"
mkdir -p "$XDG_CONFIG_HOME"
cp tests/monitors.xml "$XDG_CONFIG_HOME/"
dbus-run-session -- bash -eu <<'INNER'
uuid=snapin@ivanbyte.local
gnome-extensions install "dist/$uuid.shell-extension.zip"
target="$XDG_DATA_HOME/gnome-shell/extensions/$uuid"
cp tests/probe.js "$target/"
sed -i "s/catch {/catch (error) { console.error(error);/g" "$target/extension.js" "$target/selection/view.js"
sed -i "/const bytes = await/i console.log('SNAPIN_ENCODING');" "$target/extension.js"
sed -i "/copy(bytes);/i console.log('SNAPIN_COPYING');" "$target/extension.js"
echo '
import {probe} from "./probe.js";
export default class Test extends Snapin {
 enable(){super.enable();probe(this).catch(e=>console.error(e));}
}' >> "$target/extension.js"
sed -i 's/export default class Snapin/class Snapin/' "$target/extension.js"
gsettings set org.gnome.shell enabled-extensions "['$uuid']"
gsettings set org.gnome.shell disable-user-extensions false
gsettings set org.gnome.desktop.interface enable-animations false
ulimit -c 0
gnome-shell --headless --no-x11 --virtual-monitor 1920x1080@60 --virtual-monitor 3840x2160@60 >"$HOME/log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true' EXIT
for i in {1..150}; do
  grep -q 'SNAPIN_PASS' "$HOME/log" && { grep 'SNAPIN_' "$HOME/log"; exit 0; }
  grep -q "GNOME Shell-CRITICAL" "$HOME/log" && break
  kill -0 "$pid" 2>/dev/null || break
  sleep .2
done
tail -60 "$HOME/log"
exit 1
INNER
