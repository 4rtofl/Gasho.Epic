// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { APPS, check, EPIC_REPO, GPUI, parse, type Release, type Source, type Stable } from "./check.ts";

const EPIC = "e".repeat(40);
const OLD_EPIC = "d".repeat(40);

// Each app's main: c1 ← c2 ← c3 ← c4. Releases are tagged on c1 (1.40.0 and 1.41.0) and c2 (1.42.0, and 1.43.0 when
// the series went up with no change, #291); c3 has 1.44.0 as a pre-release. The Epic commit EPIC points every
// submodule at c2, OLD_EPIC at c1; both are on main.
const history = ["c1", "c2", "c3", "c4"];
const prefixes: Record<string, string> = { "4rtofl/Gasho.Daemon": "daemon-v", "4rtofl/Gasho.Hub": "hub-v" };
const rel = (tag: string, commit: string | undefined, over: Partial<Release> = {}): Release => ({ tag, commit, draft: false, prerelease: false, ...over });

function source(over: { releases?: (prefix: string) => Release[]; gitlink?: (commit: string, path: string) => string | undefined } = {}): Source & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async releases(repo) {
      const p = prefixes[repo];
      return (
        over.releases?.(p) ?? [
          rel(`${p}1.44.0`, "c3", { prerelease: true }),
          rel(`${p}1.43.0`, "c2"),
          rel(`${p}1.42.0`, "c2"),
          rel(`${p}1.41.0`, "c1"),
          rel(`${p}1.40.0`, "c1"),
          rel(`${p}1.0.9`, "c0", { prerelease: true }),
        ]
      );
    },
    async gitlink(commit, path) {
      if (over.gitlink) return over.gitlink(commit, path);
      return commit === EPIC ? "c2" : commit === OLD_EPIC ? "c1" : undefined;
    },
    async contains(repo, head, ancestor) {
      calls.push(`${repo} ${ancestor}..${head}`);
      if (repo === "4rtofl/Gasho.Epic") {
        if (![EPIC, OLD_EPIC, "f".repeat(40)].includes(ancestor)) return undefined;
        return ancestor !== "f".repeat(40);
      }
      if (!history.includes(ancestor) || !history.includes(head)) return undefined;
      return history.indexOf(ancestor) <= history.indexOf(head);
    },
  };
}

const stable = (over: Partial<Stable> = {}): Stable => ({ epic: EPIC, daemon: "1.42.0", hub: "1.42.0", web: "1.42.0", ...over });
const all = (epic: string, v: string) => stable({ epic, daemon: v, hub: v, web: v });

describe("parse", () => {
  it("reads epic and the three versions", () => {
    assert.deepEqual(parse(JSON.stringify(stable())), { stable: stable() });
  });
  it("refuses what is not JSON, other keys, a short commit and versions not x.y.z", () => {
    assert.ok("errors" in parse("{"));
    assert.ok("errors" in parse("[]"));
    const r = parse(JSON.stringify({ ...stable(), epic: "9429011", hub: "1.42", web: "v1.42.0", mobile: "1.42.0" }));
    assert.ok("errors" in r);
    assert.deepEqual(r.errors.length, 4);
  });
  it("refuses a missing version", () => {
    const { web: _, ...rest } = stable();
    assert.deepEqual(parse(JSON.stringify(rest)), { errors: ["web が x.y.z の版でない"] });
  });
  it("reads gpui, and does without it until the first Stable is cut (#1452)", () => {
    assert.deepEqual(parse(JSON.stringify(stable({ gpui: "1.50.300" }))), { stable: stable({ gpui: "1.50.300" }) });
    assert.ok(!("gpui" in stable()));
    assert.deepEqual(parse(JSON.stringify(stable())), { stable: stable() });
  });
  it("refuses a gpui that is there but not x.y.z (#1452)", () => {
    for (const gpui of ["1.50", "v1.50.300", "gpui-stable-v1.50.300", "1.50.0300", "", 1.5, null]) {
      assert.deepEqual(parse(JSON.stringify({ ...stable(), gpui })), { errors: ["gpui が x.y.z の版でない"] }, JSON.stringify(gpui));
    }
  });
});

describe("parse of a Canary version in gpui (#1452)", () => {
  // Stable's z is Canary's z plus 1, times 100, and up by one for each fix: 1.122.0 → 1.122.100, then 1.122.101.
  it("refuses z under 100, which only Canary has", () => {
    for (const gpui of ["1.122.0", "1.122.3", "1.122.99"]) {
      assert.deepEqual(parse(JSON.stringify(stable({ gpui }))), { errors: [`gpui ${gpui} は Canary の版（Stable の z は 100 以上）`] });
    }
  });
  it("reads a cut and its fixes", () => {
    for (const gpui of ["1.122.100", "1.122.400", "1.122.401"]) assert.deepEqual(parse(JSON.stringify(stable({ gpui }))), { stable: stable({ gpui }) });
  });
});

