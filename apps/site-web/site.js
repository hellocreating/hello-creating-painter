/*
SPDX-FileCopyrightText: 2026 baitang_bt

SPDX-License-Identifier: MPL-2.0
*/

/**
 * Points every painter CTA at the local board while developing,
 * and at the official Web board on any other host.
 */
function painterUrl() {
  const host = window.location.hostname;
  if (host === "localhost" || host === "127.0.0.1") {
    return `${window.location.protocol}//${host}:5173/`;
  }
  return "https://hcp.potatoblock.top/";
}

const target = painterUrl();
for (const link of document.querySelectorAll("[data-painter-link]")) {
  link.setAttribute("href", target);
}
