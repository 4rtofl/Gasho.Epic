// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GitHubError, type GitHub } from "../lib/github.ts";
import { BRANCH_FILES, BRANCH_REUSE, EPIC_REPO, imageProblem, imageTypeOf, markdownOf, MAX_BYTES, parseArgs, pushShots, rawUrl, shotPath, TRIES, type Shot } from "./branch.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const GIF = new TextEncoder().encode("GIF89a....");
const WEBP = new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ");
const png = (name: string, alt = name): Shot => ({ name, bytes: PNG, alt });

/**
 * Gasho.Epic's Git Data API, kept in memory. A tree is every path it has (folders are made from the paths), and a
 * folder's sha is `<tree>~<folder>~...`. `beforeRef` runs before the ref is moved or made: another push in between.
 */
class FakeGit {
  blobs = new Map<string, string>();
  trees = new Map<string, Map<string, string>>();
  commits = new Map<string, { tree: string; parents: string[]; message: string }>();
  head: string | undefined;
  requests: string[] = [];
  beforeRef: (() => void) | undefined;
  private n = 0;

  private id(kind: string) {
    return `${kind}${++this.n}`;
  }
  blob(content: string) {
    const sha = this.id("b");
    this.blobs.set(sha, content);
    return sha;
  }
  /** A commit on the head with these files added (another person's push). */
  commitFiles(files: Record<string, string>, parents = this.head ? [this.head] : []) {
    const base = parents.length ? new Map(this.trees.get(this.commits.get(parents[0])!.tree)) : new Map<string, string>();
    for (const [p, c] of Object.entries(files)) base.set(p, this.blob(c));
    const tree = this.id("t");
    this.trees.set(tree, base);
    const sha = this.id("c");
    this.commits.set(sha, { tree, parents, message: "other" });
    return sha;
  }
  files(commit = this.head!) {
    const t = this.trees.get(this.commits.get(commit)!.tree)!;
    return new Map([...t].map(([p, b]) => [p, this.blobs.get(b)!]));
  }
  private descends(sha: string, from: string): boolean {
    if (sha === from) return true;
    return (this.commits.get(sha)?.parents ?? []).some((p) => this.descends(p, from));
  }

  gh(): GitHub {
    const fail = (status: number, what: string): never => {
      throw new GitHubError(status, `${what}: ${status}`);
    };
    const rest = async <T>(method: string, path: string, body?: any): Promise<T> => {
      this.requests.push(`${method} ${path}`);
      const repo = `/repos/${EPIC_REPO}`;
      if (method === "GET" && path === `${repo}/git/ref/heads/screenshots`) return (this.head ? { object: { sha: this.head } } : fail(404, path)) as T;
      let m = /^\/git\/commits\/(\w+)$/.exec(path.slice(repo.length));
      if (method === "GET" && m) return { tree: { sha: this.commits.get(m[1])?.tree ?? fail(404, path) } } as T;
      m = /^\/git\/trees\/([\w.~-]+)$/.exec(path.slice(repo.length));
      if (method === "GET" && m) {
        const [root, ...dirs] = m[1].split("~");
        const all = this.trees.get(root) ?? fail(404, path);
        const prefix = dirs.length ? `${dirs.join("/")}/` : "";
        const entries = new Map<string, { type: string; sha: string }>();
        for (const [p, b] of all) {
          if (!p.startsWith(prefix)) continue;
          const [first, ...rest] = p.slice(prefix.length).split("/");
          entries.set(first, rest.length ? { type: "tree", sha: [root, ...dirs, first].join("~") } : { type: "blob", sha: b });
        }
        return { tree: [...entries].map(([p, e]) => ({ path: p, ...e })) } as T;
      }
      if (method === "POST" && path === `${repo}/git/blobs`) return { sha: this.blob(Buffer.from(body.content, "base64").toString("latin1")) } as T;
      if (method === "POST" && path === `${repo}/git/trees`) {
        const t = body.base_tree ? new Map(this.trees.get(body.base_tree) ?? fail(422, path)) : new Map<string, string>();
        for (const e of body.tree) t.set(e.path, e.sha ?? this.blob(e.content));
        const sha = this.id("t");
        this.trees.set(sha, t);
        return { sha } as T;
      }
      if (method === "POST" && path === `${repo}/git/commits`) {
        const sha = this.id("c");
        this.commits.set(sha, { tree: body.tree, parents: body.parents, message: body.message });
        return { sha } as T;
      }
      if (method === "PATCH" && path === `${repo}/git/refs/heads/screenshots`) {
        this.beforeRef?.();
        if (body.force !== false) fail(400, "force");
        if (!this.head) fail(422, "Reference does not exist");
        if (!this.descends(body.sha, this.head!)) fail(422, "Update is not a fast forward");
        this.head = body.sha;
        return {} as T;
      }
      if (method === "POST" && path === `${repo}/git/refs`) {
        this.beforeRef?.();
        if (body.ref !== "refs/heads/screenshots") fail(422, "ref");
        if (this.head) fail(422, "Reference already exists");
        this.head = body.sha;
        return {} as T;
      }
      return fail(500, `${method} ${path} is not faked`);
    };
    return { rest, all: async () => [], text: async () => undefined, graphql: async () => ({}) as never, usage: () => ({ calls: 0, limits: {} }) };
  }
}

