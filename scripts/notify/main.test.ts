// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Runs `main.ts review` (#706, #740, #875) and `main.ts stalled` (#1049) against a fake GitHub API and a fake Discord
// webhook.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { describe, it } from "node:test";
import { approvedComment } from "../epic/approved.ts";
import { contentComment, contentKeyOf, diffComment, type DiffPull } from "../epic/content.ts";
import { stalledBody } from "./discord.ts";
import { noticeBody, noticeOf, type Comment, type MarkValue } from "./mark.ts";

const REPO = "/repos/4rtofl/Gasho.Epic";
const SHA = "a".repeat(40);
const BOT = { login: "gasho-triage[bot]", type: "Bot" };
const person = (id: number, body = "見ました"): Comment => ({ id, body, user: { login: "4rna-y", type: "User" } });

/** Pull request #7 as GitHub tells it. */
interface Pull {
  labels: string[];
  title: string;
  requested: string[];
  reviews: { user: string; state: string; commit: string; id?: number; association?: string; at?: string }[];
  /** The pull request's body (#611's, #745's and #1049's hidden comments), and whether it is a draft. */
  body?: string;
  draft?: boolean;
  headRef?: string;
  headRepo?: string;
}
const PULL: Pull = { labels: ["review:human"], title: "画面を直す", requested: ["4rna-y"], reviews: [] };

/** What Discord answers the webhook, and what it was sent. */
interface Discord {
  status: number;
  posts: { content: string; allowed_mentions: { parse: string[]; users: string[] } }[];
}

/**
 * A pull request #7 with these comments. `fail` is the method whose comment requests answer 403. With `discord`, the
 * webhook is DISCORD_WEBHOOK_URL (on the same server, under /discord/).
 */
