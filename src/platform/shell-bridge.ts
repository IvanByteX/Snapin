import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

export interface ShellCapabilities {
    hasDesaturateEffect: boolean;
    hasActorCursorType: boolean;
    hasMetaCursor: boolean;
}

// Single-point forward-compatibility capability probe for GNOME Shell 46–52+.
// Optional effects degrade gracefully if future Shell APIs change.
export function probeShellCapabilities(): ShellCapabilities {
    let hasDesaturateEffect = false;
    try {
        hasDesaturateEffect = typeof Clutter.DesaturateEffect === 'function';
    } catch {
        hasDesaturateEffect = false;
    }

    let hasActorCursorType = false;
    try {
        hasActorCursorType =
            typeof (St.Widget.prototype as unknown as {set_cursor_type?: unknown}).set_cursor_type === 'function';
    } catch {
        hasActorCursorType = false;
    }

    let hasMetaCursor = false;
    try {
        const metaCursor = (Meta as unknown as {Cursor?: {DEFAULT?: number}}).Cursor;
        hasMetaCursor = Boolean(metaCursor && typeof metaCursor.DEFAULT === 'number');
    } catch {
        hasMetaCursor = false;
    }

    return {
        hasDesaturateEffect,
        hasActorCursorType,
        hasMetaCursor,
    };
}

function callDBusAsync(
    bus: Gio.DBusConnection,
    busName: string,
    objectPath: string,
    interfaceName: string,
    methodName: string,
    parameters: GLib.Variant | null,
    cancel?: Gio.Cancellable,
): Promise<GLib.Variant> {
    return new Promise((resolve, reject) => {
        bus.call(
            busName,
            objectPath,
            interfaceName,
            methodName,
            parameters,
            null,
            Gio.DBusCallFlags.NONE,
            1500,
            cancel ?? null,
            (_, res) => {
                try {
                    resolve(bus.call_finish(res));
                } catch (err) {
                    reject(err);
                }
            },
        );
    });
}

export async function isScreencastBusAvailable(cancel?: Gio.Cancellable): Promise<boolean> {
    try {
        const bus = Gio.DBus.session;
        if (!bus) return false;
        const ownedRes = await callDBusAsync(
            bus,
            'org.freedesktop.DBus',
            '/org/freedesktop/DBus',
            'org.freedesktop.DBus',
            'NameHasOwner',
            GLib.Variant.new('(s)', ['org.gnome.Shell.Screencast']),
            cancel,
        );
        const [owned] = ownedRes.deep_unpack() as [boolean];
        if (owned) return true;
        const actRes = await callDBusAsync(
            bus,
            'org.freedesktop.DBus',
            '/org/freedesktop/DBus',
            'org.freedesktop.DBus',
            'ListActivatableNames',
            null,
            cancel,
        );
        const [names] = actRes.deep_unpack() as [string[]];
        return Array.isArray(names) && names.includes('org.gnome.Shell.Screencast');
    } catch {
        return false;
    }
}