describe("where an image is kept (#841)", () => {
  it("<repository>/<pull request>/<name>", () => {
    assert.equal(shotPath("Gasho.Web", 271, "home.png"), "Gasho.Web/271/home.png");
    assert.equal(shotPath("Gasho.GPUI", 461, "459-ask-view.png"), "Gasho.GPUI/461/459-ask-view.png");
  });
  it("refuses names that would go out of the folder or are not plain", () => {
    for (const name of ["../x.png", "a/b.png", ".hidden.png", "ホーム.png", "home png.png", "home"]) assert.throws(() => shotPath("Gasho.Web", 271, name), name);
    for (const repo of ["..", "a/b", "", "4rtofl/Gasho.Web"]) assert.throws(() => shotPath(repo, 271, "home.png"), repo);
    for (const pr of [0, -1, 1.5, NaN]) assert.throws(() => shotPath("Gasho.Web", pr, "home.png"), String(pr));
  });
  it("the URL is fixed to the commit, and the Markdown has an alt that the bot keeps", () => {
    const url = rawUrl("c".repeat(40), "Gasho.Web/271/home.png");
    assert.equal(url, `https://raw.githubusercontent.com/4rtofl/Gasho.Epic/${"c".repeat(40)}/Gasho.Web/271/home.png`);
    assert.equal(markdownOf("問いのカード [見る] <b>", url), `![問いのカード 見る b](${url})`);
  });
});

describe("only images (#841)", () => {
  it("reads PNG, JPEG, GIF and WebP from the bytes", () => {
    assert.equal(imageTypeOf(PNG), "png");
    assert.equal(imageTypeOf(JPEG), "jpeg");
    assert.equal(imageTypeOf(GIF), "gif");
    assert.equal(imageTypeOf(WEBP), "webp");
    assert.equal(imageTypeOf(new TextEncoder().encode("<svg xmlns=...>")), undefined);
  });
  it("refuses what is not an image, whatever its name says", () => {
    assert.match(imageProblem("home.png", new TextEncoder().encode("not an image"))!, /画像ではない/);
    assert.match(imageProblem("home.svg", new TextEncoder().encode("<svg/>"))!, /拡張子/);
    assert.match(imageProblem("notes.txt", PNG)!, /拡張子/);
    assert.match(imageProblem("home.jpg", PNG)!, /合わない/);
    assert.equal(imageProblem("home.png", PNG), undefined);
    assert.equal(imageProblem("photo.JPEG", JPEG), undefined);
  });
  it("refuses one over 5 MB", () => {
    const big = new Uint8Array(MAX_BYTES + 1);
    big.set(PNG);
    assert.match(imageProblem("big.png", big)!, /大きすぎる/);
    assert.equal(imageProblem("ok.png", big.subarray(0, MAX_BYTES)), undefined);
  });
  it("pushes nothing when one of the files is not an image", async () => {
    const git = new FakeGit();
    await assert.rejects(pushShots(git.gh(), "Gasho.Web", 271, [png("home.png"), { name: "x.png", bytes: new Uint8Array([1, 2, 3]), alt: "" }]), /x.png：画像ではない/);
    assert.deepEqual(git.requests, []);
    assert.equal(git.head, undefined);
  });
});

