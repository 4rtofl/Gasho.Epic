// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { THRESHOLD } from "./rules.ts";
import { fileKind, fileLines, newDependencies, route, schemaBreaks, vanishedExports, type PullFile, type RouteInput, type SubPull } from "./route.ts";

// ---- Small fixtures: a file of a sub PR, as GitHub lists it ----

/** A file whose added lines are `lines` (the counts are GitHub's, larger than the lines given). */
const file = (filename: string, additions: number, deletions: number, lines: string[] = []): PullFile => ({
  filename,
  additions,
  deletions,
  patch: ["@@ -1,1 +1,1 @@", ...lines.map((l) => `+${l}`)].join("\n"),
});

/** A Rust file: a hunk of product lines (with `lines` among them), and a hunk of `tests` lines with a `#[test]`. */
function rust(filename: string, product: number, tests: number, lines: string[] = []): PullFile {
  const prod = [...lines, ...Array(Math.max(0, product - lines.length)).fill("    let x = 1;")];
  const test = tests > 0 ? ["#[test]", ...Array(tests - 1).fill("    assert!(true);")] : [];
  const patch = ["@@ -1,1 +1,1 @@", ...prod.map((l) => `+${l}`), ...(tests > 0 ? ["@@ -90,1 +90,1 @@", ...test.map((l) => `+${l}`)] : [])].join("\n");
  return { filename, additions: product + tests, deletions: 0, patch };
}

const pull = (repo: string, number: number, files: PullFile[], schema?: SubPull["schema"]): SubPull => ({ repo, number, files, schema });

const RELEASED = { "Gasho.Daemon": true, "Gasho.Hub": true, "Gasho.Web": true, "Gasho.Plugins": true, "Gasho.GPUI": false, "Gasho.Mobile": false, "Gasho.Senju": false };

const input = (over: Partial<RouteInput>): RouteInput => ({
  bump: "minor",
  issueType: "Feature",
  subs: [],
  pulls: [],
  released: RELEASED,
  history: { hold: false, pushers: [], commenters: [] },
  ...over,
});

const ids = (hits: { id: string }[]) => hits.map((h) => h.id);
const points = (r: ReturnType<typeof route>) => Object.fromEntries(r.score.map((s) => [s.id, s.points]));

/** A protocol.schema.json before and after: a definition gained, nothing lost. */
const SCHEMA_BEFORE = JSON.stringify({
  definitions: {
    Hello: { type: "object", properties: { type: { const: "hello", type: "string" }, token: { type: "string" } }, required: ["type", "token"] },
    ToHost: { anyOf: [{ $ref: "#/definitions/Hello" }] },
  },
});
const SCHEMA_ADDED = JSON.stringify({
  definitions: {
    Hello: { type: "object", properties: { type: { const: "hello", type: "string" }, token: { type: "string" }, name: { type: "string" } }, required: ["type", "token"] },
    Chat: { type: "object", properties: { type: { const: "chat", type: "string" } }, required: ["type"] },
    ToHost: { anyOf: [{ $ref: "#/definitions/Hello" }, { $ref: "#/definitions/Chat" }] },
  },
});

// ---- The examples of #215 (試算) ----
// The real sub PRs, cut down to the files and lines that decide the route; the sizes are the real ones, rounded.

