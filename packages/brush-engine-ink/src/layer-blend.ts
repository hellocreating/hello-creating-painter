/**
 * Blend-mode shim over the vendored layer compositor.
 *
 * The vendor's `_compositePaintLayer` hardcodes `source-over` when it draws the
 * finished layer onto the stack, so a layer cannot choose a blend mode there.
 * Rewriting the vendored file is an option, but that file is an unmodified copy
 * of upstream inkmesh (see `ATTRIBUTION.md`), and keeping it byte-identical is
 * what makes re-vendoring a diff we can read. So the behaviour is added here
 * instead: the method is wrapped once and, for non-normal layers, the
 * destination context is proxied so the single `source-over` assignment it makes
 * becomes the layer's blend mode. Everything else (mask, clip, opacity, save /
 * restore) is untouched and still the vendor's own code.
 */

import { isLayerBlendMode, type LayerBlendMode } from "@hcp/brush-api";

/** Minimal surface of the vendor board the shim wraps. */
type BlendableProto = {
  _compositePaintLayer?: (
    this: unknown,
    buf: CanvasRenderingContext2D,
    layer: { blend?: string },
    paintSource?: HTMLCanvasElement,
    clipSourceCanvas?: HTMLCanvasElement | null,
    maskSource?: HTMLCanvasElement | null,
  ) => void;
  __hcpBlendInstalled?: boolean;
};

/**
 * Proxies the destination context so the vendor's `source-over` write becomes
 * `blend`. Method calls are bound to the real context; only the composite
 * assignment is rewritten.
 */
function blendDestination(
  buf: CanvasRenderingContext2D,
  blend: LayerBlendMode,
): CanvasRenderingContext2D {
  return new Proxy(buf, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    },
    set(target, prop, value) {
      if (prop === "globalCompositeOperation" && value === "source-over") {
        target.globalCompositeOperation = blend;
        return true;
      }
      return Reflect.set(target, prop, value);
    },
  }) as CanvasRenderingContext2D;
}

/**
 * Installs the blend wrapper on the loaded vendor board class. Idempotent, and a
 * no-op when the vendor exposes no compositor (older vendor builds).
 */
export function installLayerBlend(): void {
  const board = (window as unknown as { DrawingBoard?: { prototype: BlendableProto } })
    .DrawingBoard;
  const proto = board?.prototype;
  if (!proto || proto.__hcpBlendInstalled) return;
  const original = proto._compositePaintLayer;
  if (typeof original !== "function") return;

  proto._compositePaintLayer = function (buf, layer, paintSource, clipSource, maskSource) {
    const blend =
      layer && isLayerBlendMode(layer.blend) ? layer.blend : ("source-over" as LayerBlendMode);
    if (blend === "source-over") {
      return original.call(this, buf, layer, paintSource, clipSource, maskSource);
    }
    return original.call(
      this,
      blendDestination(buf, blend),
      layer,
      paintSource,
      clipSource,
      maskSource,
    );
  };
  proto.__hcpBlendInstalled = true;
}
