# @openglobus/ext-entity-tree

Entity tree for [OpenGlobus](https://github.com/openglobus/openglobus): entities and their children in a dialog. With [@openglobus/ext-entity-editor](../entity-editor) a click on a row selects the entity in the editor, and the entity selected in the editor is highlighted in the tree.

```sh
npm install @openglobus/ext-entity-tree
```

```js
import entityEditor from "@openglobus/ext-entity-editor";
import entityTree from "@openglobus/ext-entity-tree";

const globe = new Globe({ target: "map", extensions: [entityEditor, entityTree] });

await globe.extensions.remove("og.entity-tree");
```

A renderer without a globe takes it too: `new Renderer("frame", { extensions: [entityTree] })`.

Or at runtime, the exports is the EntityTree control:

```js
const [editor, tree] = await globe.extensions.load([
    "https://cdn.jsdelivr.net/npm/@openglobus/ext-entity-editor@2.0.2/dist/index.js",
    "https://cdn.jsdelivr.net/npm/@openglobus/ext-entity-tree@1.0.1/dist/index.js"
]);
editor.exports.events.on("select", (entity) => tree.exports.addEntity(entity));
```

The control can be used without the extension:

```js
import { EntityTree } from "@openglobus/ext-entity-tree";

globe.planet.addControl(new EntityTree({ entities: layer.getEntities(), entityEditor, visibility: true }));
```

The control adds its styles to the page itself, the og.css of openglobus is still needed.
