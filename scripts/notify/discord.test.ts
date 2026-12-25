// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { contentKeyOf, type DiffPull } from "../epic/content.ts";
import {
  digitRuns,
  DISCORD_LIMIT,
  discordMessage,
  markTime,
  parseMentions,
  REMIND_AFTER,
  remindPlan,
  rereviewPlan,
  reviewersToTell,
  STALL_AFTER,
  STALL_AGAIN,
  stalledBody,
  stalledComment,
  stalledMessage,
  stalledPlan,
  stamp,
  trustedReviewer,
  type FullReview,
  type TimedReview,
} from "./discord.ts";
import type { Comment } from "./mark.ts";

const HEAD = "a".repeat(40);
const bot = { login: "github-actions[bot]", type: "Bot" };
const by = (body: string, user: Comment["user"] = bot, id = 1): Comment => ({ id, body, user });

describe("trustedReviewer", () => {
  const r = (user: string, association: string, userType = "User") => ({ user, userType, association });
  const ids = new Map([["yu1sh", "1"]]);
  it("counts the members and collaborators, who is asked now, and who is in the mentions", () => {
    for (const a of ["OWNER", "MEMBER", "COLLABORATOR"]) assert.equal(trustedReviewer(r("a", a), [], new Map()), true);
    assert.equal(trustedReviewer(r("Carol", "NONE"), ["carol"], new Map()), true);
    assert.equal(trustedReviewer(r("YU1SH", "NONE"), [], ids), true);
  });
  it("leaves out bots and anyone else (anyone may request changes on a public repository)", () => {
    assert.equal(trustedReviewer(r("stranger", "NONE"), ["carol"], ids), false);
    assert.equal(trustedReviewer(r("stranger", "CONTRIBUTOR"), [], ids), false);
    assert.equal(trustedReviewer(r("gasho-epic[bot]", "NONE"), ["gasho-epic[bot]"], ids), false);
    assert.equal(trustedReviewer(r("someone", "MEMBER", "Bot"), [], ids), false);
    assert.equal(trustedReviewer(r("", "MEMBER"), [], ids), false);
  });
});

