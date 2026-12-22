import { afterEach, describe, expect, test, vi } from "vitest";
import { DragAndDrop } from "../src/DragAndDrop";

function createLayer(isImagery, added) {
    return {
        removed: false,
        flewOnPlanet: null,
        flyExtent() {
            this.flewOnPlanet = added.includes(this);
        },
        whenReady: () => Promise.resolve({ crsCode: 4326, crsResolved: true, isImagery }),
        remove() {
            this.removed = true;
            return this;
        }
    };
}

function createTerrain(planet) {
    return {
        flewWhenActive: null,
        flyExtent() {
            this.flewWhenActive = planet.terrain === this;
        },
        whenReady: () => Promise.resolve(),
        reader: {
            destroy() {}
        }
    };
}

// The layers and terrains are stubbed: a real one needs a GeoTIFF to parse. Resolving the projection of a
// source belongs to the layer, see GeoTIFFLayer.projection.test.js.
function setup({ isImagery = false } = {}) {
    const created = [];
    const terrains = [];
    const added = [];
    const baseTerrain = { name: "base" };

    const control = new DragAndDrop();
    control.renderer = { getUIContainer: () => document.body };
    control.planet = {
        terrain: baseTerrain,
        removed: [],
        addLayer: (layer) => added.push(layer),
        setTerrain(terrain) {
            this.terrain = terrain;
        },
        removeTerrain(terrain) {
            this.removed.push(terrain);
        }
    };
    control._createTiffLayer = () => {
        const layer = createLayer(isImagery, added);
        created.push(layer);
        return layer;
    };
    control._createTiffTerrain = () => {
        const terrain = createTerrain(control.planet);
        terrains.push(terrain);
        return terrain;
    };

    return { control, created, terrains, added, baseTerrain };
}

const dialogs = () => document.querySelectorAll(".og-geotiff-type");

async function waitDialog() {
    await vi.waitFor(() => expect(dialogs().length).toBe(1));
    return dialogs()[0];
}

async function clickButton(text) {
    const dialog = await waitDialog();
    const buttons = Array.from(dialog.querySelectorAll(".og-geotiff-type__button"));
    buttons.find((b) => b.textContent.trim() === text).click();
}

afterEach(() => {
    document.body.innerHTML = "";
});

describe("DragAndDrop placing a raster", () => {
    test("an image is placed as a layer without a question", async () => {
        const { control, created, added } = setup({ isImagery: true });

        await control._addTiff(new File([], "raster.tif"));

        expect(dialogs().length).toBe(0);
        expect(created.length).toBe(1);
        expect(added).toEqual([created[0]]);
        expect(control.tiffLayers).toEqual([created[0]]);
    });

    test("a raster that cannot be read is not left on the planet", async () => {
        const { control, added } = setup();
        const broken = [];
        control._createTiffLayer = () => {
            const layer = createLayer(false, added);
            layer.whenReady = () => Promise.reject(new Error("not a GeoTIFF"));
            broken.push(layer);
            return layer;
        };

        await expect(control._addTiff(new File([], "broken.tif"))).rejects.toThrow("not a GeoTIFF");

        expect(dialogs().length).toBe(0);
        expect(broken[0].removed).toBe(true);
        expect(broken[0].flewOnPlanet).toBeNull();
        expect(added).toEqual([]);
        expect(control.tiffLayers).toEqual([]);
    });
});

describe("DragAndDrop flying to a GeoTIFF", () => {
    test("an image flies once it is on the planet", async () => {
        const { control, created } = setup({ isImagery: true });

        await control._addTiff(new File([], "raster.tif"));

        expect(created[0].flewOnPlanet).toBe(true);
    });

    test("the layer answer flies to the layer", async () => {
        const { control, created } = setup();

        const done = control._addTiff(new File([], "dem.tif"));
        await clickButton("Layer");
        await done;

        expect(created[0].flewOnPlanet).toBe(true);
    });

    test("the terrain answer flies once the new terrain is active", async () => {
        const { control, created, terrains } = setup();

        const done = control._addTiff(new File([], "dem.tif"));
        await clickButton("Terrain");
        await done;

        expect(terrains[0].flewWhenActive).toBe(true);
        expect(created[0].flewOnPlanet).toBeNull();
    });

    test("closing the dialog does not fly", async () => {
        const { control, created } = setup();

        const done = control._addTiff(new File([], "dem.tif"));
        const dialog = await waitDialog();
        dialog.querySelector(".og-ddialog-header__buttons .og-button").click();
        await done;

        expect(created[0].flewOnPlanet).toBeNull();
    });
});

