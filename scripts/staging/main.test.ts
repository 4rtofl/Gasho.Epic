// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Runs `main.ts comment`, `main.ts remind` (#875) and teardown.sh against a fake GitHub API (#664) and a fake Discord
// webhook (#706); curl, aws and jq are stand-ins on the PATH.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { approvedComment } from "../epic/approved.ts";
import { contentComment, contentKeyOf, diffComment, type DiffPull } from "../epic/content.ts";
import { pairComment } from "../epic/pair.ts";
import { stalledBody } from "./discord.ts";
import { commentBody, discordMarkOf, type Comment } from "./plan.ts";

const REPO = "/repos/4rtofl/Gasho.Epic";
const SHA = "a".repeat(40);
const NEXT = "b".repeat(40);
const URL = "https://stage.example/7/";
const BOT = { login: "github-actions[bot]", type: "Bot" };
const person = (id: number, body = "見ました"): Comment => ({ id, body, user: { login: "4rna-y", type: "User" } });
const shown = (id: number, sha = SHA): Comment => ({ id, body: commentBody({ state: "up", sha, url: URL }), user: BOT });

/** Pull request #7 as GitHub tells it. */
interface Pull {
  labels: string[];
  title: string;
  requested: string[];
  reviews: { user: string; state: string; commit: string; id?: number; association?: string; at?: string }[];
  /** The pull request's body (#611's, #745's and #1049's hidden comments), and whether it is a draft. */
  body?: string;
  draft?: boolean;
  /** What a read of one comment answers in place of its body: a run of the stage rewrote it meanwhile (#875). */
  fresh?: string;
}
const PULL: Pull = { labels: ["staging"], title: "画面を直す", requested: [], reviews: [] };

/** What Discord answers the webhook, and what it was sent. */
interface Discord {
  status: number;
  posts: { content: string; allowed_mentions: { parse: string[]; users: string[] } }[];
}

/**
 * A pull request #7 with these comments. `fail` is the method whose comment requests answer 403. With `discord`, the
 * webhook is DISCORD_WEBHOOK_URL (on the same server, under /discord/).
 */
async function withGitHub(comments: Comment[], fail: string | undefined, command: string, args: string[], extra: Record<string, string> = {}, pull: Pull = PULL, discord?: Discord) {
  const writes: string[] = [];
  const statuses: { state: string; description: string }[] = [];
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
        head: { ref: "epic/1", sha: SHA, repo: { full_name: "4rtofl/Gasho.Epic" } },
      };
      if (req.method === "GET" && url.pathname === `${REPO}/pulls/7`) return reply(200, seven);
      if (req.method === "GET" && url.pathname === `${REPO}/pulls` && url.searchParams.get("state") === "open") {
        const other = { ...seven, number: 8, labels: [], head: { ...seven.head, ref: "feat/8-x" } };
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
      if (url.pathname.startsWith(`${REPO}/statuses/`)) {
        statuses.push(body);
        writes.push("status");
        return reply(201, {});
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
      if (req.method === "GET" && target) {
        writes.push(`GET ${id}`);
        return reply(200, { ...target, body: pull.fresh ?? target.body });
      }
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
    execFile(command, args, { env }, (error, stdout, stderr) => resolve({ code: error ? ((error as { code?: number }).code ?? 1) : 0, stdout, stderr }));
  });
  server.close();
  return { ...result, writes, statuses };
}

const HOOK_SECRET = "1234/hook-token-xyz";
const comment = (comments: Comment[], args: string[], fail?: string) =>
  withGitHub(comments, fail, process.execPath, [join(import.meta.dirname, "main.ts"), "comment", "7", ...args]);
/** `comment 7 up` with Discord (a webhook that answers `status`, or none) and STAGING_DISCORD_MENTIONS. */
const upTold = (comments: Comment[], o: { pull?: Partial<Pull>; status?: number; mentions?: string; fail?: string; sha?: string } = {}) => {
  const discord: Discord | undefined = o.status === undefined ? undefined : { status: o.status, posts: [] };
  const mentions: Record<string, string> = o.mentions === undefined ? {} : { DISCORD_MENTIONS: o.mentions };
  return withGitHub(comments, o.fail, process.execPath, [join(import.meta.dirname, "main.ts"), "comment", "7", ...up(o.sha)], mentions, { ...PULL, labels: ["staging", "review:ui-ux"], ...o.pull }, discord).then((r) => ({ ...r, posts: discord?.posts ?? [] }));
};
/** The log, with the ::add-mask:: lines (which the runner does not show) taken out. */
const shownLog = (stdout: string) => stdout.split("\n").filter((l) => !l.startsWith("::add-mask::")).join("\n");
const up = (sha = SHA) => ["up", sha, "https://stage.example/"];
/** A time as the mark keeps it (#875). */
const T = '"\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ"';

