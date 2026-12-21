// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Routes a bump:minor or bump:major Epic pull request to the automatic review (`review:auto`) or to a person
// (`review:human`) from the sub PRs that closed its sub-issues (#215, #216). The rules are in rules.ts; this file applies
// them, with no GitHub and no Claude: main.ts reads what it needs and hands it over. Claude never decides the route. What
// anyone can write (an issue's text, comments, the lines of a diff) only ever sends a pull request to a person: the words
// in rules.ts add points or hit a hard rule, and nothing here takes points off for what a text says.
//
// 1. A hard rule (H1–H12, H14) hits: a person.
// 2. Otherwise the points (S1–S18) are added up: THRESHOLD or more, a person; fewer, the automatic review.
// 3. The automatic review answers "a person" (H13): a person. That step is in main.ts (effectiveRoute).

import {
  DEPENDENCY_FILES,
  FEW_TESTS,
  FILE_KINDS,
  HARD,
  ISSUE_TYPE,
  NEW_DEPENDENCY,
  NOT_AN_APP,
  PLUGIN_SDK,
  PROTOCOL,
  PROTOCOL_ADDED,
  PROTOCOL_SCHEMA,
  REPOS,
  RUST_TEST,
  RUST_TEST_MODULE,
  SCORE,
  SDK_ADDED,
  SIZE,
  THRESHOLD,
  UNRELEASED_ONLY,
  WORKFLOW,
  WORKFLOW_CHANGED,
  WORKFLOW_RISK,
  type PathRule,
} from "./rules.ts";

/** A file of a sub PR, as GitHub lists it (GET /pulls/{n}/files). patch is missing for a binary or a very large diff. */
export interface PullFile {
  filename: string;
  /** Where a renamed file was before (H14 counts both sides). */
  previous_filename?: string;
  status?: string;
  additions: number;
  deletions: number;
  patch?: string;
}

/** A sub PR: the repository, its number, its files, and Daemon's protocol.schema.json before and after it, when it changed. */
export interface SubPull {
  repo: string;
  number: number;
  files: PullFile[];
  schema?: { before?: string; after?: string };
}

/** What happened on the Epic pull request itself (H12). */
export interface History {
  /** `hold` was put on it at some time. */
  hold: boolean;
  /** Who pushed to epic/<n> besides the bot. */
  pushers: string[];
  /** Who commented on it (not bots). */
  commenters: string[];
}

export interface RouteInput {
  bump: "major" | "minor" | "patch" | undefined;
  /** The parent's issue type (Feature, Bug, Task). */
  issueType?: string;
  /** The sub-issues: the ones closed as not planned make H11. */
  subs: { repo: string; number: number; stateReason: string | null }[];
  pulls: SubPull[];
  /** Whether each repository has published a release (S1–S4). */
  released: Record<string, boolean>;
  history: History;
}

export interface Hit {
  id: string;
  label: string;
  /** Where it hit: a few files or a number, for the people reading the pull request. */
  detail: string[];
  points?: number;
}

export interface Routing {
  route: "auto" | "human";
  hard: Hit[];
  score: Hit[];
  total: number;
  threshold: number;
}

export type FileKind = "lock" | "generated" | "doc" | "test" | "product";

export function fileKind(path: string): FileKind {
  for (const kind of ["lock", "generated", "doc", "test"] as const) if (FILE_KINDS[kind].some((r) => r.test(path))) return kind;
  return "product";
}

const matches = (rules: PathRule[], repo: string, path: string) => rules.some((r) => (r.repo === "*" || r.repo === repo) && r.path.test(path));

/** A file's diff, split into product and test lines. */
export interface FileLines {
  kind: FileKind;
  /** Lines changed (added and removed) in the product, and in tests. */
  product: number;
  test: number;
  /** The lines of the product's hunks, without their + or -. */
  added: string[];
  removed: string[];
}

interface Hunk {
  /** Every line of the hunk in order, with its mark: "+", "-" or " " (context). */
  lines: { mark: string; text: string }[];
}

