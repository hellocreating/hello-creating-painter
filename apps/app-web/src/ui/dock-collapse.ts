/**
 * Still-image dock collapse. The left tool rail and the right panel fold to a
 * strip, and that choice is remembered for the still studio only.
 */

const STORAGE_KEY = "hcp-studio-still";

type StillStudio = {
  leftCollapsed: boolean;
  rightCollapsed: boolean;
};

/** Reads the remembered still-studio fold, or both docks open. */
function readStudio(): StillStudio {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { leftCollapsed: false, rightCollapsed: false };
    const parsed = JSON.parse(raw) as Partial<StillStudio>;
    return {
      leftCollapsed: parsed.leftCollapsed === true,
      rightCollapsed: parsed.rightCollapsed === true,
    };
  } catch {
    return { leftCollapsed: false, rightCollapsed: false };
  }
}

/** Persists the fold. Private mode keeps it only on the element. */
function writeStudio(state: StillStudio): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // The attributes still apply for this session.
  }
}

/** Updates one collapse button so its label matches the side it will reveal. */
function syncButton(
  button: HTMLButtonElement | null,
  side: "left" | "right",
  collapsed: boolean,
): void {
  if (!button) return;
  const label =
    side === "left"
      ? collapsed
        ? "展开工具轨"
        : "收起工具轨"
      : collapsed
        ? "展开右栏"
        : "收起右栏";
  button.setAttribute("aria-label", label);
  button.title = label;
  button.setAttribute("aria-expanded", collapsed ? "false" : "true");
  const icon = button.querySelector(".dock-collapse-icon");
  if (icon) {
    icon.textContent =
      side === "left"
        ? collapsed
          ? "chevron_right"
          : "chevron_left"
        : collapsed
          ? "chevron_left"
          : "chevron_right";
  }
}

/** Writes the attributes the workspace grid reads, and refreshes both buttons. */
function applyStudio(workspace: HTMLElement, state: StillStudio): void {
  workspace.dataset.dockLeft = state.leftCollapsed ? "collapsed" : "open";
  workspace.dataset.dockRight = state.rightCollapsed ? "collapsed" : "open";
  syncButton(
    workspace.querySelector<HTMLButtonElement>('[data-dock-collapse="left"]'),
    "left",
    state.leftCollapsed,
  );
  syncButton(
    workspace.querySelector<HTMLButtonElement>('[data-dock-collapse="right"]'),
    "right",
    state.rightCollapsed,
  );
}

/**
 * Applies the remembered fold and toggles it from the dock buttons.
 * `onToggle` runs after a user click so the canvas can measure the new stage.
 */
export function mountDockCollapse(workspace: HTMLElement, onToggle: () => void): () => void {
  let state = readStudio();
  applyStudio(workspace, state);

  /** Flips the dock named on the clicked button and asks the host to refit. */
  const onClick = (event: MouseEvent): void => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>(
      "[data-dock-collapse]",
    );
    if (!button || !workspace.contains(button)) return;
    const side = button.dataset.dockCollapse;
    if (side === "left") state = { ...state, leftCollapsed: !state.leftCollapsed };
    else if (side === "right") state = { ...state, rightCollapsed: !state.rightCollapsed };
    else return;
    writeStudio(state);
    applyStudio(workspace, state);
    onToggle();
  };

  workspace.addEventListener("click", onClick);
  return () => workspace.removeEventListener("click", onClick);
}