/** teardown.sh, with a front desk that had the pull request or not, and no builds in R2. */
function teardown(comments: Comment[], removed: boolean, fail?: string) {
  const bin = mkdtempSync(join(tmpdir(), "staging-teardown-test-"));
  for (const [name, script] of Object.entries({ curl: `echo '{"removed":${removed}}'`, aws: "exit 0", jq: "sed 's/.*:\\([a-z]*\\).*/\\1/'" })) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`);
    chmodSync(join(bin, name), 0o755);
  }
  return withGitHub(comments, fail, join(import.meta.dirname, "teardown.sh"), ["7", SHA, "PR が閉じた"], {
    PATH: `${bin}:${process.env.PATH}`,
    NOTIFY: "n",
    URL: "https://stage.example",
    BUCKET: "b",
    R2_ENDPOINT: "https://r2.example",
  });
}

describe("main.ts comment", () => {
  it("writes the link once, then rewrites it, past the first page too", async () => {
    const comments = Array.from({ length: 100 }, (_, i) => person(i + 1));
    assert.deepEqual((await comment(comments, up())).writes, ["POST"]);
    assert.equal(comments[100].body, commentBody({ state: "up", sha: SHA, url: URL }));
    assert.deepEqual((await comment(comments, up(NEXT))).writes, ["PATCH 9000"]);
    assert.equal(comments.length, 101);
    assert.match(comments[100].body ?? "", /b{7}/);
  });
  it("leaves a person's copy of the comment alone", async () => {
    const copy = person(1, shown(2).body ?? "");
    const comments = [copy, shown(2)];
    assert.deepEqual((await comment(comments, ["down", "PR が閉じた"])).writes, ["PATCH 2"]);
    assert.equal(copy.body, shown(2).body);
    assert.deepEqual((await comment([copy], ["down", "PR が閉じた"])).writes, []);
  });
  it("only warns when GitHub refuses, reading or writing", async () => {
    for (const [comments, fail] of [[[], "GET"], [[], "POST"], [[shown(2, NEXT)], "PATCH"]] as [Comment[], string][]) {
      const r = await comment(comments, up(), fail);
      assert.equal(r.code, 0, r.stderr);
      assert.match(r.stdout, /^::warning title=検証ステージ::#7 .*403.*100%25.*$/m);
    }
  });
});

describe("teardown.sh", () => {
  it("changes the status, then the comment; a second run changes nothing", async () => {
    const comments = [shown(2)];
    const r = await teardown(comments, true);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.writes, ["status", "PATCH 2"]);
    assert.equal(comments[0].body, commentBody({ state: "down", reason: "PR が閉じた" }));
    assert.deepEqual((await teardown(comments, false)).writes, []);
    assert.deepEqual((await comment(comments, up())).writes, ["PATCH 2"]);
    assert.match(comments[0].body ?? "", /https:\/\/stage\.example\/7\//);
  });
  it("puts no comment on a pull request without one", async () => {
    assert.deepEqual((await teardown([person(1)], true)).writes, ["status"]);
    assert.deepEqual((await teardown([person(1)], false)).writes, []);
  });
  it("succeeds when the comment fails, and the next run puts it right", async () => {
    const comments = [shown(2)];
    const r = await teardown(comments, true, "PATCH");
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.statuses[0].state, "success");
    assert.match(r.stdout, /^::warning /m);
    assert.deepEqual((await teardown(comments, false)).writes, ["PATCH 2"]);
  });
});

describe("main.ts comment up: Discord (#706)", () => {
  const MENTIONS = "Totosuki=111111111111111111, yu1sh=222222222222222222";
  const pair = { requested: ["totosuki", "yu1sh", "carol"] };

  it("tells once the first time up, mentioning only who is asked and has not approved; not again going up", async () => {
    const comments: Comment[] = [];
    const reviews = [{ user: "yu1sh", state: "APPROVED", commit: SHA }];
    const r = await upTold(comments, { pull: { ...pair, reviews }, status: 204, mentions: MENTIONS });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.writes, ["POST", "discord 204"]);
    assert.equal(r.posts.length, 1);
    assert.match(r.posts[0].content, /^レビューをお願いします：<@111111111111111111> carol\n#7 画面を直す\nステージ：<https:\/\/stage\.example\/7\/>\nPR：<https:\/\/github\.com\/4rtofl\/Gasho\.Epic\/pull\/7>$/);
    assert.deepEqual(r.posts[0].allowed_mentions, { parse: [], users: ["111111111111111111"] });
    const mark = new RegExp(`\\n<!-- gasho-staging discord \\{"told":\\{"carol":${T},"totosuki":${T}\\},"since":${T}\\} -->$`);
    assert.match(comments[0].body ?? "", mark, "the time each one asked was told (#875)");
    const again = await upTold(comments, { pull: pair, status: 204, mentions: MENTIONS, sha: NEXT });
    assert.deepEqual(again.writes, ["PATCH 9000"]);
    assert.match(comments[0].body ?? "", /b{7}/);
    assert.match(comments[0].body ?? "", mark);
  });
  it("mentions the one the Epic bot chose though GitHub took back their request, unless they approved what it holds now (#852)", async () => {
    // @totosuki approved the content before, and Gasho.Mobile#80 came in: no one is asked, the body still names them
    const body = pairComment({ head: SHA, approved: false, by: [], reviewer: "totosuki" });
    const reviews = [{ user: "totosuki", state: "APPROVED", commit: "c".repeat(40) }];
    const r = await upTold([], { pull: { requested: [], reviews, body }, status: 204, mentions: MENTIONS });
    assert.match(r.posts[0].content, /^レビューをお願いします：<@111111111111111111>\n/);
    assert.match(shownLog(r.stdout), /^Discord: told of #7: @totosuki/m);
    const same = await upTold([], { pull: { requested: [], reviews, body: pairComment({ head: SHA, approved: true, by: ["totosuki"], reviewer: "totosuki" }) }, status: 204, mentions: MENTIONS });
    assert.match(same.posts[0].content, /^レビューをお願いします\n/, "approved the same content: no one to ask");
  });
  it("tells again when it goes up after a teardown", async () => {
    const comments: Comment[] = [{ id: 2, body: commentBody({ state: "up", sha: SHA, url: URL, discord: true }), user: BOT }];
    assert.deepEqual((await comment(comments, ["down", "PR が閉じた"])).writes, ["PATCH 2"]);
    assert.doesNotMatch(comments[0].body ?? "", /discord/);
    const r = await upTold(comments, { status: 204 });
    assert.deepEqual(r.writes, ["PATCH 2", "discord 204"]);
  });
  it("tells once over a comment with the link from before #706", async () => {
    const comments = [shown(2)];
    assert.deepEqual((await upTold(comments, { status: 204 })).writes, ["PATCH 2", "discord 204"]);
    assert.deepEqual((await upTold(comments, { status: 204 })).writes, []);
  });
  it("tells of a pull request with the old name review:two-approvals too (#711)", async () => {
    const r = await upTold([], { pull: { labels: ["staging", "review:two-approvals"] }, status: 204 });
    assert.deepEqual(r.writes, ["POST", "discord 204"]);
  });
  it("does not tell of a pull request without review:ui-ux", async () => {
    const comments: Comment[] = [];
    const r = await upTold(comments, { pull: { labels: ["staging"] }, status: 204 });
    assert.deepEqual(r.writes, ["POST"]);
    assert.doesNotMatch(comments[0].body ?? "", /discord/);
  });
  it("mentions no one when no one is asked, and writes by name who is not in the mentions", async () => {
    const none = await upTold([], { status: 204, mentions: MENTIONS });
    assert.match(none.posts[0].content, /^レビューをお願いします\n/);
    assert.deepEqual(none.posts[0].allowed_mentions, { parse: [], users: [] });
    const named = await upTold([], { pull: pair, status: 204 });
    assert.match(named.posts[0].content, /^レビューをお願いします：totosuki yu1sh carol\n/);
    assert.deepEqual(named.posts[0].allowed_mentions.users, []);
  });
  it("notifies no one of @everyone in the title", async () => {
    const r = await upTold([], { pull: { ...pair, title: "@everyone @here <@333> <@&444>" }, status: 204, mentions: MENTIONS });
    assert.doesNotMatch(r.posts[0].content, /@everyone|@here|<@3|<@&/);
    assert.deepEqual(r.posts[0].allowed_mentions, { parse: [], users: ["111111111111111111", "222222222222222222"] });
  });
  it("only warns when Discord refuses, and tries again the next time up", async () => {
    for (const status of [429, 500]) {
      const comments: Comment[] = [];
      const r = await upTold(comments, { pull: pair, status, mentions: MENTIONS });
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(r.writes, ["POST", `discord ${status}`, "PATCH 9000"]);
      assert.match(r.stdout, new RegExp(`^::warning title=検証ステージ::#7 を Discord に知らせられなかった（HTTP ${status}）`, "m"));
      assert.doesNotMatch(comments[0].body ?? "", /discord/);
      assert.match(comments[0].body ?? "", /https:\/\/stage\.example\/7\//);
      assert.deepEqual((await upTold(comments, { pull: pair, status: 204, mentions: MENTIONS })).writes, ["PATCH 9000", "discord 204"]);
    }
  });
  it("tells no one when the comment cannot be written, so a new commit does not tell again and again", async () => {
    const r = await upTold([], { status: 204, fail: "POST" });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.writes, []);
    assert.match(r.stdout, /^::warning title=検証ステージ::#7 のコメントを書けなかった/m);
  });
  it("skips with a notice and writes no mark while there is no webhook", async () => {
    const comments: Comment[] = [];
    const r = await upTold(comments, { mentions: MENTIONS });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.writes, ["POST"]);
    assert.match(r.stdout, /^::notice title=検証ステージ::STAGING_DISCORD_WEBHOOK_URL がまだ無い/m);
    assert.doesNotMatch(comments[0].body ?? "", /discord/);
  });
  it("shows neither the webhook nor a Discord ID in the log, even from pairs written wrong", async () => {
    const wrong = "carol 333333333333333333, dave:444444444444444444\neve = 555555555555555555";
    for (const status of [204, 429]) {
      const r = await upTold([], { pull: { requested: ["totosuki", "yu1sh", "carol", "dave", "eve"] }, status, mentions: `${MENTIONS} ${wrong}` });
      const log = shownLog(r.stdout) + r.stderr;
      const ids = ["111111111111111111", "222222222222222222", "333333333333333333", "444444444444444444", "555555555555555555"];
      for (const secret of [HOOK_SECRET, "hook-token", "/discord/", "dave:", ...ids]) assert.ok(!log.includes(secret), `${secret} in the log:\n${log}`);
      for (const id of ids) assert.match(r.stdout, new RegExp(`^::add-mask::${id}$`, "m"));
      assert.match(log, /STAGING_DISCORD_MENTIONS の 6 つの組を読めなかった（3・4・5・6・7・8 番目。/);
      assert.deepEqual(r.posts[0].allowed_mentions.users, ["111111111111111111", "222222222222222222"]);
    }
  });
});