describe("the examples of #215", () => {
  it("#136 「Codex の確認で『今後も許可』」: only codex_map.rs, but H9 (\"decision\") sends it to a person", () => {
    const r = route(
      input({
        pulls: [
          pull("Gasho.Daemon", 118, [
            rust("daemon/src/codex_map.rs", 192, 0, ["    decision.map(|d| json!({ \"decision\": d })),", "    PermissionRequestInfo {"]),
            rust("daemon/src/codex_map/tests.rs", 0, 190),
          ]),
          pull("Gasho.Web", 76, [file("e2e/tests/session-cards.spec.ts", 16, 0)]),
        ],
      }),
    );
    assert.equal(r.route, "human");
    assert.deepEqual(ids(r.hard), ["H9"]);
    assert.match(r.hard[0].detail[0], /codex_map\.rs/);
    assert.deepEqual(points(r), { S17: 1, S18: 1 });
    assert.equal(r.total, 2);
  });

  it("#96 Remote Control Shell: H8 sends it to a person (and it has 13 points besides)", () => {
    const r = route(
      input({
        pulls: [
          pull("Gasho.Hub", 73, [
            file("go/internal/relay/terminal.go", 374, 0, ["// Not in the operations log: what is typed (passwords)"]),
            file("go/internal/relay/client.go", 5, 0),
            file("go/internal/relay/terminal_test.go", 312, 0),
          ]),
          pull(
            "Gasho.Daemon",
            101,
            [
              rust("daemon/src/shells.rs", 448, 0),
              rust("daemon/src/shells/tests.rs", 0, 352),
              rust("daemon/src/daemon.rs", 42, 0, ["        tokio::spawn(async move {"]),
              rust("daemon/src/terminal.rs", 16, 0),
              file("protocol/schema/protocol.schema.json", 198, 0),
              file("protocol/src/generated.rs", 251, 0),
            ],
            { before: SCHEMA_BEFORE, after: SCHEMA_ADDED },
          ),
          pull("Gasho.Web", 64, [
            file("apps/web/package.json", 2, 0, ['    "@xterm/xterm": "^5.5.0",', '    "@xterm/addon-fit": "^0.10.0",']),
            file("apps/web/src/lib/terminals.ts", 640, 0),
            file("packages/plugin-sdk/src/index.ts", 48, 0, ["export function useTerminal(id: string) {"]),
            file("packages/protocol/src/index.ts", 67, 6),
            file("apps/web/test/terminal.test.tsx", 367, 0),
          ]),
          pull("Gasho.Plugins", 254, [
            file("remote-control-shell/src/daemon/jobs.ts", 0, 1407),
            file("remote-control-shell/src/web/panel.tsx", 63, 1500),
            file("remote-control-shell/test/jobs.test.ts", 0, 1100),
          ]),
        ],
      }),
    );
    assert.equal(r.route, "human");
    assert.deepEqual(ids(r.hard), ["H8"]);
    assert.deepEqual(points(r), { S1: 3, S2: 2, S5: 1, S6: 1, S7: 1, S9: 1, S10: 1, S11: 1, S17: 1, S18: 1 });
    assert.equal(r.total, 13);
  });

  it("#121 hooks の DB: H3 sends it to a person", () => {
    const r = route(
      input({
        pulls: [
          pull("Gasho.Hub", 78, [
            file("go/internal/hubdb/hubdb.go", 3, 2),
            file("go/internal/migrations/migrations.go", 24, 0),
            file("go/internal/relay/daemon.go", 29, 1),
            file("go/internal/store/relay.go", 12, 8),
            file("go/internal/relay/relay_test.go", 77, 5),
            file("go/internal/store/relay_test.go", 46, 0),
          ]),
        ],
      }),
    );
    assert.equal(r.route, "human");
    assert.deepEqual(ids(r.hard), ["H3"]);
    assert.deepEqual(points(r), { S7: 1, S18: 1 });
  });

  it("#203 Just Chat: no hard rule, but 10 points (5 or more) send it to a person", () => {
    // #215 counted 11: its trial counted `std::fs::remove_dir` in a #[test] hunk of chat.rs as S12. The rules count
    // a hunk with #[test] as tests, so it is 10 here. The route is the same.
    const r = route(
      input({
        pulls: [
          pull("Gasho.Hub", 95, [file("go/internal/relay/check.go", 41, 4), file("go/internal/relay/client.go", 8, 1), file("go/internal/relay/relay_test.go", 99, 0)]),
          pull(
            "Gasho.Daemon",
            142,
            [
              rust("daemon/src/chat.rs", 140, 82),
              rust("daemon/src/codex_sessions.rs", 106, 0, ["    PermissionDecision, QuestionAnswer, SessionInfo,"]),
              rust("daemon/src/launch.rs", 73, 0),
              rust("daemon/src/launch/tests.rs", 0, 108),
              file("protocol/schema/protocol.schema.json", 19, 0),
            ],
            { before: SCHEMA_BEFORE, after: SCHEMA_ADDED },
          ),
          pull("Gasho.Web", 91, [
            file("apps/web/src/App.tsx", 3, 1),
            file("apps/web/src/plugins/conversation.tsx", 260, 0),
            file("packages/plugin-sdk/src/index.ts", 93, 4, ["export function useConversation() {"]),
            file("packages/protocol/src/index.ts", 32, 2),
            file("apps/web/test/plugin-chat.test.tsx", 160, 0),
          ]),
          pull("Gasho.Plugins", 264, [file("just-chat/src/web/chat-view.tsx", 900, 0), file("just-chat/src/daemon/store.ts", 188, 0), file("just-chat/test/chat.test.tsx", 315, 0)]),
        ],
      }),
    );
    // chat.rs's #[test] hunk has a std::fs::remove_dir that does not count.
    const chat = r.score.find((s) => s.id === "S12");
    assert.equal(chat, undefined);
    assert.deepEqual(ids(r.hard), []);
    assert.deepEqual(points(r), { S1: 2, S2: 2, S5: 1, S6: 1, S7: 1, S9: 1, S17: 1, S18: 1 });
    assert.equal(r.total, 10);
    assert.equal(r.route, "human");
  });

  it("#152 GPUI のセッション画面（about 6,800 lines）: S3 takes it to 0 points, automatic", () => {
    const r = route(
      input({
        pulls: [
          pull("Gasho.GPUI", 37, [
            rust("src/ui/composer.rs", 1451, 0, ["    AskedQuestion, BackgroundTask, PermissionMode,"]),
            file("src/ui/detail.rs", 935, 710),
            file("src/ui/mod.rs", 819, 49),
            file("src/ui/session_tabs.rs", 615, 0),
            file("src/transcript_group.rs", 270, 0),
            file("tests/transcript_group.rs", 256, 0),
            file("README.md", 8, 5),
          ]),
        ],
      }),
    );
    assert.equal(r.route, "auto");
    assert.deepEqual(ids(r.hard), []);
    assert.deepEqual(points(r), { S3: -2, S17: 1, S18: 1 });
    assert.equal(r.total, 0);
  });

  it("#134 「送るのを待っている入力が消える」: 2 points, automatic", () => {
    const r = route(
      input({
        issueType: "Bug",
        pulls: [
          pull("Gasho.Daemon", 111, [
            rust("daemon/src/launch.rs", 57, 0),
            rust("daemon/src/managed.rs", 175, 0),
            rust("daemon/src/daemon/busy.rs", 16, 0),
            rust("daemon/src/daemon/answering.rs", 7, 0),
            rust("daemon/src/daemon/busy/tests.rs", 25, 228),
            rust("daemon/src/managed/tests.rs", 57, 160),
          ]),
        ],
      }),
    );
    assert.equal(r.route, "auto");
    assert.deepEqual(ids(r.hard), []);
    assert.deepEqual(points(r), { S1: 1, S7: 1 });
    assert.equal(r.total, 2);
  });
});

