import {GeoTIFFLayer, NetworkMonitor} from "@openglobus/og";
import type {Material, geotiff} from "@openglobus/og";
import {GeoZarrReader} from "./GeoZarrReader";
import type {GeoZarrDimensionValue, IGeoZarrDimension, IGeoZarrReaderParams, IGeoZarrTileData} from "./types";

type IGeoTIFFLayerParams = geotiff.IGeoTIFFLayerParams;
type IRasterReader = geotiff.IRasterReader;

export interface IGeoZarrLayerParams extends geotiff.IRasterLayerParams, IGeoZarrReaderParams {
    /** URL of the GeoZarr multiscales group, or of the store with the group option. */
    url: string;
}

/**
 * GeoZarrLayer renders GeoZarr datacubes (Zarr v2 and v3) with the rendering options of the GeoTIFFLayer.
 *
 * Every band array, or every entry of a dimension list, is a band of the render options, numbered from 1 in
 * their order. Other extra dimensions, such as time or depth, are selected with setDimensions().
 *
 * @example
 * const layer = new GeoZarrLayer("Sentinel-2", {
 *     url: "https://example.com/S2.zarr/measurements/reflectance",
 *     bands: ["b04", "b03", "b02"],
 *     renderOptions: { multi: { r: { band: 1 }, g: { band: 2 }, b: { band: 3 } } }
 * });
 */
export class GeoZarrLayer extends GeoTIFFLayer {
    /**
     * Shown tiles of the last refresh: their new images, null until they are read. The images are held and go to
     * the textures all at once, so a time step of a datacube does not change tile by tile.
     */
    protected _refreshBatch: Map<Material, ImageData | null> | null = null;

    constructor(name: string | null, options: IGeoZarrLayerParams) {
        super(name, {...options, src: options.url} as IGeoTIFFLayerParams);
    }

    public override get instanceName(): string {
        return "GeoZarrLayer";
    }

    public override get isIdle(): boolean {
        return super.isIdle && this._refreshBatch === null;
    }

    public override get reader(): GeoZarrReader {
        return this._reader as GeoZarrReader;
    }

    protected override _createReader(options: IGeoTIFFLayerParams): IRasterReader {
        return new GeoZarrReader(options as IGeoZarrReaderParams);
    }

    /**
     * Returns the extra dimensions of the variable, such as time, band or depth.
     */
    public getDimensions(): IGeoZarrDimension[] {
        return this.reader.getDimensions();
    }

    /**
     * Returns the selected index or label of every set extra dimension.
     */
    public getDimensionValues(): Record<string, GeoZarrDimensionValue> {
        return this.reader.getDimensionValues();
    }

    /**
     * Selects other entries of the extra dimensions and reloads the tiles, the shown ones keep their images until
     * the new ones are read.
     *
     * @param dimensions - Index (number) or coordinate label (string) by dimension name.
     */
    public setDimensions(dimensions: Record<string, GeoZarrDimensionValue>): void {
        this.reader.setDimensions(dimensions);
        this._refreshTiles();
    }

    /**
     * Reloads all tiles for new source data of the same samples, such as another time of a datacube. The rendered
     * tiles keep their images until the new ones are read, the other tiles load again when they are rendered.
     */
    protected _refreshTiles(): void {
        // Held images of the previous refresh are out of date, their tiles are not being read any more
        if (this._refreshBatch) {
            for (const [mat, image] of this._refreshBatch) {
                if (image) mat.isLoading = false;
            }
            this._endRefresh();
        }

        this.abortLoading();
        this.clearCache();

        if (!this._planet) return;

        const qts = this._planet.quadTreeStrategy;
        qts.clearLayerMaterial(this, true);

        const batch = new Map<Material, ImageData | null>();

        for (const node of qts._renderedNodes) {
            const seg = node.segment;
            const mat = seg && seg.materials[this.__id];
            if (!mat) continue;

            this._activeMaterials.add(mat);

            // A material without an image loads as usual
            if (!mat.isReady) continue;

            batch.set(mat, null);

            // A loading material reads the new data when its older read is over
            if (mat.isLoading) continue;

            mat.isLoading = true;
            this._enqueueTile(mat, seg.tileIndex, true);
        }

        if (batch.size > 0) {
            this._refreshBatch = batch;
            NetworkMonitor.getDefault().events.on("connectionrestored", this._onRefreshConnectionRestored);
        }

        this._planet.renderer?.requestRedraw();
    }

    protected _onRefreshConnectionRestored = () => {
        this._refreshTiles();
    };

    protected _endRefresh(): void {
        this._refreshBatch = null;
        NetworkMonitor.getDefault().events.off("connectionrestored", this._onRefreshConnectionRestored);
    }

    /**
     * Shows the images of the refreshed tiles once all of them are read. Tiles that are not loading any more,
     * such as removed or failed ones, are not waited for.
     */
    protected _flushRefreshBatch(): void {
        const batch = this._refreshBatch;
        if (!batch) return;

        let waiting = false;

        for (const [mat, image] of batch) {
            if (!mat.isLoading || !mat.segment || !mat.segment.node) {
                batch.delete(mat);
            } else if (!image) {
                waiting = true;
            }
        }

        if (waiting) return;

        this._endRefresh();

        const e = this.events.load;
        for (const [mat, image] of batch) {
            mat.applyImage(image!);
            if (e && e.handlers.length) {
                this.events.dispatch(e, mat);
            }
        }
    }

    public override clearMaterial(material: Material): void {
        super.clearMaterial(material);
        if (this._refreshBatch?.delete(material)) {
            this._flushRefreshBatch();
        }
    }

    /**
     * A tile read for an older dimension selection is dropped and read again, a tile of a refresh is held until
     * the others of its refresh are read.
     */
    protected override _applyTileImage(material: Material, image: ImageData, tileData: IGeoZarrTileData): void {
        if (tileData.dataVersion !== undefined && tileData.dataVersion !== this.reader.dataVersion) {
            const cacheKey = material.segment.tileIndex;
            this._rasterCache.delete(cacheKey);
            this._tileCache.delete(cacheKey);
            this._enqueueTile(material, cacheKey, true);
            return;
        }

        if (this._refreshBatch?.has(material)) {
            this._refreshBatch.set(material, image);
            return;
        }

        super._applyTileImage(material, image, tileData);
    }

    protected override _onTileRequestEnd(_material: Material): void {
        this._flushRefreshBatch();
    }
}
