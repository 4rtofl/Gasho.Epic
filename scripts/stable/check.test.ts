import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { check, parse, type Release, type Source, type Stable } from "./check.ts";

const EPIC = "e".repeat(40);
const OLD_EPIC = "d".repeat(40);

// Each app's main: c1 ← c2 ← c3. Releases are tagged on c1 (1.41.0) and c2 (1.42.0); c3 has 1.43.0 as a pre-release.
// The Epic commit EPIC points every submodule at c2, OLD_EPIC at c1; OLD_EPIC is on main, EPIC too.
const history = ["c1", "c2", "c3"];
const tagAt = (prefix: string): Record<string, string> => ({ [`${prefix}1.41.0`]: "c1", [`${prefix}1.42.0`]: "c2", [`${prefix}1.43.0`]: "c3" });
const prefixes: Record<string, string> = { "4rtofl/Gasho.Daemon": "daemon-v", "4rtofl/Gasho.Hub": "hub-v", "4rtofl/Gasho.Web": "web-v" };

function source(over: { releases?: (repo: string) => Release[]; gitlink?: (commit: string, path: string) => string | undefined } = {}): Source & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async releases(repo) {
      const p = prefixes[repo];
      return over.releases?.(repo) ?? [
        { tag: `${p}1.43.0`, draft: false, prerelease: true },
        { tag: `${p}1.42.0`, draft: false, prerelease: false },
        { tag: `${p}1.41.0`, draft: false, prerelease: false },
        { tag: `${p}1.0.9`, draft: false, prerelease: true },
      ];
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
      const at = tagAt(prefixes[repo])[ancestor] ?? ancestor;
      if (!history.includes(at) || !history.includes(head)) return undefined;
      return history.indexOf(at) <= history.indexOf(head);
    },
  };
}

const stable = (over: Partial<Stable> = {}): Stable => ({ epic: EPIC, daemon: "1.42.0", hub: "1.42.0", web: "1.42.0", ...over });

describe("parse", () => {
  it("reads epic and the three versions", () => {
    assert.deepEqual(parse(JSON.stringify(stable())), { stable: stable() });
  });
  it("refuses what is not JSON, other keys, a short commit and versions not x.y.z", () => {
    assert.ok("errors" in parse("{"));
    assert.ok("errors" in parse("[]"));
    const r = parse(JSON.stringify({ ...stable(), epic: "9429011", hub: "1.42", web: "v1.42.0", gpui: "1.42.0" }));
    assert.ok("errors" in r);
    assert.deepEqual(r.errors.length, 4);
  });
  it("refuses a missing version", () => {
    const { web: _, ...rest } = stable();
    assert.deepEqual(parse(JSON.stringify(rest)), { errors: ["web が x.y.z の版でない"] });
  });
});

describe("check", () => {
  it("passes the versions out at the Epic commit", async () => {
    assert.deepEqual(await check(stable(), source()), []);
    assert.deepEqual(await check(stable({ epic: OLD_EPIC, daemon: "1.41.0", hub: "1.41.0", web: "1.41.0" }), source()), []);
  });
  it("fails a version with no release", async () => {
    assert.deepEqual(await check(stable({ hub: "1.99.0" }), source()), ["hub 1.99.0：4rtofl/Gasho.Hub に hub-v1.99.0 のリリースが無い"]);
  });
  it("fails a pre-release and a draft", async () => {
    assert.deepEqual(await check(stable({ daemon: "1.43.0" }), source()), ["daemon 1.43.0：daemon-v1.43.0 のリリースが pre-release"]);
    const drafts = source({ releases: () => [{ tag: "web-v1.42.0", draft: true, prerelease: false }] });
    assert.deepEqual(await check(stable({ daemon: "1.42.0" }), drafts), [
      "daemon 1.42.0：4rtofl/Gasho.Daemon に daemon-v1.42.0 のリリースが無い",
      "hub 1.42.0：4rtofl/Gasho.Hub に hub-v1.42.0 のリリースが無い",
      "web 1.42.0：web-v1.42.0 のリリースが下書き",
    ]);
  });
  it("fails a version older or newer than the one out at the Epic commit", async () => {
    const older = await check(stable({ web: "1.41.0" }), source());
    assert.equal(older.length, 1);
    assert.match(older[0], /^web 1\.41\.0：epic の時点（Gasho\.Web の gitlink c2）で出ていた版は 1\.42\.0/);
    const newer = await check(stable({ epic: OLD_EPIC, daemon: "1.41.0", hub: "1.42.0", web: "1.41.0" }), source());
    assert.equal(newer.length, 1);
    assert.match(newer[0], /^hub 1\.42\.0：.*出ていた版は 1\.41\.0/);
  });
  it("wants the release before when the gitlink has no tag yet", async () => {
    const src = source({ gitlink: () => "c3", releases: (repo) => [{ tag: `${prefixes[repo]}1.42.0`, draft: false, prerelease: false }] });
    assert.deepEqual(await check(stable(), src), []);
  });
  it("fails a commit not on main, and one Gasho.Epic has not got", async () => {
    assert.deepEqual(await check(stable({ epic: "f".repeat(40) }), source({ gitlink: () => "c2" })), [`epic ${"f".repeat(40)} が 4rtofl/Gasho.Epic の main の祖先でない`]);
    assert.deepEqual(await check(stable({ epic: "0".repeat(40) }), source()), [`epic ${"0".repeat(40)} が 4rtofl/Gasho.Epic に無い`]);
  });
  it("fails an Epic commit without the submodule", async () => {
    const r = await check(stable(), source({ gitlink: (_, path) => (path === "Gasho.Web" ? undefined : "c2") }));
    assert.deepEqual(r, [`web：epic ${EPIC} に submodule Gasho.Web が無い`]);
  });
  it("compares the newest releases first and stops at the first in the history", async () => {
    const src = source();
    await check(stable(), src);
    assert.deepEqual(
      src.calls.filter((c) => c.startsWith("4rtofl/Gasho.Hub")),
      ["4rtofl/Gasho.Hub hub-v1.42.0..c2"],
    );
  });
});
