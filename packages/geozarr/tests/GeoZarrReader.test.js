import { describe, it, expect, vi, afterEach } from "vitest";
import * as zarr from "zarrita";
import { Extent, LonLat, EPSG4326, Material, NetworkMonitor } from "@openglobus/og";
import { GeoZarrReader } from "../src/GeoZarrReader";
import { GeoZarrLayer } from "../src/GeoZarrLayer";
import { tileSegment } from "./tileSegment";

function strides(shape) {
    const s = new Array(shape.length).fill(1);
    for (let i = shape.length - 2; i >= 0; i--) s[i] = s[i + 1] * shape[i + 1];
    return s;
}

async function createArray(store, path, data, shape, options = {}) {
    const arr = await zarr.create(zarr.root(store).resolve(path), {
        shape,
        chunkShape: options.chunkShape ?? shape,
        dtype: options.dtype ?? "float32",
        // zarrita >= 0.7.7 turns a null fill value into 0, NaN keeps the 0 values of the data valid
        fillValue: options.fillValue ?? NaN,
        dimensionNames: options.dimensionNames,
        attributes: options.attributes ?? {}
    });
    await zarr.set(arr, null, { data, shape, stride: strides(shape) });
    return arr;
}

function fill(shape, fn, Type = Float32Array) {
    const [h, w] = shape;
    const data = new Type(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = fn(x, y);
    return data;
}

/**
 * Store whose reads are recorded.
 */
function recording(store) {
    const keys = [];
    return {
        keys,
        get: (key) => {
            keys.push(key);
            return store.get(key);
        }
    };
}

/**
 * Zarr v3 multiscales group in lon/lat, one degree a pixel of level 0: b1 is the column, b2 is the row.
 */
async function createMultiscalesStore() {
    const store = new Map();
    await zarr.create(zarr.root(store), {
        attributes: {
            multiscales: {
                layout: [
                    { asset: "0", "spatial:transform": [1, 0, 0, 0, -1, 64], "spatial:shape": [64, 64] },
                    { asset: "1", derived_from: "0", transform: { scale: [2, 2] } }
                ]
            },
            "proj:code": "EPSG:4326"
        }
    });
    for (const [level, size] of [
        ["1", 32],
        ["0", 64]
    ]) {
        const f = 64 / size;
        await zarr.create(zarr.root(store).resolve(level), { attributes: {} });
        const options = { chunkShape: [16, 16], dimensionNames: ["y", "x"] };
        await createArray(
            store,
            `${level}/b1`,
            fill([size, size], (x) => x * f),
            [size, size],
            options
        );
        await createArray(
            store,
            `${level}/b2`,
            fill([size, size], (_x, y) => y * f),
            [size, size],
            options
        );
    }
    return store;
}

const tileExtent = (w, s, e, n) => new Extent(new LonLat(w, s), new LonLat(e, n));

describe("GeoZarrReader multiscales", () => {
    it("reads the levels, the georeference and the statistics", async () => {
        const reader = new GeoZarrReader({ bands: ["b1", "b2"] });
        const meta = await reader.init(await createMultiscalesStore());

        expect(meta.width).toBe(64);
        expect(meta.overviewCount).toBe(2);
        expect(meta.samplesPerPixel).toBe(2);
        expect(meta.crsCode).toBe(4326);
        expect(meta.isTiled).toBe(true);
        expect(reader.reverseY).toBe(false);
        expect(reader.extentWgs84.southWest.lon).toBe(0);
        expect(reader.extentWgs84.northEast.lat).toBe(64);
        // Statistics come from the coarsest level
        expect(meta.bands[1]).toEqual({ min: 0, max: 62 });
    });

    it("reads a tile with the source values and fetches only its chunk", async () => {
        const rec = recording(await createMultiscalesStore());
        const reader = new GeoZarrReader({ bands: ["b1", "b2"] });
        await reader.init(rec);
        rec.keys.length = 0;

        const tile = await reader.readTileRasters(tileSegment(tileExtent(0, 48, 16, 64), EPSG4326), 16, [0, 1]);

        expect(tile.rasters).toHaveLength(2);
        for (let j = 0; j < 16; j++) {
            for (let i = 0; i < 16; i++) {
                expect(tile.rasters[0][j * 16 + i]).toBe(i);
                expect(tile.rasters[1][j * 16 + i]).toBe(j);
            }
        }

        const chunkKeys = rec.keys.filter((k) => !k.endsWith("zarr.json") && !/\.z(array|attrs|group)$/.test(k));
        expect(chunkKeys.sort()).toEqual(["/0/b1/c/0/0", "/0/b2/c/0/0"]);
    });

    it("takes the coarse level for a zoomed out tile", async () => {
        const rec = recording(await createMultiscalesStore());
        const reader = new GeoZarrReader({ bands: ["b1", "b2"] });
        await reader.init(rec);
        rec.keys.length = 0;

        // The band statistics decoded the coarse chunk already
        reader._chunkCache.clear();

        const tile = await reader.readTileRasters(tileSegment(tileExtent(0, 0, 64, 64), EPSG4326), 16, [0]);

        expect(tile.rasters).toHaveLength(1);
        expect(rec.keys.some((k) => k.startsWith("/1/b1/c/"))).toBe(true);
        expect(rec.keys.some((k) => k.startsWith("/0/"))).toBe(false);
    });

    it("reads a tile again from the decoded chunks", async () => {
        const rec = recording(await createMultiscalesStore());
        const reader = new GeoZarrReader({ bands: ["b1", "b2"] });
        await reader.init(rec);

        const first = await reader.readTileRasters(tileSegment(tileExtent(0, 48, 16, 64), EPSG4326), 16, [0, 1]);
        rec.keys.length = 0;
        const second = await reader.readTileRasters(tileSegment(tileExtent(0, 48, 16, 64), EPSG4326), 16, [0, 1]);

        expect(rec.keys).toEqual([]);
        expect(second.rasters).toEqual(first.rasters);
    });

    it("returns null out of the raster and NaN out of the extent", async () => {
        const reader = new GeoZarrReader({ bands: ["b1", "b2"] });
        await reader.init(await createMultiscalesStore());

        expect(await reader.readTileRasters(tileSegment(tileExtent(100, 0, 110, 10), EPSG4326), 16, [0])).toBeNull();

        // A square tile, two pixels of level 0 a tile pixel by both axes, reads the coarse level
        const tile = await reader.readTileRasters(tileSegment(tileExtent(-16, 32, 16, 64), EPSG4326), 16, [0]);
        expect(tile.rasters[0][0]).toBeNaN();
        expect(tile.rasters[0][15]).toBe(14);
    });

    it("skips a level without a band", async () => {
        const store = await createMultiscalesStore();
        await createArray(
            store,
            "1/b3",
            fill([32, 32], () => 1),
            [32, 32],
            { dimensionNames: ["y", "x"] }
        );
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

        const reader = new GeoZarrReader({ bands: ["b1", "b3"] });
        const meta = await reader.init(store);

        expect(meta.overviewCount).toBe(1);
        expect(meta.width).toBe(32);
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });

    it("throws without the arrays", async () => {
        const reader = new GeoZarrReader({ bands: ["nope"] });
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        await expect(reader.init(await createMultiscalesStore())).rejects.toThrow(/no pyramid level/);
        warn.mockRestore();
        await expect(new GeoZarrReader({ bands: ["b1"], variable: "v" }).init(new Map())).rejects.toThrow();
    });
});

/**
 * Zarr v2 group, south row first, with uint16 values packed by scale_factor and add_offset, 0 is the fill value.
 */
function createV2Store(scale_factor = 0.5, add_offset = 1) {
    const store = new Map();
    const enc = (obj) => new TextEncoder().encode(JSON.stringify(obj));
    const zarray = (shape, dtype, fill_value) => ({
        zarr_format: 2,
        shape,
        chunks: shape,
        dtype,
        fill_value,
        order: "C",
        compressor: null,
        filters: null
    });
    const centers = new Float64Array(8).map((_, i) => i + 0.5);

    store.set("/.zgroup", enc({ zarr_format: 2 }));
    store.set("/.zattrs", enc({}));
    store.set("/data/.zarray", enc(zarray([8, 8], "<u2", 0)));
    store.set("/data/.zattrs", enc({ _ARRAY_DIMENSIONS: ["lat", "lon"], scale_factor, add_offset }));
    // Row is the latitude from the south, the first pixel is the fill value
    store.set("/data/0.0", new Uint8Array(fill([8, 8], (x, y) => y * 8 + x, Uint16Array).buffer));
    for (const name of ["lat", "lon"]) {
        store.set(`/${name}/.zarray`, enc(zarray([8], "<f8", null)));
        store.set(`/${name}/.zattrs`, enc({ _ARRAY_DIMENSIONS: [name] }));
        store.set(`/${name}/0`, new Uint8Array(centers.buffer));
    }
    return store;
}

describe("GeoZarrReader Zarr v2", () => {
    it("reads the coordinates, the packing and the south-up rows", async () => {
        const reader = new GeoZarrReader({ variable: "data" });
        const meta = await reader.init(createV2Store());

        expect(meta.bbox).toEqual([0, 0, 8, 8]);
        expect(meta.crsCode).toBe(4326);
        // The fill value is NaN after the decoding
        expect(meta.noData).toBeNaN();
        expect(reader.reverseY).toBe(true);

        const tile = await reader.readTileRasters(tileSegment(tileExtent(0, 0, 8, 8), EPSG4326), 8, [0]);
        const raster = tile.rasters[0];

        // The tile goes from the north, its last row is the first source row
        for (let j = 0; j < 8; j++) {
            for (let i = 0; i < 8; i++) {
                const raw = (7 - j) * 8 + i;
                const expected = raw === 0 ? NaN : raw * 0.5 + 1;
                expect(raster[j * 8 + i]).toBe(expected);
            }
        }
    });

    it("keeps a value that unpacks to the raw fill value", async () => {
        const reader = new GeoZarrReader({ variable: "data" });
        await reader.init(createV2Store(0.5, -1));

        const tile = await reader.readTileRasters(tileSegment(tileExtent(0, 0, 8, 8), EPSG4326), 8, [0]);
        const lastRow = tile.rasters[0].subarray(7 * 8);

        // Raw 0 is the fill, raw 2 is 2 * 0.5 - 1 = 0
        expect(lastRow[0]).toBeNaN();
        expect(lastRow[2]).toBe(0);
    });

    it("reads the root consolidated metadata of a group", async () => {
        const files = new Map();
        const enc = (obj) => new TextEncoder().encode(JSON.stringify(obj));
        const metadata = {};
        for (const [key, bytes] of createV2Store()) {
            files.set(`https://example.com/store.zarr/sub${key}`, bytes);
            if (/\.z(array|attrs|group)$/.test(key)) {
                metadata[`sub${key}`] = JSON.parse(new TextDecoder().decode(bytes));
            }
        }
        metadata[".zgroup"] = { zarr_format: 2 };
        files.set("https://example.com/store.zarr/.zmetadata", enc({ zarr_consolidated_format: 1, metadata }));

        const urls = [];
        vi.stubGlobal("fetch", async (request) => {
            const url = typeof request === "string" ? request : request.url;
            urls.push(url);
            const bytes = files.get(url);
            return bytes ? new Response(bytes) : new Response(null, { status: 404 });
        });

        try {
            const reader = new GeoZarrReader({ url: "https://example.com/store.zarr", group: "sub", variable: "data" });
            const meta = await reader.init();

            expect(meta.bbox).toEqual([0, 0, 8, 8]);
            // Only missing keys, such as the probe of the group as an array, go to the store
            const metadataUrls = Object.keys(metadata).map((k) => `https://example.com/store.zarr/${k}`);
            expect(urls.filter((u) => metadataUrls.includes(u))).toEqual([]);

            const tile = await reader.readTileRasters(tileSegment(tileExtent(0, 0, 8, 8), EPSG4326), 8, [0]);
            expect(tile.rasters[0][7 * 8 + 1]).toBe(1.5);
        } finally {
            vi.unstubAllGlobals();
        }
    });
});

describe("GeoZarrReader fill value", () => {
    // Zarr v3 row 0, 5, nodata, 7 over ones
    async function readRow(fillValue, nodata, attributes, options, dtype = "float32", Type = Float32Array) {
        const store = new Map();
        await zarr.create(zarr.root(store), {
            attributes: { "spatial:bbox": [0, 0, 4, 4], "proj:code": "EPSG:4326" }
        });
        const data = new Type(16).fill(1);
        data.set([0, 5, nodata, 7]);
        await createArray(store, "v", data, [4, 4], { dtype, fillValue, attributes, dimensionNames: ["y", "x"] });

        const reader = new GeoZarrReader({ variable: "v", ...options });
        const meta = await reader.init(store);
        const { rasters } = await reader._readWindow(0, [0, 0, 4, 1]);
        return { row: Array.from(rasters[0]), stats: meta.bands[1] };
    }

    it("takes the _FillValue attribute before fill_value", async () => {
        const { row, stats } = await readRow(0, -9999, { _FillValue: -9999 }, {}, "int16", Int16Array);

        expect(row).toEqual([0, 5, NaN, 7]);
        expect(stats).toEqual({ min: 0, max: 7 });
    });

    it("takes a base64 _FillValue", async () => {
        expect((await readRow(0, -9999, { _FillValue: "AAAAAICHw8A=" })).row).toEqual([0, 5, NaN, 7]);
        expect((await readRow(0, NaN, { _FillValue: "AAAAAAAA+H8=" })).row).toEqual([0, 5, NaN, 7]);
    });

    it("takes fill_value without the attribute, nodata null turns it off", async () => {
        expect((await readRow(0, 3, {})).row).toEqual([NaN, 5, 3, 7]);
        expect((await readRow(0, 3, {}, { nodata: null })).row).toEqual([0, 5, 3, 7]);
        expect((await readRow(0, 3, {}, { renderOptions: { nodata: null } })).row).toEqual([0, 5, 3, 7]);
    });
});

describe("GeoZarrReader band statistics", () => {
    // Band statistics with the render options, and the bands whose chunks were read for them
    async function readStats(renderOptions) {
        const store = recording(await createMultiscalesStore());
        const reader = new GeoZarrReader({ bands: ["b1", "b2"], renderOptions });
        const { bands } = await reader.init(store);
        const read = ["b1", "b2"].filter((b) => store.keys.some((key) => key.startsWith(`/1/${b}/c`)));
        return { bands, read };
    }

    it("takes the limits of the render options without a read", async () => {
        const { bands, read } = await readStats({
            multi: { r: { band: 1, min: 0, max: 5 }, g: { band: 2, min: 1, max: 6 }, b: { band: 2, min: 1, max: 6 } }
        });
        expect(read).toEqual([]);
        expect(bands).toEqual({ 1: { min: 0, max: 5 }, 2: { min: 1, max: 6 } });
    });

    it("reads the bands without limits", async () => {
        const single = await readStats({ single: { domain: [0, 5] } });
        expect(single.read).toEqual(["b2"]);
        expect(single.bands[1]).toEqual({ min: 0, max: 5 });

        const multi = await readStats({ multi: { r: { band: 1, min: 0 }, g: { band: 2, min: 1, max: 6 } } });
        expect(multi.read).toEqual(["b1"]);
    });

    it("reads the bands of a band function, its domain is not theirs", async () => {
        const { read } = await readStats({
            single: { bandFunction: "difference", bands: [1, 2], domain: [-1, 1] }
        });
        expect(read).toEqual(["b1", "b2"]);
    });
});

describe("GeoZarrReader cache size", () => {
    async function countChunkReads(options) {
        const rec = recording(await createMultiscalesStore());
        const reader = new GeoZarrReader({ bands: ["b1"], ...options });
        await reader.init(rec);
        rec.keys.length = 0;
        await reader._readWindow(0, [0, 0, 16, 16]);
        await reader._readWindow(0, [0, 0, 16, 16]);
        return rec.keys.length;
    }

    it("keeps the decoded chunks up to chunkCacheSize", async () => {
        expect(await countChunkReads({})).toBe(1);
        expect(await countChunkReads({ chunkCacheSize: 0 })).toBe(2);
    });

    it("keeps the store responses up to byteCacheSize", async () => {
        const store = await createMultiscalesStore();
        const fetched = [];
        vi.stubGlobal("fetch", async (request) => {
            const key = new URL(request.url ?? request).pathname;
            fetched.push(key);
            const data = store.get(key);
            return data ? new Response(data) : new Response(null, { status: 404 });
        });

        async function countFetches(options) {
            const reader = new GeoZarrReader({ bands: ["b1"], chunkCacheSize: 0, ...options });
            await reader.init("https://example.com");
            fetched.length = 0;
            for (const x of [0, 16, 0, 16]) {
                await reader._readWindow(0, [x, 0, x + 16, 16]);
            }
            return fetched.length;
        }

        try {
            expect(await countFetches({})).toBe(2);
            expect(await countFetches({ byteCacheSize: 0 })).toBe(4);
        } finally {
            vi.unstubAllGlobals();
        }
    });
});

describe("GeoZarrReader bounding box", () => {
    it("takes the row order of the y coordinates with spatial:bbox", async () => {
        const store = new Map();
        await zarr.create(zarr.root(store), {
            attributes: { "spatial:bbox": [0, 0, 4, 4], "proj:code": "EPSG:4326" }
        });
        // Row is the latitude from the south
        await createArray(
            store,
            "data",
            fill([4, 4], (x, y) => y * 4 + x),
            [4, 4],
            { dimensionNames: ["lat", "lon"] }
        );
        const centers = new Float64Array([0.5, 1.5, 2.5, 3.5]);
        for (const name of ["lat", "lon"]) {
            await createArray(store, name, centers, [4], { dtype: "float64", dimensionNames: [name] });
        }

        const reader = new GeoZarrReader({ variable: "data" });
        await reader.init(store);
        expect(reader.reverseY).toBe(true);

        const tile = await reader.readTileRasters(tileSegment(tileExtent(0, 0, 4, 4), EPSG4326), 4, [0]);
        // The north tile row is the last source row
        expect(Array.from(tile.rasters[0].subarray(0, 4))).toEqual([12, 13, 14, 15]);
    });
});

describe("GeoZarrReader destroy", () => {
    it("drops the arrays after the last read", async () => {
        const reader = new GeoZarrReader({ bands: ["b1", "b2"] });
        await reader.init(await createMultiscalesStore());
        reader._chunkCache.clear();

        const reading = reader.readTileRasters(tileSegment(tileExtent(0, 48, 16, 64), EPSG4326), 16, [0, 1]);
        reader.destroy();

        expect(reader._levels).not.toHaveLength(0);
        const tile = await reading;
        expect(tile.rasters).toHaveLength(2);
        expect(reader._levels).toHaveLength(0);
        expect(await reader.readTileRasters(tileSegment(tileExtent(0, 48, 16, 64), EPSG4326), 16, [0, 1])).toBeNull();
    });
});

/**
 * Zarr v3 (time, wavelength, y, x) cube of one level: value = time * 100 + wavelength * 10 + y * 4 + x.
 */
async function createCubeStore() {
    const store = new Map();
    await zarr.create(zarr.root(store), {
        attributes: { "spatial:bbox": [0, 0, 4, 4], "proj:code": "EPSG:4326" }
    });
    const shape = [2, 3, 4, 4];
    const data = new Float32Array(2 * 3 * 16);
    for (let t = 0; t < 2; t++)
        for (let b = 0; b < 3; b++) for (let p = 0; p < 16; p++) data[(t * 3 + b) * 16 + p] = t * 100 + b * 10 + p;
    await createArray(store, "cube", data, shape, {
        chunkShape: [1, 1, 4, 4],
        dimensionNames: ["time", "wavelength", "y", "x"]
    });
    await createArray(store, "time", new Float64Array([0, 31]), [2], {
        dtype: "float64",
        dimensionNames: ["time"],
        attributes: { units: "days since 2020-01-01" }
    });
    await createArray(store, "wavelength", new Float64Array([490, 560, 665]), [3], {
        dtype: "float64",
        dimensionNames: ["wavelength"],
        attributes: { units: "nm" }
    });
    return store;
}

async function readPixel(reader, sample) {
    const { rasters } = await reader._readWindow(0, [0, 0, 4, 4], [sample]);
    return rasters[0][0];
}

describe("GeoZarrReader dimensions", () => {
    it("lists the extra dimensions with their labels", async () => {
        const reader = new GeoZarrReader({ variable: "cube" });
        await reader.init(await createCubeStore());

        expect(reader.getDimensions()).toEqual([
            {
                name: "time",
                axisIndex: 0,
                size: 2,
                values: ["2020-01-01T00:00:00.000Z", "2020-02-01T00:00:00.000Z"],
                units: "days since 2020-01-01"
            },
            { name: "wavelength", axisIndex: 1, size: 3, values: [490, 560, 665], units: "nm" }
        ]);
        // Not given dimensions take the first entry
        expect(await readPixel(reader, 0)).toBe(0);
    });

    it("selects by index and label, a list makes the samples", async () => {
        const reader = new GeoZarrReader({
            variable: "cube",
            dimensions: { time: "2020-02", wavelength: ["665", "560", "490"] }
        });
        const meta = await reader.init(await createCubeStore());

        expect(meta.samplesPerPixel).toBe(3);
        expect(await readPixel(reader, 0)).toBe(120);
        expect(await readPixel(reader, 2)).toBe(100);

        reader.setDimensions({ time: 0 });
        expect(reader.getDimensionValues()).toEqual({ time: 0, wavelength: ["665", "560", "490"] });
        expect(await readPixel(reader, 1)).toBe(10);
    });

    it("throws for unknown dimensions, out of range indexes and other sample counts", async () => {
        const reader = new GeoZarrReader({ variable: "cube" });
        await reader.init(await createCubeStore());

        expect(() => reader.setDimensions({ depth: 0 })).toThrow(/no dimension/);
        expect(() => reader.setDimensions({ time: 5 })).toThrow(/out of range/);
        expect(() => reader.setDimensions({ wavelength: [0, 1] })).toThrow(/samples/);
        // A failed selection keeps the previous one
        expect(reader.getDimensionValues()).toEqual({});
        expect(reader.dataVersion).toBe(0);
    });

    it("tags the tiles with the version of the dimension selection the read started with", async () => {
        const reader = new GeoZarrReader({ variable: "cube" });
        await reader.init(await createCubeStore());
        const seg = tileSegment(tileExtent(0, 0, 4, 4), EPSG4326);

        expect((await reader.readTileRasters(seg, 4)).dataVersion).toBe(0);

        const pending = reader.readTileRasters(seg, 4);
        reader.setDimensions({ time: 1 });

        expect((await pending).dataVersion).toBe(0);
        expect((await reader.readTileRasters(seg, 4)).dataVersion).toBe(1);
    });

    it("reads an array that stores x before y", async () => {
        const store = new Map();
        await zarr.create(zarr.root(store), { attributes: { "spatial:bbox": [0, 0, 4, 2] } });
        // shape [x, y], value = x * 10 + y
        await createArray(
            store,
            "v",
            fill([4, 2], (y, x) => x * 10 + y),
            [4, 2],
            { dimensionNames: ["lon", "lat"] }
        );

        const reader = new GeoZarrReader({ variable: "v" });
        const meta = await reader.init(store);
        expect([meta.width, meta.height]).toEqual([4, 2]);

        const { rasters } = await reader._readWindow(0, [0, 0, 4, 2]);
        expect(Array.from(rasters[0])).toEqual([0, 10, 20, 30, 1, 11, 21, 31]);
    });
});

describe("GeoZarr 0..360 longitudes", () => {
    it("reads the western hemisphere of a 0..360 raster", async () => {
        const store = new Map();
        await zarr.create(zarr.root(store), {
            attributes: { "spatial:transform": [90, 0, 0, 0, -90, 90] }
        });
        await createArray(
            store,
            "v",
            fill([2, 4], (x) => x),
            [2, 4],
            { dimensionNames: ["lat", "lon"] }
        );

        const reader = new GeoZarrReader({ variable: "v" });
        await reader.init(store);

        expect(reader.crsCode).toBe(4326);
        expect(reader.extentWgs84.southWest.lon).toBe(-180);
        expect(reader.extentWgs84.northEast.lon).toBe(180);

        // lon -90..0 is 270..360, the last column
        const tile = await reader.readTileRasters(tileSegment(tileExtent(-90, 0, 0, 90), EPSG4326), 4, [0]);
        expect(Array.from(tile.rasters[0]).every((v) => v === 3)).toBe(true);

        // lon 0..90 is the first column
        const east = await reader.readTileRasters(tileSegment(tileExtent(0, 0, 90, 90), EPSG4326), 4, [0]);
        expect(Array.from(east.rasters[0]).every((v) => v === 0)).toBe(true);
    });

    it("reads the columns past the east edge of a raster around the globe from its west edge", async () => {
        const store = new Map();
        await zarr.create(zarr.root(store), { attributes: {} });
        // Cell centers 0, 2.8125 .. 357.1875 as CMIP6 models have them, the raster goes from -1.40625 to 358.59375
        await createArray(
            store,
            "tas",
            fill([4, 128], (x) => x),
            [4, 128],
            { dimensionNames: ["lat", "lon"] }
        );
        await createArray(
            store,
            "lon",
            Float64Array.from({ length: 128 }, (_, i) => i * 2.8125),
            [128],
            {
                dtype: "float64",
                dimensionNames: ["lon"]
            }
        );
        await createArray(store, "lat", new Float64Array([-60, -20, 20, 60]), [4], {
            dtype: "float64",
            dimensionNames: ["lat"]
        });

        const reader = new GeoZarrReader({ variable: "tas" });
        await reader.init(store);

        // lon -5.625..0 is 354.375..360, the last two columns and the half of the first one past the east edge
        const tile = await reader.readTileRasters(tileSegment(tileExtent(-5.625, -10, 0, 10), EPSG4326), 16, [0]);
        const row = Array.from(tile.rasters[0].subarray(8 * 16, 9 * 16));

        expect(row.slice(0, 4)).toEqual([126, 126, 126, 126]);
        expect(row.slice(4, 12)).toEqual(new Array(8).fill(127));
        expect(row.slice(12)).toEqual([0, 0, 0, 0]);

        // The projection gives the zero meridian a bit east of 0, the east edge of a western tile still goes to 360
        const west = await reader.readTileRasters(tileSegment(tileExtent(-11.25, -10, 1e-14, 10), EPSG4326), 256, [0]);
        const westRow = Array.from(west.rasters[0].subarray(128 * 256, 129 * 256));

        expect(westRow[0]).toBe(124);
        expect(westRow.slice(1).every((v, i) => v >= westRow[i] || (v === 0 && westRow[i] === 127))).toBe(true);
        expect(westRow[255]).toBe(0);
    });
});

describe("GeoZarrLayer", () => {
    it("opens the store, sets the extent and reloads tiles for other dimensions", async () => {
        const layer = new GeoZarrLayer("cube", {
            url: await createCubeStore(),
            variable: "cube",
            dimensions: { wavelength: [2, 1, 0] },
            renderOptions: { multi: { r: { band: 1 }, g: { band: 2 }, b: { band: 3 } } }
        });

        const meta = await layer.whenReady();

        expect(layer.instanceName).toBe("GeoZarrLayer");
        expect(meta.samplesPerPixel).toBe(3);
        expect(layer.getExtent().northEast.lat).toBe(4);
        expect(layer.getDimensions().map((d) => d.name)).toEqual(["time", "wavelength"]);

        const clearCache = vi.spyOn(layer, "clearCache");
        const version = layer.reader.dataVersion;

        layer.setDimensions({ time: "2020-02-01" });

        expect(layer.getDimensionValues().time).toBe("2020-02-01");
        expect(layer.reader.dataVersion).toBe(version + 1);
        expect(clearCache).toHaveBeenCalled();
    });

    it("evaluates a bandFunction with bands in argument order", async () => {
        const layer = new GeoZarrLayer("ndvi", {
            url: await createMultiscalesStore(),
            bands: ["b1", "b2"],
            renderOptions: {
                single: {
                    bandFunction: "normalizedDifference",
                    bands: [2, 1],
                    domain: [0, 1],
                    colors: ["#000000", "#ffffff"]
                }
            }
        });
        await layer.whenReady();

        expect(layer._readSamples).toEqual([1, 0]);

        // x = 1 (b1 = 1), y = 3 (b2 = 3) => (b2 - b1) / (b2 + b1) = (3 - 1) / (3 + 1) = 0.5
        const tileData = await layer.reader.readTileRasters(tileSegment(tileExtent(1, 60, 2, 61), EPSG4326), 1, [1, 0]);
        expect(Array.from(tileData.rasters[0])).toEqual([3]);
        expect(Array.from(tileData.rasters[1])).toEqual([1]);

        const image = layer._renderToImageData(tileData);
        expect(image.data[0]).toBeCloseTo(128, -1);
        expect(image.data[3]).toBe(255);
    });

    it("keeps the rendered images until the tiles of other dimensions are read", async () => {
        const layer = new GeoZarrLayer("cube", {
            url: await createCubeStore(),
            variable: "cube",
            renderOptions: { single: { band: 1, colorScale: "viridis", domain: [0, 200] } }
        });
        await layer.whenReady();

        const segment = {
            tileZoom: 4,
            tileX: 0,
            tileY: 0,
            initialized: true,
            materials: {},
            getExtentLonLat: () => tileExtent(0, 0, 4, 4)
        };
        const oldTexture = {};
        const material = {
            segment,
            layer,
            isReady: true,
            isLoading: false,
            texture: oldTexture,
            applyImage: vi.fn(function () {
                this.isReady = true;
                this.isLoading = false;
            })
        };
        segment.materials[layer.__id] = material;
        const clearLayerMaterial = vi.fn();
        layer._planet = {
            quadTreeStrategy: { clearLayerMaterial, _renderedNodes: [{ segment }] },
            renderer: { requestRedraw: () => {} }
        };

        // The first read is of the older time, the second one of the newer time
        const reads = [];
        vi.spyOn(layer._reader, "readTileRasters").mockImplementation(() => {
            const dataVersion = layer.reader.dataVersion;
            return new Promise((resolve) => reads.push((tile) => resolve({ ...tile, dataVersion })));
        });
        const tile = { rasters: [new Float32Array(16).fill(100)], width: 4, height: 4 };

        layer.setDimensions({ time: 1 });

        expect(clearLayerMaterial).toHaveBeenCalledWith(layer, true);
        expect(material.texture).toBe(oldTexture);
        expect(material.isReady).toBe(true);
        expect(reads).toHaveLength(1);

        layer.setDimensions({ time: 0 });
        reads[0](tile);
        await Promise.resolve();
        await Promise.resolve();

        // The read of the older time is not shown, the tile is read again
        expect(material.applyImage).not.toHaveBeenCalled();
        expect(reads).toHaveLength(2);

        reads[1](tile);
        await vi.waitFor(() => expect(material.applyImage).toHaveBeenCalledTimes(1));
        expect(material.isLoading).toBe(false);
    });
});

describe("GeoZarrLayer refresh", () => {
    // A layer with two rendered tiles, a read is over when its function is called
    async function createRefreshLayer() {
        const layer = new GeoZarrLayer("cube", {
            url: await createCubeStore(),
            variable: "cube",
            renderOptions: { single: { band: 1, colorScale: "viridis", domain: [0, 200] } }
        });
        await layer.whenReady();

        const nodes = ["a", "b"].map((tileIndex) => {
            const segment = { tileIndex, initialized: true, materials: {}, node: { nodeId: 1 }, planet: {} };
            const material = new Material(segment, layer);
            Object.assign(material, { isReady: true, textureExists: true, texture: "old" });
            material._createTexture = () => "new";
            segment.materials[layer.__id] = material;
            return { segment };
        });
        const materials = nodes.map((n) => n.segment.materials[layer.__id]);

        layer._planet = {
            quadTreeStrategy: {
                _renderedNodes: nodes,
                clearLayerMaterial: (_layer, keepRendered) => {
                    if (!keepRendered) materials.forEach((m) => m.segment && m.clear());
                }
            },
            renderer: { requestRedraw: () => {} }
        };
        nodes.forEach((n) => (n.segment.handler = { gl: { deleteTexture: () => {} } }));

        const reads = [];
        vi.spyOn(layer._reader, "readTileRasters").mockImplementation(() => {
            const dataVersion = layer.reader.dataVersion;
            const tile = { rasters: [new Float32Array(16).fill(100)], width: 4, height: 4, dataVersion };
            return new Promise((resolve, fail) => reads.push({ end: () => resolve(tile), fail }));
        });
        // Ends the next read and lets the layer take it
        const endRead = async () => {
            reads.shift().end();
            await new Promise((resolve) => setTimeout(resolve));
        };

        return { layer, materials, reads, endRead };
    }

    const textures = (materials) => materials.map((m) => m.texture);

    it("goes on after clearCache", async () => {
        const { layer, materials, endRead } = await createRefreshLayer();

        layer.setDimensions({ time: 1 });
        await endRead();
        layer.clearCache();
        expect(textures(materials)).toEqual(["old", "old"]);

        await endRead();
        expect(textures(materials)).toEqual(["new", "new"]);
        expect(materials.some((m) => m.isLoading)).toBe(false);
        expect(layer._refreshBatch).toBeNull();
    });

    it("reads all the tiles for the next dimensions after clearCache", async () => {
        const { layer, materials, reads, endRead } = await createRefreshLayer();

        layer.setDimensions({ time: 1 });
        await endRead();
        layer.clearCache();
        layer.setDimensions({ time: 0 });

        while (reads.length) await endRead();
        expect(textures(materials)).toEqual(["new", "new"]);
        expect(layer._refreshBatch).toBeNull();
    });

    it("reads the tiles again once the connection is back", async () => {
        const { layer, materials, reads, endRead } = await createRefreshLayer();
        const monitor = NetworkMonitor.getDefault();
        monitor.log = false;
        // Fails the next read for the lost connection
        const failRead = async () => {
            reads.shift().fail(new TypeError("Failed to fetch"));
            await new Promise((resolve) => setTimeout(resolve));
        };

        try {
            layer.setDimensions({ time: 1 });
            await endRead();
            monitor._setOffline();
            await failRead();

            expect(textures(materials)).toEqual(["old", "old"]);
            expect(layer._refreshBatch).not.toBeNull();
            expect(reads).toHaveLength(0);

            monitor._restore();
            expect(reads).toHaveLength(2);

            while (reads.length) await endRead();
            expect(textures(materials)).toEqual(["new", "new"]);
            expect(layer._refreshBatch).toBeNull();

            // A finished refresh does not read the tiles again
            monitor._setOffline();
            monitor._restore();
            expect(reads).toHaveLength(0);
        } finally {
            monitor.destroy();
        }
    });

    it("ends with the materials on redraw", async () => {
        const { layer, materials, reads, endRead } = await createRefreshLayer();

        layer.setDimensions({ time: 1 });
        await endRead();
        layer.redraw();

        expect(layer._refreshBatch).toBeNull();
        while (reads.length) await endRead();
        expect(materials.every((m) => !m.isReady && !m.isLoading)).toBe(true);
        expect(layer._refreshBatch).toBeNull();
    });
});

describe("GeoZarr window limit", () => {
    // 512x512 array over 0..40 degrees of lon and 20..60 of lat, read in 32 pixel tiles, so the limit of 8 tiles
    // is a 256x256 window. With the coarse level, an 8 times smaller one.
    const SIZE = 512;
    const TILE_SIZE = 32;

    async function createStore(withCoarse) {
        const store = new Map();
        const res = 40 / SIZE;
        const layout = [{ asset: "0", "spatial:transform": [res, 0, 0, 0, -res, 60], "spatial:shape": [SIZE, SIZE] }];
        const levels = [["0", SIZE]];
        if (withCoarse) {
            layout.push({ asset: "1", derived_from: "0", transform: { scale: [8, 8] } });
            levels.push(["1", SIZE / 8]);
        }
        await zarr.create(zarr.root(store), { attributes: { multiscales: { layout }, "proj:code": "EPSG:4326" } });
        for (const [level, size] of levels) {
            await zarr.create(zarr.root(store).resolve(level), { attributes: {} });
            await createArray(
                store,
                `${level}/b1`,
                fill([size, size], () => 1),
                [size, size],
                {
                    chunkShape: [64, 64],
                    dimensionNames: ["y", "x"]
                }
            );
        }
        return store;
    }

    // A tile inside the array and one of the same size on its edge, whose window is clamped to the array
    const inner = tileExtent(5, 25, 30, 50);
    const edge = tileExtent(30, 25, 55, 50);
    const near = tileExtent(10, 35, 15, 40);

    async function readTiles(withCoarse) {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const reader = new GeoZarrReader({ bands: ["b1"] });
        await reader.init(await createStore(withCoarse));
        const tiles = [];
        for (const e of [inner, edge, near]) {
            tiles.push(await reader.readTileRasters(tileSegment(e), TILE_SIZE));
        }
        const warnings = warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes("too fine"));
        warn.mockRestore();
        reader.destroy();
        return { tiles, warnings };
    }

    it("leaves the inner and edge tiles of a zoom alike empty when there is no coarse level", async () => {
        const { tiles, warnings } = await readTiles(false);

        expect(tiles[0]).toBeNull();
        expect(tiles[1]).toBeNull();
        expect(tiles[2].rasters).toHaveLength(1);
        expect(warnings).toHaveLength(1);
    });

    it("reads the zoomed out tiles from the coarse level", async () => {
        const { tiles, warnings } = await readTiles(true);

        expect(tiles.every((t) => t && t.rasters.length === 1)).toBe(true);
        expect(warnings).toEqual([]);
    });
});

