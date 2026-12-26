#!/bin/bash
set -euo pipefail

OLD_UUID="snapin@ivanbyte.local"
NEW_UUID="snapin@ivanbytex.github.io"
EXT_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions"

echo "Snapin UUID migration helper ($OLD_UUID -> $NEW_UUID)"
echo "User GSettings under org.gnome.shell.extensions.snapin are preserved automatically."

if [[ -d "$EXT_DIR/$OLD_UUID" ]]; then
    if command -v gnome-extensions >/dev/null 2>&1; then
        gnome-extensions disable "$OLD_UUID" 2>/dev/null || true
    fi
    rm -rf "$EXT_DIR/$OLD_UUID"
    echo "Removed legacy local extension directory: $EXT_DIR/$OLD_UUID"
else
    echo "No legacy $OLD_UUID installation found."
fi

echo "Next step: install Snapin 2.0 from extensions.gnome.org or run:"
echo "  gnome-extensions install --force ./$NEW_UUID.shell-extension.zip"
echo "Then sign out and sign back in, and enable $NEW_UUID."