describe("pushing to the branch (#841)", () => {
  it("makes the branch, with no parent, README.md and REUSE.toml, when it is not there", async () => {
    const git = new FakeGit();
    const pushed = await pushShots(git.gh(), "Gasho.Web", 271, [png("home.png", "ホーム"), png("devices.png", "端末")]);
    assert.equal(pushed.created, true);
    assert.equal(pushed.commit, git.head);
    assert.deepEqual(git.commits.get(git.head!)!.parents, []);
    const files = git.files();
    assert.deepEqual([...files.keys()].sort(), ["Gasho.Web/271/devices.png", "Gasho.Web/271/home.png", "README.md", "REUSE.toml"]);
    assert.equal(files.get("README.md"), BRANCH_FILES["README.md"]);
    assert.equal(files.get("REUSE.toml"), BRANCH_REUSE);
    assert.deepEqual(
      pushed.shots.map((s) => s.markdown),
      [`![ホーム](https://raw.githubusercontent.com/4rtofl/Gasho.Epic/${git.head}/Gasho.Web/271/home.png)`, `![端末](https://raw.githubusercontent.com/4rtofl/Gasho.Epic/${git.head}/Gasho.Web/271/devices.png)`],
    );
  });
  it("adds on top of the head, keeping what is there, as a fast-forward", async () => {
    const git = new FakeGit();
    git.head = git.commitFiles({ ...BRANCH_FILES, "Gasho.Web/271/home.png": "old" });
    const before = git.head;
    const pushed = await pushShots(git.gh(), "Gasho.Senju", 6, [png("2-clicked.png")]);
    assert.equal(pushed.created, false);
    assert.deepEqual(git.commits.get(git.head!)!.parents, [before]);
    const files = git.files();
    assert.equal(files.get("Gasho.Web/271/home.png"), "old");
    assert.ok(files.has("Gasho.Senju/6/2-clicked.png"));
    assert.ok(git.requests.includes(`PATCH /repos/${EPIC_REPO}/git/refs/heads/screenshots`));
  });
  it("refuses a name that is already there, and pushes nothing", async () => {
    const git = new FakeGit();
    git.head = git.commitFiles({ ...BRANCH_FILES, "Gasho.Web/271/home.png": "old" });
    const before = git.head;
    await assert.rejects(pushShots(git.gh(), "Gasho.Web", 271, [png("devices.png"), png("home.png")]), /Gasho.Web\/271\/home.png：もう置いてある/);
    assert.equal(git.head, before);
    assert.equal(git.files().get("Gasho.Web/271/home.png"), "old");
  });
  it("the same name in another pull request or repository is not the same image", async () => {
    const git = new FakeGit();
    git.head = git.commitFiles({ ...BRANCH_FILES, "Gasho.Web/271/home.png": "old" });
    await pushShots(git.gh(), "Gasho.Web", 272, [png("home.png")]);
    await pushShots(git.gh(), "Gasho.GPUI", 271, [png("home.png")]);
    assert.ok(git.files().has("Gasho.Web/272/home.png"));
    assert.ok(git.files().has("Gasho.GPUI/271/home.png"));
  });
  it("refuses the same name twice in one push", async () => {
    await assert.rejects(pushShots(new FakeGit().gh(), "Gasho.Web", 271, [png("home.png"), png("home.png")]), /同じ名前を 2 度/);
  });
  it("reads the branch again and tries again when someone else pushed in between", async () => {
    const git = new FakeGit();
    git.head = git.commitFiles(BRANCH_FILES);
    let others = 0;
    git.beforeRef = () => {
      if (others++ === 0) git.head = git.commitFiles({ "Gasho.Mobile/9/a.png": "theirs" });
    };
    const lines: string[] = [];
    const pushed = await pushShots(git.gh(), "Gasho.Web", 271, [png("home.png")], (l) => lines.push(l));
    assert.equal(lines.length, 1);
    assert.match(lines[0], /やり直す（1\/5）/);
    const files = git.files();
    assert.equal(files.get("Gasho.Mobile/9/a.png"), "theirs");
    assert.ok(files.has("Gasho.Web/271/home.png"));
    assert.ok(pushed.shots[0].url.includes(`/${git.head}/`));
    // The blob is made once, not for every try.
    assert.equal(git.requests.filter((r) => r.endsWith("/git/blobs")).length, 1);
  });
  it("refuses, when the other push put the same name in between", async () => {
    const git = new FakeGit();
    git.head = git.commitFiles(BRANCH_FILES);
    git.beforeRef = () => {
      git.beforeRef = undefined;
      git.head = git.commitFiles({ "Gasho.Web/271/home.png": "theirs" });
    };
    await assert.rejects(pushShots(git.gh(), "Gasho.Web", 271, [png("home.png")]), /もう置いてある/);
    assert.equal(git.files().get("Gasho.Web/271/home.png"), "theirs");
  });
  it("goes on the branch someone else made in between, not over it", async () => {
    const git = new FakeGit();
    git.beforeRef = () => {
      git.beforeRef = undefined;
      git.head = git.commitFiles({ ...BRANCH_FILES, "Gasho.Mobile/9/a.png": "theirs" });
    };
    const made = git.head;
    assert.equal(made, undefined);
    const pushed = await pushShots(git.gh(), "Gasho.Web", 271, [png("home.png")]);
    assert.equal(pushed.created, false);
    assert.equal(git.files().get("Gasho.Mobile/9/a.png"), "theirs");
    assert.ok(git.files().has("Gasho.Web/271/home.png"));
  });
  it(`gives up after ${TRIES} tries`, async () => {
    const git = new FakeGit();
    git.head = git.commitFiles(BRANCH_FILES);
    let k = 0;
    git.beforeRef = () => {
      git.head = git.commitFiles({ [`Gasho.Mobile/9/${k++}.png`]: "theirs" });
    };
    await assert.rejects(pushShots(git.gh(), "Gasho.Web", 271, [png("home.png")]), /not a fast forward/);
    assert.equal(k, TRIES);
    assert.equal(git.files().has("Gasho.Web/271/home.png"), false);
  });
});

