#!/bin/bash
set -euo pipefail

# Containerized GNOME Shell 46-49 compatibility matrix runner (Podman or Docker).
# Caches one runtime image per GNOME major version (localhost/snapin-gnome-<ver>)
# so repeated test runs start in seconds without re-downloading distro packages.
# Usage: bash scripts/test-gnome-matrix.sh [46|47|48|49|all]
ENGINE="${CONTAINER_ENGINE:-}"
if [[ -z $ENGINE ]]; then
    if command -v podman >/dev/null 2>&1; then ENGINE=podman
    elif command -v docker >/dev/null 2>&1; then ENGINE=docker
    else
        echo "Error: podman or docker is required to run the GNOME 46-49 matrix." >&2
        exit 2
    fi
fi

TARGET="${1:-all}"
SNAPIN_UUID=$(node -p "require('./metadata.json').uuid")
if [[ ! -f "dist/$SNAPIN_UUID.shell-extension.zip" ]]; then
    pnpm run package
fi

declare -A IMAGES=(
    [46]="docker.io/library/ubuntu:24.04"
    [47]="registry.fedoraproject.org/fedora:41"
    [48]="registry.fedoraproject.org/fedora:42"
    [49]="registry.fedoraproject.org/fedora:43"
)

ensure_image() {
    local ver="$1"
    local base="${IMAGES[$ver]}"
    local tag="localhost/snapin-gnome-$ver"
    if "$ENGINE" image exists "$tag" 2>/dev/null; then
        return 0
    fi
    echo "=== Building cached image $tag from $base ==="
    local tmpdir
    tmpdir=$(mktemp -d)
    trap 'rm -rf "$tmpdir"' RETURN
    if [[ $base == *ubuntu:* ]]; then
        cat >"$tmpdir/Containerfile" <<EOF
FROM $base
ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 LC_ALL=C.UTF-8
RUN apt-get update -qq && \
    apt-get install -y -qq --no-install-recommends \
        ca-certificates dbus gnome-shell gjs unzip \
        libglib2.0-bin gir1.2-gtk-3.0 gir1.2-gtk-4.0 gir1.2-adw-1 gir1.2-soup-3.0 \
        libgl1-mesa-dri librsvg2-common fonts-dejavu-core && \
    rm -rf /var/lib/apt/lists/*
EOF
    else
        cat >"$tmpdir/Containerfile" <<EOF
FROM $base
ENV LANG=C.UTF-8 LC_ALL=C.UTF-8
RUN dnf install -y --setopt=install_weak_deps=False \
        --setopt=fastestmirror=True --setopt=max_parallel_downloads=10 \
        dbus-daemon gnome-shell gjs unzip glib2 \
        gtk3 gtk4 libadwaita libsoup3 \
        mesa-dri-drivers librsvg2 dejavu-sans-fonts && \
    dnf clean all
EOF
    fi
    "$ENGINE" build -t "$tag" -f "$tmpdir/Containerfile" "$tmpdir"
}

run_one() {
    local ver="$1"
    local tag="localhost/snapin-gnome-$ver"
    ensure_image "$ver"
    echo "=== Running GNOME $ver ($tag) via $ENGINE ==="
    "$ENGINE" run --rm --shm-size=512m --security-opt label=disable \
        -e "SNAPIN_UUID=$SNAPIN_UUID" \
        -v "$PWD/metadata.json:/work/metadata.json:ro" \
        -v "$PWD/dist:/work/dist:ro" \
        -v "$PWD/tests:/work/tests:ro" \
        "$tag" bash -euo pipefail -c '
            gnome-shell --version
            # Provide a minimal private system D-Bus socket + login1 stub so
            # LoginManagerSystemd (GNOME 46+) and Wellbeing user proxy (GNOME 48+)
            # stay clean without relaxing -CRITICAL checks in tests/session.sh.
            dbus-daemon --session --address=unix:path=/tmp/sysbus --fork
            export DBUS_SYSTEM_BUS_ADDRESS=unix:path=/tmp/sysbus
            cat >/tmp/login1-stub.js <<'\''JS'\''
import Gio from '\''gi://Gio'\'';
import GLib from '\''gi://GLib'\'';
const MANAGER_XML = `<node><interface name="org.freedesktop.login1.Manager">
  <method name="GetUser"><arg type="u" direction="in" name="uid"/><arg type="o" direction="out" name="path"/></method>
  <method name="GetSession"><arg type="s" direction="in" name="id"/><arg type="o" direction="out" name="path"/></method>
</interface></node>`;
const USER_XML = `<node><interface name="org.freedesktop.login1.User">
  <property name="State" type="s" access="read"/>
  <property name="Name" type="s" access="read"/>
  <property name="UID" type="u" access="read"/>
</interface></node>`;
const bus = Gio.DBus.system;
Gio.DBusExportedObject.wrapJSObject(USER_XML, {State: '\''active'\'', Name: '\''root'\'', UID: 0})
    .export(bus, '\''/org/freedesktop/login1/user/_0'\'');
Gio.DBusExportedObject.wrapJSObject(MANAGER_XML, {
    GetUser: () => '\''/org/freedesktop/login1/user/_0'\'',
    GetSession: () => '\''/org/freedesktop/login1/session/_1'\'',
}).export(bus, '\''/org/freedesktop/login1'\'');
Gio.bus_own_name_on_connection(bus, '\''org.freedesktop.login1'\'', Gio.BusNameOwnerFlags.NONE, null, null);
new GLib.MainLoop(null, false).run();
JS
            gjs -m /tmp/login1-stub.js &
            STUB_PID=$!
            trap '\''kill "$STUB_PID" 2>/dev/null || true'\'' EXIT
            sleep 0.2
            mkdir -p /tmp/snapin
            cp -a /work/metadata.json /work/dist /work/tests /tmp/snapin/
            cd /tmp/snapin
            echo "--- GNOME '"$ver"' suite: V20 ---"
            SNAPIN_V20=1 bash tests/session.sh
            echo "--- GNOME '"$ver"' suite: default ---"
            bash tests/session.sh
        '
    echo "=== PASS GNOME $ver ==="
}

if [[ $TARGET == all ]]; then
    for v in 46 47 48 49; do run_one "$v"; done
else
    [[ -n ${IMAGES[$TARGET]:-} ]] || { echo "Unsupported GNOME version: $TARGET (expected 46..49|all)" >&2; exit 2; }
    run_one "$TARGET"
fi