/** The hunks of a patch. */
function hunks(patch: string): Hunk[] {
  const out: Hunk[] = [];
  for (const line of patch.split("\n")) {
    if (line.startsWith("@@") || out.length === 0) out.push({ lines: [] });
    if (line.startsWith("@@")) continue;
    const mark = line[0];
    if (mark === "+" || mark === "-" || mark === " ") out.at(-1)!.lines.push({ mark, text: line.slice(1) });
  }
  return out;
}

const changedLines = (lines: Hunk["lines"]) => lines.filter((l) => l.mark !== " ");

/**
 * Where a Rust hunk's test lines start: 0 when it has a test attribute (the whole hunk is tests), the line of an inline
 * test module (`#[cfg(test)]` then `mod tests {`), or undefined when it has no tests.
 */
function rustTestStart(h: Hunk): number | undefined {
  const at = h.lines.findIndex((l, i) => RUST_TEST_MODULE.cfg.test(l.text) && h.lines.slice(i + 1, i + 3).some((n) => RUST_TEST_MODULE.module.test(n.text)));
  if (at >= 0) return h.lines.slice(0, at).some((l) => RUST_TEST.test(l.text)) ? 0 : at;
  return h.lines.some((l) => RUST_TEST.test(l.text)) ? 0 : undefined;
}

/**
 * Splits a file's diff into product and test lines. Lock, generated and document files count as neither. A file of
 * tests is all test lines. In a Rust file, a hunk with a `#[test]` is test lines, and so are the lines of an inline test
 * module (RUST_TEST, RUST_TEST_MODULE); the rest is product. With no patch (a binary or a very large diff), the counts
 * GitHub gives are all product, and no line is read.
 */
export function fileLines(file: PullFile): FileLines {
  const kind = fileKind(file.filename);
  const changed = file.additions + file.deletions;
  if (kind === "lock" || kind === "generated" || kind === "doc") return { kind, product: 0, test: 0, added: [], removed: [] };
  if (kind === "test") return { kind, product: 0, test: changed, added: [], removed: [] };
  const rust = file.filename.endsWith(".rs");
  let test = 0;
  const added: string[] = [];
  const removed: string[] = [];
  for (const h of hunks(file.patch ?? "")) {
    const start = rust ? rustTestStart(h) : undefined;
    const product = start === undefined ? h.lines : h.lines.slice(0, start);
    if (start !== undefined) test += changedLines(h.lines.slice(start)).length;
    for (const l of changedLines(product)) (l.mark === "+" ? added : removed).push(l.text);
  }
  return { kind, product: Math.max(0, changed - test), test, added, removed };
}

// ---- The protocol (H4, S5) and plugin-sdk (H5, S6) ----

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
const isObject = (v: unknown): v is { [k: string]: Json } => typeof v === "object" && v !== null && !Array.isArray(v);

/** How a variant of an anyOf or oneOf is told from the others: its $ref, or the const of a property (`type: "hello"`). */
function variantKey(v: Json, index: number): string {
  if (isObject(v)) {
    if (typeof v.$ref === "string") return `$ref ${v.$ref}`;
    if (isObject(v.properties)) {
      const consts = Object.entries(v.properties)
        .filter(([, p]) => isObject(p) && p.const !== undefined)
        .map(([k, p]) => `${k}=${JSON.stringify((p as any).const)}`)
        .sort();
      if (consts.length > 0) return consts.join(",");
    }
  }
  return `#${index}`;
}

const typesOf = (t: Json | undefined) => (t === undefined ? undefined : JSON.stringify((Array.isArray(t) ? [...t] : [t]).map(String).sort()));

/**
 * What a change of protocol.schema.json takes away from those who speak it (H4): a definition, a property or a variant
 * that is gone, an enum value that is gone, a property that became required, a type, $ref or const that changed. An
 * empty list: it only added (S5). Descriptions and the order of keys do not count.
 */
