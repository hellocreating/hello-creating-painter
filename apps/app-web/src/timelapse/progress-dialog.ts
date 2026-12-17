// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Timelapse-specific progress dialog — thin wrapper over the shared UI.
 */

import {
  openProgressDialog,
  type ProgressDialogHandle,
} from "../ui/progress-dialog";

export type TimelapseProgressHandle = ProgressDialogHandle;

/**
 * Opens a non-dismissible progress dialog for timelapse encode.
 * Caller must `close()` when finished.
 */
export function openTimelapseProgressDialog(): TimelapseProgressHandle {
  return openProgressDialog({
    title: "生成延时摄影",
    message: "准备中…",
  });
}
