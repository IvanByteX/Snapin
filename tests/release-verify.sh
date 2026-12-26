#!/bin/bash
set -euo pipefail

echo "=== 1. Privacy & Static Security Audit ==="
# No clipboard history monitoring (owner-changed)
if grep -rn "owner-changed" src/; then
  echo "FAIL: clipboard owner-changed listener found" >&2; exit 1
fi
# No networking modules in core runtime (only opt-in ai-worker.ts subprocess may use Soup)
if grep -rnE "gi://Soup|fetch\(|SocketClient" src/ --exclude="ai-worker.ts"; then
  echo "FAIL: networking code found outside opt-in ai-worker.ts" >&2; exit 1
fi
# No hardcoded remote URLs anywhere in src/
if grep -rnE "https?://[A-Za-z0-9]" src/; then
  echo "FAIL: hardcoded remote URL found in src/" >&2; exit 1
fi
# No Print keybinding interception
if grep -rnE "grab_accelerator\(['\"]Print|['\"]<.*>Print['\"]" src/; then
  echo "FAIL: Print shortcut touched in src/" >&2; exit 1
fi
# No sensitive clipboard/image payload logging
if grep -rnE "console\.(log|info|warn|error).*(bytes|pixels|text|clipboard)" src/; then
  echo "FAIL: possible sensitive payload logging in src/" >&2; exit 1
fi
echo "PRIVACY_AUDIT_PASS"

echo "=== 2. Package Checksums & Install / Upgrade / Disable / Rollback / Uninstall ==="
export SNAPIN_VERSION=$(node -p "require('./metadata.json')['version-name']")
export SNAPIN_UUID=$(node -p "require('./metadata.json').uuid")
for manifest in dist/v*/SHA256SUMS; do
  (cd "$(dirname "$manifest")" && sha256sum -c SHA256SUMS)
done

mkdir -p .work
LIFE_DIR=$(mktemp -d "$PWD/.work/lifecycle.XXXXXXXX")
unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS
export GSETTINGS_BACKEND=keyfile
export HOME="$LIFE_DIR" XDG_RUNTIME_DIR="$LIFE_DIR/run"
export XDG_DATA_HOME="$HOME/data" XDG_CONFIG_HOME="$HOME/config"
mkdir -m700 "$XDG_RUNTIME_DIR"
# Only local archives are used. Avoid spawning a GVfs metadata writer that
# can still be flushing files while the temporary home is removed.
GIO_USE_VFS=local dbus-run-session -- bash -eu <<'INNER'
target="$XDG_DATA_HOME/gnome-shell/extensions/$SNAPIN_UUID"
install_version() {
  gnome-extensions install --force "dist/v$1/$SNAPIN_UUID.shell-extension.zip"
  test "$(node -p "require(process.argv[1])['version-name']" "$target/metadata.json")" = "$1"
}
previous=""
while IFS= read -r archive; do
  version=${archive#dist/v}
  [[ "$version" != "$SNAPIN_VERSION" ]] || break
  [[ -f "$archive/$SNAPIN_UUID.shell-extension.zip" ]] || continue
  install_version "$version"
  previous=$version
done < <(find dist -mindepth 1 -maxdepth 1 -type d -name 'v[0-9]*' | sort -V)
install_version "$SNAPIN_VERSION"
echo "INSTALL_PASS"
if [[ -n "$previous" ]]; then
  gsettings set org.gnome.shell enabled-extensions "[]"
  install_version "$previous"
  install_version "$SNAPIN_VERSION"
  echo "LIFECYCLE_ROLLBACK_PASS ($previous)"
else
  echo "LIFECYCLE_ROLLBACK_SKIP (no prior archive in dist/)"
fi
INNER
rm -rf "$LIFE_DIR"

echo "=== 3. Headless GNOME Shell 50.1 Performance, Memory & Live Uninstall Verification ==="
BENCH_DIR=$(mktemp -d "$PWD/.work/bench.XXXXXXXX")
export HOME="$BENCH_DIR" XDG_RUNTIME_DIR="$BENCH_DIR/run"
export XDG_DATA_HOME="$HOME/data" XDG_CONFIG_HOME="$HOME/config" XDG_CACHE_HOME="$HOME/cache" XDG_STATE_HOME="$HOME/state"
unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS
export GSK_RENDERER=cairo GSETTINGS_BACKEND=keyfile LIBGL_ALWAYS_SOFTWARE=1 XDG_SESSION_TYPE=wayland
mkdir -m700 "$XDG_RUNTIME_DIR"
mkdir -p "$XDG_CONFIG_HOME"
cp tests/monitors.xml "$XDG_CONFIG_HOME/"

dbus-run-session -- bash -eu <<'INNER'
uuid="$SNAPIN_UUID"
gnome-extensions install "dist/v$SNAPIN_VERSION/$uuid.shell-extension.zip"
target="$XDG_DATA_HOME/gnome-shell/extensions/$uuid"
cp tests/bench.js "$target/probe.js"
echo '
import {probe} from "./probe.js";
let started = false;
export default class Test extends Snapin {
 enable(){super.enable(); if(!started){started=true; probe(this).catch(e=>console.error(e));}}
}' >> "$target/extension.js"
sed -i 's/export default class Snapin/class Snapin/' "$target/extension.js"
gsettings set org.gnome.shell enabled-extensions "['$uuid']"
gsettings set org.gnome.shell disable-user-extensions false
gsettings set org.gnome.desktop.interface enable-animations false
ulimit -c 0
gnome-shell --headless --no-x11 --virtual-monitor 1920x1080@60 --virtual-monitor 3840x2160@60 >"$HOME/log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true' EXIT
passed=0
for i in {1..450}; do
  if grep -q 'SNAPIN_PASS' "$HOME/log"; then
    grep 'SNAPIN_BENCH_JSON' "$HOME/log"
    passed=1
    break
  fi
  grep -q "GNOME Shell-CRITICAL" "$HOME/log" && break
  kill -0 "$pid" 2>/dev/null || break
  sleep .2
done
if [ "$passed" -ne 1 ]; then
  tail -60 "$HOME/log"
  exit 1
fi
LC_ALL=C gnome-extensions info "$uuid" | grep -E "Version|State|Enabled"
gnome-extensions disable "$uuid"
gnome-extensions uninstall "$uuid"
test ! -d "$target"
echo "LIVE_UNINSTALL_PASS"
INNER
