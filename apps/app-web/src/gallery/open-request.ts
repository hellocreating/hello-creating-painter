// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/** What the gallery asks the shell to open. Shared by App.vue and GalleryView. */
export type GalleryOpenRequest =
  | { kind: "new"; folderId: string; title?: string; width: number; height: number; animation?: boolean }
  | { kind: "open"; docId: string };
