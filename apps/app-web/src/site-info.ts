// SPDX-FileCopyrightText: 2026 baitang_bt
// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Site-wide legal and footer metadata (single source of truth).
 * Injected into index.html at dev/build time by the Vite plugin in vite.config.ts.
 */
export const SITE_INFO = {
  icpNumber: "沪ICP备2026061322号-1",
  icpUrl: "https://beian.miit.gov.cn/",
  appIcpNumber: "暂无",
  privacyUrl: "/legal/privacy-policy.html",
} as const;