// ---- The rules, one at a time ----

describe("route", () => {
  const one = (repo: string, f: PullFile, over: Partial<RouteInput> = {}) => route(input({ issueType: "Bug", pulls: [pull(repo, 1, [f])], ...over }));

  it("sends bump:major, a sub-issue closed as not planned and what happened on the pull request to a person", () => {
    assert.deepEqual(ids(route(input({ bump: "major" })).hard), ["H1"]);
    assert.deepEqual(ids(route(input({ subs: [{ repo: "Gasho.Hub", number: 3, stateReason: "NOT_PLANNED" }] })).hard), ["H11"]);
    assert.deepEqual(ids(route(input({ subs: [{ repo: "Gasho.Hub", number: 3, stateReason: "COMPLETED" }] })).hard), []);
    for (const history of [
      { hold: true, pushers: [], commenters: [] },
      { hold: false, pushers: ["someone"], commenters: [] },
      { hold: false, pushers: [], commenters: ["someone"] },
    ]) {
      const r = route(input({ history }));
      assert.deepEqual(ids(r.hard), ["H12"]);
      assert.equal(r.route, "human");
    }
  });

  it("sends the automation's own files to a person, tests of the bot included (H2)", () => {
    assert.deepEqual(ids(one("Gasho.Epic", file("scripts/epic/rules.ts", 1, 1)).hard), ["H2"]);
    assert.deepEqual(ids(one("Gasho.Epic", file("scripts/epic/route.test.ts", 1, 1)).hard), ["H2"]);
    assert.deepEqual(ids(one("Gasho.Epic", file("versions.json", 1, 1)).hard), ["H2"]);
    assert.deepEqual(ids(one("Gasho.Epic", file("infra/staging/src/index.ts", 1, 1)).hard), ["H2"]);
    assert.deepEqual(ids(one("Gasho.Epic", file("infra/staging/test/route.test.ts", 1, 1)).hard), ["H2"]);
    assert.deepEqual(ids(one("Gasho.Hub", file(".github/workflows/epic-notify.yml", 1, 1)).hard), ["H2"]);
    assert.deepEqual(ids(one("Gasho.Epic", file("README.md", 10, 1)).hard), []);
  });

  it("leaves tests out of the paths of the hard rules (H3)", () => {
    assert.deepEqual(ids(one("Gasho.Hub", file("go/internal/migrations/migrations_test.go", 30, 0)).hard), []);
  });

  it("knows the installer, the connection's auth and the remote paths to files (H6, H7, H8)", () => {
    assert.deepEqual(ids(one("Gasho.Daemon", file("daemon/src/self_update.rs", 3, 0)).hard), ["H6"]);
    assert.deepEqual(ids(one("Gasho.Daemon", file("daemon/src/install.rs", 3, 0)).hard), ["H6"]);
    assert.deepEqual(ids(one("Gasho.Web", file("scripts/release.ts", 3, 0)).hard), ["H6"]);
    assert.deepEqual(ids(one("Gasho.Hub", file("go/internal/auth/auth.go", 3, 0)).hard), ["H7"]);
    assert.deepEqual(ids(one("Gasho.Web", file("go/internal/files/files.go", 3, 0)).hard), ["H8"]);
    assert.deepEqual(ids(one("Gasho.Plugins", file("remote-control-shell/src/daemon/shell.ts", 3, 0)).hard), ["H8"]);
  });

  it("sends a change of the answer to a permission prompt to a person (H9), but not dangerouslySetInnerHTML", () => {
    assert.deepEqual(ids(one("Gasho.Daemon", file("daemon/src/permissions.rs", 3, 0)).hard), ["H9"]);
    for (const line of ['  "decision": "allow",', "let allow_always = true;", "--dangerously-skip-permissions", 'mode: "bypassPermissions"']) {
      assert.deepEqual(ids(one("Gasho.Web", file("apps/web/src/a.ts", 1, 0, [line])).hard), ["H9"], line);
    }
    const html = one("Gasho.Web", file("apps/web/src/a.tsx", 1, 0, ["<div dangerouslySetInnerHTML={{ __html: x }} />"]));
    assert.deepEqual(ids(html.hard), []);
    assert.equal(points(html).S14, 1);
  });

  it("reads only the lines a sub PR added, and only in the product: a removed word or a word in a test does not count", () => {
    const removed: PullFile = { filename: "apps/web/src/a.ts", additions: 0, deletions: 1, patch: '@@ -1 +1 @@\n-  "decision": "allow",' };
    assert.deepEqual(ids(one("Gasho.Web", removed).hard), []);
    const inTest: PullFile = { filename: "daemon/src/a.rs", additions: 3, deletions: 0, patch: '@@ -1 +1 @@\n+#[test]\n+fn t() {\n+    json!({ "decision": "allow" });' };
    assert.deepEqual(ids(one("Gasho.Daemon", inTest).hard), []);
  });

  it("tells a workflow's permissions and secrets (H10) from another change of a workflow (S16)", () => {
    assert.deepEqual(ids(one("Gasho.Web", file(".github/workflows/e2e.yml", 1, 0, ["    permissions:"])).hard), ["H10"]);
    assert.deepEqual(ids(one("Gasho.Web", file(".github/workflows/e2e.yml", 1, 0, ["        env: { T: ${{ secrets.T }} }"])).hard), ["H10"]);
    const plain = one("Gasho.Web", file(".github/workflows/e2e.yml", 1, 0, ["      - run: npm test"]));
    assert.deepEqual(ids(plain.hard), []);
    assert.equal(points(plain).S16, 1);
  });

  it("counts an indicator once, however many files hit it", () => {
    const r = route(input({ issueType: "Bug", pulls: [pull("Gasho.Daemon", 1, [rust("daemon/src/launch.rs", 10, 0), rust("daemon/src/managed.rs", 10, 0), rust("daemon/src/sessions.rs", 10, 0)])] }));
    assert.deepEqual(points(r), { S7: 1 });
    assert.equal(r.score[0].detail.length, 3);
  });

  it("counts the size in released repositories only, and lock, generated and document files not at all", () => {
    const r = route(
      input({
        issueType: "Bug",
        pulls: [
          pull("Gasho.Hub", 1, [
            file("go/internal/x/x.go", 290, 0),
            file("go/internal/x/x_test.go", 50, 0),
            file("go.sum", 900, 0),
            file("docs/x.md", 900, 0),
            file("go/internal/gen/generated.go", 900, 0),
          ]),
          pull("Gasho.Mobile", 2, [file("app/src/main/x.kt", 900, 0)]),
        ],
      }),
    );
    assert.equal(points(r).S1, undefined);
    assert.deepEqual(ids(r.score), []);
    const bigger = route(input({ issueType: "Bug", pulls: [pull("Gasho.Hub", 1, [file("go/internal/x/x.go", 300, 0), file("go/internal/x/x_test.go", 300, 0)])] }));
    assert.equal(points(bigger).S1, 1);
    assert.equal(points(route(input({ issueType: "Bug", pulls: [pull("Gasho.Hub", 1, [file("go/internal/x/x.go", 3000, 0), file("go/internal/x/x_test.go", 900, 0)])] }))).S1, 3);
  });

  it("adds points for two and for three released repositories (S2)", () => {
    const two = route(input({ issueType: "Bug", pulls: [pull("Gasho.Hub", 1, [file("a.go", 1, 0)]), pull("Gasho.Web", 2, [file("a.ts", 1, 0)])] }));
    assert.equal(points(two).S2, 1);
    const three = route(input({ issueType: "Bug", pulls: [pull("Gasho.Hub", 1, [file("a.go", 1, 0)]), pull("Gasho.Web", 2, [file("a.ts", 1, 0)]), pull("Gasho.Daemon", 3, [file("a.rs", 1, 0)])] }));
    assert.equal(points(three).S2, 2);
  });

  it("takes 2 points off a change of repositories with no release only, until they release (S3)", () => {
    const gpui = pull("Gasho.GPUI", 1, [file("src/a.rs", 10, 0)]);
    assert.equal(points(route(input({ pulls: [gpui] }))).S3, -2);
    assert.equal(points(route(input({ pulls: [gpui], released: { ...RELEASED, "Gasho.GPUI": true } }))).S3, undefined);
    assert.equal(points(route(input({ pulls: [gpui, pull("Gasho.Hub", 2, [file("a.go", 1, 0)])] }))).S3, undefined);
    // Only Gasho.Epic's documents: not a change of an app at all.
    assert.equal(points(route(input({ pulls: [pull("Gasho.Epic", 3, [file("README.md", 1, 0)])] }))).S3, undefined);
  });

  it("counts Gasho.Senju as a repository with no release until its first senju-v tag (#822)", () => {
    const senju = pull("Gasho.Senju", 12, [file("scripts/release.ts", 400, 0), file("scripts/release.test.ts", 200, 0)]);
    const before = route(input({ pulls: [senju] }));
    assert.equal(points(before).S3, -2);
    assert.equal(points(before).S1, undefined);
    const after = route(input({ pulls: [senju], released: { ...RELEASED, "Gasho.Senju": true } }));
    assert.equal(points(after).S3, undefined);
    assert.equal(points(after).S1, 1);
  });

  it("adds a point when tests are less than 15% of more than 200 product lines (S4)", () => {
    const few = route(input({ issueType: "Bug", pulls: [pull("Gasho.Hub", 1, [file("a.go", 250, 0), file("a_test.go", 30, 0)])] }));
    assert.equal(points(few).S4, 1);
    const enough = route(input({ issueType: "Bug", pulls: [pull("Gasho.Hub", 1, [file("a.go", 250, 0), file("a_test.go", 40, 0)])] }));
    assert.equal(points(enough).S4, undefined);
  });

  it("tells a protocol that lost a name (H4) from one that only gained (S5), from the schema before and after", () => {
    const schema = (after: string) => route(input({ pulls: [pull("Gasho.Daemon", 1, [file("protocol/schema/protocol.schema.json", 5, 5)], { before: SCHEMA_BEFORE, after })] }));
    const added = schema(SCHEMA_ADDED);
    assert.deepEqual(ids(added.hard), []);
    assert.equal(points(added).S5, 1);
    const gone = JSON.parse(SCHEMA_BEFORE);
    delete gone.definitions.Hello.properties.token;
    gone.definitions.Hello.required = ["type"];
    const lost = schema(JSON.stringify(gone));
    assert.deepEqual(ids(lost.hard), ["H4"]);
    assert.match(lost.hard[0].detail.join(" "), /token が消えた/);
    // An unreadable schema goes to a person.
    assert.deepEqual(ids(schema("{not json").hard), ["H4"]);
  });

  it("without the schema, tells a lost name from the lines of the other protocol files", () => {
    const f: PullFile = { filename: "packages/protocol/src/index.ts", additions: 1, deletions: 1, patch: "@@ -1 +1 @@\n-  sessionTitle: string;\n+  sessionName: string;" };
    assert.deepEqual(ids(route(input({ pulls: [pull("Gasho.Web", 1, [f])] })).hard), ["H4"]);
    const g: PullFile = { filename: "packages/protocol/src/index.ts", additions: 1, deletions: 0, patch: "@@ -1 +1 @@\n+  sessionName?: string;" };
    assert.equal(points(route(input({ pulls: [pull("Gasho.Web", 1, [g])] }))).S5, 1);
  });

  it("tells plugin-sdk losing an exported name (H5) from only gaining (S6)", () => {
    const lost: PullFile = { filename: "packages/plugin-sdk/src/exports.js", additions: 0, deletions: 1, patch: '@@ -1 +1 @@\n-  "useNow",' };
    assert.deepEqual(ids(route(input({ pulls: [pull("Gasho.Web", 1, [lost])] })).hard), ["H5"]);
    const gained: PullFile = { filename: "packages/plugin-sdk/src/exports.js", additions: 1, deletions: 0, patch: '@@ -1 +1 @@\n+  "useLater",' };
    assert.equal(points(route(input({ pulls: [pull("Gasho.Web", 1, [gained])] }))).S6, 1);
  });

  it("goes to a person at the threshold and stays automatic below it", () => {
    assert.equal(THRESHOLD, 5);
    // S2 +2, S7 +1, S9 +1, S18 +1 = 5
    const five = route(
      input({
        pulls: [pull("Gasho.Hub", 1, [file("go/internal/relay/a.go", 10, 0)]), pull("Gasho.Web", 2, [file("apps/web/src/a.ts", 10, 0)]), pull("Gasho.Plugins", 3, [file("x/src/daemon/a.ts", 10, 0)])],
      }),
    );
    assert.equal(five.total, 5);
    assert.equal(five.route, "human");
    const four = route(
      input({
        issueType: "Bug",
        pulls: [pull("Gasho.Hub", 1, [file("go/internal/relay/a.go", 10, 0)]), pull("Gasho.Web", 2, [file("apps/web/src/a.ts", 10, 0)]), pull("Gasho.Plugins", 3, [file("x/src/daemon/a.ts", 10, 0)])],
      }),
    );
    assert.equal(four.total, 4);
    assert.equal(four.route, "auto");
  });
});

