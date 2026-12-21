// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The rules that route a bump:minor or bump:major Epic pull request to the automatic review or to a person (#215, #216):
// the paths, the words, the weights and the threshold, all in this one file. route.ts applies them; route.test.ts tests
// them. A change here changes which pull requests merge with no one looking, so this file is itself one of the
// automation's own files (H2): a pull request that touches it always goes to a person.
//
// Paths are matched against the path in the sub PR's repository. A repository of "*" is any repository. Words are
// matched against the lines a sub PR added (and, for H10, removed) in the files that count as the product: not tests,
// lock files, generated files or documents (FILE_KINDS). Each indicator counts once, however many files hit it.

/** At this many points or more, a person reviews. */
export const THRESHOLD = 5;

export interface PathRule {
  repo: string;
  path: RegExp;
}

/** What a file is, by its path. Only `product` lines count toward the size and the words. */
export const FILE_KINDS = {
  lock: [/(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|go\.sum|gradle\.lockfile)$/, /\.lock$/],
  generated: [/(^|\/)generated\//, /(^|\/)generated\.[a-z]+$/, /\.snap$/, /\.pb\.go$/, /_gen\.go$/, /\.min\.(js|css)$/],
  doc: [/\.(md|mdx|txt)$/i, /(^|\/)docs\//],
  test: [/(^|\/)(tests?|__tests__|e2e|testdata|androidTest)\//, /\.(test|spec)\.[a-z]+$/, /_test\.go$/, /Test\.kt$/],
};

/**
 * In a Rust file, a hunk with a test attribute (`#[test]`, `#[tokio::test]`) counts as test lines. A hunk that opens an
 * inline test module (`#[cfg(test)]` and then `mod tests {`) counts as test lines from there on: a new file is one hunk.
 */
export const RUST_TEST = /#\[(\w+::)*test(\]|\()/;
export const RUST_TEST_MODULE = { cfg: /^\s*#\[cfg\(test\)\]/, module: /^\s*(pub(\([^)]*\))?\s+)?mod\s+\w+\s*\{/ };

/** Repositories whose changes do not count toward the size, the repositories touched or S3: Gasho.Epic's are H2 or documents. */
export const NOT_AN_APP = ["Gasho.Epic"];

export interface HardRule {
  id: string;
  label: string;
  paths?: PathRule[];
  /** Words in the added lines of the product. */
  added?: RegExp[];
  /** Also the paths of tests (H2 only: a test of the bot is the bot too). */
  withTests?: boolean;
  /** The paths of every kind of file: tests, documents, generated and lock files too (H14: all of `.ael/` is the design). */
  allKinds?: boolean;
}

/** A. Any one of these, and a person reviews. H1, H4, H5, H10, H11, H12 and H13 are worked out in route.ts (H13 in main.ts). */
export const HARD: HardRule[] = [
  {
    id: "H2",
    label: "自動化の仕組みそのもの",
    withTests: true,
    paths: [
      // infra/: the staging stage (#614) and what comes after it in Gasho.Epic. It holds keys of CF and decides who gets in.
      { repo: "Gasho.Epic", path: /^(scripts|\.github|infra)\/|^versions\.json$/ },
      { repo: "*", path: /^\.github\/workflows\/(sub-pr-auto-merge|epic-notify)\.ya?ml$/ },
    ],
  },
  { id: "H3", label: "DB のスキーマ・migration", paths: [{ repo: "Gasho.Hub", path: /^go\/internal\/(migrations|hubdb)\// }] },
  {
    id: "H6",
    label: "自己更新・インストーラー・リリース・使う人の環境への書き込み",
    paths: [
      { repo: "*", path: /(^|\/)(selfupdate|self_update|install|installer|release|webrelease|latest|tgz|update_cli)(\/|\.[a-z]+$)/ },
      { repo: "*", path: /^infra\/install\// },
      { repo: "*", path: /^scripts\/release/ },
      { repo: "Gasho.Daemon", path: /^daemon\/src\/install\.rs$/ },
    ],
  },
  {
    id: "H7",
    label: "接続の認証・接続元の制限",
    paths: [
      { repo: "Gasho.Hub", path: /^go\/internal\/(auth|origins|netallow)\// },
      { repo: "Gasho.Web", path: /^go\/internal\/netallow\// },
    ],
  },
  {
    id: "H8",
    label: "遠隔からマシンのファイル・シェルに届く経路",
    paths: [
      { repo: "Gasho.Daemon", path: /^daemon\/src\/(media|files|folders|shells|terminal)(\/|\.rs$)/ },
      { repo: "Gasho.Daemon", path: /^terminal-host\/src\// },
      { repo: "Gasho.Hub", path: /^go\/internal\/(media|files)\// },
      { repo: "Gasho.Web", path: /^go\/internal\/files\// },
      { repo: "Gasho.Plugins", path: /^remote-control-shell\/src\/daemon\// },
    ],
  },
  {
    id: "H9",
    label: "権限確認の答えを変える",
    paths: [{ repo: "Gasho.Daemon", path: /^daemon\/src\/(permissions|hook_relay|tool_hold|accounts)(\/|\.rs$)/ }],
    // dangerouslySetInnerHTML is S14, not a permission.
    added: [/"decision"/, /\ballow_?always\b/i, /\bbypass_?permissions\b/i, /\bskip_?permissions\b/i, /\bdangerously(?!SetInnerHTML)[\w-]*/i],
  },
  {
    // AEL (#1200, #1202): the repository's design, its boundaries and the decisions behind them. A person accepts a change
    // of them, on the Epic pull request; never `ael check --allow-spec-edit` on a machine. bump:patch parents wait for it
    // too (scripts/lib/epic-approval.ts changesAel).
    id: "H14",
    label: "`.ael/` の設計の変更",
    allKinds: true,
    paths: [{ repo: "*", path: /^\.ael\// }],
  },
];

/** H10: words in the lines a workflow's diff added or removed. A workflow change without them is S16. */
export const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$/;
export const WORKFLOW_RISK = [/\bpermissions:/, /\bsecrets\./, /\bid-token\b/, /create-github-app-token/, /\bcontents:\s*write\b/, /\bpull_request_target\b/];

/** H4 and S5: the protocol. Daemon's protocol.schema.json is compared before and after; the others by the names their lines lose. */
export const PROTOCOL: PathRule[] = [
  { repo: "Gasho.Daemon", path: /^protocol\/(schema|src)\// },
  { repo: "Gasho.Daemon", path: /^protogen\// },
  { repo: "Gasho.Web", path: /^packages\/protocol\// },
  { repo: "Gasho.Mobile", path: /^core\/protocol\// },
];
export const PROTOCOL_SCHEMA = { repo: "Gasho.Daemon", path: "protocol/schema/protocol.schema.json" };

/** H5 and S6: the names plugin-sdk exports. */
export const PLUGIN_SDK: PathRule[] = [{ repo: "Gasho.Web", path: /^packages\/plugin-sdk\/src\// }];

export interface ScoreRule {
  id: string;
  label: string;
  points: number;
  paths?: PathRule[];
  added?: RegExp[];
}

/** B. Points; each counts once. S1–S6, S10, S16 and S18 are worked out in route.ts with the numbers below. */
export const SCORE: ScoreRule[] = [
  {
    id: "S7",
    label: "セッションの中核",
    points: 1,
    paths: [
      { repo: "Gasho.Daemon", path: /^daemon\/src\/(launch|managed|sessions|hibernate|asleep|screen|daemon)(\/|\.rs$)/ },
      { repo: "Gasho.Hub", path: /^go\/internal\/(relay|ws|store)\// },
    ],
  },
  {
    id: "S8",
    label: "保存される設定",
    points: 1,
    paths: [
      { repo: "Gasho.Daemon", path: /^daemon\/src\/config\.rs$/ },
      { repo: "Gasho.Hub", path: /^go\/internal\/config\// },
      { repo: "Gasho.Web", path: /^go\/internal\/config\// },
    ],
  },
  {
    id: "S9",
    label: "リリース済みの画面",
    points: 1,
    paths: [
      { repo: "Gasho.Web", path: /^apps\/web\/src\// },
      { repo: "Gasho.Plugins", path: /^[^/]+\/src\/web\// },
    ],
  },
  { id: "S11", label: "プロセスの起動", points: 1, added: [/Command::new/, /std::process/, /exec\.Command/, /child_process/, /\bspawn\(/] },
  { id: "S12", label: "ファイルの削除・上書き", points: 1, added: [/remove_dir_all/, /RemoveAll/, /fs::remove/, /rmSync/, /\bunlink/] },
  { id: "S13", label: "unsafe・FFI", points: 1, added: [/\bunsafe\b/, /extern\s+"C"/, /#\[no_mangle\]/] },
  { id: "S14", label: "HTML に入る経路", points: 1, added: [/dangerouslySetInnerHTML/, /innerHTML\s*=/, /\beval\(/, /new Function\b/] },
  { id: "S15", label: "受け口の追加", points: 1, added: [/HandleFunc\(/, /mux\.Handle/, /\.route\(/] },
  {
    id: "S17",
    label: "権限・資格情報の語",
    points: 1,
    added: [/\bPermission\w*/, /\bpermission_\w+/, /\b(approval|secret|password|credential)s?\b/i],
  },
];

/** S1: the product lines changed in released repositories, up to (not including) each bound. */
export const SIZE: { below: number; points: number }[] = [
  { below: 300, points: 0 },
  { below: 1000, points: 1 },
  { below: 3000, points: 2 },
  { below: Infinity, points: 3 },
];
/** S2: released repositories touched. */
export const REPOS = { two: 1, threeOrMore: 2 };
/** S3: only repositories with no release yet (Mobile and Senju today). It goes away by itself once they release. */
export const UNRELEASED_ONLY = -2;
/** S4: more than this many product lines in released repositories, and tests less than this share of them. */
export const FEW_TESTS = { over: 200, share: 0.15, points: 1 };
/** S5, S6: the protocol or plugin-sdk only gained names. */
export const PROTOCOL_ADDED = 1;
export const SDK_ADDED = 1;
/** S10: a new dependency (raising the version of one there already is counts 0). */
export const NEW_DEPENDENCY = 1;
export const DEPENDENCY_FILES = /(^|\/)(package\.json|Cargo\.toml|go\.mod|build\.gradle(\.kts)?|libs\.versions\.toml)$/;
/** S16: a workflow changed (without H10). */
export const WORKFLOW_CHANGED = 1;
/** S18: the parent's issue type. Bug and Task are 0. */
export const ISSUE_TYPE: Record<string, number> = { Feature: 1 };
