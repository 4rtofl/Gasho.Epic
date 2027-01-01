// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The branch BRANCH of Gasho.Epic, where the screenshots of sub PRs are kept (#839, #841). An agent's session cannot
// upload an image to GitHub's user-attachments from the CLI, so push.ts adds the images to this branch through the Git
// Data API (no working tree of Gasho.Epic is needed) and prints the Markdown to paste into the sub PR's body, with URLs
// fixed to the commit it pushed (not to the branch).
//
// - The branch has no history in common with main (its first commit has no parent). It starts with README.md and
//   REUSE.toml (BRANCH_FILES), made by the first push when the branch is not there.
// - An image is kept at `<repository>/<pull request>/<name>` (shotPath). Images are only added: a name that is already
//   there is refused, and nothing is deleted or written over. The ref is moved only as a fast-forward.
// - When someone else pushed in between (the ref moved, or the branch was made), it reads the branch again and tries
//   again, up to TRIES times; a name that the other push added is refused then.
// - Only PNG, JPEG, GIF and WebP (read from the bytes, and the name's extension must say the same), up to MAX_BYTES.

import type { GitHub } from "../lib/github.ts";
import { isStatus } from "../lib/github.ts";

export const OWNER = "4rtofl";
export const EPIC_REPO = `${OWNER}/Gasho.Epic`;
export const BRANCH = "screenshots";
/** The largest image taken (5 MB). */
export const MAX_BYTES = 5 * 1024 * 1024;
/** How many times a push is tried when someone else pushed in between. */
export const TRIES = 5;

export type ImageType = "png" | "jpeg" | "gif" | "webp";

const EXTENSIONS: Record<string, ImageType> = { ".png": "png", ".jpg": "jpeg", ".jpeg": "jpeg", ".gif": "gif", ".webp": "webp" };

