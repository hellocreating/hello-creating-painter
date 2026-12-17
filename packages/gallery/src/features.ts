// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Gallery feature flags.
 *
 * Keep these as compile-time constants (not URL params) so a release build can
 * ship dormant code without exposing unfinished UX. Flip one boolean to enable.
 */

/**
 * When `true`, a folder cover may point at any live document (not only one
 * that currently lives in that folder). The picker then lists the whole
 * library, and moving a cover document between folders keeps the cover.
 *
 * Leave `false` until product asks for Sketchbook-style "any album art";
 * setFolderCover / openCoverFlow / moveDocuments already honour this flag.
 */
export const ALLOW_CROSS_FOLDER_COVER = false;
