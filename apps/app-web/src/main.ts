/**
 * Web still-board entry: mounts BoardHost with the selected brush engine.
 */

import "./styles.css";
import { mountBoardHost } from "./board-host";
import { engineIdFromLocation } from "./engine-registry";

const root = document.querySelector<HTMLElement>("#app");
if (!root) {
  throw new Error("#app root missing");
}

const engineId = engineIdFromLocation();

mountBoardHost({ root, engineId }).catch((error) => {
  root.textContent = `启动失败：${error instanceof Error ? error.message : String(error)}`;
  console.error(error);
});
