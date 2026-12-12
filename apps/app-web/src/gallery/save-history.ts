/**
 * Local choice for writing operation records. Default is on.
 * Unchecking does not delete a record that is already stored.
 */

const STORAGE_KEY = "hcp-save-history";

/** True when autosave should write a draft. First visit is on. */
export function saveHistoryEnabled(): boolean {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    if (value === null) return true;
    return value === "1";
  } catch {
    return true;
  }
}

/** Remembers the checkbox for the next session on this browser. */
export function setSaveHistoryEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // Private mode can refuse the write. The in-memory checkbox still applies this session.
  }
}
