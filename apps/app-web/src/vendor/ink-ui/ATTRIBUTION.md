<!--
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
-->

# Attribution — inkmesh UI chrome

Workspace look (dock layout, tool rail, layer panel chrome) adapted from
[baitang-bt/inkmesh](https://github.com/baitang-bt/inkmesh):

- `app/games/collab_canvas/static/css/collab-workspace.css`
- `app/games/collab_canvas/static/css/drawing-board.css`
- Material Symbols icon names / `material-icons.js` patterns

Color dock / popup palette TypeScript ports in `apps/app-web/src/color/` from:

- `packages/ink-engine/js/board/color/color-math.js`
- `packages/ink-engine/js/board/color/color-settings.js`
- `packages/ink-engine/js/board/color/color-pair-state.js`
- `packages/ink-engine/js/board/color/recent-colors.js`
- `packages/ink-engine/js/board/color/color-picker-surface.js`
- `packages/ink-engine/js/board/color/color-picker.js`
- `packages/ink-engine/js/board/color/popup-palette.js`

Brush-size ring preview in `apps/app-web/src/ui/brush-size-preview.ts` from:

- `packages/ink-engine/js/board/ui/brush-preview.js` (`BrushSizeDockPreview` diameter mapping)

License: inkmesh is also baitang_bt's work; these adapted files are distributed under MPL-2.0 with the rest of this repository.

Icons:
- Google Material Symbols (Apache-2.0) via fonts.googleapis.com — chrome / matched tools.
- Lucide icons (ISC) — paint-bucket, spray-can, eraser, pipette, line stroke embedded in `apps/app-web/src/icons.ts` (lucide-static @0.469.0).
