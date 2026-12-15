# OpenGlobus official extensions

Extensions maintained by the OpenGlobus team. Each package in `packages/` is a separate npm package `@openglobus/ext-<name>` with its own version.

| Package | Description |
|---|---|
| [@openglobus/ext-hello](packages/hello) | Hello world |
| [@openglobus/ext-ruler](packages/ruler) | Measures distances and heights on the ground |
| [@openglobus/ext-drawing](packages/drawing) | Draws polygons and lines on the ground |
| [@openglobus/ext-selection](packages/selection) | Draws a rectangle on the ground and gives its extent |
| [@openglobus/ext-geoimage-drag](packages/geoimage-drag) | Drag the corners of geo image layers on the globe |
| [@openglobus/ext-elevation-profile](packages/elevation-profile) | Elevation profile of a track over the terrain |
| [@openglobus/ext-drag-and-drop](packages/drag-and-drop) | Adds models, images and GeoTIFF files dropped on the globe |
| [@openglobus/ext-entity-editor](packages/entity-editor) | Entity editor with the gizmo and 3D object manager |
| [@openglobus/ext-entity-tree](packages/entity-tree) | Tree of entities, selects them in the entity editor |
| [@openglobus/ext-lighting](packages/lighting) | Dialog with the sun, atmosphere, tone mapping and layer lighting settings |
| [@openglobus/ext-atmosphere-config](packages/atmosphere-config) | Dialog with the atmosphere scattering parameters |
| [@openglobus/ext-visible-extent](packages/visible-extent) | Draws a layer only inside the given extent, clipped in the segment shader |
| [@openglobus/ext-geozarr](packages/geozarr) | GeoZarr datacube layer, Zarr v2 and v3, with the GeoTIFF layer rendering options |

All extensions, official and community, are listed in [openglobus/extensions-catalog](https://github.com/openglobus/extensions-catalog).

## Development

```sh
npm install
npm run build
```

## Release

Set the version in `packages/<name>/package.json` and push to `main`. The release workflow publishes every package whose version is not on npm yet and creates a GitHub release `<name>@<version>`, e.g. `hello@1.0.1`. A version with a prerelease part, e.g. `1.1.0-rc.1`, is published with the `next` tag.
