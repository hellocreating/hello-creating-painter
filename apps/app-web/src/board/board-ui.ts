/**
 * Bridge between the Vue workspace components and the imperative board
 * controller (board-host.ts). The App creates one bridge per board session,
 * passes it to BoardView as a prop and to mountBoardHost as an option:
 * components read the reactive `ui`, the controller fills `actions`, and
 * each Vue surface registers its imperative handle in `apis` on mount.
 */
import { reactive } from "vue";
import { getToolGroups, resolveActiveEntryId, resolveGroupEntryId } from "../tools/tool-set";
import type { LayerOps, LayerPanelCapabilities, LayerView } from "../layers/layer-types";

/** Imperative surface of the Vue tool rail, used by the chrome shelf. */
export type RailApi = {
  /** Opens a group's flyout next to `anchor` (or the rail cell). */
  open(groupId: string, anchor?: HTMLElement): void;
  close(): void;
};

/** Imperative surface of the Vue brush library. */
export type LibraryApi = {
  open(): void;
  close(): void;
  toggle(): void;
  /** Opens in multi-select mode so a subset can be exported. */
  startExport(): void;
  /** Repaints cards after a brush package is imported. */
  refresh(): void;
};

/** Imperative surface of one Vue layer strip (dock pane or mobile drawer). */
export type LayerStripApi = {
  /** Closes the floating layer menu, e.g. when its drawer collapses. */
  closeDetail(): void;
};

/** Builds a fresh bridge; called every time a board session opens. */
export function createBoardBridge() {
  const ui = reactive({
    /** Entry currently driving the engine; rail and flyouts highlight it. */
    activeEntryId: resolveActiveEntryId(),
    /** Remembered entry per group, mirrored from tool-store by the controller. */
    groupEntries: Object.fromEntries(
      getToolGroups().map((group) => [group.id, resolveGroupEntryId(group.id)]),
    ) as Record<string, string>,
    /** Brush diameter in px; the dock slider writes, the engine reads. */
    brushSize: 8,
    /** Bumped when `.abcbru` presets register, so rail/library re-derive. */
    presetsVersion: 0,
    /** Layer snapshot (bottom → top) the strips render; the controller pushes. */
    layers: [] as LayerView[],
    activeLayerId: "",
    /** Active layer's strokes currently target its mask. */
    maskEditing: false,
    /** Engine features the strips may use, refreshed with every snapshot. */
    layerCaps: { groups: false, blend: false, masks: false } as LayerPanelCapabilities,
  });

  /**
   * Filled by the controller; components tolerate them being absent early.
   * Reactive so computeds re-evaluate once the assignments land.
   */
  const actions = reactive({
    selectEntry: undefined as ((entryId: string) => void) | undefined,
    applySize: undefined as ((size: number) => void) | undefined,
    importBrushes: undefined as (() => void) | undefined,
    exportBrushes: undefined as ((entryIds: string[]) => Promise<void>) | undefined,
    /** Layer intents; assigned once by the controller, shared by both strips. */
    layers: undefined as LayerOps | undefined,
  });

  /** Vue surfaces register here so the controller can steer them. */
  const apis = reactive({
    rail: undefined as RailApi | undefined,
    library: undefined as LibraryApi | undefined,
    /** Every mounted layer strip; both detail menus close together. */
    layerStrips: [] as LayerStripApi[],
  });

  return { ui, actions, apis };
}

export type BoardBridge = ReturnType<typeof createBoardBridge>;