/** A sub PR as the Epic bot reads it (scripts/epic/content.ts). */
const subPull = (repo: string, number: number, key: string): DiffPull => ({ repo, number, sha: key.padEnd(40, "0"), open: true, key });
// #852: @yu1sh (a private member: NONE) requested changes of the commit C1; Gasho.Web#229 changed, its checks passed,
// and the Epic bot read the diffs for the head SHA.
const C1 = "c".repeat(40);
const THEN = [subPull("Gasho.Web", 229, "d1"), subPull("Gasho.Hub", 6, "h1")];
const NOW = [subPull("Gasho.Web", 229, "d2"), subPull("Gasho.Hub", 6, "h1")];
/** The body the Epic bot writes: the table of the heads' content, and the diffs it read for the head (only once ready). */
const epicBody = (o: { diffs?: DiffPull[]; head?: string; table?: [string, DiffPull[]][] } = {}) =>
  [
    contentComment((o.table ?? [[C1, THEN], [SHA, NOW]]).map(([commit, pulls]) => ({ commit, key: contentKeyOf(pulls) }))),
    o.diffs === undefined && o.head === undefined ? diffComment({ head: SHA, pulls: NOW }) : o.diffs ? diffComment({ head: o.head ?? SHA, pulls: o.diffs }) : "",
  ].join("\n");