describe("rereviewPlan", () => {
  // #852: @totosuki requested changes of the commit C1 (content K1: Gasho.Web#229 at d1, Gasho.Hub#6 at h1); the sub PR
  // Gasho.Web#229 changed (d2), and its checks passed: the Epic bot read the diffs for the head H2 (content K2).
  const C1 = "c".repeat(40);
  const H2 = "e".repeat(40);
  const pull = (repo: string, number: number, key: string): DiffPull => ({ repo, number, sha: key.repeat(40).slice(0, 40), open: true, key });
  const then = [pull("Gasho.Web", 229, "d1"), pull("Gasho.Hub", 6, "h1")];
  const now = [pull("Gasho.Web", 229, "d2"), pull("Gasho.Hub", 6, "h1")];
  const K1 = contentKeyOf(then);
  const K2 = contentKeyOf(now);
  const cr = (id: number, user: string, commit = C1, state = "CHANGES_REQUESTED"): FullReview => ({ id, user, userType: "User", association: "MEMBER", state, submittedAt: "2026-12-16T07:45:00Z", commit });
  const REQ = cr(11, "totosuki");
  const snap = { key: K1, pulls: { "Gasho.Hub#6": "h1", "Gasho.Web#229": "d1" } };
  const base = {
    reviews: [REQ],
    trusted: (r: FullReview) => r.association === "MEMBER",
    content: [
      { commit: C1, key: K1 },
      { commit: H2, key: K2 },
    ],
    diffs: { head: H2, pulls: now },
    head: H2,
    rereviewed: [] as number[],
    cr: { "11": snap },
  };

  it("asks again once the content changed after the request and the bot read the sub PRs for the head, with the sub PRs that changed", () => {
    assert.deepEqual(rereviewPlan(base), { due: [REQ], fixes: ["Gasho.Web#229"], rereviewed: [11], cr: {}, seen: { "11": snap } });
  });
  it("names the sub PRs that came and went too", () => {
    const more = [...now, pull("Gasho.Mobile", 80, "m1")].filter((p) => p.repo !== "Gasho.Hub");
    const o = { ...base, diffs: { head: H2, pulls: more }, content: [{ commit: C1, key: K1 }, { commit: H2, key: contentKeyOf(more) }] };
    assert.deepEqual(rereviewPlan(o).fixes, ["Gasho.Hub#6", "Gasho.Mobile#80", "Gasho.Web#229"]);
  });
  it("keeps what it stood against the first time it sees the request, from its commit's content", () => {
    const same = { ...base, diffs: { head: C1, pulls: then }, head: C1, content: [{ commit: C1, key: K1 }], cr: {} };
    assert.deepEqual(rereviewPlan(same), { due: [], fixes: [], rereviewed: [], cr: { "11": snap }, seen: { "11": snap } });
    // Seen first after the fix: the key of its commit's content, the diffs then not known
    const p = rereviewPlan({ ...base, cr: {} });
    assert.deepEqual(p.due, [REQ]);
    assert.deepEqual(p.fixes, ["Gasho.Hub#6", "Gasho.Web#229"], "every sub PR now, as the diffs then were not read");
    // Its commit no longer in the table: the content now, so nothing is asked yet
    assert.deepEqual(rereviewPlan({ ...base, content: [{ commit: H2, key: K2 }], cr: {} }), { due: [], fixes: [], rereviewed: [], cr: { "11": { key: K2, pulls: { "Gasho.Hub#6": "h1", "Gasho.Web#229": "d2" } } }, seen: { "11": { key: K2, pulls: { "Gasho.Hub#6": "h1", "Gasho.Web#229": "d2" } } } });
    // Neither: nothing to keep yet
    assert.deepEqual(rereviewPlan({ ...base, content: [], diffs: undefined, cr: {} }).cr, {});
  });
  it("does not while the content is the same, or the bot has not read the sub PRs for the head (their checks, allReady)", () => {
    assert.deepEqual(rereviewPlan({ ...base, diffs: { head: H2, pulls: then } }).due, []);
    assert.deepEqual(rereviewPlan({ ...base, diffs: undefined }), { due: [], fixes: [], rereviewed: [], cr: { "11": snap }, seen: { "11": snap } });
    assert.deepEqual(rereviewPlan({ ...base, diffs: { head: C1, pulls: now } }).due, [], "diffs of another head");
  });
  it("does not ask twice for the same request, and keeps its id while it stands", () => {
    assert.deepEqual(rereviewPlan({ ...base, rereviewed: [11] }), { due: [], fixes: [], rereviewed: [11], cr: {}, seen: {} });
  });
  it("asks again for a new request for changes once the content changes again", () => {
    const again = cr(12, "totosuki", H2);
    const o = { ...base, reviews: [REQ, again], rereviewed: [11], cr: {} };
    const first = rereviewPlan(o);
    assert.deepEqual(first, { due: [], fixes: [], rereviewed: [], cr: { "12": { key: K2, pulls: { "Gasho.Hub#6": "h1", "Gasho.Web#229": "d2" } } }, seen: first.cr });
    const H4 = "4".repeat(40);
    const fixed = [now[0], pull("Gasho.Hub", 6, "h2")];
    const p = rereviewPlan({ ...o, cr: first.cr, head: H4, diffs: { head: H4, pulls: fixed }, content: [...base.content, { commit: H4, key: contentKeyOf(fixed) }] });
    assert.deepEqual(p.due, [again]);
    assert.deepEqual(p.fixes, ["Gasho.Hub#6"]);
    assert.deepEqual(p.rereviewed, [12]);
  });
  it("does not when the person approved since, and drops the id and what it stood against", () => {
    const ok = cr(13, "totosuki", H2, "APPROVED");
    assert.deepEqual(rereviewPlan({ ...base, reviews: [REQ, ok], rereviewed: [11] }), { due: [], fixes: [], rereviewed: [], cr: {}, seen: {} });
  });
  it("counts a request for changes followed by comments as standing", () => {
    const note = cr(14, "totosuki", H2, "COMMENTED");
    const pending = cr(15, "totosuki", H2, "PENDING");
    assert.deepEqual(rereviewPlan({ ...base, reviews: [REQ, note, pending] }).due, [REQ]);
  });
  it("leaves out a request for changes by a bot or anyone outside the organization", () => {
    const stranger: FullReview = { ...REQ, id: 16, user: "stranger", association: "NONE" };
    assert.deepEqual(rereviewPlan({ ...base, reviews: [stranger], cr: {} }), { due: [], fixes: [], rereviewed: [], cr: {}, seen: {} });
  });
  it("asks each person whose request stands and is fixed", () => {
    const later = cr(17, "yu1sh");
    const p = rereviewPlan({ ...base, reviews: [REQ, later], cr: { "11": snap, "17": snap } });
    assert.deepEqual(p.due, [REQ, later]);
    assert.deepEqual(p.fixes, ["Gasho.Web#229"]);
    assert.deepEqual(p.rereviewed, [11, 17]);
  });
});

