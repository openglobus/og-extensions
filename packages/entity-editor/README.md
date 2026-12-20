# @openglobus/ext-entity-editor

Entity editor for [OpenGlobus](https://github.com/openglobus/openglobus): a click on the globe selects an entity, the gizmo moves and rotates it, a dialog edits its properties.

```sh
npm install @openglobus/ext-entity-editor
```

```js
import entityEditor from "@openglobus/ext-entity-editor";

const globe = new Globe({ target: "map", extensions: [entityEditor] });

await globe.extensions.remove("og.entity-editor");
```

Ctrl+click selects the topmost parent of the clicked entity, so the gizmo moves and rotates the whole object.

A renderer without a globe takes it too: `new Renderer("frame", { extensions: [entityEditor] })`.

Or at runtime:

```js
await globe.extensions.load("https://cdn.jsdelivr.net/npm/@openglobus/ext-entity-editor@2.0.1/dist/index.js");
```

The package also has the 3D object manager, it is added as a control:

```js
import { Object3dManager } from "@openglobus/ext-entity-editor";

globe.planet.addControl(new Object3dManager({ layer, collection }));
```

The entity tree is in [@openglobus/ext-entity-tree](../entity-tree) since 2.0.0.

The controls add their styles to the page themselves, the og.css of openglobus is still needed.