const CHANGED = "Request changes のあとに変わった sub PR：Gasho.Web#229 <https://github.com/4rtofl/Gasho.Web/pull/229>";

describe("main.ts comment up: Discord asks again once fixed (#740, #1049)", () => {
  const MENTIONS = "Totosuki=111111111111111111, yu1sh=222222222222222222";
  const fixed: Partial<Pull> = {
    requested: ["totosuki"],
    reviews: [{ id: 3001, user: "yu1sh", state: "CHANGES_REQUESTED", commit: C1, association: "NONE" }],
    body: epicBody(),
  };
  const told = (id = 2): Comment => ({ id, body: commentBody({ state: "up", sha: SHA, url: URL, discord: true }), user: BOT });

  it("asks @yu1sh again once the content changed after the request, over a mark from before #1049, once", async () => {
    const comments = [told()];
    const r = await upTold(comments, { pull: fixed, status: 204, mentions: MENTIONS });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.writes, ["PATCH 2", "discord 204"], "reads nothing but the pull request, its reviews and comments");
    assert.equal(r.posts.length, 1);
    assert.equal(
      r.posts[0].content,
      `直しが入りました。もう一度レビューをお願いします：<@222222222222222222>\n#7 画面を直す\nRequest changes のあとに変わった sub PR：Gasho.Hub#6 <https://github.com/4rtofl/Gasho.Hub/pull/6> Gasho.Web#229 <https://github.com/4rtofl/Gasho.Web/pull/229>\nステージ：<https://stage.example/7/>\nPR：<https://github.com/4rtofl/Gasho.Epic/pull/7>`,
      "seen first after the fix: every sub PR, as the diffs then were not read",
    );
    assert.deepEqual(r.posts[0].allowed_mentions, { parse: [], users: ["222222222222222222"] });
    const mark = new RegExp(`\\n<!-- gasho-staging discord \\{"rereviewed":\\[3001\\],"told":\\{"yu1sh":${T}\\}\\} -->$`);
    assert.match(comments[0].body ?? "", mark);
    assert.match(shownLog(r.stdout), /^Discord: asked again of #7 \(changed: Gasho\.Hub#6, Gasho\.Web#229\): @yu1sh/m);
    const again = await upTold(comments, { pull: fixed, status: 204, mentions: MENTIONS, sha: NEXT });
    assert.deepEqual(again.posts, []);
    assert.match(comments[0].body ?? "", /b{7}/);
    assert.match(comments[0].body ?? "", mark);
  });
  it("keeps what the request stood against while it is not fixed, and names the sub PR that changed once it is", async () => {
    const comments = [told()];
    const before = { ...fixed, body: epicBody({ table: [[C1, THEN], [SHA, THEN]], diffs: THEN }) };
    const r = await upTold(comments, { pull: before, status: 204, mentions: MENTIONS });
    assert.deepEqual(r.posts, []);
    assert.match(comments[0].body ?? "", /"cr":\{"3001":\{"key":"[0-9a-f]{16}","pulls":\{"Gasho\.Hub#6":"h1","Gasho\.Web#229":"d1"\}\}\}/);
    const next = await upTold(comments, { pull: fixed, status: 204, mentions: MENTIONS });
    assert.equal(next.posts.length, 1);
    assert.match(next.posts[0].content, new RegExp(`\\n${CHANGED}\\n`));
    assert.doesNotMatch(comments[0].body ?? "", /"cr"/, "asked again: nothing more to keep");
  });
  it("is one message with the first one, and marks both", async () => {
    const comments: Comment[] = [];
    const r = await upTold(comments, { pull: fixed, status: 204, mentions: MENTIONS });
    assert.equal(r.posts.length, 1);
    assert.match(r.posts[0].content, /^直しが入りました。もう一度レビューをお願いします：<@222222222222222222>\nレビューをお願いします：<@111111111111111111>\n#7 /);
    assert.match(comments[0].body ?? "", new RegExp(`\\{"rereviewed":\\[3001\\],"told":\\{"totosuki":${T},"yu1sh":${T}\\},"since":${T}\\} -->$`));
    assert.deepEqual((await upTold(comments, { pull: fixed, status: 204, mentions: MENTIONS })).posts, []);
  });
  it("does not ask again while the content is the same, or the Epic bot has not read the sub PRs for the head (their checks)", async () => {
    const same = { ...fixed, body: epicBody({ table: [[C1, THEN], [SHA, THEN]], diffs: THEN }) };
    const notReady = { ...fixed, body: epicBody({ diffs: undefined, head: NEXT }) };
    const none = { ...fixed, body: contentComment([{ commit: C1, key: contentKeyOf(THEN) }]) };
    for (const pull of [same, notReady, none]) {
      const comments = [told()];
      const r = await upTold(comments, { pull, status: 204, mentions: MENTIONS });
      assert.deepEqual(r.posts, [], pull.body);
    }
  });
  it("counts no one outside the organization, and does not name them", async () => {
    const pull = { ...fixed, reviews: [{ id: 3002, user: "stranger", state: "CHANGES_REQUESTED", commit: C1, association: "NONE" }] };
    const r = await upTold([told()], { pull, status: 204, mentions: MENTIONS });
    assert.deepEqual(r.posts, []);
    assert.deepEqual(r.writes, []);
    assert.ok(!r.stdout.includes("stranger"));
  });
  it("puts the mark back as it was (keeping what the request stood against) when Discord refuses, and asks again the next time up", async () => {
    const comments = [told()];
    const r = await upTold(comments, { pull: fixed, status: 500, mentions: MENTIONS });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.writes.slice(-3), ["PATCH 2", "discord 500", "PATCH 2"]);
    assert.match(comments[0].body ?? "", /\n<!-- gasho-staging discord \{"cr":\{"3001":\{"key":"[0-9a-f]{16}"\}\}\} -->$/);
    const next = await upTold(comments, { pull: fixed, status: 204, mentions: MENTIONS });
    assert.equal(next.posts.length, 1);
    assert.match(comments[0].body ?? "", new RegExp(`\\{"rereviewed":\\[3001\\],"told":\\{"yu1sh":${T}\\}\\} -->$`));
  });
  it("asks no one again while the commit going up does not hold the fix: a build from before it", async () => {
    const OLD = "d".repeat(40);
    const pull = { ...fixed, body: epicBody({ table: [[C1, THEN], [OLD, THEN], [SHA, NOW]], diffs: NOW }) };
    const comments = [told()];
    assert.deepEqual((await upTold(comments, { pull, status: 204, mentions: MENTIONS, sha: OLD })).posts, []);
    assert.equal((await upTold(comments, { pull, status: 204, mentions: MENTIONS })).posts.length, 1, "the head, with the fix, goes up next");
  });
  it("does not ask again once review:ui-ux is gone, though Discord was told", async () => {
    const comments = [told()];
    const r = await upTold(comments, { pull: { ...fixed, labels: ["staging"] }, status: 204, mentions: MENTIONS });
    assert.deepEqual(r.posts, []);
    assert.deepEqual(r.writes, []);
    assert.match(comments[0].body ?? "", /\n<!-- gasho-staging discord -->$/);
  });
});

