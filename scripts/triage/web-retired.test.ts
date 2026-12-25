// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Gasho.Web takes no new features (4rtofl/Gasho.Epic#1716, #1020): the issue forms no longer offer it, the bot still
// reads the issues opened while they did, and the documents say where the work on the screens goes now. The repository,
// its submodule and the verification stage stay until #1021.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { buildPlan, readDeclaration } from "./plan.ts";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const template = (file: string) => read(`.github/ISSUE_TEMPLATE/${file}`);

/** The dropdowns of a form, in order: the label and the options. */
function dropdowns(text: string): { label: string; options: string[] }[] {
  return text
    .split(/\n  - type: /)
    .filter((b) => b.startsWith("dropdown\n"))
    .map((b) => ({ label: /^      label: (.+)$/m.exec(b)![1], options: [...b.matchAll(/^        - (.+)$/gm)].map((m) => m[1]) }));
}

/** A body as GitHub writes an issue form; the options picked in one dropdown are joined with commas. */
const form = (fields: [string, string][]) => fields.map(([k, v]) => `### ${k}\n\n${v}`).join("\n\n");
const plan = (body: string) => buildPlan({ body, labels: [], events: [], judge: false }, { kind: "opened" });

describe("the issue forms without Gasho.Web (#1716)", () => {
  for (const file of ["change.yml", "bug.yml"]) {
    it(`${file} offers no Gasho.Web, and has no example of it`, () => {
      assert.doesNotMatch(template(file), /Gasho\.Web|gasho-web|ブラウザー|Chrome/);
    });
  }

  it("still offer the other repositories and places", () => {
    const repos = dropdowns(template("change.yml")).find((d) => d.label === "関わりそうなリポジトリ")!.options;
    assert.deepEqual(
      repos.map((o) => o.split("（")[0]),
      ["わからない", "Gasho.Daemon", "Gasho.Hub", "Gasho.Mobile", "Gasho.GPUI", "Gasho.Plugins", "Gasho.Senju", "Gasho.Installer", "Gasho.iOS"],
    );
    const where = dropdowns(template("bug.yml")).find((d) => d.label === "起きた所")!.options;
    for (const o of ["わからない", "GPUI のアプリ", "gasho-daemon", "gasho-hub"]) assert.ok(where.includes(o), o);
  });
});

describe("the bot and the options of the forms (#1716)", () => {
  for (const [file, first] of [["change.yml", "背景"], ["bug.yml", "起きたこと"]] as const) {
    it(`reads an issue opened from ${file}, whichever options are picked`, () => {
      const all = dropdowns(template(file));
      const size = all.find((d) => d.label === "変更の大きさ")!.options;
      const ui = all.find((d) => d.label === "UI/UX の変更")!.options;
      for (const s of size) {
        for (const u of ui) {
          // Every option of the other dropdowns picked at once.
          const body = form([[first, "x"], ...all.map((d): [string, string] => [d.label, d.label === "変更の大きさ" ? s : d.label === "UI/UX の変更" ? u : d.options.join(", ")])]);
          const d = readDeclaration(body);
          assert.equal(d.size, s.split("（")[0]);
          assert.equal(d.ui, u.startsWith("あり"));
          assert.deepEqual(plan(body).unreadable, []);
        }
      }
    });
  }

  it("reads an issue opened while the forms offered Gasho.Web as one opened now", () => {
    const change = (repos: string) =>
      form([["背景", "x"], ["変更の大きさ", "Feature（機能を足す・変える。版の y を上げ、Gasho Canary のビルドにだけ入れる）"], ["UI/UX の変更", "あり（画面の見た目や操作が変わる）"], ["関わりそうなリポジトリ", repos], ["守ること・対象外", "_No response_"]]);
    const before = plan(change("Gasho.Hub（gasho-hub・protocol）, Gasho.Web（画面・gasho-web・plugin-sdk・E2E）"));
    assert.deepEqual(before.labels, ["bump:minor", "beta", "ui-ux"]);
    assert.deepEqual(before.unreadable, []);
    assert.deepEqual(before, plan(change("Gasho.Hub（gasho-hub・protocol）")));

    const bug = (where: string) =>
      form([["起きたこと", "x"], ["起きた所", where], ["変更の大きさ", "patch（直す。版の z を上げる）"], ["UI/UX の変更", "なし"], ["版", "gasho-web 0.1.3"]]);
    const old = plan(bug("画面（ブラウザー）, gasho-web（画面の配信・更新）"));
    assert.deepEqual(old.labels, ["bump:patch"]);
    assert.equal(old.issueType, "Bug");
    assert.deepEqual(old, plan(bug("GPUI のアプリ")));
  });
});

describe("the documents on Gasho.Web (#1716)", () => {
  for (const file of ["CONTRIBUTING.md", "README.md", "docs/beta.md", "docs/release.md"]) {
    it(`${file} says that Gasho.Web ends with its last version, and where the screens are made`, () => {
      const said = read(file).split("\n").filter((l) => /Gasho\.Web/.test(l) && /最後の版/.test(l));
      assert.ok(said.length > 0, "no line on the last version");
      assert.ok(said.some((l) => /新しい機能を足/.test(l) && /Gasho\.GPUI/.test(l)), said.join("\n"));
    });
  }

  // The names of the jobs in Gasho.Hub's .github/workflows/ci.yml (Gasho.Hub#410 adds daemon-e2e, Gasho.Hub#411 takes
  // gasho-web out). The submodule is not checked out in this repository's CI, so a change there is to be made here too.
  it("CONTRIBUTING.md lists the required checks of Gasho.Hub", () => {
    const row = read("CONTRIBUTING.md").split("\n").find((l) => l.startsWith("| Gasho.Hub |"));
    assert.ok(row, "no row for Gasho.Hub");
    assert.deepEqual(
      [...row.split("|")[2].matchAll(/`([^`]+)`/g)].map((m) => m[1]).filter((c) => c !== "reuse lint"),
      ["go", "install-worker", "scripts (linux-x64)", "native (linux-x64)", "daemon-e2e (linux-x64)", "package", "tarball (linux-x64)", "install.sh (linux-x64)", "update (linux-x64)", "epic-approved"],
    );
  });
});
