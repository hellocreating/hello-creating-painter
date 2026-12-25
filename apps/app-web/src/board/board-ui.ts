// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Bridge between the Vue workspace components and the imperative board
 * controller (board-host.ts). The App creates one bridge per board session,
 * passes it to BoardView as a prop and to mountBoardHost as an option:
 * components read the reactive `ui`, the controller fills `actions`, and
 * each Vue surface registers its imperative handle in `apis` on mount.
 */
import { reactive } from "vue";
import type { SelectionMode } from "@hcp/brush-api";
import { getToolGroups, resolveActiveEntryId, resolveGroupEntryId } from "../tools/tool-set";
import type { LayerOps, LayerPanelCapabilities, LayerView } from "../layers/layer-types";
import type { FilterId, FilterParamState } from "../layers/filter-catalog";
import {
  loadMode,
  loadPopupShape,
  type ColorPickerMode,
  type PopupPickerShape,
} from "../color/color-settings";
import type { ColorPairSnapshot, ColorSlot } from "../color/color-pair-state";
import {
  loadToolbarLayout,
  type ToolbarPlacement,
  type TopToolbarDirection,
} from "../chrome/toolbar-layout";

const SELECTION_MODE_KEY = "hcp-selection-mode-v1";

/** Reads the remembered selection mode. Unknown or blocked storage falls back to replace. */
function loadSelectionMode(): SelectionMode {
  try {
    const raw = window.localStorage.getItem(SELECTION_MODE_KEY);
    if (raw === "add" || raw === "subtract" || raw === "intersect" || raw === "replace") {
      return raw;
    }
  } catch {
    // Private mode can block storage; the session default still works.
  }
  return "replace";
}

/** Persists the selection mode; storage failures keep the in-memory value. */
export function storeSelectionMode(mode: SelectionMode): void {
  try {
    window.localStorage.setItem(SELECTION_MODE_KEY, mode);
  } catch {
    // The in-memory value still applies until reload.
  }
}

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

/** Imperative surface of the Vue brush parameter panel. */
export type BrushParamsApi = {
  open(): void;
  close(): void;
  toggle(): void;
  isOpen(): boolean;
  /** Re-measures placement when the brush library opens or closes. */
  reposition(): void;
};

/** Imperative surface of one Vue layer strip (dock pane or mobile drawer). */
export type LayerStripApi = {
  /** Closes the floating layer menu, e.g. when its drawer collapses. */
  closeDetail(): void;
};

/** Live filter picker and parameter-bar state owned by the board controller. */
export type FilterUiState = {
  listOpen: boolean;
  layerId: string;
  activeId: FilterId | null;
  previewOn: boolean;
  sessionOpen: boolean;
  confirmEnabled: boolean;
  params: FilterParamState | null;
};

/** Filter intents the Vue surfaces send back to the board controller. */
export type FilterOps = {
  openList(layerId: string): void;
  closeList(): void;
  pick(id: FilterId): Promise<void>;
  setValues(values: FilterParamState): void;
  setPreview(on: boolean): void;
  openLayers(): void;
  confirm(): void;
  cancel(): void;
};

/** Imperative surface of the radial palette. */
export type PopupApi = {
  isOpen(): boolean;
  close(): void;
  /** Opens the palette at a client point. Ignored while a stroke is in flight. */
  openAt(clientX: number, clientY: number): void;
};

/** Imperative surface of the mobile colour floater (puck + sheet). */
export type MobilePaletteApi = {
  open(): void;
  close(): void;
  toggle(): void;
  isOpen(): boolean;
};

/** Imperative surface of the mobile layer drawer. */
export type LayerDrawerApi = {
  /** Shows the drawer; `pinned` keeps it open after a selection. */
  open(pinned: boolean): void;
  close(): void;
  isOpen(): boolean;
  isPinned(): boolean;
  /** Called after a layer is picked; closes only when not pinned. */
  notifySelection(): void;
};