describe("main.ts remind (#875)", () => {
  const MENTIONS = "Totosuki=111111111111111111, yu1sh=222222222222222222";
  const OLD = "2026-12-01T00:00:00Z";
  const recent = () => new Date(Date.now() - 60 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const told = (toldAt: Record<string, string> = { yu1sh: OLD, totosuki: OLD }, rereviewed: number[] = []): Comment => ({
    id: 2,
    body: commentBody({ state: "up", sha: SHA, url: URL, discord: true, rereviewed, toldAt }),
    user: BOT,
  });
  const asked: Partial<Pull> = { requested: ["yu1sh", "totosuki"] };
  const remind = (comments: Comment[], o: { pull?: Partial<Pull>; status?: number; mentions?: string; fail?: string } = {}) => {
    const discord: Discord | undefined = o.status === undefined ? undefined : { status: o.status, posts: [] };
    const mentions: Record<string, string> = o.mentions === undefined ? {} : { DISCORD_MENTIONS: o.mentions };
    return withGitHub(comments, o.fail, process.execPath, [join(import.meta.dirname, "main.ts"), "remind"], mentions, { ...PULL, labels: ["staging", "review:ui-ux"], ...asked, ...o.pull }, discord).then((r) => ({
      ...r,
      posts: discord?.posts ?? [],
    }));
  };

  it("reminds who has sent no review a day after Discord told them, once, and writes the time", async () => {
    const comments = [told({ yu1sh: OLD, totosuki: recent() }, [3001])];
    const r = await remind(comments, { status: 204, mentions: MENTIONS });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.writes, ["GET 2", "PATCH 2", "discord 204"]);
    assert.equal(r.posts.length, 1);
    assert.equal(r.posts[0].content, "まだレビューされていません。レビューをお願いします：<@222222222222222222>\n#7 画面を直す\nステージ：<https://stage.example/7/>\nPR：<https://github.com/4rtofl/Gasho.Epic/pull/7>");
    assert.deepEqual(r.posts[0].allowed_mentions, { parse: [], users: ["222222222222222222"] });
    const mark = discordMarkOf(comments[0]);
    assert.deepEqual(mark.rereviewed, [3001], "keeps what #740 wrote");
    assert.ok(Date.now() - Date.parse(mark.toldAt.yu1sh) < 60_000, mark.toldAt.yu1sh);
    assert.match(comments[0].body ?? "", /^<!-- gasho-staging up -->\n検証ステージに上げました。\n\n- URL: https:\/\/stage\.example\/7\/\n/);
    assert.match(shownLog(r.stdout), /^Discord: reminded of #7: @yu1sh \(@ is a mention\)$/m);
    const again = await remind(comments, { status: 204, mentions: MENTIONS });
    assert.deepEqual(again.writes, [], "the clock started again");
  });
  it("leaves out who sent a review since, who approved the head commit, and who is no longer asked", async () => {
    const pull: Partial<Pull> = {
      requested: ["yu1sh", "totosuki", "carol"],
      reviews: [
        { user: "totosuki", state: "COMMENTED", commit: "c".repeat(40), at: "2026-12-02T00:00:00Z" },
        { user: "carol", state: "APPROVED", commit: SHA, at: "2026-11-30T00:00:00Z" },
        { user: "yu1sh", state: "COMMENTED", commit: SHA, at: "2026-11-30T00:00:00Z" },
      ],
    };
    const r = await remind([told({ yu1sh: OLD, totosuki: OLD, carol: OLD, dave: OLD })], { pull, status: 204, mentions: MENTIONS });
    assert.equal(r.posts.length, 1);
    assert.match(r.posts[0].content, /^まだレビューされていません。レビューをお願いします：<@222222222222222222>\n/);
  });
  it("starts the clocks over a mark from before #875 and tells no one", async () => {
    const comments: Comment[] = [{ id: 2, body: commentBody({ state: "up", sha: SHA, url: URL, discord: true, rereviewed: [3001] }), user: BOT }];
    const r = await remind(comments, { status: 204, mentions: MENTIONS });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.writes, ["GET 2", "PATCH 2"]);
    assert.deepEqual(r.posts, []);
    assert.match(comments[0].body ?? "", new RegExp(`\\n<!-- gasho-staging discord \\{"rereviewed":\\[3001\\],"told":\\{"totosuki":${T},"yu1sh":${T}\\}\\} -->$`));
    assert.deepEqual((await remind(comments, { status: 204, mentions: MENTIONS })).writes, []);
  });
  it("tells at once one asked after the message, with the reminder of the others, and not again (#1049)", async () => {
    const comments = [told({ yu1sh: OLD })];
    const r = await remind(comments, { status: 204, mentions: MENTIONS });
    assert.equal(r.posts.length, 1);
    assert.match(r.posts[0].content, /^レビューをお願いします：<@111111111111111111>\nまだレビューされていません。レビューをお願いします：<@222222222222222222>\n#7 /);
    assert.deepEqual(r.posts[0].allowed_mentions.users, ["111111111111111111", "222222222222222222"]);
    assert.ok(discordMarkOf(comments[0]).toldAt.totosuki);
    assert.match(shownLog(r.stdout), /^Discord: told of #7 who was asked after the message: @totosuki/m);
    assert.deepEqual((await remind(comments, { status: 204, mentions: MENTIONS })).writes, []);
  });
  it("tells the one the bot asked after a first message that mentioned no one (#852)", async () => {
    const comments: Comment[] = [{ id: 2, body: commentBody({ state: "up", sha: SHA, url: URL, discord: true, since: OLD }), user: BOT }];
    const body = pairComment({ head: SHA, approved: false, by: [], reviewer: "totosuki" });
    const r = await remind(comments, { pull: { requested: [], body }, status: 204, mentions: MENTIONS });
    assert.equal(r.posts.length, 1);
    assert.match(r.posts[0].content, /^レビューをお願いします：<@111111111111111111>\n#7 /);
    assert.deepEqual((await remind(comments, { pull: { requested: ["totosuki"], body }, status: 204, mentions: MENTIONS })).writes, [], "asked by the bot now: told already");
  });
  it("asks again who requested changes once the content changed and the sub PRs' checks passed (#1049)", async () => {
    const reviews = [{ id: 3001, user: "yu1sh", state: "CHANGES_REQUESTED", commit: C1 }];
    const comments = [told({ yu1sh: recent(), totosuki: recent() })];
    const r = await remind(comments, { pull: { requested: ["totosuki"], reviews, body: epicBody() }, status: 204, mentions: MENTIONS });
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.posts.length, 1);
    assert.match(r.posts[0].content, /^直しが入りました。もう一度レビューをお願いします：<@222222222222222222>\n#7 画面を直す\nRequest changes のあとに変わった sub PR：/);
    assert.deepEqual(discordMarkOf(comments[0]).rereviewed, [3001]);
    assert.deepEqual((await remind(comments, { pull: { requested: ["totosuki"], reviews, body: epicBody() }, status: 204, mentions: MENTIONS })).writes, []);
  });
  it("only warns when Discord refuses, puts the time back, and reminds the next run", async () => {
    for (const status of [429, 500]) {
      const comments = [told()];
      const r = await remind(comments, { status, mentions: MENTIONS });
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(r.writes, ["GET 2", "PATCH 2", `discord ${status}`, "PATCH 2"]);
      assert.match(r.stdout, new RegExp(`^::warning title=検証ステージ::#7 のレビューを Discord で頼み直せなかった（HTTP ${status}）`, "m"));
      assert.deepEqual(discordMarkOf(comments[0]).toldAt, { yu1sh: OLD, totosuki: OLD });
      assert.equal((await remind(comments, { status: 204, mentions: MENTIONS })).posts.length, 1);
    }
  });
  it("tells no one when the comment cannot be written, or a run of the stage rewrote it meanwhile", async () => {
    const r = await remind([told()], { status: 204, fail: "PATCH" });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.posts, []);
    assert.match(r.stdout, /^::warning title=検証ステージ::#7 を Discord で知らせ直せなかった/m);
    const comments = [told()];
    const moved = await remind(comments, { pull: { fresh: commentBody({ state: "down", reason: "PR が閉じた" }) }, status: 204 });
    assert.deepEqual(moved.writes, ["GET 2"]);
    assert.deepEqual(moved.posts, []);
  });
  it("reminds of no pull request that is not review:ui-ux, not up, not told, or has its approvals", async () => {
    const down: Comment = { id: 2, body: commentBody({ state: "down", reason: "PR が閉じた" }), user: BOT };
    const untold: Comment = { id: 2, body: commentBody({ state: "up", sha: SHA, url: URL }), user: BOT };
    const approved = `<!-- gasho-epic-two-approvals ${JSON.stringify({ head: SHA, approved: true, by: ["carol"] })} -->`;
    const cases: [Comment[], Partial<Pull>][] = [
      [[told()], { labels: ["staging"] }],
      [[told()], { labels: ["review:ui-ux"] }],
      [[told()], { labels: ["staging", "staging:skip", "review:ui-ux"] }],
      [[told()], { body: approved }],
      [[down], {}],
      [[untold], {}],
      [[{ ...told(), user: { login: "4rna-y", type: "User" } }], {}],
    ];
    for (const [comments, pull] of cases) {
      const r = await remind(comments, { pull, status: 204, mentions: MENTIONS });
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(r.writes, [], JSON.stringify(pull));
    }
  });
  it("does nothing while there is no webhook", async () => {
    const r = await remind([told()], { mentions: MENTIONS });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.writes, []);
    assert.doesNotMatch(r.stdout, /::(warning|notice)/);
  });
  it("shows neither the webhook nor a Discord ID in the log", async () => {
    for (const status of [204, 500]) {
      const r = await remind([told()], { status, mentions: `${MENTIONS} dave:444444444444444444` });
      const log = shownLog(r.stdout) + r.stderr;
      for (const secret of [HOOK_SECRET, "hook-token", "/discord/", "dave:", "111111111111111111", "222222222222222222", "444444444444444444"]) assert.ok(!log.includes(secret), `${secret} in the log:\n${log}`);
      assert.match(log, /STAGING_DISCORD_MENTIONS の 1 つの組を読めなかった（3 番目。/);
    }
  });
});

describe("main.ts approved (#966)", () => {
  const approve = (pull: Partial<Pull>, extra: Record<string, string> = {}) =>
    withGitHub([], undefined, process.execPath, [join(import.meta.dirname, "main.ts"), "approved"], extra, { ...PULL, ...pull });
  it("gives the head with each pull request, so that the workflow need not read it", async () => {
    const r = await approve({ body: `<!-- gasho-epic-two-approvals ${JSON.stringify({ head: SHA, approved: true, by: ["carol"] })} -->` });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`^prs=\\[\\{"pr":7,"sha":"${SHA}"\\}\\]$`, "m"));
    assert.match((await approve({})).stdout, /^prs=\[\]$/m);
  });
  it("ends with the requests it made, by the name of the token, failing or not", async () => {
    assert.match((await approve({})).stdout, /^GitHub API: staging approved: GH_TOKEN: 1 API request\(s\)$/m);
    const r = await approve({}, { GH_TOKEN_NAME: "GITHUB_TOKEN", GITHUB_API_URL: "http://127.0.0.1:9" });
    assert.notEqual(r.code, 0);
    assert.match(r.stdout, /^GitHub API: staging approved: GITHUB_TOKEN: 1 API request\(s\)$/m);
  });
});