describe("remindPlan", () => {
  const T0 = Date.parse("2026-12-15T03:00:00Z");
  const told = (ms: number) => markTime(ms);
  const rv = (user: string, state: string, at: number, commit = HEAD): TimedReview => ({ user, state, commit, submittedAt: told(at) });
  const base = { requested: ["yu1sh", "totosuki"], reviews: [] as TimedReview[], head: HEAD, toldAt: { yu1sh: told(T0), totosuki: told(T0) }, now: T0 + REMIND_AFTER };

  it("reminds who has sent no review a day after Discord told them, and not before", () => {
    assert.deepEqual(remindPlan(base), { due: ["yu1sh", "totosuki"], fresh: [] });
    assert.deepEqual(remindPlan({ ...base, now: T0 + REMIND_AFTER - 1000 }), { due: [], fresh: [] });
  });
  it("leaves out who sent a review since: an approval of an older commit, a request for changes, a comment", () => {
    for (const state of ["APPROVED", "CHANGES_REQUESTED", "COMMENTED", "DISMISSED"]) {
      assert.deepEqual(remindPlan({ ...base, reviews: [rv("YU1SH", state, T0 + 1000, "c".repeat(40))] }).due, ["totosuki"], state);
    }
  });
  it("counts no review from before Discord told them, nor one still pending", () => {
    assert.deepEqual(remindPlan({ ...base, reviews: [rv("yu1sh", "COMMENTED", T0 - 1000)] }).due, ["yu1sh", "totosuki"]);
    assert.deepEqual(remindPlan({ ...base, reviews: [{ user: "yu1sh", state: "PENDING", commit: HEAD, submittedAt: null }] }).due, ["yu1sh", "totosuki"]);
  });
  it("leaves out who approved the head commit, and who is no longer asked", () => {
    assert.deepEqual(remindPlan({ ...base, reviews: [rv("yu1sh", "APPROVED", T0 - 1000)] }).due, ["totosuki"]);
    assert.deepEqual(remindPlan({ ...base, requested: ["totosuki"] }).due, ["totosuki"]);
    assert.deepEqual(remindPlan({ ...base, requested: [] }), { due: [], fresh: [] });
  });
  it("tells at once who has no time in the mark, asked after the message (#1049)", () => {
    assert.deepEqual(remindPlan({ ...base, toldAt: { yu1sh: told(T0) } }), { due: ["yu1sh"], fresh: ["totosuki"] });
    assert.deepEqual(remindPlan({ ...base, toldAt: {}, now: T0 }), { due: [], fresh: ["yu1sh", "totosuki"] }, "asked for the first time");
  });
  it("tells again who approved after they were told and is asked once more, as the content changed (#1742), once", () => {
    const reviews = [rv("yu1sh", "APPROVED", T0 + 1000, "c".repeat(40))];
    assert.deepEqual(remindPlan({ ...base, reviews, now: T0 + 2000 }), { due: [], fresh: ["yu1sh"] });
    const toldAt = stamp(base.toldAt, ["yu1sh"], T0 + 2000);
    assert.deepEqual(remindPlan({ ...base, reviews, toldAt, now: T0 + 3000 }), { due: [], fresh: [] });
    assert.deepEqual(remindPlan({ ...base, reviews, requested: ["totosuki"], now: T0 + 2000 }), { due: [], fresh: [] }, "not asked again: nothing");
  });
  it("reminds again a day after the reminder, while there is still no review", () => {
    const toldAt = stamp(base.toldAt, ["YU1SH"], base.now);
    assert.deepEqual(toldAt, { yu1sh: "2026-12-16T03:00:00Z", totosuki: "2026-12-15T03:00:00Z" });
    assert.deepEqual(remindPlan({ ...base, toldAt, now: base.now + 1000 }).due, ["totosuki"]);
    assert.deepEqual(remindPlan({ ...base, toldAt, now: base.now + REMIND_AFTER }).due, ["yu1sh", "totosuki"]);
  });
});