describe("fileKind and fileLines", () => {
  it("knows tests, locks, generated files and documents", () => {
    assert.equal(fileKind("go/internal/a/a_test.go"), "test");
    assert.equal(fileKind("apps/web/test/a.tsx"), "test");
    assert.equal(fileKind("e2e/tests/a.spec.ts"), "test");
    assert.equal(fileKind("package-lock.json"), "lock");
    assert.equal(fileKind("Cargo.lock"), "lock");
    assert.equal(fileKind("protocol/src/generated.rs"), "generated");
    assert.equal(fileKind("docs/a.md"), "doc");
    assert.equal(fileKind("daemon/src/a.rs"), "product");
    // A Rust module's tests.rs is read by its hunks (a #[test] in a hunk), like any Rust file.
    assert.equal(fileKind("daemon/src/a/tests.rs"), "product");
  });

  it("counts a Rust hunk with #[test] as tests, and an inline test module from where it opens", () => {
    const patch = [
      "@@ -0,0 +1,8 @@",
      "+pub fn run() {",
      "+    remove_dir_all(\"x\");",
      "+}",
      "+#[cfg(test)]",
      "+mod tests {",
      "+    #[test]",
      "+    fn t() {}",
      "+}",
    ].join("\n");
    const l = fileLines({ filename: "daemon/src/a.rs", additions: 8, deletions: 0, patch });
    assert.equal(l.product, 3);
    assert.equal(l.test, 5);
    assert.deepEqual(l.added, ["pub fn run() {", '    remove_dir_all("x");', "}"]);
    // `mod tests;` (tests in another file) is not a test module here: the hunk stays product.
    const decl = fileLines({ filename: "daemon/src/a.rs", additions: 3, deletions: 0, patch: "@@ -0,0 +1,3 @@\n+pub fn run() {}\n+#[cfg(test)]\n+mod tests;" });
    assert.equal(decl.product, 3);
    assert.equal(decl.test, 0);
  });

  it("counts a file GitHub gives no patch for by its numbers", () => {
    const l = fileLines({ filename: "apps/web/src/big.ts", additions: 4000, deletions: 10 });
    assert.equal(l.product, 4010);
    assert.deepEqual(l.added, []);
  });
});