export function schemaBreaks(before: Json, after: Json, path = "#"): string[] {
  if (!isObject(before)) return JSON.stringify(before) === JSON.stringify(after) ? [] : [`${path} が変わった`];
  if (!isObject(after)) return [`${path} が消えた`];
  const out: string[] = [];
  if (before.type !== undefined && typesOf(before.type) !== typesOf(after.type)) out.push(`${path} の型が変わった`);
  if (before.$ref !== undefined && before.$ref !== after.$ref) out.push(`${path} の $ref が変わった`);
  if (before.const !== undefined && JSON.stringify(before.const) !== JSON.stringify(after.const)) out.push(`${path} の const が変わった`);
  if (Array.isArray(before.enum)) {
    const now = Array.isArray(after.enum) ? after.enum.map((v) => JSON.stringify(v)) : [];
    for (const v of before.enum) if (!now.includes(JSON.stringify(v))) out.push(`${path} の enum から ${JSON.stringify(v)} が消えた`);
  }
  const required = (s: { [k: string]: Json }) => (Array.isArray(s.required) ? s.required.map(String) : []);
  for (const r of required(after)) if (!required(before).includes(r)) out.push(`${path} で ${r} が必須になった`);
  for (const key of ["properties", "definitions", "$defs"]) {
    const b = before[key];
    if (!isObject(b)) continue;
    const a = isObject(after[key]) ? (after[key] as { [k: string]: Json }) : {};
    for (const [name, sub] of Object.entries(b)) {
      if (!(name in a)) out.push(`${path}/${key}/${name} が消えた`);
      else out.push(...schemaBreaks(sub, a[name], `${path}/${key}/${name}`));
    }
  }
  if (before.items !== undefined) out.push(...schemaBreaks(before.items, after.items ?? null, `${path}/items`));
  if (isObject(before.additionalProperties)) out.push(...schemaBreaks(before.additionalProperties, after.additionalProperties ?? null, `${path}/additionalProperties`));
  for (const key of ["anyOf", "oneOf", "allOf"]) {
    const b = before[key];
    if (!Array.isArray(b)) continue;
    const a = Array.isArray(after[key]) ? (after[key] as Json[]) : [];
    const byKey = new Map(a.map((v, i) => [variantKey(v, i), v]));
    b.forEach((v, i) => {
      const k = variantKey(v, i);
      const found = byKey.get(k);
      if (found === undefined) out.push(`${path}/${key}[${k}] が消えた`);
      else out.push(...schemaBreaks(v, found, `${path}/${key}[${k}]`));
    });
  }
  return out;
}

const KEYWORDS = new Set(
  (
    "export const let var type interface string number boolean null undefined readonly function return import from default true false " +
    "pub struct enum impl Option Vec String self Self let mut use crate super val fun data class object optional required properties items " +
    "description additionalProperties Record Array unknown any never void extends keyof typeof Some None Ok Err Box Result serde derive " +
    "rename skip_serializing_if alias async await declare as const new this if else for while match where fn mod"
  ).split(" "),
);

