import Gio from 'gi://Gio';

interface UnixStreamCtor {
    new (props: {fd: number; close_fd: boolean}): Gio.InputStream | Gio.OutputStream;
}

interface GioUnixLike {
    InputStream?: UnixStreamCtor;
    OutputStream?: UnixStreamCtor;
}

let cachedUnix: GioUnixLike | undefined;

async function unixStreams(): Promise<{Input: UnixStreamCtor; Output: UnixStreamCtor}> {
    if (!cachedUnix) {
        try {
            cachedUnix = ((await import('gi://GioUnix' as string)) as {default: GioUnixLike}).default;
        } catch {
            cachedUnix = {};
        }
    }
    const fallback = Gio as unknown as {UnixInputStream?: UnixStreamCtor; UnixOutputStream?: UnixStreamCtor};
    const Input = cachedUnix.InputStream ?? fallback.UnixInputStream;
    const Output = cachedUnix.OutputStream ?? fallback.UnixOutputStream;
    if (!Input || !Output) throw Error('Unix stdio streams unavailable');
    return {Input, Output};
}

export async function readStdinBytes(): Promise<Uint8Array> {
    const {Input} = await unixStreams();
    const stdin = new Input({fd: 0, close_fd: false}) as Gio.InputStream;
    const mem = Gio.MemoryOutputStream.new_resizable();
    mem.splice(stdin, Gio.OutputStreamSpliceFlags.NONE, null);
    mem.close(null);
    return mem.steal_as_bytes().get_data() ?? new Uint8Array(0);
}

export async function readStdinText(): Promise<string> {
    const raw = await readStdinBytes();
    return raw.length > 0 ? new TextDecoder().decode(raw) : '';
}

export async function writeStdoutBytes(bytes: Uint8Array): Promise<void> {
    const {Output} = await unixStreams();
    const stdout = new Output({fd: 1, close_fd: false}) as Gio.OutputStream;
    if (bytes.length > 0) stdout.write_all(bytes, null);
    stdout.flush(null);
}

export async function writeStdoutText(text: string): Promise<void> {
    await writeStdoutBytes(new TextEncoder().encode(text));
}

export async function createStdoutWriter(): Promise<(line: string) => void> {
    const {Output} = await unixStreams();
    const stdout = new Output({fd: 1, close_fd: false}) as Gio.OutputStream;
    const encoder = new TextEncoder();
    return (line: string) => {
        const encoded = encoder.encode(line + '\n');
        stdout.write_all(encoded, null);
        stdout.flush(null);
    };
}
