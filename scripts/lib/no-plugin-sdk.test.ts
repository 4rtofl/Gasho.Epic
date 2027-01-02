// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The plugins are WebAssembly components (4rtofl/Gasho.Epic#1702): there is no TypeScript SDK to release to
// GitHub Packages, and no daemon.js or web.js of a plugin for Node.js to run. The documents, the templates and the
// workflows say nothing of them, and no workflow reads GitHub Packages, which only the SDK came from.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

const root = new URL("../../", import.meta.url);
const FILES = [
  "CONTRIBUTING.md",
  "README.md",
  "AGENTS.md",
  ...["docs/", ".github/ISSUE_TEMPLATE/", ".github/workflows/"].flatMap((dir) => readdirSync(new URL(dir, root)).filter((f) => /\.(md|yml)$/.test(f)).map((f) => dir + f)),
  "infra/release-trigger/README.md",
  "infra/release-trigger/cloudflare.config.ts",
];
const STALE = [/plugin-sdk/, /プラグインの SDK/, /SDK_EXPORTS/, /GitHub Packages/, /npm\.pkg\.github\.com/, /^ *packages: /m, /check-plugin-api/, /PLUGIN_API/, /(daemon|web)\.js\b/];

describe("the documents, the templates and the workflows (#1703)", () => {
  for (const file of FILES) {
    it(`${file} says nothing of the TypeScript SDK, or of Node.js for the plugins`, () => {
      const text = readFileSync(new URL(file, root), "utf8");
      for (const stale of STALE) assert.doesNotMatch(text, stale, `${file}: ${stale}`);
    });
  }
});