/**
 * Store whose reads of the matching keys fail as a fetch without an answer.
 */
function failing(store, match) {
    return {
        get: (key) => (match(key) ? Promise.reject(new TypeError("Failed to fetch")) : store.get(key))
    };
}

/**
 * Answers the network error reports of the readers with the connection state.
 */
function mockConnection(lost) {
    return vi.spyOn(NetworkMonitor.getDefault(), "reportNetworkError").mockResolvedValue(lost);
}

describe("GeoZarrReader lost connection", () => {
    afterEach(() => vi.restoreAllMocks());

    it("fails the setup instead of skipping a level, and opens the store once the connection is back", async () => {
        const store = await createMultiscalesStore();
        const report = mockConnection(true);

        const reader = new GeoZarrReader({ bands: ["b1", "b2"] });
        await expect(reader.init(failing(store, (key) => key.startsWith("/1/")))).rejects.toThrow("Failed to fetch");
        expect(report).toHaveBeenCalled();

        report.mockResolvedValue(false);
        const meta = await reader.init(store);
        expect(meta.overviewCount).toBe(2);
    });

    it("skips a level that fails while the connection is there", async () => {
        const store = await createMultiscalesStore();
        mockConnection(false);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

        const reader = new GeoZarrReader({ bands: ["b1", "b2"] });
        const meta = await reader.init(failing(store, (key) => key.startsWith("/1/")));

        expect(meta.overviewCount).toBe(1);
        expect(warn).toHaveBeenCalled();
    });

    it("skips a missing band without a network error report", async () => {
        const store = await createMultiscalesStore();
        await createArray(
            store,
            "1/b3",
            fill([32, 32], () => 1),
            [32, 32],
            { dimensionNames: ["y", "x"] }
        );
        const report = mockConnection(true);
        vi.spyOn(console, "warn").mockImplementation(() => {});

        const meta = await new GeoZarrReader({ bands: ["b1", "b3"] }).init(store);

        expect(meta.overviewCount).toBe(1);
        expect(report).not.toHaveBeenCalled();
    });

    it("fails the setup when the coordinates are not read", async () => {
        mockConnection(true);
        const reader = new GeoZarrReader({ variable: "data" });
        await expect(reader.init(failing(createV2Store(), (key) => key.startsWith("/lat/")))).rejects.toThrow(
            "Failed to fetch"
        );
    });

    it("fails the setup when the dimension labels are not read", async () => {
        mockConnection(true);
        const store = await createCubeStore();
        const reader = new GeoZarrReader({ variable: "cube" });
        await expect(reader.init(failing(store, (key) => key.startsWith("/time/c")))).rejects.toThrow(
            "Failed to fetch"
        );
    });

    it("fails the setup when the band statistics are not read", async () => {
        mockConnection(true);
        const store = await createMultiscalesStore();
        const reader = new GeoZarrReader({ bands: ["b1", "b2"] });
        await expect(reader.init(failing(store, (key) => key.startsWith("/1/b1/c")))).rejects.toThrow(
            "Failed to fetch"
        );
    });

    it("keeps the default statistics when their read fails while the connection is there", async () => {
        mockConnection(false);
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const store = await createMultiscalesStore();
        const meta = await new GeoZarrReader({ bands: ["b1", "b2"] }).init(
            failing(store, (key) => key.startsWith("/1/b1/c"))
        );
        expect(meta.bands[1]).toEqual({ min: 0, max: 255 });
    });
});