describe("the command line (#841)", () => {
  const none = () => false;
  it("reads --repo, --pr and the files with their alt text", () => {
    assert.deepEqual(parseArgs(["--repo", "Gasho.Web", "--pr=271", "shots/home.png=ホームの帯", "grant-dialog.png"], none), {
      repo: "Gasho.Web",
      pr: 271,
      files: [
        { file: "shots/home.png", alt: "ホームの帯" },
        { file: "grant-dialog.png", alt: "grant-dialog" },
      ],
    });
  });
  it("takes 4rtofl/<repository> too, and a file whose name has =", () => {
    const got = parseArgs(["--repo=4rtofl/Gasho.Senju", "--pr", "6", "a=b.png"], (p) => p === "a=b.png");
    assert.deepEqual(got, { repo: "Gasho.Senju", pr: 6, files: [{ file: "a=b.png", alt: "a=b" }] });
  });
  it("refuses what is missing or wrong", () => {
    assert.throws(() => parseArgs(["--pr", "6", "a.png"], none), /--repo/);
    assert.throws(() => parseArgs(["--repo", "Gasho.Web", "a.png"], none), /--pr が無い/);
    assert.throws(() => parseArgs(["--repo", "Gasho.Web", "--pr", "x", "a.png"], none), /PR の番号ではない/);
    assert.throws(() => parseArgs(["--repo", "Gasho.Web", "--pr", "6"], none), /ファイルが無い/);
    assert.throws(() => parseArgs(["--repo", "Gasho.Web", "--pr", "6", "--force", "a.png"], none), /知らないオプション/);
  });
});