/** What the bytes are, from their first bytes; undefined when they are not an image this branch takes. */
export function imageTypeOf(bytes: Uint8Array): ImageType | undefined {
  const starts = (...b: number[]) => b.every((v, i) => bytes[i] === v);
  const ascii = (at: number, s: string) => [...s].every((c, i) => bytes[at + i] === c.charCodeAt(0));
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  if (starts(0xff, 0xd8, 0xff)) return "jpeg";
  if (ascii(0, "GIF87a") || ascii(0, "GIF89a")) return "gif";
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "webp";
  return undefined;
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const REPO = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Why the name cannot be used for an image, or undefined when it can. */
export function nameProblem(name: string): string | undefined {
  if (!NAME.test(name) || name.length > 100) return `${name}：名前は英数字と . _ - だけで、100 文字までにする`;
  const ext = name.slice(name.lastIndexOf(".")).toLowerCase();
  if (!EXTENSIONS[ext]) return `${name}：拡張子は ${Object.keys(EXTENSIONS).join("・")} のどれかにする`;
  return undefined;
}

/** Why the file cannot be added, or undefined when it can. */
export function imageProblem(name: string, bytes: Uint8Array): string | undefined {
  const bad = nameProblem(name);
  if (bad) return bad;
  if (bytes.length > MAX_BYTES) return `${name}：${(bytes.length / 1024 / 1024).toFixed(1)} MB あり、大きすぎる（${MAX_BYTES / 1024 / 1024} MB まで）`;
  const type = imageTypeOf(bytes);
  if (!type) return `${name}：画像ではない（PNG・JPEG・GIF・WebP だけを置く）`;
  const said = EXTENSIONS[name.slice(name.lastIndexOf(".")).toLowerCase()];
  if (said !== type) return `${name}：中身は ${type} で、拡張子と合わない`;
  return undefined;
}

/** Where the image is kept on the branch. */
export function shotPath(repo: string, pr: number, name: string): string {
  if (!REPO.test(repo) || repo.length > 100) throw new Error(`${repo}：リポジトリの名前ではない（例：Gasho.GPUI）`);
  if (!Number.isSafeInteger(pr) || pr <= 0) throw new Error(`${pr}：PR の番号ではない`);
  const bad = nameProblem(name);
  if (bad) throw new Error(bad);
  return `${repo}/${pr}/${name}`;
}

/** The URL of the image, fixed to the commit. */
export const rawUrl = (commit: string, path: string) => `https://raw.githubusercontent.com/${EPIC_REPO}/${commit}/${path.split("/").map(encodeURIComponent).join("/")}`;

/** The alt text, with what scripts/epic/shots.ts would take out left out here too. */
const cleanAlt = (alt: string) => alt.replace(/[<>"&`\[\]\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 100);

/** The line to paste into the body. */
export const markdownOf = (alt: string, url: string) => `![${cleanAlt(alt)}](${url})`;

// ---- What the branch starts with ----

export const BRANCH_README = `<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# screenshots

Gasho.Epic のこのブランチには、sub PR の本文に貼るスクリーンショットだけを置きます（[#839](https://github.com/${EPIC_REPO}/issues/839)・[#841](https://github.com/${EPIC_REPO}/issues/841)）。エージェントのセッションは、CLI から GitHub の user-attachments に画像を上げられないので、ここに置いて、コミットを固定した URL を貼ります。

- main とは歴史をつなぎません。main にマージしません
- 置き場所は \`<リポジトリ>/<PR の番号>/<名前>\` です（例：\`Gasho.GPUI/271/home.png\`）。どのリポジトリの PR の画像も、ここに置きます
- 足すだけです。消さない・書き換えない・force push しない。同じ名前の画像がもうあれば、別の名前で置きます
- 置くのは、main の \`scripts/shots/push.ts\` で行います。画像（PNG・JPEG・GIF・WebP、${MAX_BYTES / 1024 / 1024} MB まで）だけを置き、本文に貼る Markdown を出します

\`\`\`sh
node scripts/shots/push.ts --repo Gasho.GPUI --pr 271 home.png=ホームの画面 grant-dialog.png
\`\`\`

- 貼る URL は、push したコミットに固定したもの（\`https://raw.githubusercontent.com/${EPIC_REPO}/<コミットの SHA>/<置き場所>\`）です。ブランチ名の入った URL は使いません
- 画像のライセンスは、REUSE.toml のとおり MPL-2.0 です。本文は main の LICENSES/MPL-2.0.txt にあります
`;

/** The REUSE.toml of the branch: every image (and the README) under the license of Gasho, as Gasho.Mobile does for its screenshots. */
export const BRANCH_REUSE = `version = 1

# The screenshots of sub PRs (#839), and this branch's README.
[[annotations]]
path = [
  "README.md",
  "**/*.png",
  "**/*.jpg",
  "**/*.jpeg",
  "**/*.gif",
  "**/*.webp",
]
SPDX-FileCopyrightText = "2026 4rtofl"
SPDX-License-Identifier = "MPL-2.0"
`;

export const BRANCH_FILES: Record<string, string> = { "README.md": BRANCH_README, "REUSE.toml": BRANCH_REUSE };

// ---- Pushing ----

export interface Shot {
  name: string;
  bytes: Uint8Array;
  alt: string;
}

export interface Pushed {
  commit: string;
  /** Whether this push made the branch. */
  created: boolean;
  shots: { path: string; url: string; markdown: string }[];
}

interface TreeEntry {
  path: string;
  type: string;
  sha: string;
}

const REF = `/repos/${EPIC_REPO}/git/ref/heads/${BRANCH}`;

/** The commit at the head of the branch, or undefined when there is no branch. */
async function headOf(gh: GitHub): Promise<string | undefined> {
  try {
    return (await gh.rest<{ object: { sha: string } }>("GET", REF)).object.sha;
  } catch (e) {
    if (isStatus(e, 404)) return undefined;
    throw e;
  }
}

/** The names in the folder `<repo>/<pr>` of the tree, walking down one folder at a time. */
async function namesIn(gh: GitHub, tree: string, dirs: string[]): Promise<Set<string>> {
  let sha = tree;
  for (const dir of dirs) {
    const t = await gh.rest<{ tree: TreeEntry[] }>("GET", `/repos/${EPIC_REPO}/git/trees/${sha}`);
    const next = t.tree.find((e) => e.path === dir);
    if (!next) return new Set();
    if (next.type !== "tree") throw new Error(`${dirs.join("/")}：ブランチ ${BRANCH} では、フォルダーでないものがその場所にある`);
    sha = next.sha;
  }
  const t = await gh.rest<{ tree: TreeEntry[] }>("GET", `/repos/${EPIC_REPO}/git/trees/${sha}`);
  return new Set(t.tree.map((e) => e.path));
}

/** A refusal of the ref's move because someone else moved it (or made the branch) in between. */
const raced = (e: unknown) => isStatus(e, 409, 422);

/**
 * Adds the images to the branch at `<repo>/<pr>/`, making the branch when it is not there, and returns the Markdown of
 * each with the URL fixed to the commit. Refuses the whole push when any name is already there or any file is not an
 * image to take; nothing is pushed then.
 */
export async function pushShots(gh: GitHub, repo: string, pr: number, shots: Shot[], log: (line: string) => void = () => {}): Promise<Pushed> {
  if (shots.length === 0) throw new Error("置く画像がない");
  const paths = shots.map((s) => shotPath(repo, pr, s.name));
  const twice = shots.map((s) => s.name).filter((n, i, all) => all.indexOf(n) !== i);
  if (twice.length) throw new Error(`${[...new Set(twice)].join("・")}：同じ名前を 2 度置こうとしている`);
  const problems = shots.flatMap((s) => imageProblem(s.name, s.bytes) ?? []);
  if (problems.length) throw new Error(problems.join("\n"));

  // The blobs do not depend on the head, so they are made once for every try.
  const blobs: string[] = [];
  for (const s of shots) {
    const blob = await gh.rest<{ sha: string }>("POST", `/repos/${EPIC_REPO}/git/blobs`, { content: Buffer.from(s.bytes).toString("base64"), encoding: "base64" });
    blobs.push(blob.sha);
  }
  const images = paths.map((path, i) => ({ path, mode: "100644", type: "blob", sha: blobs[i] }));
  const message = `${repo}#${pr} の画像を足す：${shots.map((s) => s.name).join("、")}`;

  for (let attempt = 1; attempt <= TRIES; attempt++) {
    const head = await headOf(gh);
    let tree: { sha: string };
    if (head) {
      const base = (await gh.rest<{ tree: { sha: string } }>("GET", `/repos/${EPIC_REPO}/git/commits/${head}`)).tree.sha;
      const there = await namesIn(gh, base, [repo, String(pr)]);
      const taken = shots.map((s) => s.name).filter((n) => there.has(n));
      if (taken.length) throw new Error(`${taken.map((n) => `${repo}/${pr}/${n}`).join("・")}：もう置いてある。別の名前にする（書き換えはしない）`);
      tree = await gh.rest("POST", `/repos/${EPIC_REPO}/git/trees`, { base_tree: base, tree: images });
    } else {
      const files = Object.entries(BRANCH_FILES).map(([path, content]) => ({ path, mode: "100644", type: "blob", content }));
      tree = await gh.rest("POST", `/repos/${EPIC_REPO}/git/trees`, { tree: [...files, ...images] });
    }
    const commit = await gh.rest<{ sha: string }>("POST", `/repos/${EPIC_REPO}/git/commits`, {
      message: head ? message : `ブランチ ${BRANCH} を作り、${message}`,
      tree: tree.sha,
      parents: head ? [head] : [],
    });
    try {
      if (head) await gh.rest("PATCH", `/repos/${EPIC_REPO}/git/refs/heads/${BRANCH}`, { sha: commit.sha, force: false });
      else await gh.rest("POST", `/repos/${EPIC_REPO}/git/refs`, { ref: `refs/heads/${BRANCH}`, sha: commit.sha });
    } catch (e) {
      if (!raced(e) || attempt === TRIES) throw e;
      log(`ほかの push とぶつかったので、取り直してやり直す（${attempt}/${TRIES}）`);
      continue;
    }
    return {
      commit: commit.sha,
      created: !head,
      shots: paths.map((path, i) => {
        const url = rawUrl(commit.sha, path);
        return { path, url, markdown: markdownOf(shots[i].alt, url) };
      }),
    };
  }
  throw new Error("unreachable");
}

// ---- The command line ----

export interface Args {
  repo: string;
  pr: number;
  /** Each file and its alt text (`<file>=<説明>`; the name without the extension when not given). */
  files: { file: string; alt: string }[];
}

export const USAGE = "node scripts/shots/push.ts --repo <リポジトリ> --pr <番号> <ファイル>[=<説明>] ...";

/** The arguments; `exists` says whether a path is a file, so a file whose name has `=` is still read as a file. */
export function parseArgs(argv: string[], exists: (path: string) => boolean): Args {
  let repo: string | undefined;
  let pr: number | undefined;
  const files: Args["files"] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = (flag: string) => {
      if (a.startsWith(`${flag}=`)) return a.slice(flag.length + 1);
      const v = argv[++i];
      if (v === undefined) throw new Error(`${flag} の値が無い`);
      return v;
    };
    if (a === "--repo" || a.startsWith("--repo=")) repo = value("--repo");
    else if (a === "--pr" || a.startsWith("--pr=")) {
      const v = value("--pr");
      if (!/^\d+$/.test(v)) throw new Error(`--pr ${v}：PR の番号ではない`);
      pr = Number(v);
    } else if (a.startsWith("--")) throw new Error(`${a}：知らないオプション`);
    else {
      const eq = a.indexOf("=");
      const [file, alt] = eq > 0 && !exists(a) ? [a.slice(0, eq), a.slice(eq + 1)] : [a, ""];
      const base = file.slice(file.lastIndexOf("/") + 1);
      files.push({ file, alt: alt || base.replace(/\.[^.]*$/, "") });
    }
  }
  if (!repo) throw new Error("--repo が無い");
  if (pr === undefined) throw new Error("--pr が無い");
  if (files.length === 0) throw new Error("置くファイルが無い");
  return { repo: repo.replace(/^4rtofl\//, ""), pr, files };
}
