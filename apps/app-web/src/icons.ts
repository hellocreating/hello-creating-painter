/**
 * Material Symbols helpers aligned with inkmesh MaterialIcons / tool-registry.
 */

import type { BrushTool } from "@hcp/brush-api";

/** Returns HTML for a Material Symbols Outlined glyph. */
export function iconHtml(name: string, className = ""): string {
  const cls = `material-symbols-outlined${className ? ` ${className}` : ""}`;
  return `<span class="${cls}" aria-hidden="true">${name}</span>`;
}

export type ToolUiMeta = {
  tool: BrushTool;
  icon: string;
  label: string;
  /** Optional shape SVG instead of Material icon. */
  shapeIcon?: "rect" | "ellipse";
  filled?: boolean;
};

/**
 * Still-board tool rail entries (inkmesh subset: brushes, fill, shapes, eyedropper).
 */
export const TOOL_RAIL: ToolUiMeta[] = [
  { tool: "brush", icon: "brush", label: "画笔" },
  { tool: "glow", icon: "flare", label: "光晕笔" },
  { tool: "spray", icon: "blur_on", label: "喷笔" },
  { tool: "eraser", icon: "ink_eraser", label: "橡皮" },
  { tool: "fill", icon: "format_color_fill", label: "油漆桶" },
  { tool: "gradient", icon: "gradient", label: "线性渐变" },
  { tool: "eyedropper", icon: "colorize", label: "吸管" },
  { tool: "line", icon: "timeline", label: "直线" },
  { tool: "rect", icon: "crop_square", label: "矩形", shapeIcon: "rect", filled: true },
  { tool: "ellipse", icon: "circle", label: "圆形", shapeIcon: "ellipse", filled: true },
];

/** Builds a tool-rail button icon (Material or shape SVG). */
export function toolIconHtml(meta: ToolUiMeta): string {
  if (meta.shapeIcon === "rect") {
    return `<span class="tool-shape-icon tool-rail-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="22" height="22"><rect x="5" y="5" width="14" height="14" fill="currentColor"/></svg>
    </span>`;
  }
  if (meta.shapeIcon === "ellipse") {
    return `<span class="tool-shape-icon tool-rail-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="22" height="22"><circle cx="12" cy="12" r="7" fill="currentColor"/></svg>
    </span>`;
  }
  return iconHtml(meta.icon, "tool-rail-icon");
}