describe("DragAndDrop asking about a GeoTIFF", () => {
    test("the layer answer places the raster", async () => {
        const { control, created, added, terrains, baseTerrain } = setup();

        const done = control._addTiff(new File([], "dem.tif"));
        await clickButton("Layer");
        await done;

        expect(added).toEqual([created[0]]);
        expect(created[0].removed).toBe(false);
        expect(terrains).toEqual([]);
        expect(control.planet.terrain).toBe(baseTerrain);
        expect(dialogs().length).toBe(0);
    });

    test("the terrain answer activates a new terrain and drops the layer", async () => {
        const { control, created, added, terrains } = setup();

        const done = control._addTiff(new File([], "dem.tif"));
        await clickButton("Terrain");
        await done;

        expect(terrains.length).toBe(1);
        expect(control.planet.terrain).toBe(terrains[0]);
        expect(control.tiffTerrains).toEqual([terrains[0]]);
        expect(created[0].removed).toBe(true);
        expect(added).toEqual([]);
        expect(control.tiffLayers).toEqual([]);
        expect(dialogs().length).toBe(0);
    });

    test("closing the dialog adds nothing", async () => {
        const { control, created, added, terrains, baseTerrain } = setup();

        const done = control._addTiff(new File([], "dem.tif"));
        const dialog = await waitDialog();
        dialog.querySelector(".og-ddialog-header__buttons .og-button").click();
        await done;

        expect(created[0].removed).toBe(true);
        expect(added).toEqual([]);
        expect(terrains).toEqual([]);
        expect(control.planet.terrain).toBe(baseTerrain);
    });

    test("several files are asked one by one", async () => {
        const { control, added, terrains } = setup();

        const first = control._addTiff(new File([], "first.tif"));
        const second = control._addTiff(new File([], "second.tif"));

        const dialog = await waitDialog();
        expect(dialog.querySelector(".og-geotiff-type__file").textContent).toBe("first.tif");
        await clickButton("Layer");
        await first;

        await vi.waitFor(() =>
            expect(document.querySelector(".og-geotiff-type__file")?.textContent).toBe("second.tif")
        );
        expect(dialogs().length).toBe(1);
        await clickButton("Terrain");
        await second;

        expect(added.length).toBe(1);
        expect(terrains.length).toBe(1);
    });

    test("a file name is shown as a text", async () => {
        const { control } = setup();
        const name = "<img src=x onerror=alert(1)>.tif";

        const done = control._addTiff(new File([], name));
        const dialog = await waitDialog();

        expect(dialog.querySelector("img")).toBeNull();
        expect(dialog.querySelector(".og-geotiff-type__file").textContent).toBe(name);

        await clickButton("Layer");
        await done;
    });

    test("a terrain name has no markup", async () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});

        const terrain = new DragAndDrop()._createTiffTerrain(new File([], `<b>dem"&'.tif`));

        expect(terrain.name).toBe("bdem");

        // An empty file is not a GeoTIFF
        await expect(terrain.whenReady()).rejects.toThrow();
        error.mockRestore();
    });
});

describe("DragAndDrop removed with dropped terrains", () => {
    async function addTerrain(control, name) {
        const done = control._addTiff(new File([], name));
        await clickButton("Terrain");
        await done;
    }

    function stubLayers(control) {
        control.geoObjectsLayer.remove = () => {};
        control.markersLayer.remove = () => {};
    }

    test("the terrain the planet had is brought back", async () => {
        const { control, terrains, baseTerrain } = setup();
        stubLayers(control);

        await addTerrain(control, "first.tif");
        await addTerrain(control, "second.tif");

        const destroy = vi.spyOn(terrains[0].reader, "destroy");

        control.onremove();

        expect(control.planet.terrain).toBe(baseTerrain);
        expect(control.planet.removed).toEqual(terrains);
        expect(destroy).toHaveBeenCalled();
        expect(control.tiffTerrains).toEqual([]);
    });

    test("a terrain chosen after the drop stays active", async () => {
        const { control } = setup();
        stubLayers(control);
        const chosen = { name: "chosen" };

        await addTerrain(control, "dem.tif");
        control.planet.setTerrain(chosen);

        control.onremove();

        expect(control.planet.terrain).toBe(chosen);
    });

    test("an open question is closed and adds nothing", async () => {
        const { control, created, added } = setup();
        stubLayers(control);

        const done = control._addTiff(new File([], "dem.tif"));
        await waitDialog();

        control.onremove();
        await done;

        expect(dialogs().length).toBe(0);
        expect(created[0].removed).toBe(true);
        expect(added).toEqual([]);
    });
});

