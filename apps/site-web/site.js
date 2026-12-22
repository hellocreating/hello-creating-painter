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

/**
 * Opens or closes the compact header menu on narrow screens.
 */
function setNavOpen(open) {
  const nav = document.querySelector("#site-nav");
  const toggle = document.querySelector(".nav-toggle");
  if (!nav || !toggle) {
    return;
  }
  nav.classList.toggle("is-open", open);
  toggle.setAttribute("aria-expanded", open ? "true" : "false");
}

const target = painterUrl();
for (const link of document.querySelectorAll("[data-painter-link]")) {
  link.setAttribute("href", target);
}

const toggle = document.querySelector(".nav-toggle");
const nav = document.querySelector("#site-nav");
if (toggle && nav) {
  toggle.addEventListener("click", () => {
    setNavOpen(!nav.classList.contains("is-open"));
  });
  for (const link of nav.querySelectorAll("a")) {
    link.addEventListener("click", () => {
      setNavOpen(false);
    });
  }
}