describe("check", () => {
  it("passes the releases of the commit out at the Epic commit", async () => {
    assert.deepEqual(await check(stable(), source()), []);
    assert.deepEqual(await check(all(OLD_EPIC, "1.41.0"), source()), []);
  });
  it("passes either version when two are released on the same commit (#291)", async () => {
    assert.deepEqual(await check(all(EPIC, "1.43.0"), source()), []);
    assert.deepEqual(await check(stable({ daemon: "1.43.0" }), source()), []);
    assert.deepEqual(await check(all(OLD_EPIC, "1.40.0"), source()), []);
  });
  it("passes a version released on the same commit after the Epic commit, and the one before when the gitlink has no tag yet", async () => {
    // The Epic commit points at c3, which has only a pre-release; 1.43.0 came out on c2 after 1.42.0.
    const src = source({ gitlink: () => "c3" });
    assert.deepEqual(await check(stable(), src), []);
    assert.deepEqual(await check(all(EPIC, "1.43.0"), src), []);
  });
  it("fails a version with no release, or whose tag is gone", async () => {
    assert.deepEqual(await check(stable({ hub: "1.99.0" }), source()), ["hub 1.99.0：4rtofl/Gasho.Hub に hub-v1.99.0 のリリースが無い"]);
    const src = source({ releases: (p) => [rel(`${p}1.42.0`, undefined)] });
    assert.deepEqual(await check(stable(), src), [
      "daemon 1.42.0：4rtofl/Gasho.Daemon に daemon-v1.42.0 のタグが無い",
      "hub 1.42.0：4rtofl/Gasho.Hub に hub-v1.42.0 のタグが無い",
    ]);
  });
  it("fails a pre-release and a draft", async () => {
    assert.deepEqual(await check(stable({ daemon: "1.44.0" }), source()), ["daemon 1.44.0：daemon-v1.44.0 のリリースが pre-release"]);
    const drafts = source({ releases: (p) => (p === "hub-v" ? [rel("hub-v1.42.0", "c2", { draft: true })] : []) });
    assert.deepEqual(await check(stable(), drafts), [
      "daemon 1.42.0：4rtofl/Gasho.Daemon に daemon-v1.42.0 のリリースが無い",
      "hub 1.42.0：hub-v1.42.0 のリリースが下書き",
    ]);
  });
  it("fails a version of older code than the one out at the Epic commit, naming the versions of the right commit", async () => {
    assert.deepEqual(await check(stable({ hub: "1.41.0" }), source()), [
      "hub 1.41.0：hub-v1.41.0 のコミット c1 が、epic の時点（Gasho.Hub の gitlink c2）で出ていた一番新しいリリースのコミット c2（版 1.43.0・1.42.0）と違う",
    ]);
  });
  it("fails a version of newer code than the Epic commit", async () => {
    const r = await check(stable({ epic: OLD_EPIC, daemon: "1.41.0", hub: "1.42.0", web: "1.41.0" }), source());
    assert.deepEqual(r, ["hub 1.42.0：hub-v1.42.0 のコミット c2 が、epic の時点（Gasho.Hub の gitlink c1）で出ていた一番新しいリリースのコミット c1（版 1.41.0・1.40.0）と違う"]);
  });
  it("fails when nothing was out at the Epic commit", async () => {
    const r = await check(stable(), source({ releases: (p) => [rel(`${p}1.42.0`, "c4")] }));
    assert.equal(r.length, 2);
    assert.match(r[0], /^daemon 1\.42\.0：daemon-v1\.42\.0 のコミット c4 が、epic の時点（Gasho\.Daemon の gitlink c2）で出ていた一番新しいリリースのコミットが無い/);
  });
  it("fails a commit not on main, and one Gasho.Epic has not got", async () => {
    assert.deepEqual(await check(stable({ epic: "f".repeat(40) }), source({ gitlink: () => "c2" })), [`epic ${"f".repeat(40)} が 4rtofl/Gasho.Epic の main の祖先でない`]);
    assert.deepEqual(await check(stable({ epic: "0".repeat(40) }), source()), [`epic ${"0".repeat(40)} が 4rtofl/Gasho.Epic に無い`]);
  });
  it("fails an Epic commit without the submodule", async () => {
    const r = await check(stable(), source({ gitlink: (_, path) => (path === "Gasho.Hub" ? undefined : "c2") }));
    assert.deepEqual(r, [`hub：epic ${EPIC} に submodule Gasho.Hub が無い`]);
  });
  // The Worker of gasho.4rtofl.org/web/ still reads web, and answers 502 without it; its repository is archived, and is
  // not read (#1743).
  it("asks web for the shape of a version only, whatever it is", async () => {
    const src = source();
    const read: string[] = [];
    const spy: Source = { ...src, releases: (repo) => (read.push(repo), src.releases(repo)) };
    assert.deepEqual(await check(stable({ web: "9.99.9" }), spy), []);
    assert.deepEqual(read, ["4rtofl/Gasho.Daemon", "4rtofl/Gasho.Hub"]);
    assert.deepEqual(parse(JSON.stringify(stable({ web: "1.42" }))), { errors: ["web が x.y.z の版でない"] });
  });
  it("compares each commit once, newest release first, and stops at the first in the history", async () => {
    const src = source({ gitlink: () => "c1" });
    await check(all(EPIC, "1.41.0"), src);
    assert.deepEqual(
      src.calls.filter((c) => c.startsWith("4rtofl/Gasho.Hub")),
      ["4rtofl/Gasho.Hub c2..c1", "4rtofl/Gasho.Hub c1..c1"],
    );
  });
});