describe("H14 .ael/ (#1202)", () => {
  it("sends a pull request whose sub PR changes .ael/ to a person, in any repository and whatever the kind of file", () => {
    for (const f of [file(".ael/daemon.k", 4, 0, ["component Sessions {"]), file(".ael/README.md", 2, 0), file(".ael/tests/sessions.k", 2, 0), file(".ael/ael.pins", 1, 1)]) {
      const r = route(input({ issueType: "Task", pulls: [pull("Gasho.Daemon", 360, [f])] }));
      assert.equal(r.route, "human", f.filename);
      assert.deepEqual(ids(r.hard), ["H14"], f.filename);
      assert.deepEqual(r.hard[0].detail, [`Daemon:${f.filename}`]);
    }
    const senju = route(input({ issueType: "Task", pulls: [pull("Gasho.Senju", 32, [file(".ael/senju.k", 1, 0)])] }));
    assert.deepEqual(ids(senju.hard), ["H14"]);
  });
  it("also when the file was moved out of .ael/", () => {
    const moved: PullFile = { ...file("docs/old.k", 0, 0), status: "renamed", previous_filename: ".ael/old.k" };
    assert.deepEqual(ids(route(input({ issueType: "Task", pulls: [pull("Gasho.Hub", 339, [moved])] })).hard), ["H14"]);
  });
  it("does not hit a file next to .ael/", () => {
    const r = route(input({ issueType: "Task", pulls: [pull("Gasho.Hub", 339, [file("go/internal/ael/x.go", 2, 0), file("docs/.ael.md", 2, 0)])] }));
    assert.deepEqual(ids(r.hard), []);
  });
});