/** Widget intents on the chrome rail that only the controller can resolve. */
export type ChromeOps = {
  /** Opens the colour surface for the current chrome: floater or right dock. */
  openColor(): void;
  /** Opens the layer surface for the current chrome: drawer or right dock. */
  openLayers(): void;
  /** Enters or leaves layout-edit mode (reorder/shelve chrome buttons). */
  setLayoutEdit(on: boolean): void;
  /** Switches float chrome between the left rail and Procreate-style top bar. */
  setToolbarPlacement(placement: ToolbarPlacement): void;
  /** Switches tool flow direction inside the top toolbar (`ltr` or `rtl`). */
  setTopToolbarDirection(dir: TopToolbarDirection): void;
};

/** Colour intents the controller fills once, shared by every Vue surface. */
export type ColorOps = {
  /** Switches which fg/bg slot the pickers edit. */
  selectSlot(slot: ColorSlot): void;
  /** Exchanges foreground and background. */
  swap(): void;
  /** Live drag from any picker surface: writes the active slot + engine. */
  pick(hex: string): void;
  /** A settled pick: pushes the hex into the recent ring. */
  commit(hex: string): void;
  /** A recent swatch: applies it to the active slot and re-pushes it. */
  pickRecent(hex: string): void;
  clearRecent(): void;
  /** Applies a picker mode to every surface and persists the preference. */
  setMode(mode: ColorPickerMode): void;
  /** Applies the radial-popup center shape and persists the preference. */
  setPopupShape(shape: PopupPickerShape): void;
};