describe("parseMentions", () => {
  it("reads name=id split by commas, spaces and new lines, names in any case", () => {
    const { ids, invalid } = parseMentions("Totosuki=123, yu1sh=456\n@4RNA-y=789\r\n");
    assert.deepEqual([...ids], [["totosuki", "123"], ["yu1sh", "456"], ["4rna-y", "789"]]);
    assert.deepEqual(invalid, []);
  });
  it("leaves out a pair written wrong, and tells only its place", () => {
    const { ids, invalid } = parseMentions("a=12x b= c =9 d=<@1> totosuki:111111111111111111 yu1sh=2");
    assert.deepEqual([...ids], [["yu1sh", "2"]]);
    assert.deepEqual(invalid, [1, 2, 3, 4, 5, 6]);
    assert.deepEqual([...parseMentions(undefined).ids], []);
    assert.deepEqual([...parseMentions("").ids], []);
  });
});

describe("digitRuns", () => {
  it("finds every run of 5 digits or more, written wrong or not", () => {
    assert.deepEqual(digitRuns("a=111111 totosuki 222222222222222222\nyu1sh = 333333 b=1234 c:44444"), ["111111", "222222222222222222", "333333", "44444"]);
    assert.deepEqual(digitRuns(undefined), []);
  });
});

describe("reviewersToTell", () => {
  const r = (user: string, state: string, commit = HEAD) => ({ user, state, commit });
  it("leaves out who approved the head commit", () => {
    assert.deepEqual(reviewersToTell(["a", "b", "c"], [r("A", "APPROVED"), r("b", "APPROVED", "old")], HEAD), ["b", "c"]);
  });
  it("reads the latest review that is not a comment", () => {
    assert.deepEqual(reviewersToTell(["a", "b"], [r("a", "APPROVED"), r("a", "COMMENTED"), r("b", "APPROVED"), r("b", "DISMISSED")], HEAD), ["b"]);
    assert.deepEqual(reviewersToTell(["a"], [r("a", "APPROVED"), r("a", "CHANGES_REQUESTED")], HEAD), ["a"]);
  });
  it("is empty when no one is asked, and asks each once", () => {
    assert.deepEqual(reviewersToTell([], [], HEAD), []);
    assert.deepEqual(reviewersToTell(["a", "A"], [], HEAD), ["a"]);
  });
});

