import { CameraLock, EntityGizmo, input, ui, type Entity, type IEntityGizmoParams } from "@openglobus/og";
import { EntityEditorDialog } from "./EntityEditorDialog";
import { addStyle, releaseStyle } from "../style";

export interface IEntityEditorParams extends IEntityGizmoParams {
    visibility?: boolean;
}

/**
 * Entity properties editor. Combines the {@link EntityGizmo} on-map transform mechanism
 * with the "Entity Properties" dialog. Ctrl+click selects the root entity of the clicked one.
 * @class
 * @extends {EntityGizmo}
 */
export class EntityEditor extends EntityGizmo {
    protected _dialog: EntityEditorDialog;
    protected _visibility: boolean;
    protected _cameraLock: CameraLock | null;

    constructor(options: IEntityEditorParams = {}) {
        super({
            name: "EntityEditor",
            selectTarget: (entity) => this._getSelectTarget(entity),
            ...options,
            tools: "full"
        });

        this._dialog = new EntityEditorDialog({
            model: this._scene
        });

        this._visibility = options.visibility || false;

        this._cameraLock = null;

        this.events.on("unselect", this._onUnselectEntity);
    }

    public override oninit() {
        super.oninit();
        addStyle();
        if (this.renderer) {
            this._cameraLock = new CameraLock({ planet: this.planet });
            this.renderer.addControl(this._cameraLock);
            this._dialog.appendTo(this.renderer.getUIContainer());
            if (this._visibility) {
                this._dialog.show();
            }
        }
    }

    public override ondeactivate() {
        super.ondeactivate();
        this._dialog.hide();
    }

    public override onremove() {
        super.onremove();
        this._dialog.remove();
        this._cameraLock?.remove();
        this._cameraLock = null;
        if (this._initialized) {
            releaseStyle();
        }
    }

    protected _getSelectTarget(entity: Entity): Entity {
        if (this._scene.readyToEdit(entity) && this.renderer!.events.isKeyPressed(input.KEY_CTRL)) {
            return entity.rootEntity;
        }
        return entity;
    }

    protected _onUnselectEntity = () => {
        if (!this._visibility) {
            this._dialog.hide();
        }
    };

    /** Shows the dialog, it stays open when nothing is selected. */
    public show(): void {
        this._visibility = true;
        this._dialog.show();
    }

    public positionDialogLeftOf(anchor: ui.Dialog<unknown>): void {
        this._dialog.positionNearElementOnFirstOpen(anchor.el);
    }
}
