// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Gasho.Web is retired (4rtofl/Gasho.Epic#1020) and archived (#1021): the issue forms no longer offer it (#1716), the bot
// still reads the issues opened while they did, and neither the submodules, the settings of the bots and the releases, nor
// the documents have it as a repository of Gasho (#1743).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { APP_RELEASES, parseGitmodules } from "../epic/plan.ts";
import { REPOS as MACOS_REPOS } from "../macos/watch.ts";
import { APPS } from "../stable/check.ts";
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
      ["わからない", "Gasho.Daemon", "Gasho.Hub", "Gasho.Mobile", "Gasho.GPUI", "Gasho.Plugins", "Gasho.Senju", "Gasho.Installer", "Gasho.iOS", "Gasho.Android"],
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
      assert.equal(size.length, 3);
      for (const s of size) {
        // Every option of the other dropdowns picked at once.
        const body = form([[first, "x"], ...all.map((d): [string, string] => [d.label, d.label === "変更の大きさ" ? s : d.options.join(", ")])]);
        // The site dropdown (#1761) has both options picked too, which reads as あり.
        assert.deepEqual(readDeclaration(body), { size: s.split("（")[0], site: true });
        assert.deepEqual(plan(body).unreadable, []);
      }
    });
  }

  // Those issues also answer whether the UI/UX changes, which the forms asked until #1741.
  it("reads an issue opened while the forms offered Gasho.Web as one opened now", () => {
    const change = (repos: string) =>
      form([["背景", "x"], ["変更の大きさ", "Feature（機能を足す・変える。版の y を上げ、Gasho Canary のビルドにだけ入れる）"], ["UI/UX の変更", "あり（画面の見た目や操作が変わる）"], ["関わりそうなリポジトリ", repos], ["守ること・対象外", "_No response_"]]);
    const before = plan(change("Gasho.Hub（gasho-hub・protocol）, Gasho.Web（画面・gasho-web・plugin-sdk・E2E）"));
    assert.deepEqual(before.labels, ["bump:minor", "beta"]);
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

/** The files git has under a path, without the submodules' own. */
const files = (...paths: string[]) => git("ls-files", "-z", "--", ...paths).split("\0").filter(Boolean);
const git = (...args: string[]) => execFileSync("git", args, { cwd: new URL("../../", import.meta.url), encoding: "utf8" });
const submodules = parseGitmodules(read(".gitmodules"));

describe("the settings without Gasho.Web (#1743, condition 1)", () => {
  it("the submodules do not have it, and .gitmodules and the gitlinks are the same ones", () => {
    const gitlinks = git("ls-files", "-s", "-z").split("\0").filter((l) => l.startsWith("160000 ")).map((l) => l.split("\t")[1]);
    assert.ok(!gitlinks.includes("Gasho.Web"), "the gitlink is still there");
    assert.deepEqual(submodules.map((s) => s.path).sort(), gitlinks.sort());
  });
  it("CODEOWNERS leaves the submodules there are, and versions.json, without an owner", () => {
    const free = read(".github/CODEOWNERS").split("\n").filter((l) => l.startsWith("/"));
    assert.deepEqual(free.sort(), [...submodules.map((s) => `/${s.path}`), "/versions.json"].sort());
  });
  it("neither the series, the macOS watch nor the check of stable.json reads its releases or runs", () => {
    assert.deepEqual(APP_RELEASES.map((a) => a.repo), ["Gasho.Daemon", "Gasho.Hub"]);
    assert.deepEqual([...MACOS_REPOS], ["Gasho.GPUI", "Gasho.Hub"]);
    assert.deepEqual(APPS.map((a) => a.repo), ["4rtofl/Gasho.Daemon", "4rtofl/Gasho.Hub"]);
  });
  it("the Worker that starts the releases does not start its own", () => {
    for (const file of ["infra/release-trigger/cloudflare.config.ts", "infra/release-trigger/src/index.ts"]) assert.doesNotMatch(read(file), /Gasho\.Web/, file);
  });
  it("no workflow, form or other setting in .github/ names it", () => {
    for (const file of files(".github")) assert.doesNotMatch(read(file), /Gasho\.Web|gasho-web/, file);
  });
});

describe("the documents without Gasho.Web (#1743, condition 3)", () => {
  const DOCS = ["AGENTS.md", "CONTRIBUTING.md", "README.md", ...readdirSync(new URL("../../docs/", import.meta.url)).map((f) => `docs/${f}`), ...files("infra/*README.md")];

  for (const file of DOCS) {
    it(`${file} names it only to say that it is retired`, () => {
      const now = read(file).split("\n").filter((l) => /Gasho\.Web|gasho-web/.test(l) && !/撤退した|撤退し、/.test(l));
      assert.deepEqual(now, []);
    });
  }
  it("README.md says that it is retired, what stays of it, and where the screens are made", () => {
    const [line] = read("README.md").split("\n").filter((l) => /Gasho\.Web/.test(l));
    assert.match(line ?? "", /撤退し/);
    assert.match(line, /Gasho\.GPUI/);
    assert.match(line, /gasho\.4rtofl\.org\/web\//);
  });
  it("the lists and the tables have Gasho.Epic and the submodules there are", () => {
    const names = submodules.map((s) => s.repo).sort();
    assert.deepEqual([...read("README.md").matchAll(/^\| `(Gasho\.\w+)` \|/gm)].map((m) => m[1]).sort(), names);
    // The table of the required checks only: the section has another one, of the repositories that skip the heavy jobs (#2221).
    const checks = read("CONTRIBUTING.md").split("\n| リポジトリ | 必須のチェック |")[1].split("\n\n")[0];
    assert.deepEqual([...checks.matchAll(/^\| (Gasho\.\w+) \|/gm)].map((m) => m[1]).sort(), ["Gasho.Epic", ...names].sort());
    const listed = /^Gasho の \d+ (?:つ)?のリポジトリ（([^）]+)）/m.exec(read("CONTRIBUTING.md"));
    assert.deepEqual(listed?.[1].split("・").sort(), ["Gasho.Epic", ...names].sort());
  });
  it("the numbers of the repositories are those of the submodules", () => {
    const n = submodules.length;
    // A number under ten takes つ.
    const count = (k: number) => (k < 10 ? `${k} つの` : `${k} の`);
    for (const [file, texts] of [
      ["AGENTS.md", [`Gasho の ${count(n + 1)}リポジトリで`]],
      ["README.md", [`${count(n + 1)}リポジトリに共通`]],
      [
        "CONTRIBUTING.md",
        [`Gasho の ${count(n + 1)}リポジトリ（`, `Gasho.Epic のほかの ${count(n)}リポジトリで、main の必須`, `Gasho の ${count(n + 1)}リポジトリのすべて`, `（${count(n)} submodule の gitlink`, `\n${count(n + 1)}リポジトリの main は`, `Gasho.Epic のほかの ${count(n)}リポジトリは`, `\n${count(n + 1)}リポジトリは、全てのファイルに`],
      ],
      ["docs/bots.md", [`Gasho.Epic と、${count(n)} submodule のリポジトリ`]],
    ] as const) {
      for (const text of texts) assert.ok(read(file).includes(text), `${file}: ${text.trim()}`);
    }
  });
});

describe("the documents on the required checks (#1716)", () => {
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
