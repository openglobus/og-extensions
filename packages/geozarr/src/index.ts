import { defineExtension } from "@openglobus/og";
import { GeoZarrLayer } from "./GeoZarrLayer";
import { GeoZarrReader } from "./GeoZarrReader";

declare const __VERSION__: string;
declare const __OG_RANGE__: string;

export * from "./types";
export * from "./geozarrMetadata";
export * from "./GeoZarrReader";
export * from "./GeoZarrLayer";

export interface IGeoZarrExports {
    GeoZarrLayer: typeof GeoZarrLayer;
    GeoZarrReader: typeof GeoZarrReader;
}

/**
 * GeoZarr datacube layer, Zarr v2 and v3, with the rendering options of the GeoTIFFLayer.
 * Exports the GeoZarrLayer and GeoZarrReader classes.
 * @example
 * import geozarr from "@openglobus/ext-geozarr";
 *
 * const globe = new Globe({ target: "map" });
 * const { exports: { GeoZarrLayer } } = await globe.extensions.add(geozarr);
 * globe.planet.addLayer(new GeoZarrLayer("S2", { url, bands: ["b04", "b03", "b02"] }));
 */
export default defineExtension<IGeoZarrExports>({
    id: "og.geozarr",
    version: __VERSION__,
    og: __OG_RANGE__,
    extensionApi: "^1",
    activate() {
        return { GeoZarrLayer, GeoZarrReader };
    }
});
