// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Whether a sub PR's change of `.ael/` (AEL v0.3.0, https://ael.sh/docs/) keeps the forbidden dependencies as strict as
// they were (4rtofl/Gasho.Epic#2057). One that does goes by its parent's bump:*; one that loosens them, or that cannot be
// told, waits for a person (epic-approval.ts loosensAel). Under scripts/lib/, which only a person merges (#866).
//
// It compares the spec before and after the pull request, not the lines of the patch: the same line means different
// things in `owns`, in `forbids` and in a Waiver, and a file moves to another component by a new, longer glob alone. The
// spec after is read at the head; the one before is that with the patches taken back, which also tells a patch that is
// cut or of another head. The reader knows only the plain KCL the specs are written in, and anything else cannot be told.
//
// Kept means, for AEL:
// - every component still forbids what it did, with what it inherits from its parents; the parents, and what binds an
//   import to a component (`packages`, `external`), are as they were
// - every file that stays has at least the owners it had: all the globs that match it, and of those the longest
// - no Waiver covers more, and `[ael] ignore` of kcl.mod leaves out no more
//
// Everything else (texts, `uses`, decisions, pins) does not change what is forbidden.

import { isStatus, type GitHub } from "./github.ts";

const DIR = ".ael/";
const MOD = `${DIR}kcl.mod`;
/** Files of `.ael/` that say nothing of the dependencies. */
const HARMLESS = /^\.ael\/(ael\.pins|\.gitignore|[^/]+\.md)$/;
const isSpec = (path: string) => /^\.ael\/(?!\.gen\/).*\.k$/.test(path);
/** At most this many spec files are read. */
const MAX_SPECS = 100;

/** A file of a pull request, as GitHub lists it (pulls/<n>/files). */
export interface PullFile {
  filename: string;
  previous_filename?: string;
  status?: string;
  additions?: number;
  deletions?: number;
  patch?: string;
}

/** Whether the change keeps the forbidden dependencies, or why it waits for a person (Japanese, for the pull requests). */
export type AelVerdict = { kept: true } | { kept: false; why: string };

/** The change of a pull request: its files, and the head's paths and texts. */
export interface AelChange {
  files: PullFile[];
  paths: string[];
  text(path: string): string | undefined;
}

/** What the bot cannot tell, or what is loosened: thrown to the top, where it is the verdict. */
class Wait extends Error {}
const wait = (why: string): never => {
  throw new Wait(why);
};
/** A name out of the pull request, for a text of the bot: nothing that Markdown or a hidden comment could take up. */
const q = (name: string) => `\`${name.replace(/[^\w./:*@+-]/g, "_").slice(0, 120)}\``;

// ---- The KCL the specs are written in ----

type Value = { kind: "string"; text: string; plain: boolean } | { kind: "atom"; text: string } | { kind: "list"; items: Value[] } | { kind: "config"; body: Map<string, Value> } | Call;
interface Call {
  kind: "call";
  /** What is called: `ael.Component`, `ref.component`, `ref.component("a").operation`. */
  fn: string;
  args: { key?: string; value: Value }[];
  body?: Map<string, Value>;
}
type Token = { kind: "name" | "number" | "string" | "mark" | "line" | "end"; text: string; plain?: boolean };

