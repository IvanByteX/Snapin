import test from "node:test";
import assert from "node:assert/strict";
import * as c from "../build/core/index.js";
import { parseMoCatalog } from "../build/i18n/index.js";

test("seed 0x5a17: 10,000 malformed inputs per parser", () => {
    let seed = 0x5a17;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
    const meta = { date: new Date(0), width: 1, height: 1, format: "png" };
    for (let i = 0; i < 10000; i++) {
        const dim = 21 + 4 * (random() % 5);
        const bytes = Uint8Array.from(
            { length: dim * dim },
            () => random() >>> 24,
        );
        const raw = String.fromCharCode(
            ...bytes.subarray(0, 1 + (random() % 96)),
        );
        c.decodeQrMatrix(
            bytes.map((n) => n & 1),
            dim,
        );
        c.parseTesseractTsv(
            "header\n5\t1\t1\t1\t1\t1\t" + raw + "\t2\t3\t4\t90\tword",
        );
        const board =
            i % 2
                ? raw
                : c.serializeBoardBundle([
                      {
                          pngBase64: raw,
                          imageWidth: i % 3 ? raw : { toString: raw },
                          imageHeight: 1,
                      },
                  ]);
        assert.equal(c.parseBoardBundle(board).ok, false);
        const clean = c.sanitizeJsonArrayString(i % 2 ? raw : "[" + raw + "]");
        if (clean) assert.ok(Array.isArray(JSON.parse(clean)));
        assert.equal(typeof c.formatExportFilename(raw, meta), "string");
        if (i % 2)
            bytes.set([
                222, 18, 4, 149, 0, 0, 0, 0, 1, 0, 0, 0, 28, 0, 0, 0, 36, 0, 0,
                0,
            ]);
        parseMoCatalog(bytes);
        const path = "/run/test/snapin-rec/" + raw;
        c.isSafeRuntimeBufferPath(path, "/run/test");
        assert.ok(!c.isSafeRuntimeBufferPath(path + "/../x", "/run/test"));
    }
});
