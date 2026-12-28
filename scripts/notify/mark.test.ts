// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { noticeBody, noticeOf, type Comment } from "./mark.ts";

const app = { login: "gasho-triage[bot]", type: "Bot" };
const actions = { login: "github-actions[bot]", type: "Bot" };
const by = (body: string, user: Comment["user"] = app, id = 1): Comment => ({ id, body, user });
const T = "2026-12-16T03:00:00Z";
const none = { rereviewed: [], toldAt: {}, cr: {} };
const markOf = (body: string) => noticeOf([by(body)])?.mark;
const line = (json: string) => `<!-- gasho-epic-notify ${json} -->\n本文`;

describe("the bot's comment that keeps what Discord was told", () => {
  it("starts with the mark, and says in words what it is", () => {
    const body = noticeBody({ rereviewed: [30, 10, 30], toldAt: { yu1sh: T, "4rna-y": T }, cr: { "20": { key: "k1", pulls: { "Gasho.Web#229": "d1" } }, "5": { key: "k0" } } });
    assert.match(body, /^<!-- gasho-epic-notify \{"rereviewed":\[10,30\],"told":\{"4rna-y":"2026-12-16T03:00:00Z","yu1sh":"2026-12-16T03:00:00Z"\},"cr":\{"5":\{"key":"k0"\},"20":\{"key":"k1","pulls":\{"Gasho\.Web#229":"d1"\}\}\}\} -->\nDiscord でレビューをお願いしました。/);
    assert.doesNotMatch(body, /ステージ|https?:/);
  });
  it("reads what it wrote", () => {
    const mark = { rereviewed: [10], toldAt: { yu1sh: T }, cr: { "20": { key: "k1", pulls: { "Gasho.Web#229": "d1" } } } };
    assert.deepEqual(noticeOf([by("見ました", { login: "4rna-y", type: "User" }, 1), by(noticeBody(mark), app, 2)]), { comment: by(noticeBody(mark), app, 2), mark });
    assert.deepEqual(markOf(noticeBody(none)), none);
  });
  it("leaves out what does not read, or could close the comment", () => {
    assert.deepEqual(markOf(line('{"told":{"yu1sh":"x","a":1,"Carol":"2026-12-16T03:00:00Z","b --":"2026-12-16T03:00:00Z","ok":"2026-12-16T03:00:00Z"},"rereviewed":[1,"x",2.5]}')), { ...none, rereviewed: [1], toldAt: { ok: T } });
    assert.deepEqual(markOf(line('{"cr":{"x":{"key":"k"},"1":{"key":"a b"},"2":{"key":"k","pulls":{"Gasho.Web#1":"--"}},"3":{"key":"k","pulls":[1]},"4":{"key":"ok"}}}'))?.cr, { "2": { key: "k", pulls: { "Gasho.Web#1": "--" } }, "4": { key: "ok" } });
    assert.deepEqual(markOf(line("{oops}")), none);
    assert.equal(noticeBody({ ...none, toldAt: { "x -->": T }, cr: { "1": { key: "x -->" } } }), noticeBody(none));
  });
  it("counts only the bot's own comment, whichever token wrote it", () => {
    const body = noticeBody({ ...none, toldAt: { yu1sh: T } });
    assert.ok(noticeOf([by(body, actions)]));
    for (const user of [{ login: "4rna-y", type: "User" }, { login: "gasho-epic[bot]", type: "Bot" }, null]) assert.equal(noticeOf([by(body, user)]), undefined);
    assert.equal(noticeOf([by(`> ${body}`)]), undefined);
    assert.equal(noticeOf([]), undefined);
  });
});

// Until #1742 the mark was the last line of the comment with the link to the verification stage. The pull requests open
// then have it: who was told already is not told again.
describe("the comment of the verification stage (#1742)", () => {
  const stage = (mark: string) => `<!-- gasho-staging up -->\n検証ステージに上げました。\n\n- URL: https://stage.example/7/\n- 上がっているコミット: \`aaaaaaa\`\n${mark}`;
  it("is read for its mark", () => {
    const body = stage(`\n<!-- gasho-staging discord {"rereviewed":[10],"told":{"yu1sh":"${T}"},"since":"${T}","cr":{"5":{"key":"k0"}}} -->`);
    assert.deepEqual(noticeOf([by(body)]), { comment: by(body), mark: { rereviewed: [10], toldAt: { yu1sh: T }, cr: { "5": { key: "k0" } } } });
    assert.deepEqual(markOf(stage("\n<!-- gasho-staging discord -->")), none);
  });
  it("is nothing when Discord was not told, or the stage was taken down", () => {
    assert.equal(noticeOf([by(stage(""))]), undefined);
    assert.equal(noticeOf([by("<!-- gasho-staging down -->\n検証ステージを破棄しました：PR が閉じた")]), undefined);
  });
  it("gives way to the comment of now", () => {
    const now = by(noticeBody({ ...none, toldAt: { "4rna-y": T } }), app, 2);
    assert.equal(noticeOf([by(stage(`\n<!-- gasho-staging discord {"told":{"yu1sh":"${T}"}} -->`)), now])?.comment.id, 2);
  });
});