describe("main.ts stalled (#1049)", () => {
  const MENTIONS = "4rna-y=999999999999999999, totosuki=111111111111111111";
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString().replace(/\.\d{3}Z$/, "Z");
  const WHY = "承認済み。sub PR を main に入れるのを待つ（残り：4rtofl/Gasho.Mobile#80）";
  const approved = (at: string) => approvedComment({ key: "k", at, why: WHY });
  const stalled = (comments: Comment[], o: { pull?: Partial<Pull>; status?: number; mentions?: string; fail?: string } = {}) => {
    const discord: Discord | undefined = o.status === undefined ? undefined : { status: o.status, posts: [] };
    const mentions: Record<string, string> = o.mentions === undefined ? {} : { DISCORD_MENTIONS: o.mentions };
    return withGitHub(comments, o.fail, process.execPath, [join(import.meta.dirname, "main.ts"), "stalled"], mentions, { ...PULL, labels: ["review:human"], body: approved(ago(61 * 60 * 1000)), ...o.pull }, discord).then((r) => ({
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
    for (const pull of [{ body: approved(ago(59 * 60 * 1000)) }, { body: "" }, { body: pairComment({ head: SHA, approved: true, by: ["totosuki"] }) }]) {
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
    assert.match(r.stdout, /^::warning title=検証ステージ::Approve のあと止まった #7 を Discord に知らせられなかった（HTTP 500）/m);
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
    assert.match(r.stdout, /^::warning title=検証ステージ::Approve のあと止まった #7 を Discord に知らせられなかった：/m);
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
