# @openglobus/ext-geozarr

GeoZarr layer for [OpenGlobus](https://github.com/openglobus/openglobus): renders GeoZarr datacubes (Zarr v2 and v3, multiscales pyramids) with the rendering options of the `GeoTIFFLayer`.

```sh
npm install @openglobus/ext-geozarr
```

```js
import geozarr from "@openglobus/ext-geozarr";

const globe = new Globe({ target: "map" });

const {
    exports: { GeoZarrLayer }
} = await globe.extensions.add(geozarr);

const layer = new GeoZarrLayer("Sentinel-2", {
    url: "https://example.com/S2.zarr/measurements/reflectance",
    bands: ["b04", "b03", "b02"],
    renderOptions: { multi: { r: { band: 1 }, g: { band: 2 }, b: { band: 3 } } }
});
globe.planet.addLayer(layer);
```

Or at runtime:

```js
const { exports } = await globe.extensions.load("https://cdn.jsdelivr.net/npm/@openglobus/ext-geozarr@1.0.0/dist/index.js");
```

The classes can also be imported directly, without the extension:

```js
import { GeoZarrLayer, GeoZarrReader } from "@openglobus/ext-geozarr";
```

## Options

Besides the `GeoTIFFLayer` options (`opacity`, `tileSize`, …):

| Option | Description |
|---|---|
| `url` | URL of the multiscales group, or of the store with `group` |
| `group` | Path of the multiscales group inside the store, e.g. `"measurements/reflectance"` |
| `bands` | Names of the band arrays of every level, e.g. `["b04", "b03", "b02"]`, numbered from 1 in the render options |
| `variable` | Name of one n-D array of every level, instead of `bands` |
| `dimensions` | Index or coordinate label of every extra dimension, e.g. `{ time: "2024-01-01" }`. In the `variable` mode one dimension may take a list, its entries are the bands |
| `storeOptions` | `RequestInit` of the store requests, e.g. headers or credentials |
| `useSuffixRequest` | Reads shard indexes with a `bytes=-n` range, `true` by default. Set `false` for servers without suffix ranges, e.g. Azure Blob Storage |
| `byteCacheSize` | Memory for the compressed chunks, in bytes, 64 MB by default. They are decoded again without a request |
| `chunkCacheSize` | Memory for the decoded chunks, in bytes, 256 MB by default. They are used without a request and decoding. A chunk larger than a quarter of it is not cached |
| `renderOptions` | As in `GeoTIFFLayer`. With `min` and `max` of the channels, or the `domain` of a band, the layer is ready sooner: the statistics of these bands are not read |
| `nodata` | `null` turns off the mask of the store fill value, e.g. when `0` is a valid value |
| `bbox` | `[minX, minY, maxX, maxY]` in the CRS units, for stores without a georeference |

```js
layer.getDimensions(); // [{ name: "time", size: 12, values: ["2024-01-01", ...] }, ...]
layer.setDimensions({ time: 3 }); // index or label
```

## Examples

[examples/](examples/) has a Sentinel-2 example and a Mediterranean datacube with a time and depth slider:

```sh
npm install
npm run build -w packages/geozarr
npx http-server -c-1 .
```

Then open http://localhost:8080/packages/geozarr/examples/geozarr.html or `medcube.html`. The pages take OpenGlobus from `node_modules/@openglobus/og` through an import map.
