// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Which changes of `.ael/` loosen the forbidden dependencies, and so wait for a person (4rtofl/Gasho.Epic#2057).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { aelVerdict, judgeAel, type PullFile } from "./ael.ts";
import { GitHubError, type GitHub } from "./github.ts";

const SYSTEM = `# The components
import ael
import ael.impl
import ael.ref

ael.Component("core") {
    title = "core"
    statement = "Knows nothing of the screen. { [ ( # are text here"
    forbids = [
        ael.Forbid(ref.component("gpui")) {per = [ref.decision("core_without_gpui")]}
        ael.Forbid(ref.component("ui")) {per = [ref.decision("core_without_gpui")]}
    ]
}

impl.Bind(ref.component("core")) {
    owns = [impl.glob("core/src/lib.rs", purpose = "the root")]
}

ael.Component("state") {
    parent = ref.component("core")
    forbids = [ael.Forbid(ref.component("http")) {reason = "no I/O"}]
}

impl.Bind(ref.component("state")) {
    owns = [
        impl.glob("core/src/state.rs")
        impl.glob("core/src/state/**")
    ]
}

ael.Component("ui") {
    uses = [ael.Use(ref.component("gpui")) {purpose = "draws"}]
}

impl.Bind(ref.component("ui")) {
    owns = [impl.glob("ui/**"), impl.glob("main.rs")]
}

ael.Component("gpui") {
    external = True
}

impl.Bind(ref.component("gpui")) {
    packages = ["gpui", "gpui_platform"]
}

ael.Component("http") {external = True}
`;
const MOD = `[package]
name = "x"
version = "0.1.0"

[ael]
# Not indexed.
ignore = ["tests/**"]
`;
const WAIVER = `import ael.change
import ael.ref

change.Change("state_reads_http") {
    statement = "s"
    rationale = "r"
    waivers = [
        change.Waiver {
            rule = "arch/forbidden-dep"
            scope = [ref.component("state")]
            reason = "until it moves"
        }
    ]
}
`;
const SOURCES = ["core/src/lib.rs", "core/src/state.rs", "core/src/state/a.rs", "core/src/state/deep/b.rs", "ui/view.rs", "main.rs", "README.md"];

type Tree = Record<string, string>;
const BASE: Tree = { ".ael/system.k": SYSTEM, ".ael/kcl.mod": MOD, ".ael/ael.pins": "pins\n", ...Object.fromEntries(SOURCES.map((p) => [p, "x\n"])) };

