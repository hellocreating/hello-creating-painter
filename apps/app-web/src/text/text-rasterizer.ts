// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Renders an editable `TextLayerMeta` into an RGBA8 `ImageData` buffer aligned
 * to the document size using an offscreen HTML canvas.
 */

import { ensureFontLoaded } from "../fonts/font-store";
import type { TextLayerMeta } from "./text-state";

/** Rasterizes text (with wrapping, alignment, stroke, shadow, and rotation) to `ImageData`. */
export async function rasterizeTextLayer(
  meta: TextLayerMeta,
  docWidth: number,
  docHeight: number,
): Promise<ImageData> {
  const resolvedFamily = await ensureFontLoaded(meta.fontId);
  const family = resolvedFamily ?? meta.fontFamily ?? "sans-serif";
  await document.fonts.ready;

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(docWidth));
  canvas.height = Math.max(1, Math.round(docHeight));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建离屏文字渲染画布");

  ctx.save();
  ctx.translate(meta.x, meta.y);
  ctx.rotate((meta.rotation * Math.PI) / 180);

  const style = meta.italic ? "italic " : "";
  ctx.font = `${style}${meta.fontWeight} ${meta.fontSize}px "${family}", sans-serif`;
  ctx.textBaseline = "top";
  ctx.textAlign = meta.align;
  if ("letterSpacing" in ctx) {
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${meta.letterSpacing}px`;
  }

  const lines = wrapText(ctx, meta.text, Math.max(20, meta.width));
  const linePx = meta.fontSize * meta.lineHeight;
  const totalHeight = lines.length * linePx;
  const anchorX = meta.align === "left" ? -meta.width / 2 : meta.align === "right" ? meta.width / 2 : 0;
  const startY = -totalHeight / 2;

  if (meta.shadowEnabled) {
    ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
    ctx.shadowBlur = Math.max(4, meta.fontSize * 0.15);
    ctx.shadowOffsetY = Math.max(2, meta.fontSize * 0.08);
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const y = startY + i * linePx;
    if (meta.strokeWidth > 0) {
      ctx.lineWidth = meta.strokeWidth * 2;
      ctx.strokeStyle = meta.strokeColor;
      ctx.lineJoin = "round";
      ctx.strokeText(line, anchorX, y);
    }
    ctx.fillStyle = meta.color;
    ctx.fillText(line, anchorX, y);
    if (meta.underline) {
      const w = ctx.measureText(line).width;
      const ux = meta.align === "center" ? anchorX - w / 2 : meta.align === "right" ? anchorX - w : anchorX;
      ctx.fillRect(ux, y + meta.fontSize * 1.05, w, Math.max(1, meta.fontSize * 0.07));
    }
  }
  ctx.restore();
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/** Breaks explicit newlines and wraps lines exceeding `maxWidth`. */
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.split("\n")) {
    if (!paragraph) {
      out.push("");
      continue;
    }
    let line = "";
    for (const ch of paragraph) {
      const next = line + ch;
      if (line && ctx.measureText(next).width > maxWidth) {
        out.push(line);
        line = ch;
      } else {
        line = next;
      }
    }
    out.push(line);
  }
  return out;
}
