// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The templates and the documents say how a Feature goes out now (4rtofl/Gasho.Epic#1173, #1016): in the Gasho Canary
// build only, with no Beta switch and no channel. stable.json keeps daemon, hub and web only for the install Workers, until
// #1020 takes them out, and names the Stable version of the app in gpui (#1452).

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const DOCS = ["CONTRIBUTING.md", "README.md", ...readdirSync(new URL("../../docs/", import.meta.url)).filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`)];

describe("the templates (#1173)", () => {
  for (const file of ["change.yml", "bug.yml"]) {
    it(`${file}'s Feature goes into the Gasho Canary build only`, () => {
      const text = read(`.github/ISSUE_TEMPLATE/${file}`);
      const feature = /^        - (Feature.+)$/m.exec(text)?.[1];
      assert.ok(feature, "no Feature option");
      assert.match(feature, /Gasho Canary のビルドにだけ入れる/);
      assert.doesNotMatch(text, /Beta 機能として出す|チャネル|フラグ/);
    });
  }

  it("the ## Beta 機能 section of a sub-issue puts the feature in the Canary build, not behind a switch", () => {
    const text = read("CONTRIBUTING.md");
    const block = /```markdown\n## Beta 機能\n([\s\S]*?)```/.exec(text)?.[1];
    assert.ok(block, "CONTRIBUTING.md has no ## Beta 機能 section to copy");
    assert.match(block, /Gasho Canary のビルドにだけ入れる/);
    assert.match(block, /#\[cfg\(feature = "canary"\)\]/);
    assert.match(block, /口を足す/);
    assert.doesNotMatch(block, /フラグ|features\.json|チャネル|On のとき|#262/);
  });

  it("points at Gasho.Hub's docs/compatibility.md for the rule of adding to the protocol (Gasho.Hub#337)", () => {
    const block = /```markdown\n## Beta 機能\n([\s\S]*?)```/.exec(read("CONTRIBUTING.md"))?.[1] ?? "";
    assert.match(block, /4rtofl\/Gasho\.Hub の `docs\/compatibility\.md`/);
    assert.match(read("docs/beta.md"), /https:\/\/github\.com\/4rtofl\/Gasho\.Hub\/blob\/main\/docs\/compatibility\.md/);
  });
});

describe("the documents (#1173)", () => {
  for (const file of DOCS) {
    it(`${file} says nothing of switching Beta features on and off, or of channels`, () => {
      const text = read(file);
      for (const stale of [/チャネル/, /On\/Off/, /On・Off/, /features\.json/, /Beta 機能のフラグ/, /フラグの分岐/, /Stable を Publish/]) {
        assert.doesNotMatch(text, stale, `${file}: ${stale}`);
      }
    });
  }

  it("docs/beta.md tells the Gasho Canary flow", () => {
    const text = read("docs/beta.md");
    assert.match(text, /Gasho Canary のビルドにだけ入れ/);
    assert.match(text, /Canary の実装を Stable の側に移し、古いほうを消す/);
  });
});

describe("stable.json (#1173, #1452)", () => {
  it("keeps daemon, hub and web for the install Workers only, and says that web stays for the Worker of gasho-web (#1743)", () => {
    const keys = Object.keys(JSON.parse(read("stable.json"))).filter((k) => k !== "gpui").sort();
    assert.deepEqual(keys, ["daemon", "epic", "hub", "web"]);
    for (const file of ["docs/release.md", "CONTRIBUTING.md"]) {
      const text = read(file);
      assert.match(text, /`stable\.json` の `daemon`・`hub`・`web` は、install Worker のためだけに残/, file);
      assert.match(text, /`web` は[^\n]*`\/web\/stable\/latest\.json`[^\n]*502/, file);
      assert.doesNotMatch(text, /#1020[^\n]{0,80}で消します/, file);
    }
    for (const file of ["scripts/stable/check.ts", "scripts/stable/main.ts"]) {
      assert.match(read(file), /install Workers? only/, file);
    }
  });
});

describe("how Gasho (Stable) goes out (#1452)", () => {
  // The part of each document about it, so that a word elsewhere in the file does not pass for it.
  const section = (file: string, heading: string) => {
    const [, rest] = read(file).split(`\n${heading}\n`);
    assert.ok(rest, `${file} has no ${heading}`);
    const level = /^#+/.exec(heading)![0].length;
    return rest.split(new RegExp(`\n#{1,${level}} `))[0];
  };
  const SECTIONS = [
    ["CONTRIBUTING.md", "### Gasho と Gasho Canary"],
    ["README.md", "### Gasho（Stable）の切り出しと直し"],
    ["docs/release.md", "## Gasho と Gasho Canary"],
  ] as const;

  for (const [file, heading] of SECTIONS) {
    it(`${file} tells the cut, the version in stable.json, and the urgent fix`, () => {
      const text = section(file, heading);
      assert.match(text, /Canary の版を 1 つ選/);
      assert.match(text, /`gpui-stable-v<版>`/);
      assert.match(text, /`stable\.json` の `gpui`/);
      assert.match(text, /先に main に入れ/);
      assert.match(text, /`stable` へ cherry-pick する PR/);
      assert.match(text, /人がマージ/);
    });
  }

  it("docs/versions.md and docs/release.md tell how Stable is numbered", () => {
    for (const text of [read("docs/versions.md"), section("docs/release.md", "## Gasho と Gasho Canary")]) {
      assert.match(text, /z に 1 を足して 100 倍/);
      for (const v of ["1.122.0", "1.122.100", "1.122.3", "1.122.400", "1.122.401"]) assert.ok(text.includes(v), v);
    }
  });

  for (const file of DOCS) {
    it(`${file} does not leave the steps to be decided in #1017`, () => {
      assert.doesNotMatch(read(file), /#1017[^\n]{0,80}で(決め|消し)/);
    });
  }
});
