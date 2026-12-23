import type { geotiff } from "@openglobus/og";

export type TypedArray =
    | Int8Array
    | Uint8Array
    | Uint8ClampedArray
    | Int16Array
    | Uint16Array
    | Int32Array
    | Uint32Array
    | Float32Array
    | Float64Array;

/**
 * Tile rasters read by a GeoZarr reader, with the version of the dimension selection they were read for.
 */
export interface IGeoZarrTileData extends geotiff.DecodedTileData {
    dataVersion?: number;
}

/**
 * Index or coordinate label of an extra GeoZarr dimension, a list of them makes the samples of the variable.
 */
export type GeoZarrDimensionValue = number | string | (number | string)[];

/**
 * Options used by a GeoZarr reader.
 */
export interface IGeoZarrReaderParams extends geotiff.IRasterReaderParams {
    /** URL of the Zarr store, v2 or v3. */
    url?: string;

    /** Path of the multiscales group inside the store, e.g. "measurements/reflectance". */
    group?: string;

    /** Names of the band arrays of every pyramid level, e.g. ["b04", "b03", "b02"], every band is a sample. */
    bands?: string[];

    /** Name of one n-D array of every pyramid level, instead of bands. "" is the level array itself. */
    variable?: string;

    /**
     * Index (number) or coordinate label (string) of every extra dimension, such as time, band or depth, the
     * first index when not set. In the variable mode one dimension may take a list, its entries are the samples.
     */
    dimensions?: Record<string, GeoZarrDimensionValue>;

    /** HTTP request options of the Zarr store, such as headers or credentials. */
    storeOptions?: RequestInit;

    /**
     * Reads the end of a file, the shard index, by a suffix range request "bytes=-n" instead of a HEAD request
     * and a range. True by default, some S3 servers do not send CORS headers for HEAD requests. Servers without
     * suffix ranges, such as Azure Blob Storage, need false.
     */
    useSuffixRequest?: boolean;

    /** Memory for the compressed chunks, in bytes, 64 MB by default. They are decoded again without a request. */
    byteCacheSize?: number;

    /**
     * Memory for the decoded chunks, in bytes, 256 MB by default. They are used without a request and decoding.
     * A chunk larger than a quarter of it is not cached.
     */
    chunkCacheSize?: number;

    /** Bounding box [minX, minY, maxX, maxY] in the CRS units, when the store has no georeference. */
    bbox?: [number, number, number, number];
}

/**
 * Extra (not spatial) dimension of a GeoZarr variable.
 */
export interface IGeoZarrDimension {
    name: string;
    /** Axis of the dimension in the array. */
    axisIndex: number;
    size: number;
    /** Coordinate labels, ISO dates for a CF time axis. */
    values?: (number | string)[];
    units?: string;
}
