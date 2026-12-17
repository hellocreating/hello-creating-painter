// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * JSON shapes the web shell sees after `hcp-file` decodes a package.
 * Which file is gzipped, and where layer PNGs sit, is decided in Rust.
 */

import type { AbccanManifestV0 } from "./types";

export type AbccanLayerV1 = {
  id: string;
  name: string;
  kind: "paint" | "group";
  parentId: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  order: number;
  /** Present on an in-memory snapshot; the codec stores the pixels beside the JSON. */
  png?: string;
};

/**
 * Document payload. Structurally compatible with `DocumentSnapshot`.
 * `strokes` stay opaque and are not interpreted here.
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
  /** Legacy abccan JSON, or `document.hcpd` when the package is reconstructed from `.hcpcan`. */
  documentFile: "document.json" | "document.json.gz" | "document.hcpd";
  layerFiles?: string[];
};

export type AbccanPackageV1 = {
  manifest: AbccanManifestV1;
  document: AbccanDocumentV1;
  composite: Blob | null;
  thumb: Blob | null;
};

export type AbccanPackageV0 = {
  manifest: AbccanManifestV0;
  composite: Blob;
  thumb: Blob;
};
