# @openglobus/ext-drag-and-drop

Drag and drop for [OpenGlobus](https://github.com/openglobus/openglobus): files dropped on the globe are added to it.

- glb, gltf and obj models (with the mtl file dropped together) and images are placed at the drop point;
- GeoTIFF rasters are placed by their georeference; a GeoTIFF that may hold heights asks whether to add it as a terrain or as a layer.

```sh
npm install @openglobus/ext-drag-and-drop
```

```js
import dragAndDrop from "@openglobus/ext-drag-and-drop";

const globe = new Globe({ target: "map", extensions: [dragAndDrop] });

await globe.extensions.remove("og.drag-and-drop");
```

Or at runtime:

```js
await globe.extensions.load("https://cdn.jsdelivr.net/npm/@openglobus/ext-drag-and-drop@1.1.0/dist/index.js");
```

The control can be used without the extension, a dropped model is selected in the given entity editor:

```js
import { DragAndDrop } from "@openglobus/ext-drag-and-drop";

globe.planet.addControl(new DragAndDrop({ entityEditor }));
```

### Taking the dropped files

With `onDrop` the control adds nothing to the globe, the application takes the files itself:

```js
import { DragAndDrop } from "@openglobus/ext-drag-and-drop";

globe.planet.addControl(
    new DragAndDrop({
        onDrop: (files, info) => {
            for (const { kind, file, lonLat, tiffType } of files) {
                console.log(kind, file.name, lonLat, tiffType);
            }
            console.log("unsupported:", info.unsupported);
        }
    })
);
```

`onDrop(files, info)` is called once per drop, after the "terrain or layer" dialog is answered for every GeoTIFF. It is not called when there is nothing to pass.

`IDroppedFile`, in the drop order:

| Field | Type | Description |
| --- | --- | --- |
| `kind` | `"model" \| "image" \| "geotiff"` | Kind of the file, by its extension |
| `file` | `File` | The glb, gltf, obj, image or tif file |
| `mtlFile` | `File \| null` | Only for an obj: the mtl file dropped together with it |
| `lonLat` | `LonLat \| null` | The globe point under the drop, `null` when it is off the globe |
| `tiffType` | `"layer" \| "terrain"` | Only for a GeoTIFF: the answer of the dialog. A GeoTIFF whose dialog is closed without an answer is left out |

`IDropInfo`:

| Field | Type | Description |
| --- | --- | --- |
| `unsupported` | `File[]` | Files of no known kind. An mtl file paired with an obj is not listed |

The control adds its styles to the page itself, the og.css of openglobus is still needed.
