import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { digitRuns, DISCORD_LIMIT, discordMessage, discordPlan, parseMentions, reviewersToTell } from "./discord.ts";
import { commentBody, type Comment, type CommentState } from "./plan.ts";

const HEAD = "a".repeat(40);
const PAIR = "review:ui-ux";
const bot = { login: "github-actions[bot]", type: "Bot" };
const up: CommentState = { state: "up", sha: HEAD, url: "https://stage.example/7/" };
const by = (body: string, user: Comment["user"] = bot, id = 1): Comment => ({ id, body, user });

describe("discordPlan", () => {
  it("tells the first time up, and not again while the comment keeps the mark", () => {
    assert.deepEqual(discordPlan([], [PAIR]), { due: true, told: false });
    assert.deepEqual(discordPlan([by(commentBody({ ...up, discord: true }))], [PAIR]), { due: false, told: true });
  });
  it("tells again after the stage went down (the mark goes with it)", () => {
    assert.deepEqual(discordPlan([by(commentBody({ state: "down", reason: "PR が閉じた" }))], [PAIR]), { due: true, told: false });
  });
  it("tells once over a comment from before #706, with no mark", () => {
    assert.deepEqual(discordPlan([by(commentBody(up))], [PAIR]), { due: true, told: false });
  });
  it("reads review:ui-ux, and the old name review:two-approvals too (#711)", () => {
    assert.equal(discordPlan([], ["staging", "review:ui-ux"]).due, true);
    assert.equal(discordPlan([], ["staging", "review:two-approvals"]).due, true);
    assert.equal(discordPlan([], ["staging", "ui-ux", "review:human"]).due, false);
  });
  it("never tells of a pull request without review:ui-ux, but keeps a mark it has", () => {
    assert.deepEqual(discordPlan([], ["staging"]), { due: false, told: false });
    assert.deepEqual(discordPlan([by(commentBody({ ...up, discord: true }))], ["staging"]), { due: false, told: true });
  });
  it("counts only the bot's own comment", () => {
    const copy = by(commentBody({ ...up, discord: true }), { login: "4rna-y", type: "User" });
    assert.equal(discordPlan([copy], [PAIR]).due, true);
  });
});

describe("the mark in the comment", () => {
  it("is a hidden last line that a rewrite keeps when asked, and going down drops", () => {
    assert.match(commentBody({ ...up, discord: true }), /\n<!-- gasho-staging discord -->$/);
    assert.doesNotMatch(commentBody(up), /discord -->/);
    assert.match(commentBody({ ...up, discord: true }), /^<!-- gasho-staging up -->\n/);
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
  const base = { number: 630, title: "画面を直す", prUrl: "https://github.com/4rtofl/Gasho.Epic/pull/630", stageUrl: "https://stage.example/630/", reviewers: [] as string[], ids: new Map<string, string>() };
  it("asks for a review with the number, title, stage and pull request", () => {
    const m = discordMessage({ ...base, reviewers: ["totosuki", "carol"], ids: new Map([["totosuki", "123"]]) });
    assert.equal(m.content, "レビューをお願いします：<@123> carol\n#630 画面を直す\nステージ：<https://stage.example/630/>\nPR：<https://github.com/4rtofl/Gasho.Epic/pull/630>");
    assert.deepEqual(m.allowed_mentions, { parse: [], users: ["123"] });
  });
  it("mentions no one when no one is asked", () => {
    const m = discordMessage(base);
    assert.match(m.content, /^レビューをお願いします\n#630 /);
    assert.deepEqual(m.allowed_mentions, { parse: [], users: [] });
  });
  it("defuses mentions in the title", () => {
    const m = discordMessage({ ...base, title: "@everyone @here <@1> <@&2>\n次の行" });
    assert.doesNotMatch(m.content, /@everyone|@here|<@\d|<@&/);
    assert.match(m.content, /#630 @​everyone @​here <@​1> <@​&2> 次の行\n/);
    assert.deepEqual(m.allowed_mentions.users, []);
  });
  it("cuts a long title to fit Discord", () => {
    const m = discordMessage({ ...base, title: "長".repeat(3000), reviewers: ["a"], ids: new Map([["a", "1"]]) });
    assert.equal(m.content.length, DISCORD_LIMIT);
    assert.match(m.content, /…\nステージ：<https:\/\/stage\.example\/630\/>\nPR：<.+>$/);
  });
});