describe("check of gpui (#1452)", () => {
  // Gasho.GPUI has the Canary releases (gpui-v) and the Stable ones (gpui-stable-v), whose tags are on the branch stable.
  const gpui = (releases: Release[]): Source => {
    const src = source();
    return { ...src, releases: async (repo) => (repo === "4rtofl/Gasho.GPUI" ? releases : src.releases(repo)) };
  };

  it("reads nothing of Gasho.GPUI without the key", async () => {
    const src = source();
    const read: string[] = [];
    assert.deepEqual(await check(stable(), { ...src, releases: (repo) => (read.push(repo), src.releases(repo)) }), []);
    assert.deepEqual(read, APPS.map((a) => a.repo));
  });
  it("passes a published release, whatever the Epic commit", async () => {
    const src = gpui([rel("gpui-v1.51.0", "g2"), rel("gpui-stable-v1.50.300", "s1")]);
    assert.deepEqual(await check(stable({ gpui: "1.50.300" }), src), []);
    assert.deepEqual(await check({ ...all(OLD_EPIC, "1.41.0"), gpui: "1.50.300" }, src), []);
  });
  it("fails a version with no Stable release, though Canary has it", async () => {
    assert.deepEqual(await check(stable({ gpui: "1.51.100" }), gpui([rel("gpui-v1.51.0", "g2")])), ["gpui 1.51.100：4rtofl/Gasho.GPUI に gpui-stable-v1.51.100 のリリースが無い"]);
  });
  it("fails a draft, a pre-release, and a release whose tag is gone", async () => {
    const v = stable({ gpui: "1.50.300" });
    const tag = "gpui-stable-v1.50.300";
    assert.deepEqual(await check(v, gpui([rel(tag, "s1", { draft: true })])), [`gpui 1.50.300：${tag} のリリースが下書き`]);
    assert.deepEqual(await check(v, gpui([rel(tag, "s1", { prerelease: true })])), [`gpui 1.50.300：${tag} のリリースが pre-release`]);
    assert.deepEqual(await check(v, gpui([rel(tag, undefined)])), [`gpui 1.50.300：4rtofl/Gasho.GPUI に ${tag} のタグが無い`]);
  });
  it("is told along with what is wrong with the others", async () => {
    const r = await check(stable({ epic: "0".repeat(40), gpui: "1.50.300" }), gpui([]));
    assert.deepEqual(r, [`epic ${"0".repeat(40)} が 4rtofl/Gasho.Epic に無い`, "gpui 1.50.300：4rtofl/Gasho.GPUI に gpui-stable-v1.50.300 のリリースが無い"]);
  });
});

describe("ci.yml's token for scripts/stable/main.ts (#965)", () => {
  it("reads every repository check reads", () => {
    const ci = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
    const block = /\n {10}repositories: \|\n((?: {12}\S+\n)+)/.exec(ci);
    assert.ok(block, "ci.yml has no repositories: for the Gasho Epic App's token");
    const listed = block[1].trim().split(/\s+/).sort();
    assert.deepEqual(listed, [EPIC_REPO, GPUI.repo, ...APPS.map((a) => a.repo)].map((r) => r.split("/")[1]).sort());
  });
});
