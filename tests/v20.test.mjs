import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import gettext from "gettext-parser";
import * as c from "../build/core/index.js";
import { parseMoCatalog } from "../build/i18n/index.js";

test("v1 upgrade preserves profiles and repairs malformed arrays once", () => {
    const data = {
        "schema-version": 1,
        "ai-profiles": "[{}]",
        "ai-custom-presets": "{",
        "recent-styles": "{}",
    };
    const get = (k) => data[k],
        set = (k, v) => (data[k] = v);
    const store = {
        get_int: get,
        set_int: set,
        get_string: get,
        set_string: set,
    };
    assert.deepEqual(c.migrateSettings(store), {
        migratedFrom: 1,
        repairedKeys: ["ai-custom-presets", "recent-styles"],
    });
    assert.equal(data["ai-profiles"], "[{}]");
    assert.equal(data["recent-styles"], "");
    assert.deepEqual(c.migrateSettings(store), {
        migratedFrom: 2,
        repairedKeys: [],
    });
});

test("all compiled catalogs match PO entries, truncated and invalid MO fail closed", () => {
    for (const lang of ["zh_CN", "zh_TW", "de", "es", "ru", "ko", "ja", "fr"]) {
        const bytes = readFileSync(
            "build/locale/" + lang + "/LC_MESSAGES/snapin.mo",
        );
        const table = parseMoCatalog(bytes);
        const po = gettext.po.parse(readFileSync("po/" + lang + ".po"));
        for (const [k, v] of Object.entries(po.translations[""]))
            if (k) assert.equal(table[k], v.msgstr[0]);
        assert.deepEqual(parseMoCatalog(bytes.subarray(0, 50)), {});
    }
    assert.deepEqual(parseMoCatalog(new Uint8Array(50)), {});
});

test("click through only dims within target bounds", () => {
    const dim = c.clickThroughDisplayOpacity;
    assert.deepEqual(
        [dim(1), dim(1, -1), dim(1, 2), dim(0.2), dim(1, NaN)],
        [0.35, 0.15, 0.75, 0.2, 0.35],
    );
});

const loupe = {
    type: "loupe",
    id: 1,
    x: 40,
    y: 50,
    radius: 20,
    zoom: 2,
    color: "#ffffff",
    strokeWidth: 3,
};
test("privacy layers are excluded from scalable vector copies", () => {
    const { privacy, vectors } = c.partitionAnnotationsForCommit([
        loupe,
        ...["redact", "mosaic", "blur"].map((type) => ({
            type,
            x: 2,
            y: 3,
            width: 4,
            height: 6,
        })),
    ]);
    assert.deepEqual(
        privacy.map((a) => a.type),
        ["redact", "mosaic", "blur"],
    );
    assert.deepEqual(vectors, [loupe]);
    assert.notEqual(vectors[0], loupe);
    const [scaled] = c.scaleAnnotations(vectors, 2, 2);
    assert.deepEqual(
        [scaled.x, scaled.y, scaled.radius, loupe.x],
        [80, 100, 40, 40],
    );
});

for (const routing of ["loupe", "curved", "elbow"])
    test(routing + " handles, hit, move and duplicate", () => {
        const a =
            routing === "loupe"
                ? loupe
                : {
                      type: "arrow",
                      routing,
                      id: 1,
                      x1: 10,
                      y1: 10,
                      x2: 90,
                      y2: 70,
                      color: "#ffffff",
                      strokeWidth: 3,
                  };
        const handles = c.annotationHandles(a);
        assert.deepEqual(
            handles.map((h) => h.id),
            a === loupe
                ? ["edge"]
                : routing === "curved"
                  ? ["start", "end", "mid"]
                  : ["start", "end"],
        );
        assert.ok(c.hitTestAnnotation(a, handles[0]));
        assert.ok(!c.hitTestAnnotation(a, { x: 500, y: 500 }));
        const moved = c.moveAnnotation(a, 5, 10);
        assert.equal(c.annotationHandles(moved)[0].x, handles[0].x + 5);
        assert.deepEqual(c.duplicateAnnotation(a, 2), {
            ...c.moveAnnotation(a, 16, 16),
            id: 2,
        });
        assert.equal(a.id, 1);
    });

test("OKLCH and WCAG reference values", () => {
    assert.equal(c.nextColorFormat("hsl"), "oklch");
    assert.ok(Math.abs(c.rgbToOklch(255, 0, 0).L - 0.628) < 0.001);
    assert.equal(c.wcagContrastRatio("#000000", "#ffffff").ratio, 21);
});

test("wipe keeps each side and highlights changed pixels", () => {
    const a = { width: 8, height: 1, data: new Uint8Array(32) },
        b = { ...a, data: a.data.slice() };
    b.data[28] = 99;
    const diff = c.computePixelDiffRgba(a, b);
    assert.equal(diff.changedPixels, 1);
    assert.deepEqual(c.composeWipeRgba(a, b, 0.5, true).data, diff.rgba);
    const wipe = c.composeWipeRgba(a, b).data;
    assert.deepEqual([wipe[0], wipe[16], wipe[28]], [0, 56, 99]);
});