function tokensOf(source: string): Token[] {
  const out: Token[] = [];
  const next = /([ \t\r]+|#[^\n]*)|(\n)|([rR]?(?:"""[\s\S]*?(?<!\\)"""|'''[\s\S]*?(?<!\\)'''|"(?!"")(?:[^"\\\n]|\\.)*"|'(?!'')(?:[^'\\\n]|\\.)*'))|([A-Za-z_]\w*)|(\d[\w.]*)|([()[\]{},=:.])/y;
  while (next.lastIndex < source.length) {
    const m = next.exec(source);
    if (!m) throw new SyntaxError("unknown token");
    const [, blank, line, string, name, number, mark] = m;
    if (blank !== undefined) continue;
    if (line) out.push({ kind: "line", text: "\n" });
    else if (string) {
      const quote = /^[rR]?("""|'''|"|')/.exec(string)!;
      const text = string.slice(quote[0].length, -quote[1].length);
      // An escape or an interpolation is not read: such a string says nothing where the text counts
      out.push({ kind: "string", text, plain: !/[\\\n]|\$\{/.test(text) });
    } else if (name) out.push({ kind: "name", text: name });
    else if (number) out.push({ kind: "number", text: number });
    else out.push({ kind: "mark", text: mark });
  }
  out.push({ kind: "end", text: "" });
  return out;
}

/** The calls a spec file is made of, each at the top; throws on anything else but imports of AEL's own packages. */
function parseSpec(source: string): Call[] {
  const tokens = tokensOf(source);
  let at = 0;
  const is = (text: string) => tokens[at].kind === "mark" && tokens[at].text === text;
  const take = (text: string) => {
    if (!is(text)) throw new SyntaxError(`no ${text}`);
    at++;
  };
  const lines = () => {
    while (tokens[at].kind === "line") at++;
  };
  const name = () => {
    if (tokens[at].kind !== "name") throw new SyntaxError("no name");
    return tokens[at++].text;
  };
  const dotted = () => {
    let text = name();
    while (is(".")) {
      at++;
      text += `.${name()}`;
    }
    return text;
  };
  /** Items up to the closing mark, with a comma or (where a line ends one) a new line between them. */
  function items(close: string, lineEnds: boolean, item: () => void) {
    for (lines(); !is(close); ) {
      item();
      const line = tokens[at].kind === "line";
      lines();
      if (is(",")) {
        at++;
        lines();
      } else if (!is(close) && !(line && lineEnds)) throw new SyntaxError("no separator");
    }
    at++;
  }
  function body(): Map<string, Value> {
    const out = new Map<string, Value>();
    take("{");
    items("}", true, () => {
      const t = tokens[at++];
      if (t.kind !== "name" && !(t.kind === "string" && t.plain)) throw new SyntaxError("no key");
      if (!is("=")) take(":");
      else at++;
      if (is("=") || out.has(t.text)) throw new SyntaxError("a key twice");
      out.set(t.text, value());
    });
    return out;
  }
  function value(): Value {
    const t = tokens[at];
    if (t.kind === "string") return at++, { kind: "string", text: t.text, plain: t.plain! };
    if (t.kind === "number") return at++, { kind: "atom", text: t.text };
    if (is("{")) return { kind: "config", body: body() };
    if (is("[")) {
      at++;
      const list: Value[] = [];
      items("]", true, () => list.push(value()));
      return { kind: "list", items: list };
    }
    const fn = dotted();
    if (!is("(")) return is("{") ? { kind: "call", fn, args: [], body: body() } : { kind: "atom", text: fn };
    return call(fn);
  }
  function call(fn: string): Call {
    const args: Call["args"] = [];
    take("(");
    items(")", false, () => {
      const named = tokens[at].kind === "name" && tokens[at + 1].kind === "mark" && tokens[at + 1].text === "=";
      const key = named ? name() : undefined;
      if (named) at++;
      args.push({ ...(key ? { key } : {}), value: value() });
    });
    const got: Call = { kind: "call", fn, args };
    if (is(".")) {
      at++;
      return call(`${textOf(got)}.${dotted()}`);
    }
    if (is("{")) got.body = body();
    return got;
  }
  const calls: Call[] = [];
  for (lines(); tokens[at].kind !== "end"; lines()) {
    if (tokens[at].text === "import" && tokens[at].kind === "name") {
      at++;
      if (!/^(ael|packs)(\.|$)/.test(dotted())) throw new SyntaxError("another import");
    } else calls.push(call(dotted()));
    if (tokens[at].kind !== "line" && tokens[at].kind !== "end") throw new SyntaxError("more on the line");
  }
  return calls;
}

/** A value written one way whatever its spaces and line ends, to compare. */
function textOf(v: Value): string {
  const inBody = (b: Map<string, Value>) => `{${[...b].map(([k, x]) => `${k}=${textOf(x)}`).join(",")}}`;
  if (v.kind === "string") return JSON.stringify(v.text);
  if (v.kind === "atom") return v.text;
  if (v.kind === "list") return `[${v.items.map(textOf).join(",")}]`;
  if (v.kind === "config") return inBody(v.body);
  return `${v.fn}(${v.args.map((a) => (a.key ? `${a.key}=` : "") + textOf(a.value)).join(",")})${v.body ? inBody(v.body) : ""}`;
}

// ---- What the spec says of the dependencies ----

interface Component {
  parent?: string;
  external: boolean;
  forbids: Set<string>;
  packages: Set<string>;
  owns: Set<string>;
}
interface Waiver {
  rule: string;
  scope: Set<string>;
}
interface Spec {
  components: Map<string, Component>;
  waivers: Waiver[];
}

const fail = (what: string): never => {
  throw new SyntaxError(what);
};
const plain = (v: Value | undefined): string => (v?.kind === "string" && v.plain && v.text !== "" ? v.text : fail("no plain string"));
const list = (v: Value | undefined): Value[] => (v === undefined ? [] : v.kind === "list" ? v.items : fail("no list"));
/** The slug of `ref.component("slug")`; undefined for a reference to something else. */
function component(v: Value | undefined): string | undefined {
  if (v?.kind !== "call" || v.fn !== "ref.component") return undefined;
  if (v.args.length !== 1 || v.args[0].key || v.body) fail("a component written otherwise");
  return plain(v.args[0].value);
}
const theComponent = (v: Value | undefined) => component(v) ?? fail("no component");

/** Reads the spec files; throws SyntaxError on what it does not know. */
function specOf(sources: Iterable<string>): Spec {
  const spec: Spec = { components: new Map(), waivers: [] };
  const calls = [...sources].flatMap(parseSpec);
  const slot = (c: Call) => (c.args.length > 0 && !c.args.some((a) => a.key) ? c.args[0].value : fail("arguments"));
  for (const c of calls) {
    const body = c.body ?? new Map<string, Value>();
    // They would give the entity another name than the one it is called with
    if (["id", "kind", "target"].some((k) => body.has(k))) fail("a name of its own");
    if (c.fn === "ael.Component") {
      const slug = plain(slot(c));
      if (spec.components.has(slug)) fail("a component twice");
      const external = body.get("external");
      if (external && !(external.kind === "atom" && /^(True|False)$/.test(external.text))) fail("external");
      const forbids = list(body.get("forbids")).map((f) => {
        if (f.kind !== "call" || f.fn !== "ael.Forbid") return theComponent(f);
        return f.args.length === 1 && !f.args[0].key && !f.body?.has("target") ? theComponent(f.args[0].value) : fail("a Forbid written otherwise");
      });
      spec.components.set(slug, {
        ...(body.has("parent") ? { parent: theComponent(body.get("parent")) } : {}),
        external: external?.kind === "atom" && external.text === "True",
        forbids: new Set(forbids),
        packages: new Set(),
        owns: new Set(),
      });
    } else if (c.fn === "change.Change") {
      for (const w of list(body.get("waivers"))) {
        if (w.kind !== "call" || w.fn !== "change.Waiver" || w.args.length > 0 || !w.body) return fail("a Waiver written otherwise");
        spec.waivers.push({ rule: plain(w.body.get("rule")), scope: new Set(list(w.body.get("scope")).map(textOf)) });
      }
    } else if (c.fn !== "impl.Bind" && !/^ael\.[A-Z]\w*$/.test(c.fn) && c.fn !== "security.Label") fail("another call");
  }
  for (const c of calls.filter((c) => c.fn === "impl.Bind")) {
    const body = c.body ?? new Map<string, Value>();
    if (!body.has("owns") && !body.has("packages")) continue;
    const to = spec.components.get(theComponent(slot(c))) ?? fail("a component that is not there");
    for (const g of list(body.get("owns"))) {
      if (g.kind !== "call" || g.fn !== "impl.glob" || g.body || g.args.length === 0 || g.args[0].key) return fail("a glob written otherwise");
      const pattern = plain(g.args[0].value);
      globOf(pattern);
      to.owns.add(pattern);
    }
    for (const p of list(body.get("packages"))) to.packages.add(plain(p));
  }
  return spec;
}

/** The glob as a regular expression, as AEL matches it (globset with literal_separator); throws on what is not read. */
function globOf(pattern: string): RegExp {
  const parts = pattern.split("/");
  if (/[[\]{}!\\]/.test(pattern) || parts.some((p) => p === "" || p === "." || p === ".." || (p.includes("**") && p !== "**"))) fail("a glob");
  const segments = parts.map((p) => p.replace(/[.+^$()|]/g, "\\$&").replaceAll("*", "[^/]*").replaceAll("?", "[^/]"));
  const text = parts.map((p, i) => (p !== "**" ? segments[i] + (i < parts.length - 1 ? "/" : "") : i < parts.length - 1 ? "(?:[^/]+/)*" : ".+")).join("");
  return new RegExp(`^${text}$`);
}

/** Who owns a path: every component with a glob that matches it, and those of the longest one (AEL's glob_specificity). */
function ownersIn(spec: Spec): (path: string) => { all: Set<string>; nearest: Set<string> } {
  const globs = [...spec.components].flatMap(([slug, c]) =>
    [...c.owns].map((pattern) => ({ slug, match: globOf(pattern), weight: (/[*?]/.exec(pattern)?.index ?? pattern.length) * 1024 + pattern.length })),
  );
  return (path) => {
    const hit = globs.filter((g) => g.match.test(path));
    const most = Math.max(...hit.map((g) => g.weight));
    return { all: new Set(hit.map((g) => g.slug)), nearest: new Set(hit.filter((g) => g.weight === most).map((g) => g.slug)) };
  };
}

/** The component and what it is in, from the inside out. */
function lineage(spec: Spec, slug: string): string[] {
  const out: string[] = [];
  for (let s: string | undefined = slug; s !== undefined && !out.includes(s); s = spec.components.get(s)?.parent) out.push(s);
  return out;
}
const forbidden = (spec: Spec, slug: string) => new Set(lineage(spec, slug).flatMap((s) => [...(spec.components.get(s)?.forbids ?? [])]));

/** Throws Wait when the spec after forbids less than the one before; from says where a path of the head was before. */
function compare(before: Spec, after: Spec, paths: string[], from: (path: string) => string | undefined) {
  for (const [slug, was] of before.components) {
    const now = after.components.get(slug);
    const [had, has] = [forbidden(before, slug), forbidden(after, slug)];
    if (!now && had.size > 0) wait(`forbids を持つコンポーネント ${q(slug)} を消す`);
    for (const target of now ? had : []) if (!has.has(target)) wait(`${q(slug)} の forbids から ${q(target)} を外す`);
    if (now && was.parent !== now.parent) wait(`${q(slug)} の parent を変える`);
    if (now ? was.external !== now.external : was.external) wait(`外のコンポーネント ${q(slug)} の external を変えるか、消す`);
    for (const p of was.packages) if (!now?.packages.has(p)) wait(`${q(slug)} の packages から ${q(p)} を外す`);
  }
  // A new name of a package, or of a part of it, would take its imports away from the component it is bound to. An
  // external component is a name of its own
  const names = (c: Component | undefined, slug: string) => [...(c?.packages ?? []), ...(c?.external ? [slug] : [])];
  for (const [slug, now] of after.components)
    for (const p of names(now, slug).filter((p) => !names(before.components.get(slug), slug).includes(p)))
      for (const [other, was] of before.components)
        if (other !== slug && names(was, other).some((x) => p === x || (p.startsWith(x) && /[/:.]/.test(p[x.length])))) wait(`${q(other)} の packages と重なる ${q(p)} を ${q(slug)} に足す`);
  for (const w of after.waivers)
    if (!before.waivers.some((x) => x.rule === w.rule && [...w.scope].every((s) => x.scope.has(s)))) wait(`Waiver（${q(w.rule)}）を足すか、広げる`);
  const [ownersBefore, ownersAfter] = [ownersIn(before), ownersIn(after)];
  for (const path of paths) {
    const old = from(path);
    if (old === undefined) continue;
    const [was, now] = [ownersBefore(old), ownersAfter(path)];
    if (![...was.all].every((c) => now.all.has(c)) || ![...was.nearest].every((c) => now.nearest.has(c))) wait(`残っているファイル ${q(path)} の持ち主を変える`);
  }
}

/** kcl.mod: `[ael] ignore`, and the rest of it. */
function modOf(text: string): { ignore: string[]; rest: string } {
  const bare = text.split("\n").filter((l) => !/^\s*(#|$)/.test(l)).join("\n");
  const at = /^ignore\s*=\s*\[((?:\s*(?:"[^"\\\n]*"|'[^'\n]*')\s*(?:,|(?=\])))*)\s*\]\s*$/m;
  const ignore = [...(at.exec(bare)?.[1] ?? "").matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2]);
  const rest = bare.replace(at, "").replace(/\s+/g, " ").trim();
  if (/ignore/.test(rest) || ignore.some((g) => g.includes("!"))) wait(`${q(MOD)} の ignore を読めない`);
  return { ignore, rest };
}

/** The text before the patch, from the one after it; undefined when the patch is not all there, or of another text. */
function textBefore(file: PullFile, after: string): string | undefined {
  const count = { "+": 0, "-": 0 };
  const lines = after === "" ? [] : after.split("\n");
  const out: string[] = [];
  let at = 0;
  // What the hunk at hand still has to have, before and after
  let left = [0, 0];
  for (const line of file.patch ? file.patch.split("\n") : []) {
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk && left[0] === 0 && left[1] === 0) {
      left = [Number(hunk[1] ?? 1), Number(hunk[3] ?? 1)];
      const start = Number(hunk[2]) - (left[1] > 0 ? 1 : 0);
      if (start < at || start > lines.length) return undefined;
      out.push(...lines.slice(at, start));
      at = start;
      continue;
    }
    const mark = line[0];
    if (mark === "\\") continue;
    if (mark !== " " && mark !== "+" && mark !== "-") return undefined;
    if (mark !== "+") left[0]--;
    if (mark !== "-" && (left[1]--, lines[at++] !== line.slice(1))) return undefined;
    if (mark !== "+") out.push(line.slice(1));
    if (mark !== " ") count[mark]++;
    if (left[0] < 0 || left[1] < 0) return undefined;
  }
  if (left[0] !== 0 || left[1] !== 0) return undefined;
  // GitHub gives no patch for a file that is too large; one that only moved has none, and no lines changed
  if (!file.patch && !(file.status === "renamed" && !file.additions && !file.deletions)) return undefined;
  if ((file.additions ?? count["+"]) !== count["+"] || (file.deletions ?? count["-"]) !== count["-"]) return undefined;
  return [...out, ...lines.slice(at)].join("\n");
}

/** Whether the change of `.ael/` keeps the forbidden dependencies as strict as they were. */
export function aelVerdict(change: AelChange): AelVerdict {
  try {
    const now = new Map<string, string>();
    for (const path of change.paths.filter((p) => isSpec(p) || p === MOD)) {
      const text = change.text(path);
      // kcl.mod is read only when it changed
      if (text !== undefined) now.set(path, text);
      else if (isSpec(path) || change.files.some((f) => f.filename === MOD)) wait(`${q(path)} を読めない`);
    }
    const was = new Map(now);
    const changed = change.files.filter(touches);
    for (const f of changed) was.delete(f.filename);
    for (const f of changed) {
      const sides = f.previous_filename ? [f.filename, f.previous_filename] : [f.filename];
      const odd = sides.find((p) => p.startsWith(DIR) && !isSpec(p) && p !== MOD && !HARMLESS.test(p));
      if (odd) wait(`${q(odd)} を変える（bot は中身を読まない）`);
      if (!sides.some((p) => isSpec(p) || p === MOD)) continue;
      const old = f.previous_filename ?? f.filename;
      if (f.status === "added" || f.status === "copied" || !(isSpec(old) || old === MOD)) continue;
      const text = f.status !== "removed" && !now.has(f.filename) ? undefined : textBefore(f, now.get(f.filename) ?? "");
      if (text === undefined) return { kept: false, why: `${q(old)} の差分が無いか、切れている` };
      was.set(old, text);
    }
    const [modBefore, modNow] = [was, now].map((m) => modOf(m.get(MOD) ?? ""));
    const more = modNow.ignore.find((g) => !modBefore.ignore.includes(g));
    if (more !== undefined) wait(`${q(MOD)} の ignore に ${q(more)} を足す`);
    const specs = [was, now].map((m) => [...m].filter(([p]) => isSpec(p)));
    const read = (files: [string, string][]) => {
      try {
        return specOf(files.map(([, text]) => text));
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
        return wait(`${q(DIR)} に、bot の読めない書き方がある`);
      }
    };
    const added = new Set(change.files.filter((f) => f.status === "added" || f.status === "copied").map((f) => f.filename));
    const moved = new Map(change.files.flatMap((f) => (f.previous_filename && f.status === "renamed" ? [[f.filename, f.previous_filename] as const] : [])));
    compare(read(specs[0]), read(specs[1]), change.paths, (path) => (added.has(path) ? undefined : (moved.get(path) ?? path)));
    if (modBefore.rest !== modNow.rest) wait(`${q(MOD)} の ignore のほかの設定を変える`);
    return { kept: true };
  } catch (e) {
    if (e instanceof Wait) return { kept: false, why: e.message };
    throw e;
  }
}

const touches = (f: PullFile) => f.filename.startsWith(DIR) || !!f.previous_filename?.startsWith(DIR);

/**
 * The verdict on a pull request's change of `.ael/`, with the spec and the paths of its head read from GitHub: two
 * requests or a few more. Undefined, and nothing read, when it changes nothing there. files is all of its files.
 */
export async function judgeAel(api: GitHub, repo: string, head: string, files: PullFile[]): Promise<AelVerdict | undefined> {
  const changed = files.filter(touches);
  if (changed.length === 0) return undefined;
  if (changed.every((f) => HARMLESS.test(f.filename) && (!f.previous_filename || HARMLESS.test(f.previous_filename)))) return { kept: true };
  const unread = (why: string): AelVerdict => ({ kept: false, why });
  let got: { truncated: boolean; tree: { path: string; type: string; mode: string }[] };
  try {
    got = await api.rest("GET", `/repos/${repo}/git/trees/${head}?recursive=1`);
  } catch (e) {
    if (!isStatus(e, 404, 409, 422)) throw e;
    return unread("head のファイルの一覧を読めない");
  }
  if (got.truncated) return unread("head のファイルの一覧が切れている");
  const blobs = got.tree.filter((t) => t.type === "blob");
  const modChanged = changed.some((f) => f.filename === MOD);
  const specs = blobs.filter((t) => isSpec(t.path) || (t.path === MOD && modChanged));
  if (specs.length > MAX_SPECS || specs.some((t) => !t.mode.startsWith("100"))) return unread(`${q(DIR)} のファイルが多すぎるか、リンクがある`);
  const texts = new Map<string, string | undefined>();
  for (const t of specs) texts.set(t.path, await api.text(`/repos/${repo}/contents/${t.path.split("/").map(encodeURIComponent).join("/")}?ref=${head}`));
  return aelVerdict({ files, paths: blobs.map((t) => t.path), text: (path) => texts.get(path) });
}