/** The names in a line of code that are not keywords (three characters or more), outside comments. */
function namesIn(line: string): string[] {
  const body = line.trim();
  if (!body || /^(\/\/|#|\*|\/\*)/.test(body)) return [];
  return (body.match(/\b[A-Za-z_][A-Za-z0-9_]{2,}\b/g) ?? []).filter((n) => !KEYWORDS.has(n));
}

/** The names that removed lines had and no added line has: something the protocol's users could no longer find. */
export function vanishedNames(removed: string[], added: string[]): string[] {
  const kept = new Set(added.flatMap(namesIn));
  return [...new Set(removed.flatMap(namesIn))].filter((n) => !kept.has(n)).sort();
}

/** The names a line of plugin-sdk exports: a declaration, an entry of SDK_EXPORTS, a name in `export { … }`. */
function exportedNames(line: string): string[] {
  const decl = /^\s*export\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|interface|type|enum|namespace)\s+([A-Za-z_$][\w$]*)/.exec(line);
  if (decl) return [decl[1]];
  const quoted = /^\s*"([A-Za-z_$][\w$]*)",?\s*$/.exec(line);
  if (quoted) return [quoted[1]];
  const listed = /^\s*(?:export\s+)?(?:type\s+)?\{?\s*([A-Za-z_$][\w$]*(?:\s+as\s+[A-Za-z_$][\w$]*)?(?:\s*,\s*(?:type\s+)?[A-Za-z_$][\w$]*(?:\s+as\s+[A-Za-z_$][\w$]*)?)*)\s*,?\s*\}?\s*(?:from\s+["'][^"']*["'])?;?\s*$/.exec(line);
  if (listed && (line.includes("export") || /,\s*$/.test(line) || /^\s*[A-Za-z_$][\w$]*\s*$/.test(line))) {
    return listed[1].split(",").map((s) => s.trim().replace(/^type\s+/, "").split(/\s+as\s+/).at(-1)!).filter(Boolean);
  }
  return [];
}

/** The names plugin-sdk exported before and no longer does (H5). */
export function vanishedExports(removed: string[], added: string[]): string[] {
  const now = new Set(added.flatMap(exportedNames));
  return [...new Set(removed.flatMap(exportedNames))].filter((n) => !now.has(n)).sort();
}

// ---- New dependencies (S10) ----

const MANIFEST_KEYS = new Set(
  "name version edition description license authors repository publish rust-version path features default-features workspace resolver members homepage readme keywords categories build include exclude opt-level lto codegen-units debug strip panic main types module type private".split(
    " ",
  ),
);

/** The dependency a line of a manifest names, if it names one. */
function dependencyOf(file: string, line: string): string | undefined {
  const base = file.split("/").at(-1)!;
  let m: RegExpExecArray | null;
  if (base === "package.json") m = /^\s*"(@?[\w.\/-]+)"\s*:\s*"(?:[\^~]?\d|workspace:|npm:|git|https?:|file:)/.exec(line);
  else if (base === "Cargo.toml") m = /^\s*([\w-]+)\s*=\s*(?:"|\{)/.exec(line);
  else if (base === "go.mod") m = /^\s*(?:require\s+)?([\w.-]+\.[\w.\/-]+)\s+v\d/.exec(line);
  else if (base === "libs.versions.toml") m = /^\s*([\w-]+)\s*=\s*\{\s*(?:module|group|id)\b/.exec(line);
  else m = /\b(?:implementation|api|kapt|ksp|testImplementation)\s*\(?\s*["']([^:"']+:[^:"']+)/.exec(line);
  const name = m?.[1];
  return name && !MANIFEST_KEYS.has(name) ? name : undefined;
}

/** The dependencies the added lines of a manifest name that its removed lines do not: new ones, not new versions. */
export function newDependencies(file: string, removed: string[], added: string[]): string[] {
  const had = new Set(removed.map((l) => dependencyOf(file, l)).filter(Boolean));
  return [...new Set(added.map((l) => dependencyOf(file, l)).filter((d): d is string => !!d && !had.has(d)))].sort();
}

// ---- Routing ----

/** Collects hits by indicator: each counts once, with up to a few places it hit. */
class Hits {
  readonly map = new Map<string, Hit>();
  add(id: string, label: string, detail?: string, points?: number) {
    const hit = this.map.get(id) ?? (this.map.set(id, { id, label, detail: [], points }).get(id) as Hit);
    if (detail && !hit.detail.includes(detail) && hit.detail.length < 3) hit.detail.push(detail);
  }
  list(): Hit[] {
    const n = (id: string) => Number(id.slice(1));
    return [...this.map.values()].sort((a, b) => n(a.id) - n(b.id));
  }
}

/** The first line with one of the words, cut short for the pull request's text. */
function firstWord(words: RegExp[] | undefined, lines: string[]): string | undefined {
  const line = words && lines.find((l) => words.some((r) => r.test(l)));
  return line === undefined ? undefined : line.trim().slice(0, 60).replaceAll("`", "'");
}

const where = (repo: string, path: string) => `${repo.replace(/^Gasho\./, "")}:${path}`;

/** Routes an Epic pull request from its sub PRs (#215). */
export function route(input: RouteInput): Routing {
  const hard = new Hits();
  const score = new Hits();

  if (input.bump === "major") hard.add("H1", "`bump:major`");
  for (const s of input.subs) if (String(s.stateReason ?? "").toUpperCase() === "NOT_PLANNED") hard.add("H11", "not planned で閉じた sub-issue がある", `${s.repo}#${s.number}`);
  const h = input.history;
  if (h.hold) hard.add("H12", "途中の経過", "hold が付いたことがある");
  for (const p of h.pushers) hard.add("H12", "途中の経過", `${p} が push した`);
  for (const c of h.commenters) hard.add("H12", "途中の経過", `${c} がコメントした`);

  const product = new Map<string, number>();
  const tests = new Map<string, number>();
  const touched = new Set<string>();
  const protocolFiles: { repo: string; path: string; lines: FileLines }[] = [];
  const schemaChanges: { before?: string; after?: string; where: string }[] = [];
  let sdk: { added: string[]; removed: string[]; touched: boolean } = { added: [], removed: [], touched: false };

  for (const pull of input.pulls) {
    for (const file of pull.files) {
      const { repo } = pull;
      const path = file.filename;
      const lines = fileLines(file);
      const here = where(repo, path);
      if (!NOT_AN_APP.includes(repo)) touched.add(repo);

      for (const rule of HARD) {
        if (!rule.paths || (lines.kind !== "product" && !rule.allKinds && !(rule.withTests && lines.kind === "test"))) continue;
        if (matches(rule.paths, repo, path)) hard.add(rule.id, rule.label, here);
        else if (rule.allKinds && file.previous_filename && matches(rule.paths, repo, file.previous_filename)) hard.add(rule.id, rule.label, where(repo, file.previous_filename));
      }
      if (WORKFLOW.test(path)) {
        const changed = hunks(file.patch ?? "").flatMap((x) => changedLines(x.lines).map((l) => l.text));
        const risk = firstWord(WORKFLOW_RISK, changed);
        if (risk !== undefined) hard.add("H10", "workflow の権限・secret・トークン", `${here}（${risk}）`);
        else score.add("S16", "workflow の変更", here, WORKFLOW_CHANGED);
      }
      if (lines.kind === "test" && !NOT_AN_APP.includes(repo)) tests.set(repo, (tests.get(repo) ?? 0) + lines.test);
      if (lines.kind !== "product") continue;

      if (!NOT_AN_APP.includes(repo)) {
        product.set(repo, (product.get(repo) ?? 0) + lines.product);
        tests.set(repo, (tests.get(repo) ?? 0) + lines.test);
      }
      for (const rule of HARD) {
        const word = firstWord(rule.added, lines.added);
        if (word !== undefined) hard.add(rule.id, rule.label, `${here}（${word}）`);
      }
      for (const rule of SCORE) {
        if (rule.paths && matches(rule.paths, repo, path)) score.add(rule.id, rule.label, here, rule.points);
        const word = firstWord(rule.added, lines.added);
        if (word !== undefined) score.add(rule.id, rule.label, `${here}（${word}）`, rule.points);
      }
      if (DEPENDENCY_FILES.test(path)) {
        const deps = newDependencies(path, lines.removed, lines.added);
        if (deps.length > 0) score.add("S10", "依存の新規追加", `${here}（${deps.slice(0, 3).join("・")}）`, NEW_DEPENDENCY);
      }
      if (matches(PROTOCOL, repo, path)) {
        protocolFiles.push({ repo, path, lines });
        if (repo === PROTOCOL_SCHEMA.repo && path === PROTOCOL_SCHEMA.path) schemaChanges.push({ ...pull.schema, where: `${here}（#${pull.number}）` });
      }
      if (matches(PLUGIN_SDK, repo, path)) {
        sdk.touched = true;
        sdk.added.push(...lines.added);
        sdk.removed.push(...lines.removed);
      }
    }
  }

  // H4 / S5. Daemon's protocol.schema.json is the source of the protocol: when an Epic changes it, it alone says what
  // went away, compared as JSON before and after. Without it, the names the protocol's lines lose say so.
  if (protocolFiles.length > 0) {
    const gone: string[] = [];
    if (schemaChanges.length > 0) {
      for (const c of schemaChanges) {
        let breaks: string[];
        try {
          breaks = schemaBreaks(c.before === undefined ? {} : JSON.parse(c.before), c.after === undefined ? null : JSON.parse(c.after));
        } catch {
          breaks = ["前後の schema を読めなかった"];
        }
        if (c.before === undefined && c.after === undefined) breaks = ["前後の schema を読めなかった"];
        gone.push(...breaks.map((b) => `${c.where}：${b}`));
      }
    } else {
      for (const f of protocolFiles) {
        const names = vanishedNames(f.lines.removed, f.lines.added);
        if (names.length > 0) gone.push(`${where(f.repo, f.path)}：${names.slice(0, 3).join("・")} が消えた`);
      }
    }
    if (gone.length > 0) for (const g of gone) hard.add("H4", "protocol から名前が消えた・型が変わった", g);
    else score.add("S5", "protocol に足しただけ", where(protocolFiles[0].repo, protocolFiles[0].path), PROTOCOL_ADDED);
  }
  // H5 / S6
  if (sdk.touched) {
    const gone = vanishedExports(sdk.removed, sdk.added);
    if (gone.length > 0) hard.add("H5", "plugin-sdk の公開名が消えた", gone.slice(0, 3).join("・"));
    else if (sdk.added.length > 0) score.add("S6", "plugin-sdk に足しただけ", undefined, SDK_ADDED);
  }

  // S1–S4: the size, in released repositories (with a release tag) and in the others.
  const changedRepos = [...touched].filter((r) => (product.get(r) ?? 0) > 0);
  const releasedRepos = changedRepos.filter((r) => input.released[r]);
  const releasedLines = releasedRepos.reduce((n, r) => n + (product.get(r) ?? 0), 0);
  const releasedTests = releasedRepos.reduce((n, r) => n + (tests.get(r) ?? 0), 0);
  const size = SIZE.find((s) => releasedLines < s.below)!;
  if (size.points !== 0) score.add("S1", "リリース済みのリポジトリでの本体の変更行", `${releasedLines} 行`, size.points);
  if (releasedRepos.length >= 3) score.add("S2", "触ったリリース済みのリポジトリの数", `${releasedRepos.length} つ`, REPOS.threeOrMore);
  else if (releasedRepos.length === 2) score.add("S2", "触ったリリース済みのリポジトリの数", "2 つ", REPOS.two);
  if (changedRepos.length > 0 && releasedRepos.length === 0) {
    score.add("S3", "リリースの無いリポジトリだけを触った", changedRepos.map((r) => r.replace(/^Gasho\./, "")).join("・"), UNRELEASED_ONLY);
  }
  if (releasedLines > FEW_TESTS.over && releasedTests < releasedLines * FEW_TESTS.share) {
    score.add("S4", "試験が少ない", `本体 ${releasedLines} 行に試験 ${releasedTests} 行`, FEW_TESTS.points);
  }
  const typePoints = ISSUE_TYPE[input.issueType ?? ""] ?? 0;
  if (typePoints !== 0) score.add("S18", `親の Issue type が ${input.issueType}`, undefined, typePoints);

  const hardList = hard.list();
  const scoreList = score.list();
  const total = scoreList.reduce((n, s) => n + (s.points ?? 0), 0);
  return { route: hardList.length > 0 || total >= THRESHOLD ? "human" : "auto", hard: hardList, score: scoreList, total, threshold: THRESHOLD };
}