describe("DragAndDrop selects a dropped model", () => {
    const entity = {};

    test("in the editor found on the renderer", () => {
        const selectEntity = vi.fn();
        const control = new DragAndDrop();
        control.renderer = { controls: { EntityEditor: { selectEntity } } };
        control._selectEntity(entity);
        expect(selectEntity).toHaveBeenCalledWith(entity);
    });

    test("in the editor given in the options", () => {
        const selectEntity = vi.fn();
        const control = new DragAndDrop({ entityEditor: { selectEntity } });
        control.renderer = { controls: {} };
        control._selectEntity(entity);
        expect(selectEntity).toHaveBeenCalledWith(entity);
    });

    test("without an editor", () => {
        const control = new DragAndDrop();
        control.renderer = { controls: {} };
        expect(() => control._selectEntity(entity)).not.toThrow();
    });
});

describe("DragAndDrop with onDrop", () => {
    const lonLat = { lon: 10, lat: 20, height: 0 };
    const file = (name) => new File([], name);

    function setupDrop(options, point = lonLat) {
        const container = document.createElement("div");
        document.body.appendChild(container);

        const control = new DragAndDrop(options);
        control.planet = {
            addLayer: vi.fn(),
            addLayers: vi.fn(),
            setTerrain: vi.fn(),
            removeTerrain: vi.fn(),
            getLonLatFromPixelTerrain: vi.fn(() => point || undefined)
        };
        const renderer = {
            controls: {},
            isInitialized: () => true,
            getInnerContainer: () => container,
            getUIContainer: () => document.body,
            handler: { pixelRatio: 2, canvas: { getBoundingClientRect: () => ({ left: 5, top: 10 }) } }
        };
        control.addTo(renderer);

        function dispatch(type, files) {
            const e = new Event(type, { cancelable: true });
            e.clientX = 15;
            e.clientY = 30;
            e.dataTransfer = { files, dropEffect: "none" };
            container.dispatchEvent(e);
            return e;
        }

        return { control, drop: (...files) => dispatch("drop", files), dragOver: () => dispatch("dragover", []) };
    }

    // Lets a call that should not happen show itself
    const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

    function expectUntouched(control) {
        expect(control.planet.addLayer).not.toHaveBeenCalled();
        expect(control.planet.addLayers).not.toHaveBeenCalled();
        expect(control.planet.setTerrain).not.toHaveBeenCalled();
        expect(control.geoObjectsLayer.getEntities()).toEqual([]);
        expect(control.markersLayer.getEntities()).toEqual([]);
        expect(control.tiffLayers).toEqual([]);
        expect(control.tiffTerrains).toEqual([]);
    }

    async function closeDialog() {
        const dialog = await waitDialog();
        dialog.querySelector(".og-ddialog-header__buttons .og-button").click();
    }

    test("adds no layers at init", () => {
        const { control } = setupDrop({ onDrop: vi.fn() });
        expectUntouched(control);
    });

    test("dragover allows a copy", () => {
        const { dragOver } = setupDrop({ onDrop: vi.fn() });
        const e = dragOver();
        expect(e.defaultPrevented).toBe(true);
        expect(e.dataTransfer.dropEffect).toBe("copy");
    });

    test("passes models and images in one call, in the drop order", async () => {
        const onDrop = vi.fn();
        const { control, drop } = setupDrop({ onDrop });
        const [png, glb, gltf] = [file("a.PNG"), file("b.glb"), file("c.gltf")];

        expect(drop(png, glb, gltf).defaultPrevented).toBe(true);
        await settle();

        expect(onDrop.mock.calls).toEqual([
            [
                [
                    { kind: "image", file: png, lonLat },
                    { kind: "model", file: glb, lonLat },
                    { kind: "model", file: gltf, lonLat }
                ],
                { unsupported: [] }
            ]
        ]);
        expect(onDrop.mock.calls[0][0].map((f) => f.file.name)).toEqual(["a.PNG", "b.glb", "c.gltf"]);
        const px = control.planet.getLonLatFromPixelTerrain.mock.calls[0][0];
        expect([px.x, px.y]).toEqual([20, 40]);
        expectUntouched(control);
    });

    test("is called for each drop", async () => {
        const onDrop = vi.fn();
        const { drop } = setupDrop({ onDrop });
        drop(file("a.glb"));
        drop(file("b.glb"));
        await settle();
        expect(onDrop).toHaveBeenCalledTimes(2);
    });

    test("pairs an obj with the mtl", async () => {
        const onDrop = vi.fn();
        const { control, drop } = setupDrop({ onDrop });
        const [mtl, obj] = [file("a.mtl"), file("a.obj")];

        drop(mtl, obj);
        await settle();

        const [files, info] = onDrop.mock.calls[0];
        expect(files.length).toBe(1);
        expect(files[0].file).toBe(obj);
        expect(files[0].mtlFile).toBe(mtl);
        expect(info.unsupported).toEqual([]);
        expectUntouched(control);
    });

    test("an obj without an mtl has null", async () => {
        const onDrop = vi.fn();
        const { drop } = setupDrop({ onDrop });
        drop(file("a.obj"));
        await settle();
        expect(onDrop.mock.calls[0][0][0].mtlFile).toBeNull();
    });

    test("lists unsupported files and an mtl without an obj", async () => {
        const onDrop = vi.fn();
        const { drop } = setupDrop({ onDrop });
        const [txt, mtl] = [file("a.txt"), file("a.mtl")];

        drop(txt, mtl);
        await settle();

        expect(onDrop).toHaveBeenCalledTimes(1);
        const [files, info] = onDrop.mock.calls[0];
        expect(files).toEqual([]);
        expect(info.unsupported.length).toBe(2);
        expect(info.unsupported[0]).toBe(txt);
        expect(info.unsupported[1]).toBe(mtl);
    });

    test("waits for all GeoTIFF answers and keeps the drop order", async () => {
        const onDrop = vi.fn();
        const { control, drop } = setupDrop({ onDrop });
        const [first, glb, second] = [file("first.tif"), file("a.glb"), file("second.tiff")];

        drop(first, glb, second);
        await clickButton("Layer");
        await vi.waitFor(() =>
            expect(document.querySelector(".og-geotiff-type__file")?.textContent).toBe("second.tiff")
        );
        await settle();
        expect(onDrop).not.toHaveBeenCalled();
        await clickButton("Terrain");
        await settle();

        expect(onDrop).toHaveBeenCalledTimes(1);
        const files = onDrop.mock.calls[0][0];
        expect(files.map((f) => f.file.name)).toEqual(["first.tif", "a.glb", "second.tiff"]);
        expect(files.map((f) => f.tiffType)).toEqual(["layer", undefined, "terrain"]);
        expectUntouched(control);
    });

    test("leaves out a GeoTIFF whose dialog is closed", async () => {
        const onDrop = vi.fn();
        const { control, drop } = setupDrop({ onDrop });

        drop(file("dem.tif"), file("a.glb"));
        await closeDialog();
        await settle();

        expect(onDrop).toHaveBeenCalledTimes(1);
        expect(onDrop.mock.calls[0][0].map((f) => f.file.name)).toEqual(["a.glb"]);
        expect(onDrop.mock.calls[0][1].unsupported).toEqual([]);
        expectUntouched(control);
    });

    test("is not called when there is nothing to pass", async () => {
        const onDrop = vi.fn();
        const { drop } = setupDrop({ onDrop });

        drop();
        drop(file("dem.tif"));
        await closeDialog();
        await settle();

        expect(onDrop).not.toHaveBeenCalled();
    });

    test("lonLat is null off the globe", async () => {
        const onDrop = vi.fn();
        const { drop } = setupDrop({ onDrop }, null);
        drop(file("a.glb"));
        await settle();
        expect(onDrop.mock.calls[0][0][0].lonLat).toBeNull();
    });

    test("is not called once the control is removed", async () => {
        const onDrop = vi.fn();
        const { control, drop } = setupDrop({ onDrop });

        drop(file("dem.tif"), file("a.glb"));
        await waitDialog();
        control.remove();
        await settle();

        expect(dialogs().length).toBe(0);
        expect(onDrop).not.toHaveBeenCalled();
        expectUntouched(control);
    });

    test("without onDrop the control adds the files itself", () => {
        const { control, drop } = setupDrop();
        expect(control.planet.addLayers).toHaveBeenCalledWith([control.geoObjectsLayer, control.markersLayer]);

        control.addFiles = vi.fn();
        const [glb, txt] = [file("a.glb"), file("a.txt")];
        drop(glb, txt);

        expect(control.addFiles).toHaveBeenCalledTimes(1);
        const [files, point] = control.addFiles.mock.calls[0];
        expect(files[0]).toBe(glb);
        expect(files[1]).toBe(txt);
        expect(point).toBe(lonLat);
    });
});
