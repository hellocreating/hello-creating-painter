/**
 * Bridge between the Vue workspace components and the imperative board
 * controller (board-host.ts). The App creates one bridge per board session,
 * passes it to BoardView as a prop and to mountBoardHost as an option:
 * components read the reactive `ui`, the controller fills `actions`, and
 * each Vue surface registers its imperative handle in `apis` on mount.
 */
import { reactive } from "vue";
import { getToolGroups, resolveActiveEntryId, resolveGroupEntryId } from "../tools/tool-set";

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
  });

  /** Filled by the controller; components tolerate them being absent early. */
  const actions = {
    selectEntry: undefined as ((entryId: string) => void) | undefined,
    applySize: undefined as ((size: number) => void) | undefined,
    importBrushes: undefined as (() => void) | undefined,
    exportBrushes: undefined as ((entryIds: string[]) => Promise<void>) | undefined,
  };

  /** Vue surfaces register here so the controller can steer them. */
  const apis = {
    rail: undefined as RailApi | undefined,
    library: undefined as LibraryApi | undefined,
  };

  return { ui, actions, apis };
}

export type BoardBridge = ReturnType<typeof createBoardBridge>;