async function withGitHub(comments: Comment[], fail: string | undefined, args: string[], extra: Record<string, string> = {}, pull: Pull = PULL, discord?: Discord) {
  const writes: string[] = [];
  const server = createServer((req, res) => {
    let text = "";
    req.on("data", (c) => (text += c));
    req.on("end", () => {
      const url = new globalThis.URL(req.url ?? "", "http://x");
      const body = text ? JSON.parse(text) : undefined;
      const reply = (status: number, value: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };
      if (url.pathname.startsWith("/discord/") && discord && req.method === "POST") {
        discord.posts.push(body);
        writes.push(`discord ${discord.status}`);
        res.writeHead(discord.status, { "content-type": "application/json" });
        return res.end(discord.status < 300 ? "" : JSON.stringify({ message: "You are being rate limited.", retry_after: 1 }));
      }
      const seven = {
        number: 7,
        state: "open",
        draft: pull.draft ?? false,
        body: pull.body ?? "",
        title: pull.title,
        html_url: "https://github.com/4rtofl/Gasho.Epic/pull/7",
        labels: pull.labels.map((name) => ({ name })),
        requested_reviewers: pull.requested.map((login) => ({ login })),
        head: { ref: pull.headRef ?? "epic/1", sha: SHA, repo: { full_name: pull.headRepo ?? "4rtofl/Gasho.Epic" } },
      };
      if (req.method === "GET" && url.pathname === `${REPO}/pulls` && url.searchParams.get("state") === "open") {
        const other = { ...seven, number: 8, head: { ...seven.head, ref: "feat/8-x" } };
        return reply(200, url.searchParams.get("page") === "1" ? [other, seven] : []);
      }
      if (req.method === "GET" && url.pathname === `${REPO}/pulls/7/reviews`) {
        return reply(
          200,
          url.searchParams.get("page") === "1"
            ? pull.reviews.map((r, i) => ({ id: r.id ?? i + 1, user: { login: r.user, type: "User" }, state: r.state, commit_id: r.commit, author_association: r.association ?? "MEMBER", submitted_at: r.at ?? "2026-12-13T13:52:33Z" }))
            : [],
        );
      }
      if (req.method === fail) return reply(403, { message: "Resource not\naccessible 100%" });
      if (req.method === "GET" && url.pathname === `${REPO}/issues/7/comments`) {
        const size = Number(url.searchParams.get("per_page"));
        const page = Number(url.searchParams.get("page"));
        return reply(200, comments.slice((page - 1) * size, page * size));
      }
      if (req.method === "POST" && url.pathname === `${REPO}/issues/7/comments`) {
        comments.push({ id: 9000, body: body.body, user: BOT });
        writes.push("POST");
        return reply(201, { id: 9000 });
      }
      const id = new RegExp(`^${REPO}/issues/comments/(\\d+)$`).exec(url.pathname)?.[1];
      const target = comments.find((c) => c.id === Number(id));
      if (req.method === "PATCH" && target) {
        target.body = body.body;
        writes.push(`PATCH ${id}`);
        return reply(200, {});
      }
      if (req.method === "DELETE" && target) {
        comments.splice(comments.indexOf(target), 1);
        writes.push(`DELETE ${id}`);
        res.writeHead(204);
        return res.end();
      }
      reply(500, { message: `the test has no answer for ${req.method} ${req.url}` });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const env = {
    PATH: process.env.PATH,
    GITHUB_API_URL: origin,
    ...(discord ? { DISCORD_WEBHOOK_URL: `${origin}/discord/${HOOK_SECRET}` } : {}),
    GITHUB_REPOSITORY: "4rtofl/Gasho.Epic",
    GH_TOKEN: "t",
    ...extra,
  };
  const result = await new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    execFile(process.execPath, [join(import.meta.dirname, "main.ts"), ...args], { env }, (error, stdout, stderr) => resolve({ code: error ? ((error as { code?: number }).code ?? 1) : 0, stdout, stderr }));
  });
  server.close();
  return { ...result, writes };
}

const HOOK_SECRET = "1234/hook-token-xyz";
const MENTIONS = "4rna-y=999999999999999999, Totosuki=111111111111111111, yu1sh=222222222222222222";
/** `main.ts review` with Discord (a webhook that answers `status`, or none) and STAGING_DISCORD_MENTIONS. */
const review = (comments: Comment[], o: { pull?: Partial<Pull>; status?: number; mentions?: string; fail?: string } = {}) => {
  const discord: Discord | undefined = o.status === undefined ? undefined : { status: o.status, posts: [] };
  return withGitHub(comments, o.fail, ["review"], { DISCORD_MENTIONS: o.mentions ?? MENTIONS }, { ...PULL, ...o.pull }, discord).then((r) => ({ ...r, posts: discord?.posts ?? [] }));
};
/** The log, with the ::add-mask:: lines (which the runner does not show) taken out. */
const shownLog = (stdout: string) => stdout.split("\n").filter((l) => !l.startsWith("::add-mask::")).join("\n");
/** A time as the mark keeps it (#875). */
const T = '"\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ"';
const OLD = "2026-12-01T00:00:00Z";
const ago = (ms: number) => new Date(Date.now() - ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const HOUR = 60 * 60 * 1000;
/** The bot's comment once Discord told these people. */
const told = (toldAt: Record<string, string> = { "4rna-y": ago(HOUR) }, over: Partial<MarkValue> = {}): Comment => ({ id: 2, body: noticeBody({ rereviewed: [], toldAt, cr: {}, ...over }), user: BOT });
const markOf = (comments: Comment[]) => noticeOf(comments)?.mark ?? assert.fail("no comment with the mark");

describe("main.ts review: the first word (#706, #1742)", () => {
  it("tells 4rna-y with the link to the pull request once they are asked, and only once", async () => {
    const comments: Comment[] = [person(1)];
    const r = await review(comments, { status: 204 });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.writes, ["POST", "discord 204"]);
    assert.equal(r.posts.length, 1);
    assert.equal(r.posts[0].content, "レビューをお願いします：<@999999999999999999>\n#7 画面を直す\nPR：<https://github.com/4rtofl/Gasho.Epic/pull/7>");
    assert.deepEqual(r.posts[0].allowed_mentions, { parse: [], users: ["999999999999999999"] });
    assert.match(comments[1].body ?? "", new RegExp(`^<!-- gasho-epic-notify \\{"told":\\{"4rna-y":${T}\\}\\} -->\\n`));
    assert.match(shownLog(r.stdout), /^Discord: told of #7: @4rna-y \(@ is a mention\)$/m);
    assert.deepEqual((await review(comments, { status: 204 })).writes, []);
  });
  it("tells of no pull request that waits for no approval, asks no one, is a draft, or is approved with what it holds", async () => {
    const cases: Partial<Pull>[] = [
      { labels: ["bump:patch"] },
      { labels: ["staging", "ui-ux"] },
      { requested: [] },
      { draft: true },
      { body: approvedComment({ key: "k", at: OLD, why: "x" }) },
      { headRef: "feat/7-x" },
      { headRepo: "someone/Gasho.Epic" },
    ];
    for (const pull of cases) {
      const r = await review([], { pull, status: 204 });
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(r.writes, [], JSON.stringify(pull));
    }
  });
  it("tells who the comment of the verification stage does not have, once, and leaves out who it has (#1742)", async () => {
    const stage = (names: string[]): Comment => ({
      id: 2,
      body: `<!-- gasho-staging up -->\n検証ステージに上げました。\n\n- URL: https://stage.example/7/\n- 上がっているコミット: \`aaaaaaa\`\n\n<!-- gasho-staging discord ${JSON.stringify({ told: Object.fromEntries(names.map((n) => [n, ago(HOUR)])), since: OLD })} -->`,
      user: { login: "github-actions[bot]", type: "Bot" },
    });
    const known = [stage(["4rna-y"])];
    const r = await review(known, { status: 204 });
    assert.deepEqual(r.posts, [], "told already, while the stage was there");
    assert.deepEqual(r.writes, ["PATCH 2"], "the link to the stage goes");
    assert.doesNotMatch(known[0].body ?? "", /stage/);
    assert.ok(markOf(known).toldAt["4rna-y"]);
    assert.deepEqual((await review(known, { status: 204 })).writes, []);
    // Told yu1sh under the rules before #1741; the bot took back that request and asked 4rna-y
    const other = [stage(["yu1sh"])];
    const first = await review(other, { status: 204 });
    assert.deepEqual(first.posts[0].allowed_mentions.users, ["999999999999999999"]);
    assert.deepEqual((await review(other, { status: 204 })).writes, []);
  });
  it("tells again once asked again after an approval that no longer counts (the content changed), once", async () => {
    const comments = [told({ "4rna-y": ago(3 * HOUR) })];
    const reviews = [{ user: "4rna-y", state: "APPROVED", commit: C1, at: ago(2 * HOUR) }];
    const r = await review(comments, { pull: { reviews }, status: 204 });
    assert.match(r.posts[0].content, /^レビューをお願いします：<@999999999999999999>\n#7 /);
    assert.deepEqual((await review(comments, { pull: { reviews }, status: 204 })).writes, []);
  });
  it("writes by name who is not in the mentions, and notifies no one of @everyone in the title", async () => {
    const r = await review([], { pull: { title: "@everyone @here <@333> <@&444>", requested: ["4rna-y", "carol"] }, status: 204 });
    assert.match(r.posts[0].content, /^レビューをお願いします：<@999999999999999999> carol\n/);
    assert.doesNotMatch(r.posts[0].content, /@everyone|@here|<@3|<@&/);
    assert.deepEqual(r.posts[0].allowed_mentions, { parse: [], users: ["999999999999999999"] });
  });
  it("only warns when Discord refuses, takes its new comment back, and tells the next run", async () => {
    for (const status of [429, 500]) {
      const comments: Comment[] = [];
      const r = await review(comments, { status });
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(r.writes, ["POST", `discord ${status}`, "DELETE 9000"]);
      assert.match(r.stdout, new RegExp(`^::warning title=Discord::#7 のレビューを Discord で頼めなかった（HTTP ${status}）`, "m"));
      assert.deepEqual((await review(comments, { status: 204 })).writes, ["POST", "discord 204"]);
    }
  });
  it("tells no one when GitHub refuses, reading or writing, so that it does not tell again and again", async () => {
    for (const [comments, fail] of [[[], "GET"], [[], "POST"], [[told({ yu1sh: OLD })], "PATCH"]] as [Comment[], string][]) {
      const r = await review(comments, { status: 204, fail });
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(r.posts, [], fail);
      assert.match(r.stdout, /^::warning title=Discord::#7 .*403.*100%25.*$/m);
    }
  });
  it("does nothing while there is no webhook", async () => {
    const r = await review([]);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.writes, []);
    assert.doesNotMatch(r.stdout, /::(warning|notice)/);
  });
  it("shows neither the webhook nor a Discord ID in the log, even from pairs written wrong", async () => {
    const wrong = "carol 333333333333333333, dave:444444444444444444\neve = 555555555555555555";
    for (const status of [204, 429]) {
      const r = await review([], { pull: { requested: ["4rna-y", "carol", "dave", "eve"] }, status, mentions: `${MENTIONS} ${wrong}` });
      const log = shownLog(r.stdout) + r.stderr;
      const ids = ["999999999999999999", "111111111111111111", "222222222222222222", "333333333333333333", "444444444444444444", "555555555555555555"];
      for (const secret of [HOOK_SECRET, "hook-token", "/discord/", "dave:", ...ids]) assert.ok(!log.includes(secret), `${secret} in the log:\n${log}`);
      for (const id of ids) assert.match(r.stdout, new RegExp(`^::add-mask::${id}$`, "m"));
      assert.match(log, /STAGING_DISCORD_MENTIONS の 6 つの組を読めなかった（4・5・6・7・8・9 番目。/);
      assert.deepEqual(r.posts[0].allowed_mentions.users, ["999999999999999999"]);
    }
  });
  it("ends with the requests it made, by the name of the token (#966)", async () => {
    const r = await withGitHub([], undefined, ["review"], { GH_TOKEN_NAME: "GITHUB_TOKEN" }, { ...PULL, requested: [] }, { status: 204, posts: [] });
    assert.match(r.stdout, /^GitHub API: discord review: GITHUB_TOKEN: 2 API request\(s\)$/m, "the open pull requests, and the comments of the one that waits");
  });
});

/** A sub PR as the Epic bot reads it (scripts/epic/content.ts). */
const subPull = (repo: string, number: number, key: string): DiffPull => ({ repo, number, sha: key.padEnd(40, "0"), open: true, key });
// #852: @4rna-y requested changes of the commit C1; Gasho.Web#229 changed, its checks passed, and the Epic bot read the
// diffs for the head SHA.
const C1 = "c".repeat(40);
const NEXT = "b".repeat(40);
const THEN = [subPull("Gasho.Web", 229, "d1"), subPull("Gasho.Hub", 6, "h1")];
const NOW = [subPull("Gasho.Web", 229, "d2"), subPull("Gasho.Hub", 6, "h1")];
/** The body the Epic bot writes: the table of the heads' content, and the diffs it read for the head (only once ready). */
const epicBody = (o: { diffs?: DiffPull[]; head?: string; table?: [string, DiffPull[]][] } = {}) =>
  [
    contentComment((o.table ?? [[C1, THEN], [SHA, NOW]]).map(([commit, pulls]) => ({ commit, key: contentKeyOf(pulls) }))),
    o.diffs === undefined && o.head === undefined ? diffComment({ head: SHA, pulls: NOW }) : o.diffs ? diffComment({ head: o.head ?? SHA, pulls: o.diffs }) : "",
  ].join("\n");
const CHANGED = "Request changes のあとに変わった sub PR：Gasho.Web#229 <https://github.com/4rtofl/Gasho.Web/pull/229>";

describe("main.ts review: asked again once fixed (#740, #1049)", () => {
  const CR = { id: 3001, user: "4rna-y", state: "CHANGES_REQUESTED", commit: C1, association: "NONE", at: ago(HOUR / 2) };
  /** The Epic bot asked 4rna-y again, as the content changed. */
  const fixed: Partial<Pull> = { requested: ["4rna-y"], reviews: [CR], body: epicBody() };
  const notFixed: Partial<Pull> = { requested: [], reviews: [CR], body: epicBody({ table: [[C1, THEN], [SHA, THEN]], diffs: THEN }) };

  it("keeps what the request stood against while it is not fixed, and asks again, with the sub PR that changed, once it is", async () => {
    const comments = [told()];
    assert.deepEqual((await review(comments, { pull: notFixed, status: 204 })).posts, []);
    assert.deepEqual(markOf(comments).cr, { "3001": { key: contentKeyOf(THEN), pulls: { "Gasho.Hub#6": "h1", "Gasho.Web#229": "d1" } } });
    const r = await review(comments, { pull: fixed, status: 204 });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.writes, ["PATCH 2", "discord 204"]);
    assert.equal(r.posts.length, 1);
    assert.equal(r.posts[0].content, `直しが入りました。もう一度レビューをお願いします：<@999999999999999999>\n#7 画面を直す\n${CHANGED}\nPR：<https://github.com/4rtofl/Gasho.Epic/pull/7>`);
    assert.deepEqual(r.posts[0].allowed_mentions, { parse: [], users: ["999999999999999999"] });
    assert.deepEqual([markOf(comments).rereviewed, markOf(comments).cr], [[3001], {}]);
    assert.match(shownLog(r.stdout), /^Discord: asked again of #7 \(changed: Gasho\.Web#229\): @4rna-y/m);
    assert.deepEqual((await review(comments, { pull: fixed, status: 204 })).writes, [], "once");
  });
  it("names every sub PR when it saw the request only after the fix", async () => {
    const r = await review([told()], { pull: fixed, status: 204 });
    assert.match(r.posts[0].content, /\nRequest changes のあとに変わった sub PR：Gasho\.Hub#6 <\S+> Gasho\.Web#229 <\S+>\n/);
  });
  it("is one message with the first one to another", async () => {
    const comments = [told()];
    const r = await review(comments, { pull: { ...fixed, requested: ["4rna-y", "totosuki"] }, status: 204 });
    assert.equal(r.posts.length, 1);
    assert.match(r.posts[0].content, /^直しが入りました。もう一度レビューをお願いします：<@999999999999999999>\nレビューをお願いします：<@111111111111111111>\n#7 /);
  });
  it("does not ask again while the content is the same, or the Epic bot has not read the sub PRs for the head (their checks)", async () => {
    const same = notFixed;
    const notReady = { ...fixed, body: epicBody({ diffs: undefined, head: NEXT }) };
    const none = { ...fixed, body: contentComment([{ commit: C1, key: contentKeyOf(THEN) }]) };
    for (const pull of [same, notReady, none]) assert.deepEqual((await review([told()], { pull, status: 204 })).posts, [], pull.body);
  });
  it("counts no one outside the organization, and does not name them", async () => {
    const pull = { ...fixed, requested: [], reviews: [{ id: 3002, user: "stranger", state: "CHANGES_REQUESTED", commit: C1, association: "NONE" }] };
    const r = await review([told()], { pull, status: 204 });
    assert.deepEqual(r.posts, []);
    assert.deepEqual(r.writes, []);
    assert.ok(!r.stdout.includes("stranger"));
  });
  it("puts the mark back as it was (keeping what the request stood against) when Discord refuses, and asks again the next run", async () => {
    const comments = [told()];
    const r = await review(comments, { pull: fixed, status: 500 });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.writes, ["PATCH 2", "discord 500", "PATCH 2"]);
    assert.deepEqual([markOf(comments).rereviewed, markOf(comments).cr], [[], { "3001": { key: contentKeyOf(THEN) } }]);
    assert.equal((await review(comments, { pull: fixed, status: 204 })).posts.length, 1);
    assert.deepEqual(markOf(comments).rereviewed, [3001]);
  });
});

describe("main.ts review: reminded a day later (#875)", () => {
  const asked: Partial<Pull> = { requested: ["yu1sh", "totosuki"] };

  it("reminds who has sent no review a day after Discord told them, once, and writes the time", async () => {
    const comments = [told({ "4rna-y": OLD }, { rereviewed: [3001] })];
    const reviews = [{ id: 3001, user: "yu1sh", state: "CHANGES_REQUESTED", commit: SHA }];
    const r = await review(comments, { pull: { reviews }, status: 204 });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.writes, ["PATCH 2", "discord 204"]);
    assert.equal(r.posts[0].content, "まだレビューされていません。レビューをお願いします：<@999999999999999999>\n#7 画面を直す\nPR：<https://github.com/4rtofl/Gasho.Epic/pull/7>");
    assert.deepEqual(r.posts[0].allowed_mentions, { parse: [], users: ["999999999999999999"] });
    const mark = markOf(comments);
    assert.deepEqual(mark.rereviewed, [3001], "keeps what #740 wrote");
    assert.ok(Date.now() - Date.parse(mark.toldAt["4rna-y"]) < 60_000, mark.toldAt["4rna-y"]);
    assert.match(shownLog(r.stdout), /^Discord: reminded of #7: @4rna-y \(@ is a mention\)$/m);
    assert.deepEqual((await review(comments, { pull: { reviews }, status: 204 })).writes, [], "the clock started again");
  });
  it("leaves out who was told within the day, sent a review since, approved the head commit, or is no longer asked", async () => {
    const pull: Partial<Pull> = {
      requested: ["yu1sh", "totosuki", "carol", "4rna-y"],
      reviews: [
        { user: "totosuki", state: "COMMENTED", commit: C1, at: "2026-12-02T00:00:00Z" },
        { user: "carol", state: "APPROVED", commit: SHA, at: "2026-11-30T00:00:00Z" },
        { user: "yu1sh", state: "COMMENTED", commit: SHA, at: "2026-11-30T00:00:00Z" },
      ],
    };
    const r = await review([told({ yu1sh: OLD, totosuki: OLD, carol: OLD, dave: OLD, "4rna-y": ago(23 * HOUR) })], { pull, status: 204 });
    assert.equal(r.posts.length, 1);
    assert.match(r.posts[0].content, /^まだレビューされていません。レビューをお願いします：<@222222222222222222>\n#7 /);
  });
  it("tells at once one asked after the message, with the reminder of the others, and not again (#1049)", async () => {
    const comments = [told({ yu1sh: OLD })];
    const r = await review(comments, { pull: asked, status: 204 });
    assert.equal(r.posts.length, 1);
    assert.match(r.posts[0].content, /^レビューをお願いします：<@111111111111111111>\nまだレビューされていません。レビューをお願いします：<@222222222222222222>\n#7 /);
    assert.ok(markOf(comments).toldAt.totosuki);
    assert.deepEqual((await review(comments, { pull: asked, status: 204 })).writes, []);
  });
  it("only warns when Discord refuses, puts the time back, and reminds the next run", async () => {
    const comments = [told({ "4rna-y": OLD })];
    const r = await review(comments, { status: 500 });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.writes, ["PATCH 2", "discord 500", "PATCH 2"]);
    assert.deepEqual(markOf(comments).toldAt, { "4rna-y": OLD });
    assert.equal((await review(comments, { status: 204 })).posts.length, 1);
  });
});

describe("main.ts stalled (#1049)", () => {
  const WHY = "承認済み。sub PR を main に入れるのを待つ（残り：4rtofl/Gasho.Mobile#80）";
  const approved = (at: string) => approvedComment({ key: "k", at, why: WHY });
  const stalled = (comments: Comment[], o: { pull?: Partial<Pull>; status?: number; mentions?: string; fail?: string } = {}) => {
    const discord: Discord | undefined = o.status === undefined ? undefined : { status: o.status, posts: [] };
    const mentions: Record<string, string> = o.mentions === undefined ? {} : { DISCORD_MENTIONS: o.mentions };
    return withGitHub(comments, o.fail, ["stalled"], mentions, { ...PULL, labels: ["review:human"], body: approved(ago(61 * 60 * 1000)), ...o.pull }, discord).then((r) => ({
      ...r,
      posts: discord?.posts ?? [],
    }));
  };

  it("tells @4rna-y only, an hour after the approval, with why, keeps the time in a comment, and not again that day", async () => {
    const comments: Comment[] = [];
    const r = await stalled(comments, { status: 204, mentions: MENTIONS });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.writes, ["POST", "discord 204"]);
    assert.equal(r.posts[0].content, `Approve のあと止まっています：<@999999999999999999>\n#7 画面を直す\n止まっている訳（epic-acceptance）：${WHY}\nPR：<https://github.com/4rtofl/Gasho.Epic/pull/7>`);
    assert.deepEqual(r.posts[0].allowed_mentions, { parse: [], users: ["999999999999999999"] });
    assert.match(comments[0].body ?? "", new RegExp(`^<!-- gasho-epic-stalled \\{"told":${T}\\} -->\\n`));
    assert.match(shownLog(r.stdout), /^Discord: told of #7, stalled since its approval at .+: @4rna-y/m);
    assert.deepEqual((await stalled(comments, { status: 204, mentions: MENTIONS })).writes, []);
  });
  it("tells again a day later over its comment, and of a new approval though it told of an earlier one", async () => {
    const comments: Comment[] = [{ id: 5, body: stalledBody(ago(25 * 60 * 60 * 1000)), user: BOT }];
    const r = await stalled(comments, { pull: { body: approved(ago(30 * 60 * 60 * 1000)) }, status: 204, mentions: MENTIONS });
    assert.deepEqual(r.writes, ["PATCH 5", "discord 204"]);
    const newer: Comment[] = [{ id: 5, body: stalledBody(ago(3 * 60 * 60 * 1000)), user: BOT }];
    assert.deepEqual((await stalled(newer, { pull: { body: approved(ago(2 * 60 * 60 * 1000)) }, status: 204, mentions: MENTIONS })).writes, ["PATCH 5", "discord 204"]);
  });
  it("tells of no pull request approved less than an hour ago, with no approval (taken off, or none needed), or not an Epic's", async () => {
    for (const pull of [{ body: approved(ago(59 * 60 * 1000)) }, { body: "" }]) {
      const r = await stalled([], { pull, status: 204, mentions: MENTIONS });
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(r.writes, [], JSON.stringify(pull));
    }
  });
  it("only warns when Discord refuses, puts the comment back (deletes a new one), and tells the next run", async () => {
    const comments: Comment[] = [];
    const r = await stalled(comments, { status: 500, mentions: MENTIONS });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.writes, ["POST", "discord 500", "DELETE 9000"]);
    assert.match(r.stdout, /^::warning title=Discord::Approve のあと止まった #7 を Discord に知らせられなかった（HTTP 500）/m);
    assert.deepEqual(comments, []);
    const old = stalledBody(ago(25 * 60 * 60 * 1000));
    const kept: Comment[] = [{ id: 5, body: old, user: BOT }];
    const again = await stalled(kept, { pull: { body: approved(ago(30 * 60 * 60 * 1000)) }, status: 429, mentions: MENTIONS });
    assert.deepEqual(again.writes, ["PATCH 5", "discord 429", "PATCH 5"]);
    assert.equal(kept[0].body, old);
    assert.equal((await stalled([], { status: 204, mentions: MENTIONS })).posts.length, 1);
  });
  it("tells no one when the comment cannot be written", async () => {
    const r = await stalled([], { status: 204, mentions: MENTIONS, fail: "POST" });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.posts, []);
    assert.match(r.stdout, /^::warning title=Discord::Approve のあと止まった #7 を Discord に知らせられなかった：/m);
  });
  it("writes @4rna-y by name with a warning when the mentions have no pair for them, and shows no ID or webhook in the log", async () => {
    const r = await stalled([], { status: 204, mentions: "totosuki=111111111111111111 bad:222222222222222222" });
    assert.match(r.posts[0].content, /^Approve のあと止まっています：4rna-y\n/);
    assert.deepEqual(r.posts[0].allowed_mentions.users, []);
    const log = shownLog(r.stdout) + r.stderr;
    assert.match(log, /STAGING_DISCORD_MENTIONS に 4rna-y の組が無いので/);
    for (const secret of [HOOK_SECRET, "hook-token", "/discord/", "111111111111111111", "222222222222222222"]) assert.ok(!log.includes(secret), `${secret} in the log:\n${log}`);
  });
  it("does nothing while there is no webhook", async () => {
    const r = await stalled([], { mentions: MENTIONS });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.writes, []);
  });
});