describe("schemaBreaks", () => {
  const s = (o: object) => o as any;
  it("finds what went away or changed type, and nothing in what was only added", () => {
    assert.deepEqual(schemaBreaks(s(JSON.parse(SCHEMA_BEFORE)), s(JSON.parse(SCHEMA_ADDED))), []);
    assert.deepEqual(schemaBreaks(s({ definitions: { A: {} } }), s({ definitions: {} })), ["#/definitions/A が消えた"]);
    assert.deepEqual(schemaBreaks(s({ type: "string" }), s({ type: "number" })), ["# の型が変わった"]);
    assert.deepEqual(schemaBreaks(s({ type: ["string", "null"] }), s({ type: ["null", "string"] })), []);
    assert.deepEqual(schemaBreaks(s({ enum: ["a", "b"] }), s({ enum: ["a"] })), ['# の enum から "b" が消えた']);
    assert.deepEqual(schemaBreaks(s({ enum: ["a"] }), s({ enum: ["a", "b"] })), []);
    assert.deepEqual(schemaBreaks(s({ required: ["a"] }), s({ required: ["a", "b"] })), ["# で b が必須になった"]);
    assert.deepEqual(schemaBreaks(s({ description: "x", type: "string" }), s({ description: "y", type: "string" })), []);
  });

  it("matches the variants of anyOf by their const or $ref, not by their place", () => {
    const v = (t: string) => ({ type: "object", properties: { type: { const: t, type: "string" } } });
    assert.deepEqual(schemaBreaks(s({ anyOf: [v("a"), v("b")] }), s({ anyOf: [v("new"), v("a"), v("b")] })), []);
    assert.deepEqual(schemaBreaks(s({ anyOf: [v("a"), v("b")] }), s({ anyOf: [v("a")] })), ['#/anyOf[type="b"] が消えた']);
    assert.deepEqual(schemaBreaks(s({ anyOf: [{ $ref: "#/x" }] }), s({ anyOf: [{ $ref: "#/y" }] })), ["#/anyOf[$ref #/x] が消えた"]);
  });
});