const lines = (text: string) => (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
/** A file of a pull request, with a patch that takes every line out and puts every line in. */
function fileOf(filename: string, before: string | undefined, after: string | undefined, from?: string): PullFile {
  const [minus, plus] = [before, after].map((t) => (t === undefined || (from && before === after) ? [] : lines(t)));
  const status = from ? "renamed" : before === undefined ? "added" : after === undefined ? "removed" : "modified";
  const patch = `@@ -${minus.length ? 1 : 0},${minus.length} +${plus.length ? 1 : 0},${plus.length} @@\n${[...minus.map((l) => `-${l}`), ...plus.map((l) => `+${l}`)].join("\n")}`;
  return { filename, status, additions: plus.length, deletions: minus.length, ...(from ? { previous_filename: from } : {}), ...(minus.length + plus.length ? { patch } : {}) };
}
/** The verdict of a pull request that goes from BASE (or before) to after; moved: new path -> old path. */
function verdict(after: Tree, { before = BASE, moved = {} as Record<string, string>, tweak = (f: PullFile[]) => f } = {}) {
  const files: PullFile[] = [];
  for (const [path, text] of Object.entries(after)) {
    if (moved[path]) files.push(fileOf(path, before[moved[path]], text, moved[path]));
    else if (before[path] !== text) files.push(fileOf(path, before[path], text));
  }
  for (const path of Object.keys(before)) if (!(path in after) && !Object.values(moved).includes(path)) files.push(fileOf(path, before[path], undefined));
  return aelVerdict({ files: tweak(files), paths: Object.keys(after), text: (path) => after[path] });
}
/** BASE with system.k's text replaced, other files put in or (undefined) taken out. */
function edit(swaps: [string, string][], files: Record<string, string | undefined> = {}): Tree {
  let text = SYSTEM;
  for (const [from, to] of swaps) {
    assert.ok(text.includes(from), from);
    text = text.replace(from, () => to);
  }
  const all: Record<string, string | undefined> = { ...BASE, ".ael/system.k": text, ...files };
  return Object.fromEntries(Object.entries(all).filter((e): e is [string, string] => e[1] !== undefined));
}
const kept = (v: ReturnType<typeof verdict>, message?: string) => assert.deepEqual(v, { kept: true }, message);
const waits = (v: ReturnType<typeof verdict>, why: RegExp) => {
  assert.equal(v.kept, false);
  assert.match(v.kept ? "" : v.why, why);
};

const STATE_RS = `        impl.glob("core/src/state.rs")\n`;
const FORBID_UI = `        ael.Forbid(ref.component("ui")) {per = [ref.decision("core_without_gpui")]}\n`;

describe("a change of .ael/ that keeps the forbidden dependencies (#2057)", () => {
  it("condition 1: adds a new file to owns", () => {
    kept(verdict(edit([[STATE_RS, `${STATE_RS}        impl.glob("core/src/new.rs", purpose = "new")\n`]], { "core/src/new.rs": "x\n" })));
    kept(verdict(edit([[STATE_RS, `${STATE_RS}        impl.glob("core/src/new/**")\n`]], { "core/src/new/a.rs": "x\n" })), "a folder");
  });
  it("condition 1: gives a file no component owned an owner", () => {
    kept(verdict(edit([[STATE_RS, `${STATE_RS}        impl.glob("README.md")\n`]])));
  });
  it("adds forbids, and a component with its files", () => {
    kept(verdict(edit([[FORBID_UI, `${FORBID_UI}        ael.Forbid(ref.component("http")) {reason = "r"}\n`]])));
    kept(verdict(edit([[`ael.Component("gpui")`, `ael.Component("cli") {\n    title = "cli"\n}\n\nimpl.Bind(ref.component("cli")) {owns = [impl.glob("cli/**")]}\n\nael.Component("gpui")`]], { "cli/main.rs": "x\n" })));
  });
  it("takes a deleted file, or a deleted folder, out of owns", () => {
    kept(verdict(edit([[STATE_RS, ""]], { "core/src/state.rs": undefined })));
    kept(verdict(edit([[`        impl.glob("core/src/state/**")\n`, ""]], { "core/src/state/a.rs": undefined, "core/src/state/deep/b.rs": undefined })));
  });
  it("follows a file renamed within its component", () => {
    kept(verdict(edit([[STATE_RS, `        impl.glob("core/src/states.rs")\n`]], { "core/src/state.rs": undefined, "core/src/states.rs": "x\n" }), { moved: { "core/src/states.rs": "core/src/state.rs" } }));
  });
  it("changes only texts, uses, pins, or the order", () => {
    kept(verdict(edit([[`title = "core"`, `title = "the core"`], [`{purpose = "draws"}`, `{purpose = "draws it"}`], [`"the root"`, `"root"`]])));
    kept(verdict({ ...BASE, ".ael/ael.pins": "other\n" }));
    kept(verdict(edit([], { ".ael/ael.pins": undefined })));
    kept(verdict(edit([[FORBID_UI, ""], [`    forbids = [\n`, `    forbids = [\n${FORBID_UI}`]])));
  });
  it("moves the spec to another file unchanged", () => {
    const { ".ael/system.k": system, ...rest } = BASE;
    kept(verdict({ ...rest, ".ael/parts/system.k": system }, { moved: { ".ael/parts/system.k": ".ael/system.k" } }));
  });
  it("takes a Waiver or an ignored glob out", () => {
    kept(verdict(BASE, { before: { ...BASE, ".ael/changes/w.k": WAIVER } }));
    kept(verdict({ ...BASE, ".ael/kcl.mod": MOD.replace(`"tests/**"`, "") }));
  });
});

describe("a change of .ael/ that loosens them (#2057)", () => {
  it("condition 2: takes a forbids item out, or comments it out, or points it elsewhere", () => {
    waits(verdict(edit([[FORBID_UI, ""]])), /`core`.*`ui`/);
    waits(verdict(edit([[FORBID_UI, `        # ${FORBID_UI.trim()}\n`]])), /`core`.*`ui`/);
    waits(verdict(edit([[FORBID_UI, FORBID_UI.replace(`"ui"`, `"http"`)]])), /`core`.*`ui`/);
  });
  it("condition 2: also with an owns added in the same change", () => {
    waits(verdict(edit([[FORBID_UI, ""], [STATE_RS, `${STATE_RS}        impl.glob("core/src/new.rs")\n`]], { "core/src/new.rs": "x\n" })), /`core`.*`ui`/);
  });
  it("condition 2: moves a component away from the parent whose forbids it inherits", () => {
    waits(verdict(edit([[`    parent = ref.component("core")\n`, ""]])), /`state`/);
  });
  it("condition 3: deletes a component that has forbids, its own or its parent's", () => {
    const own = `ael.Component("state") {\n    parent = ref.component("core")\n    forbids = [ael.Forbid(ref.component("http")) {reason = "no I/O"}]\n}\n`;
    waits(verdict(edit([[own, ""], [`impl.Bind(ref.component("state"))`, `impl.Bind(ref.component("core"))`]])), /`state`/);
    const { ".ael/system.k": _s, ".ael/kcl.mod": _m, ".ael/ael.pins": _p, ...none } = BASE;
    waits(verdict(none), /`core`/);
  });
  it("condition 3: adds a Waiver, or widens one", () => {
    waits(verdict({ ...BASE, ".ael/changes/w.k": WAIVER }), /Waiver/);
    const before = { ...BASE, ".ael/changes/w.k": WAIVER };
    waits(verdict({ ...BASE, ".ael/changes/w.k": WAIVER.replace(`[ref.component("state")]`, `[ref.component("state"), ref.component("core")]`) }, { before }), /Waiver/);
    waits(verdict({ ...BASE, ".ael/changes/w.k": WAIVER.replace("arch/forbidden-dep", "arch/visibility") }, { before }), /Waiver/);
    kept(verdict({ ...BASE, ".ael/changes/w.k": WAIVER.replace("until it moves", "soon") }, { before }), "its reason only");
  });
  it("condition 3: takes more files out of the check", () => {
    waits(verdict({ ...BASE, ".ael/kcl.mod": MOD.replace(`"tests/**"`, `"tests/**", "ui/**"`) }), /ignore/);
    waits(verdict({ ...BASE, ".ael/kcl.mod": MOD.replace(`"tests/**"`, `"**"`) }), /ignore/);
  });
});

describe("a change of .ael/ that cannot be told (#2057)", () => {
  it("condition 4: a patch that is missing, cut or not of this head", () => {
    const after = edit([[STATE_RS, `${STATE_RS}        impl.glob("core/src/new.rs")\n`]], { "core/src/new.rs": "x\n" });
    const system = (change: (f: PullFile) => PullFile) => (files: PullFile[]) => files.map((f) => (f.filename === ".ael/system.k" ? change(f) : f));
    waits(verdict(after, { tweak: system(({ patch: _, ...f }) => f) }), /差分/);
    waits(verdict(after, { tweak: system((f) => ({ ...f, patch: f.patch!.split("\n").slice(0, -3).join("\n") })) }), /差分/);
    waits(verdict(after, { tweak: system((f) => ({ ...f, patch: f.patch!.replace("+import ael.impl", "+import ael.other") })) }), /差分/);
  });
  it("condition 4: a file of .ael/ that is not there to read", () => {
    const after = edit([[STATE_RS, `${STATE_RS}        impl.glob("core/src/new.rs")\n`]], { "core/src/new.rs": "x\n" });
    waits(aelVerdict({ files: [fileOf(".ael/system.k", SYSTEM, after[".ael/system.k"])], paths: Object.keys(after), text: () => undefined }), /読めない/);
  });
  it("moves a file that stays to another component", () => {
    waits(verdict(edit([[STATE_RS, ""], [`impl.glob("main.rs")`, `impl.glob("main.rs"), impl.glob("core/src/state.rs")`]])), /core\/src\/state\.rs/);
    waits(verdict(edit([[`impl.glob("main.rs")`, `impl.glob("main.rs"), impl.glob("core/src/state/deep/**")`]])), /core\/src\/state\/deep\/b\.rs/);
    waits(verdict(edit([[STATE_RS, ""]])), /core\/src\/state\.rs/);
    waits(verdict(edit([[STATE_RS, ""], [`impl.glob("main.rs")`, `impl.glob("main.rs"), impl.glob("ui2/states.rs")`]], { "core/src/state.rs": undefined, "ui2/states.rs": "x\n" }), { moved: { "ui2/states.rs": "core/src/state.rs" } }), /ui2\/states\.rs/);
  });
  it("changes what binds an import to an external component", () => {
    waits(verdict(edit([[`"gpui", "gpui_platform"`, `"gpui"`]])), /packages/);
    waits(verdict(edit([[`ael.Component("http") {external = True}`, `ael.Component("http") {external = True}\nimpl.Bind(ref.component("ui")) {packages = ["gpui/sub"]}`]])), /packages/);
  });
  it("is written in a way the bot does not read", () => {
    waits(verdict(edit([[`    forbids = [\n`, `    forbids = [x for x in all if x] + [\n`]])), /読めない/);
    waits(verdict(edit([[`import ael.ref`, `import ael.ref\nforbidden = []`]])), /読めない/);
    waits(verdict(edit([[`impl.glob("main.rs")`, `impl.glob("main.\${ext}")`]])), /読めない/);
    waits(verdict(edit([[`ael.Component("ui") {`, `ael.Component("core") {}\nael.Component("ui") {`]])), /読めない/);
    waits(verdict(edit([[`"core/src/state/**"`, `"core/src/{state,x}/**"`]])), /読めない/);
  });
  it("changes another file of .ael/, or another setting of kcl.mod", () => {
    waits(verdict({ ...BASE, ".ael/.gen/ael/arch.k": "x\n" }), /\.gen/);
    waits(verdict({ ...BASE, ".ael/kcl.mod": MOD.replace("[ael]", `[dependencies]\nael = "1"\n\n[ael]`) }), /kcl\.mod/);
  });
});

describe("judgeAel (#2057)", () => {
  const REPO = "4rtofl/Gasho.GPUI";
  const SHA = "a".repeat(40);
  const after = edit([[STATE_RS, `${STATE_RS}        impl.glob("core/src/new.rs")\n`]], { "core/src/new.rs": "x\n" });
  const files = [fileOf(".ael/system.k", SYSTEM, after[".ael/system.k"]), fileOf("core/src/new.rs", undefined, "x\n")];
  function fake(tree: { status?: number; truncated?: boolean; mode?: string } = {}) {
    const asked: string[] = [];
    const api = {
      async rest(_method: string, path: string) {
        asked.push(path);
        assert.equal(path, `/repos/${REPO}/git/trees/${SHA}?recursive=1`);
        if (tree.status) throw new GitHubError(tree.status, "no");
        return { truncated: tree.truncated ?? false, tree: Object.keys(after).map((p) => ({ path: p, type: "blob", mode: p.startsWith(".ael/") ? (tree.mode ?? "100644") : "100644" })) };
      },
      async text(path: string) {
        asked.push(path);
        return after[/^\/repos\/4rtofl\/Gasho\.GPUI\/contents\/(.*)\?ref=a{40}$/.exec(path)![1]];
      },
    } as unknown as GitHub;
    return { api, asked };
  }
  it("reads the tree and the spec at the head, and tells", async () => {
    const { api, asked } = fake();
    assert.deepEqual(await judgeAel(api, REPO, SHA, files), { kept: true });
    assert.deepEqual(asked, [`/repos/${REPO}/git/trees/${SHA}?recursive=1`, `/repos/${REPO}/contents/.ael/system.k?ref=${SHA}`], "kcl.mod did not change");
  });
  it("condition 5: asks nothing when nothing under .ael/ changed", async () => {
    const { api, asked } = fake();
    assert.equal(await judgeAel(api, REPO, SHA, [files[1]]), undefined);
    assert.deepEqual(asked, []);
  });
  it("condition 4: waits when the tree is cut, refused or holds a link", async () => {
    for (const tree of [{ truncated: true }, { status: 404 }, { mode: "120000" }]) {
      const v = await judgeAel(fake(tree).api, REPO, SHA, files);
      assert.equal(v?.kept, false, JSON.stringify(tree));
    }
  });
  it("passes on the other errors: the run fails, and nothing is decided", async () => {
    await assert.rejects(judgeAel(fake({ status: 500 }).api, REPO, SHA, files));
  });
});