test("outer docking excludes both sides of seam", () => {
    const monitors = [0, 800].map((x) => ({
        x,
        y: 0,
        width: 800,
        height: 600,
    }));
    const box = { x: 0, y: 100, width: 100, height: 100 };
    assert.deepEqual(
        [0, 700, 800, 1500].map((x) =>
            c.detectOuterDockEdge({ ...box, x }, monitors),
        ),
        ["left", null, null, "right"],
    );
    assert.deepEqual(c.dockedStripRect(box, "left", monitors[0]), {
        x: 0,
        y: 110,
        width: 10,
        height: 80,
    });
});

test("board and padded base64 round trips", () => {
    for (const n of [16, 17, 18]) {
        const bytes = Uint8Array.from({ length: n }, (_, i) => 255 - i);
        const pngBase64 = c.bytesToBase64(bytes);
        assert.equal(pngBase64, Buffer.from(bytes).toString("base64"));
        assert.deepEqual(c.base64ToBytes(pngBase64), bytes);
        const pin = {
            pngBase64,
            basePngBase64: pngBase64,
            vectorWidth: 150,
            vectorHeight: 120,
            annotations: [loupe],
            imageWidth: 150,
            imageHeight: 120,
            group: 2,
            locked: true,
            grayscale: false,
            geom: {
                x: 2,
                y: 3,
                baseWidth: 150,
                baseHeight: 120,
                zoom: 1,
                opacity: 1,
            },
        };
        assert.deepEqual(
            c.parseBoardBundle(c.serializeBoardBundle([pin])).bundle.pins,
            [pin],
        );
        assert.equal(
            c.parseBoardBundle(
                c.serializeBoardBundle([
                    { ...pin, imageWidth: { toString: 0 } },
                ]),
            ).ok,
            false,
        );
    }
});

test("word boxes and aligned text reconstruct columns", () => {
    const words = c.parseTesseractTsv(
        [
            "header",
            ...["A", "B", "C", "D"].map((s, i) =>
                [
                    5,
                    1,
                    1,
                    1,
                    1,
                    i,
                    (i % 2) * 120,
                    Math.floor(i / 2) * 40,
                    10,
                    15,
                    95,
                    s,
                ].join("\t"),
            ),
        ].join("\n"),
    );
    assert.equal(words.length, 4);
    for (const result of [
        c.reconstructTableFromWords(words),
        c.parseAlignedTextTable("A    B\nC    D"),
    ])
        assert.equal(result.tsv, "A\tB\nC\tD");
});

test("vision payload is opt-in and loopback badge respects host boundaries", () => {
    assert.ok(c.isLocalAiEndpoint("http://localhost:11434/v1"));
    assert.ok(!c.isLocalAiEndpoint("https://localhost.example.org"));
    for (const mode of ["vision_latex", "vision_table", "tidy"]) {
        const content = c.buildChatPayload("model", mode, "text", {
            imageBase64: "YWJj",
        }).messages[1].content;
        assert.equal(
            JSON.stringify(content).includes("data:image/png;base64,YWJj"),
            mode !== "tidy",
        );
    }
});

test("horizontal stitching, undo and localized flicker rejection", () => {
    const frame = (start) => ({
        width: 200,
        height: 180,
        data: Uint8Array.from({ length: 200 * 180 * 4 }, (_, i) =>
            Math.floor(
                128 +
                    125 *
                        Math.sin(
                            Math.floor(i / 800) +
                                start +
                                Math.floor((i % 800) / 4) * 0.17 +
                                Math.pow(Math.floor(i / 800) + start, 2) * 0.1,
                        ),
            ),
        ),
    });
    const a = frame(0),
        b = frame(60);
    const h = new c.HorizontalScrollStitcher();
    h.addFrame(c.transposeRgba(a));
    assert.equal(h.addFrame(c.transposeRgba(b)).delta, 60);
    assert.deepEqual(
        h.finalize(),
        c.transposeRgba({
            ...frame(0),
            height: 240,
            data: new Uint8Array([...a.data, ...b.data.slice(120 * 800)]),
        }),
    );
    assert.ok(h.undoLast().undone);
    assert.equal(h.totalWidth, 180);
    for (let y = 0; y < 180; y++) b.data.fill(255, y * 800 + 80, y * 800 + 144);
    assert.equal(c.findScrollOverlap(a, b).delta, 60);
});

test("recording clock, GIF palette and runtime containment", () => {
    assert.equal(c.formatRecordingClock(9.7, 60), "00:09 / 01:00");
    assert.match(
        c.buildFfmpegGifArgs("input", "output", 99).join(" "),
        /fps=30.*palettegen.*paletteuse/,
    );
    const valid = (p) => c.isSafeRuntimeBufferPath(p, "/run/test/");
    assert.ok(valid("/run/test/snapin-rec/a.webm"));
    for (const p of [
        "",
        "/run/test/snapin-rec/",
        "/run/test/snapin-rec/../a",
        "/run/test/snapin-rec/a\0b",
        "/run/test/snapin-rec2/a",
    ])
        assert.ok(!valid(p));
});