describe("vanishedExports and newDependencies", () => {
  it("finds the names plugin-sdk no longer exports", () => {
    assert.deepEqual(vanishedExports(["export function useNow() {"], ["export function useNow(at: Date) {"]), []);
    assert.deepEqual(vanishedExports(["export interface PageProps {"], []), ["PageProps"]);
    assert.deepEqual(vanishedExports(['  "useNow",'], ['  "useLater",']), ["useNow"]);
    assert.deepEqual(vanishedExports(["export type { A, B as C } from './x';"], ["export type { A } from './x';"]), ["C"]);
    // A member of an interface is not an exported name.
    assert.deepEqual(vanishedExports(["  title: string;"], []), []);
  });

  it("counts a new dependency, not a new version of one there already is", () => {
    assert.deepEqual(newDependencies("apps/web/package.json", ['    "react": "^19.0.0",'], ['    "react": "^19.1.0",']), []);
    assert.deepEqual(newDependencies("apps/web/package.json", [], ['    "@xterm/xterm": "^5.5.0",', '    "version": "1.2.0",']), ["@xterm/xterm"]);
    assert.deepEqual(newDependencies("Cargo.toml", ['serde = "1"'], ['serde = "1.1"', 'ureq = { version = "3" }', 'version = "0.2.0"']), ["ureq"]);
    assert.deepEqual(newDependencies("go.mod", [], ["\tgolang.org/x/net v0.30.0"]), ["golang.org/x/net"]);
    assert.deepEqual(newDependencies("app/build.gradle.kts", [], ['    implementation("io.ktor:ktor-client-core:3.0.0")']), ["io.ktor:ktor-client-core"]);
  });
});
