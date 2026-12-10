/**
 * `.abccan` v1: manifest + full document snapshot, plus preview images.
 *
 * v0 only carried a flattened composite, so reopening a file lost every layer
 * and stroke. v1 keeps the engine's serializable document in `document.json`
 * (gzipped past a size threshold) so a reopen restores the real stack.
 *
 * Layout under the package directory:
 *
 * ```text
 * manifest.json        # format/version/size/title/savedAt/documentFile
 * document.json[.gz]   # layers + engine-private strokes
 * composite.png        # optional flattened preview / export fallback
 * thumb.png            # optional gallery thumbnail
 * layers/{id}.png      # optional per-layer preview (inline PNGs are stripped)
 * ```
 */

import {
  ensureDir,
  readBlobFile,
  readTextFile,
  removeDir,
  removeFile,
  writeBlobFile,
  writeTextFile,
} from "./opfs";

/** Layer row as stored on disk (inline PNG lives in `layers/{id}.png`). */
export type AbccanLayerV1 = {
  id: string;
  name: string;
  kind: "paint" | "group";
  parentId: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  order: number;
  /** Present only while in memory / before writing; stripped from JSON. */
  png?: string;
};

/**
 * Document payload. Structurally compatible with `DocumentSnapshot` from
 * `@hcp/brush-api`, kept separate so the file format does not import an engine.
 */
export type AbccanDocumentV1 = {
  version: 1;
  width: number;
  height: number;
  background: string;
  activeLayerId: string;
  layers: AbccanLayerV1[];
  strokes: unknown[];
  params?: unknown;
  basePng?: string;
  /**
   * Host viewport (scale / pan / rotation). Optional so v1 packages written
   * before view persistence still open; the engine ignores this field.
   */
  view?: { scale: number; panX: number; panY: number; rotation: number };
};

export type AbccanManifestV1 = {
  format: "abccan";
  version: 1;
  width: number;
  height: number;
  title: string;
  background: string;
  engineHint?: string;
  savedAt: string;
  /** Which of the two encodings this package used. */
  documentFile: "document.json" | "document.json.gz";
  /** Layer preview file names, relative to `layers/`. */
  layerFiles?: string[];
};

export type AbccanPackageV1 = {
  manifest: AbccanManifestV1;
  document: AbccanDocumentV1;
  composite: Blob | null;
  thumb: Blob | null;
};

const DOCUMENT_PLAIN = "document.json";
const DOCUMENT_GZIP = "document.json.gz";
/** Below this the gzip header + CPU cost is not worth it. */
const GZIP_THRESHOLD = 256 * 1024;

/**
 * Writes a v1 package. `draft` skips previews and layer PNGs: autosave only
 * needs the document, and skipping them keeps a 1.5 s debounce cheap.
 */
export async function writeAbccanV1(
  root: FileSystemDirectoryHandle,
  packageDir: string,
  pack: AbccanPackageV1,
  options: { draft?: boolean } = {},
): Promise<void> {
  await ensureDir(root, packageDir);

  const inlinePngs = new Map<string, string>();
  const jsonLayers = pack.document.layers.map((layer) => {
    const { png, ...rest } = layer;
    if (png && !options.draft) inlinePngs.set(layer.id, png);
    return rest;
  });
  const document: AbccanDocumentV1 = { ...pack.document, layers: jsonLayers };
  const encoded = await encodeJson(JSON.stringify(document));

  const manifest: AbccanManifestV1 = {
    ...pack.manifest,
    documentFile: encoded.name,
  };
  if (inlinePngs.size) manifest.layerFiles = [...inlinePngs.keys()].map((id) => `${id}.png`);

  // Drop the other encoding first: leaving both would make the reader depend
  // on which file happens to be stale.
  await removeFile(root, `${packageDir}/${encoded.name === DOCUMENT_GZIP ? DOCUMENT_PLAIN : DOCUMENT_GZIP}`);
  await writeTextFile(root, `${packageDir}/manifest.json`, JSON.stringify(manifest, null, 2));
  await writeBlobFile(root, `${packageDir}/${encoded.name}`, encoded.blob);

  if (options.draft) return;

  if (pack.composite) await writeBlobFile(root, `${packageDir}/composite.png`, pack.composite);
  if (pack.thumb) await writeBlobFile(root, `${packageDir}/thumb.png`, pack.thumb);
  for (const [id, dataUrl] of inlinePngs) {
    const blob = await dataUrlToBlob(dataUrl);
    if (blob) await writeBlobFile(root, `${packageDir}/layers/${id}.png`, blob);
  }
}

/** Reads a v1 package; returns null when missing, malformed or a different version. */
export async function readAbccanV1(
  root: FileSystemDirectoryHandle,
  packageDir: string,
): Promise<AbccanPackageV1 | null> {
  const raw = await readTextFile(root, `${packageDir}/manifest.json`);
  if (!raw) return null;
  let manifest: AbccanManifestV1;
  try {
    manifest = JSON.parse(raw) as AbccanManifestV1;
  } catch {
    return null;
  }
  if (manifest.format !== "abccan" || manifest.version !== 1) return null;

  const fileName = manifest.documentFile === DOCUMENT_GZIP ? DOCUMENT_GZIP : DOCUMENT_PLAIN;
  const blob = await readBlobFile(root, `${packageDir}/${fileName}`);
  if (!blob) return null;
  let document: AbccanDocumentV1;
  try {
    document = JSON.parse(await decodeJson(blob, fileName)) as AbccanDocumentV1;
  } catch {
    return null;
  }
  if (!Array.isArray(document.layers)) return null;

  const composite = await readBlobFile(root, `${packageDir}/composite.png`);
  const thumb = await readBlobFile(root, `${packageDir}/thumb.png`);
  return { manifest, document, composite, thumb };
}

/** Removes a package or draft directory; missing is fine. */
export async function clearAbccanDir(
  root: FileSystemDirectoryHandle,
  packageDir: string,
): Promise<void> {
  await removeDir(root, packageDir);
}

/** Gzips large documents, falls back to plain JSON where the API is missing. */
async function encodeJson(text: string): Promise<{ name: "document.json" | "document.json.gz"; blob: Blob }> {
  const plain = new Blob([text], { type: "application/json" });
  if (plain.size < GZIP_THRESHOLD || typeof CompressionStream === "undefined") {
    return { name: DOCUMENT_PLAIN, blob: plain };
  }
  const compressed = plain.stream().pipeThrough(new CompressionStream("gzip"));
  return { name: DOCUMENT_GZIP, blob: await new Response(compressed).blob() };
}

/** Decodes whichever encoding the manifest points at. */
async function decodeJson(blob: Blob, fileName: string): Promise<string> {
  if (!fileName.endsWith(".gz")) return blob.text();
  if (typeof DecompressionStream === "undefined") {
    throw new Error("此浏览器不支持解压 .abccan 文档");
  }
  const inflated = blob.stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(inflated).text();
}

/** Converts a data URL into a blob; null when the URL is unusable. */
async function dataUrlToBlob(dataUrl: string): Promise<Blob | null> {
  try {
    return await (await fetch(dataUrl)).blob();
  } catch {
    return null;
  }
}