/** Builds a fresh bridge; called every time a board session opens. */
export function createBoardBridge() {
  const initialToolbarLayout = loadToolbarLayout();
  const ui = reactive({
    /** Entry currently driving the engine; rail and flyouts highlight it. */
    activeEntryId: resolveActiveEntryId(),
    /** Remembered entry per group, mirrored from tool-store by the controller. */
    groupEntries: Object.fromEntries(
      getToolGroups().map((group) => [group.id, resolveGroupEntryId(group.id)]),
    ) as Record<string, string>,
    /** Brush diameter in px; the dock slider writes, the engine reads. */
    brushSize: 8,
    /** Brush stroke opacity in 0.01–1; mirrored between O slider, params panel, and engine. */
    brushOpacity: 1,
    /** Whether the brush parameter panel is currently visible. */
    brushParamsOpen: false,
    /** Fill and magic-wand colour distance, 1–255. */
    tolerance: 32,
    /** True when fill and magic wand sample every visible layer. Default is the current layer. */
    sampleAllLayers: false,
    /** How the next selection gesture combines with the current selection. */
    selectionMode: loadSelectionMode(),
    /** Bumped when `.abcbru` presets register, so rail/library re-derive. */
    presetsVersion: 0,
    /** Layer snapshot (bottom → top) the strips render; the controller pushes. */
    layers: [] as LayerView[],
    activeLayerId: "",
    /** Active layer's strokes currently target its mask. */
    maskEditing: false,
    /** Engine features the strips may use, refreshed with every snapshot. */
    layerCaps: { groups: false, blend: false, masks: false } as LayerPanelCapabilities,
    /** Fg/bg pair + the slot the pickers edit; the controller pushes snapshots. */
    colorPair: {
      foreground: "#111827",
      background: "#ffffff",
      activeSlot: "fg",
      activeColor: "#111827",
    } as ColorPairSnapshot,
    /** Picker mode shared by dock picker and mobile sheet (not the popup center). */
    pickerMode: loadMode("hsv") as ColorPickerMode,
    /** Central widget in the right-click radial palette: square / circle / triangle. */
    popupPickerShape: loadPopupShape("square") as PopupPickerShape,
    /** Recent colors in display order, mirrored from the RecentColors model. */
    recentColors: [] as string[],
    /** Layout-edit mode: chrome buttons reorder/shelve, painting stays locked. */
    layoutEdit: false,
    /** Filter list / parameter bar. Null fields mean no filter is being edited. */
    filterUi: {
      listOpen: false,
      layerId: "",
      activeId: null,
      previewOn: true,
      sessionOpen: false,
      confirmEnabled: false,
      params: null,
    } as FilterUiState,
    /** Float chrome toolbar placement: `left` rail or Procreate-style `top` bar. */
    toolbarPlacement: initialToolbarLayout.placement as ToolbarPlacement,
    /** Tool button flow inside top toolbar mode. */
    topToolbarDirection: initialToolbarLayout.topDirection as TopToolbarDirection,
  });

  /**
   * Filled by the controller; components tolerate them being absent early.
   * Reactive so computeds re-evaluate once the assignments land.
   */
  const actions = reactive({
    selectEntry: undefined as ((entryId: string) => void) | undefined,
    applySize: undefined as ((size: number) => void) | undefined,
    /** Writes brush stroke opacity (0.01–1) into the engine and edge slider. */
    applyOpacity: undefined as ((opacity: number) => void) | undefined,
    /** Writes fill / wand tolerance (1–255) into the engine. */
    applyTolerance: undefined as ((tolerance: number) => void) | undefined,
    /** Switches fill / wand sampling between the current layer and every visible layer. */
    applySampleAllLayers: undefined as ((allLayers: boolean) => void) | undefined,
    /** Writes the next selection gesture's combine mode. */
    applySelectionMode: undefined as ((mode: SelectionMode) => void) | undefined,
    /** Selects the whole canvas. */
    selectAll: undefined as (() => void) | undefined,
    /** Undoes one step. Used by the customizable canvas corners. */
    undo: undefined as (() => void) | undefined,
    /** Redoes one step. Used by the customizable canvas corners. */
    redo: undefined as (() => void) | undefined,
    /** Switches between the last brush and the last eraser. */
    toggleBrushEraser: undefined as (() => void) | undefined,
    importBrushes: undefined as (() => void) | undefined,
    exportBrushes: undefined as ((entryIds: string[]) => Promise<void>) | undefined,
    /** Layer intents; assigned once by the controller, shared by both strips. */
    layers: undefined as LayerOps | undefined,
    /** Colour intents; assigned once by the controller, shared by all pickers. */
    color: undefined as ColorOps | undefined,
    /** Chrome rail widget intents; assigned once by the controller. */
    chrome: undefined as ChromeOps | undefined,
    /** Layer-filter list and parameter bar; assigned once by the controller. */
    filters: undefined as FilterOps | undefined,
  });

  /** Vue surfaces register here so the controller can steer them. */
  const apis = reactive({
    rail: undefined as RailApi | undefined,
    library: undefined as LibraryApi | undefined,
    /** Floating brush parameter panel; registered by BrushParamsPanel.vue. */
    brushParams: undefined as BrushParamsApi | undefined,
    /** Every mounted layer strip; both detail menus close together. */
    layerStrips: [] as LayerStripApi[],
    /** Right-click radial palette; registered by PopupPalette.vue. */
    popup: undefined as PopupApi | undefined,
    /** Mobile colour floater; registered by MobilePalette.vue. */
    mobilePalette: undefined as MobilePaletteApi | undefined,
    /** Mobile layer drawer; registered by MobileLayers.vue. */
    layerDrawer: undefined as LayerDrawerApi | undefined,
  });

  /**
   * Imperative predicates and callbacks the controller fills and Vue surfaces
   * read live. Plain object: callers invoke them, nothing derives from them.
   */
  const hooks = {
    /** True while a stroke is in flight or a viewport tool owns the stage. */
    isDrawing: () => false,
    /** Floater/drawer open transitions; the controller runs mutual exclusion. */
    onMobilePaletteChange: undefined as ((open: boolean) => void) | undefined,
    onLayerDrawerChange: undefined as ((open: boolean) => void) | undefined,
  };

  return { ui, actions, apis, hooks };
}

export type BoardBridge = ReturnType<typeof createBoardBridge>;
