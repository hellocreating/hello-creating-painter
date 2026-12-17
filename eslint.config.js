// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * HCP web quality gate: catch TDZ-class bugs (let/const used before init)
 * that minify into "Cannot access 'x' before initialization" on devices.
 * Deliberately narrow — not a full style lint.
 */
import tseslint from "typescript-eslint";
import vueParser from "vue-eslint-parser";

const noUseBeforeDefine = [
  "error",
  {
    functions: false,
    classes: true,
    variables: true,
    enums: true,
    typedefs: true,
    ignoreTypeReferences: true,
  },
];

export default [
  {
    ignores: [
      "**/dist/**",
      "**/node_modules/**",
      "**/vendor/**",
      "**/third_party/**",
      "apps/app-web/src/brush/hcp-mypaint.js",
      "packages/gallery/src/wasm/**",
    ],
  },
  {
    files: ["apps/app-web/src/**/*.{ts,tsx}"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
      },
    },
    plugins: {
      "@typescript-eslint": tseslint.plugin,
    },
    rules: {
      "no-use-before-define": "off",
      "@typescript-eslint/no-use-before-define": noUseBeforeDefine,
    },
  },
  {
    files: ["apps/app-web/src/**/*.vue"],
    languageOptions: {
      parser: vueParser,
      parserOptions: {
        parser: tseslint.parser,
        ecmaVersion: "latest",
        sourceType: "module",
        extraFileExtensions: [".vue"],
      },
    },
    plugins: {
      "@typescript-eslint": tseslint.plugin,
    },
    rules: {
      "vue/multi-word-component-names": "off",
      "no-use-before-define": "off",
      "@typescript-eslint/no-use-before-define": noUseBeforeDefine,
    },
  },
];