describe("discordMessage", () => {
  const base = { number: 630, title: "画面を直す", prUrl: "https://github.com/4rtofl/Gasho.Epic/pull/630", reviewers: [] as string[], ids: new Map<string, string>() };
  it("asks for a review with the number, title and pull request", () => {
    const m = discordMessage({ ...base, reviewers: ["totosuki", "carol"], ids: new Map([["totosuki", "123"]]) });
    assert.equal(m.content, "レビューをお願いします：<@123> carol\n#630 画面を直す\nPR：<https://github.com/4rtofl/Gasho.Epic/pull/630>");
    assert.deepEqual(m.allowed_mentions, { parse: [], users: ["123"] });
  });
  it("defuses mentions in the title", () => {
    const m = discordMessage({ ...base, reviewers: ["a"], title: "@everyone @here <@1> <@&2>\n次の行" });
    assert.doesNotMatch(m.content, /@everyone|@here|<@\d|<@&/);
    assert.match(m.content, /#630 @​everyone @​here <@​1> <@​&2> 次の行\n/);
    assert.deepEqual(m.allowed_mentions.users, []);
  });
  it("asks again who requested changes, with the fix (#740)", () => {
    const fixes = [{ name: "Gasho.Web#229", url: "https://github.com/4rtofl/Gasho.Web/pull/229" }];
    const m = discordMessage({ ...base, ids: new Map([["yu1sh", "222"]]), again: { reviewers: ["yu1sh"], fixes } });
    assert.equal(
      m.content,
      "直しが入りました。もう一度レビューをお願いします：<@222>\n#630 画面を直す\nRequest changes のあとに変わった sub PR：Gasho.Web#229 <https://github.com/4rtofl/Gasho.Web/pull/229>\nPR：<https://github.com/4rtofl/Gasho.Epic/pull/630>",
    );
    assert.deepEqual(m.allowed_mentions, { parse: [], users: ["222"] });
  });
  it("is one message when the first one is due too, asking the others on a line of their own", () => {
    const fixes = [{ name: "Gasho.Web#229", url: "https://github.com/4rtofl/Gasho.Web/pull/229" }];
    const m = discordMessage({ ...base, reviewers: ["YU1SH", "carol"], ids: new Map([["yu1sh", "222"]]), again: { reviewers: ["yu1sh"], fixes } });
    assert.match(m.content, /^直しが入りました。もう一度レビューをお願いします：<@222>\nレビューをお願いします：carol\n#630 画面を直す\nRequest changes のあとに変わった sub PR：/);
    assert.deepEqual(m.allowed_mentions.users, ["222"]);
  });
  it("cuts a long title to fit Discord when asking again too", () => {
    const m = discordMessage({ ...base, title: "@長".repeat(2000), again: { reviewers: ["a"], fixes: [{ name: "Gasho.Web#1", url: "https://x/1" }] } });
    assert.equal(m.content.length, DISCORD_LIMIT);
    assert.match(m.content, /…\nRequest changes のあとに変わった sub PR：Gasho\.Web#1 <https:\/\/x\/1>\nPR：<.+>$/);
    assert.doesNotMatch(m.content, /@長/);
  });
  it("reminds a day later with the number, title and pull request (#875)", () => {
    const m = discordMessage({ ...base, remind: ["YU1SH", "carol"], ids: new Map([["yu1sh", "222"]]) });
    assert.equal(m.content, "まだレビューされていません。レビューをお願いします：<@222> carol\n#630 画面を直す\nPR：<https://github.com/4rtofl/Gasho.Epic/pull/630>");
    assert.deepEqual(m.allowed_mentions, { parse: [], users: ["222"] });
    const long = discordMessage({ ...base, title: "@長".repeat(2000), remind: ["a"] });
    assert.equal(long.content.length, DISCORD_LIMIT);
    assert.doesNotMatch(long.content, /@長/);
  });
  it("puts those asked after the message, asked again and reminded in one message, each once (#1049)", () => {
    const fixes = [{ name: "Gasho.Web#229", url: "https://github.com/4rtofl/Gasho.Web/pull/229" }];
    const m = discordMessage({ ...base, reviewers: ["carol", "yu1sh"], remind: ["dave", "CAROL"], ids: new Map([["yu1sh", "222"]]), again: { reviewers: ["yu1sh"], fixes } });
    assert.match(m.content, /^直しが入りました。もう一度レビューをお願いします：<@222>\nレビューをお願いします：carol\nまだレビューされていません。レビューをお願いします：dave\n#630 /);
    assert.deepEqual(m.allowed_mentions.users, ["222"]);
  });
  it("cuts a long title to fit Discord", () => {
    const m = discordMessage({ ...base, title: "長".repeat(3000), reviewers: ["a"], ids: new Map([["a", "1"]]) });
    assert.equal(m.content.length, DISCORD_LIMIT);
    assert.match(m.content, /…\nPR：<.+>$/);
  });
});

describe("stalled after the approval (#1049)", () => {
  const AT = Date.parse("2026-12-18T03:49:00Z");
  const approved = { key: "k", at: markTime(AT), why: "承認済み。sub PR を main に入れるのを待つ（残り：4rtofl/Gasho.Mobile#80）" };

  it("tells an hour after the approval, and not before", () => {
    assert.equal(stalledPlan({ approved, told: undefined, now: AT + STALL_AFTER - 1000 }), false);
    assert.equal(stalledPlan({ approved, told: undefined, now: AT + STALL_AFTER }), true);
  });
  it("tells again a day after it told, while it stays so", () => {
    const told = markTime(AT + STALL_AFTER);
    assert.equal(stalledPlan({ approved, told, now: AT + STALL_AFTER + STALL_AGAIN - 1000 }), false);
    assert.equal(stalledPlan({ approved, told, now: AT + STALL_AFTER + STALL_AGAIN }), true);
  });
  it("tells of a new approval though it told of an earlier one, and never with no approval (taken off, merged, or none needed)", () => {
    assert.equal(stalledPlan({ approved, told: markTime(AT - 1000), now: AT + STALL_AFTER }), true);
    assert.equal(stalledPlan({ approved: undefined, told: undefined, now: AT + STALL_AGAIN * 9 }), false);
    assert.equal(stalledPlan({ approved: { ...approved, at: "x" }, told: undefined, now: AT + STALL_AGAIN }), false);
  });
  it("keeps the time in a comment of the bot's, which it finds again", () => {
    const body = stalledBody("2026-12-18T04:49:00Z");
    assert.match(body, /^<!-- gasho-epic-stalled \{"told":"2026-12-18T04:49:00Z"\} -->\nApprove のあと 1 時間たってもマージされていないので、Discord で知らせました（2026-12-18 04:49:00 UTC）。/);
    const c = by(body, bot, 5);
    assert.deepEqual(stalledComment([by("見ました", { login: "4rna-y", type: "User" }, 4), c]), { comment: c, told: "2026-12-18T04:49:00Z" });
    assert.equal(stalledComment([by(body, { login: "4rna-y", type: "User" })]), undefined, "a person's copy");
    assert.deepEqual(stalledComment([by("<!-- gasho-epic-stalled {oops} -->", bot, 6)]), { comment: by("<!-- gasho-epic-stalled {oops} -->", bot, 6) });
  });
  it("mentions @4rna-y only, with why it has not merged", () => {
    const m = stalledMessage({ number: 852, title: "表を直す", prUrl: "https://github.com/4rtofl/Gasho.Epic/pull/852", why: `${approved.why} @everyone`, ids: new Map([["4rna-y", "999"], ["totosuki", "111"]]) });
    assert.equal(
      m.content,
      "Approve のあと止まっています：<@999>\n#852 表を直す\n止まっている訳（epic-acceptance）：承認済み。sub PR を main に入れるのを待つ（残り：4rtofl/Gasho.Mobile#80） @​everyone\nPR：<https://github.com/4rtofl/Gasho.Epic/pull/852>",
    );
    assert.deepEqual(m.allowed_mentions, { parse: [], users: ["999"] });
    assert.match(stalledMessage({ number: 1, title: "t", prUrl: "u", why: "", ids: new Map() }).content, /^Approve のあと止まっています：4rna-y\n#1 t\n止まっている訳（epic-acceptance）：（説明なし）\n/);
  });
});
