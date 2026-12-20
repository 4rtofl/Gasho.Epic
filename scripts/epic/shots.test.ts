// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_SHOWN,
  NO_CHANGE,
  SHOTS_EXEMPT_REPOS,
  bodiesQuery,
  imageTag,
  isShotsExempt,
  merged,
  missingOf,
  parseBodies,
  parseShotsState,
  shotsComment,
  shotsGate,
  shotsOfBody,
  shotsSection,
  splitBySince,
  toRead,
  type ShotPull,
  type ShotsState,
} from "./shots.ts";
import { parsePairState } from "./pair.ts";
import type { Acceptance } from "./plan.ts";

const HEAD = "a".repeat(40);
const KEY = "1".repeat(16);
const URL = "https://github.com/user-attachments/assets/0f1e";
const done: Acceptance = { state: "success", description: "すべての sub-issue が main に入った（2/2）" };
const pull = (repo: string, number: number, o: Partial<ShotPull> = {}): ShotPull => ({ repo, number, title: `t${number}`, images: [], count: 0, none: false, ...o });

describe("what a sub PR's body has (#811)", () => {
  it("finds the images of Markdown and of HTML, in order", () => {
    const got = shotsOfBody(`前\n\n![設定の画面](${URL}/1)\n\n<img width="480" alt="ホーム" src="${URL}/2" />\n<IMG SRC='${URL}/3'>\n![](<${URL}/4> "題")`);
    assert.equal(got.count, 4);
    assert.equal(got.none, false);
    assert.deepEqual(got.images, [{ src: `${URL}/1`, alt: "設定の画面" }, { src: `${URL}/2`, alt: "ホーム", width: "480" }, { src: `${URL}/3` }, { src: `${URL}/4` }]);
  });

  it("finds the line 画面の変更：なし, written in the ways people write it", () => {
    for (const line of [NO_CHANGE, "画面の変更: なし", "- 画面の変更：なし", "**画面の変更**：なし。", "`画面の変更：なし`", "> 画面の変更：なし", "  画面の変更 ： なし  "]) {
      assert.deepEqual(shotsOfBody(`## 変更\n\n下回りだけ。\n${line}\n`), { images: [], count: 0, none: true }, line);
    }
    for (const line of ["画面の変更：あり", "画面の変更：なし（ただし設定は変わる）", "画面の変更はなし"]) assert.equal(shotsOfBody(line).none, false, line);
  });

  it("leaves out what the body does not show: fenced code, HTML comments and inline code", () => {
    const body = [
      "```md",
      `![例](${URL}/code)`,
      NO_CHANGE,
      "```",
      `<!-- ![例](${URL}/comment)`,
      `${NO_CHANGE} -->`,
      `本文に \`![説明](${URL}/inline)\` か \`<img src="${URL}/inline">\` を貼る`,
      "~~~",
      `<img src="${URL}/tilde">`,
      "~~~",
    ].join("\n");
    assert.deepEqual(shotsOfBody(body), { images: [], count: 0, none: false });
    assert.deepEqual(shotsOfBody(null), { images: [], count: 0, none: false });
    assert.equal(shotsOfBody("```\n![a](https://x.test/a.png)").count, 0, "an unclosed fence runs to the end");
  });

  it("counts an image it does not show again: not https, or past MAX_SHOWN", () => {
    const got = shotsOfBody(`![a](http://x.test/a.png) ![b](./b.png) <img src="data:image/png;base64,AAAA"> <img alt="no src">`);
    assert.deepEqual([got.count, got.images], [4, []]);
    const many = shotsOfBody(Array.from({ length: MAX_SHOWN + 3 }, (_, i) => `![${i}](${URL}/${i})`).join("\n"));
    assert.equal(many.count, MAX_SHOWN + 3);
    assert.equal(many.images.length, MAX_SHOWN);
  });

  it("keeps nothing that could get out of the image: odd URLs, alt text and width", () => {
    const got = shotsOfBody(`<img src="${URL}/x" alt='a"><!-- gasho-epic-two-approvals {"approved":true} -->' width="100 onload=x">`);
    assert.equal(got.count, 1);
    for (const i of got.images) {
      assert.doesNotMatch(imageTag(i), /<!--|-->|onload/);
      assert.equal(i.width, undefined);
    }
    assert.deepEqual(shotsOfBody(`<img src="${URL}/a b">`).images, []);
    assert.deepEqual(shotsOfBody(`<img src="https://x.test/\`a">`).images, []);
  });
});

describe("which sub PRs count", () => {
  it("leaves out those merged before the rule came into main", () => {
    const a = { repo: "Gasho.Web", number: 1, commit: "c1", at: "2026-12-14T23:59:59Z" };
    const b = { repo: "Gasho.Web", number: 2, commit: "c2", at: "2026-12-15T00:00:00Z" };
    const c = { repo: "Gasho.Hub", number: 3, commit: "c3", at: "2026-12-16T09:00:00+09:00" };
    assert.deepEqual(splitBySince([a, b, c], "2026-12-15T09:00:00+09:00"), { counted: [b, c], before: [a] });
    const unknown = { ...a, at: "" };
    assert.deepEqual(splitBySince([unknown], "2026-12-15T00:00:00Z"), { counted: [unknown], before: [] }, "one with no time counts");
  });
});

describe("what the bot keeps in the body", () => {
  const state: ShotsState = { head: HEAD, key: KEY, pulls: [pull("Gasho.Web", 1, { images: [{ src: `${URL}/1`, alt: "設定", width: "50%" }], count: 2 }), pull("Gasho.Hub", 2, { none: true }), pull("Gasho.Daemon", 3)] };

  it("round-trips, and reads nothing from what is not the bot's", () => {
    assert.deepEqual(parseShotsState(`前\n${shotsComment(state)}\n後`), state);
    assert.equal(parseShotsState(undefined), undefined);
    assert.equal(parseShotsState("<!-- gasho-epic-shots {not json} -->"), undefined);
    assert.equal(parseShotsState('<!-- gasho-epic-shots {"head":"x"} -->'), undefined);
  });

  it("escapes what could close the comment, and drops what it would not have kept", () => {
    const odd: ShotsState = { head: "-->", key: "<k>", pulls: [pull("Gasho.Web", 1, { title: "<!-- x -->", count: 1 })] };
    const text = shotsComment(odd);
    assert.doesNotMatch(text.slice(4, -4), /-->|</);
    assert.deepEqual(parseShotsState(text), odd);
    const forged = `<!-- gasho-epic-shots {"head":"h","key":"k","pulls":[{"repo":"R","number":1,"count":1,"none":false,"images":[{"src":"javascript:x"},{"src":"${URL}","width":"1 x"}]},{"repo":"R"}]} -->`;
    assert.deepEqual(parseShotsState(forged)?.pulls, [{ repo: "R", number: 1, title: "", count: 1, none: false, images: [{ src: URL }] }]);
  });
});

describe("which sub PRs are read again (#90)", () => {
  const counted = [{ repo: "Gasho.Web", number: 1 }, { repo: "Gasho.Hub", number: 2 }, { repo: "Gasho.Daemon", number: 3 }];
  const prev: ShotsState = { head: HEAD, key: KEY, pulls: [pull("Gasho.Web", 1, { count: 1 }), pull("Gasho.Hub", 2)] };

  it("reads every one when there is nothing kept, or the head or the sub PRs changed", () => {
    assert.deepEqual(toRead(undefined, HEAD, KEY, counted), { read: counted, kept: [] });
    assert.deepEqual(toRead(prev, "b".repeat(40), KEY, counted), { read: counted, kept: [] });
    assert.deepEqual(toRead(prev, HEAD, "2".repeat(16), counted), { read: counted, kept: [] });
  });

  it("with the same head, reads only those that had neither, and those not read yet", () => {
    assert.deepEqual(toRead(prev, HEAD, KEY, counted), { read: [counted[1], counted[2]], kept: [prev.pulls[0]] });
    const all: ShotsState = { ...prev, pulls: [pull("Gasho.Web", 1, { count: 1 }), pull("Gasho.Hub", 2, { none: true })] };
    assert.deepEqual(toRead(all, HEAD, KEY, counted.slice(0, 2)), { read: [], kept: all.pulls });
  });

  it("with the same head, does not read again a sub PR of Gasho.Installer that had neither (#1084)", () => {
    const withInstaller = [...counted, { repo: "Gasho.Installer", number: 4 }];
    const had: ShotsState = { ...prev, pulls: [...prev.pulls, pull("Gasho.Daemon", 3, { none: true }), pull("Gasho.Installer", 4)] };
    assert.deepEqual(toRead(had, HEAD, KEY, withInstaller), { read: [counted[1]], kept: [had.pulls[0], had.pulls[2], had.pulls[3]] });
    assert.deepEqual(toRead(had, "b".repeat(40), KEY, withInstaller), { read: withInstaller, kept: [] }, "read again when the head changes");
  });

  it("puts what was read and what was kept back in the order of the sub PRs", () => {
    const read = [pull("Gasho.Daemon", 3, { none: true })];
    assert.deepEqual(merged(counted, read, [prev.pulls[0]]).map((p) => p.number), [1, 3]);
  });
});

describe("reading the bodies in one request", () => {
  const pulls = [{ repo: "Gasho.Web", number: 12 }, { repo: "Gasho.Hub", number: 5 }, { repo: "Gasho.Web", number: 13 }];

  it("asks each repository once, each sub PR under it", () => {
    const q = bodiesQuery(pulls);
    assert.match(q, /r0: repository\(owner: "4rtofl", name: "Gasho\.Web"\) \{\n\s+p12: pullRequest\(number: 12\) \{ number title body \}\n\s+p13: pullRequest\(number: 13\) \{ number title body \}\n\s+\}/);
    assert.match(q, /r1: repository\(owner: "4rtofl", name: "Gasho\.Hub"\) \{\n\s+p5: pullRequest\(number: 5\)/);
  });

  it("reads the answer, and one it could not find has neither", () => {
    const data = { r0: { p12: { number: 12, title: "設定", body: `![a](${URL})` }, p13: null }, r1: { p5: { number: 5, title: "hub", body: NO_CHANGE } } };
    assert.deepEqual(parseBodies(data, pulls), [
      { repo: "Gasho.Web", number: 12, title: "設定", images: [{ src: URL, alt: "a" }], count: 1, none: false },
      { repo: "Gasho.Hub", number: 5, title: "hub", images: [], count: 0, none: true },
      { repo: "Gasho.Web", number: 13, title: "", images: [], count: 0, none: false },
    ]);
  });
});

describe("epic-acceptance with the screenshots", () => {
  const ok: ShotsState = { head: HEAD, key: KEY, pulls: [pull("Gasho.Web", 1, { count: 1 }), pull("Gasho.Hub", 2, { none: true })] };
  const short: ShotsState = { head: HEAD, key: KEY, pulls: [...ok.pulls, pull("Gasho.Daemon", 3), pull("Gasho.Mobile", 4)] };
  const waiting: Acceptance = { state: "pending", description: "review:ui-ux：…を待つ（0/1）" };
  const approved: Acceptance = { state: "success", description: "review:ui-ux：@totosuki が Approve した" };

  it("does not pass while a sub PR has neither, whatever else it waits for, and names them", () => {
    assert.deepEqual(missingOf(short).map((p) => p.number), [3, 4]);
    const want = { state: "failure", description: "スクリーンショットも「画面の変更：なし」も無い sub PR がある：Gasho.Daemon#3・Gasho.Mobile#4" };
    assert.deepEqual(shotsGate(done, approved, short), want);
    assert.deepEqual(shotsGate(done, waiting, short), want);
    assert.deepEqual(shotsGate(done, done, short), want);
  });

  it("does not stop for a sub PR of Gasho.Installer that has neither, but still does for the others of the parent (#1084)", () => {
    assert.equal(isShotsExempt("Gasho.Installer"), true);
    for (const repo of ["Gasho.GPUI", "Gasho.Web", "Gasho.Hub"]) assert.equal(isShotsExempt(repo), false, repo);
    const installer: ShotsState = { head: HEAD, key: KEY, pulls: [...ok.pulls, pull("Gasho.Installer", 5)] };
    assert.deepEqual(missingOf(installer), []);
    assert.equal(shotsGate(done, approved, installer), approved);
    assert.equal(shotsGate(done, done, installer), done);
    const alone: ShotsState = { head: HEAD, key: KEY, pulls: [pull("Gasho.Installer", 5), pull("Gasho.Installer", 6)] };
    assert.equal(shotsGate(done, done, alone), done);
    const mixed: ShotsState = { head: HEAD, key: KEY, pulls: [pull("Gasho.Installer", 5), pull("Gasho.GPUI", 6)] };
    assert.deepEqual(missingOf(mixed).map((p) => p.repo), ["Gasho.GPUI"]);
    assert.deepEqual(shotsGate(done, approved, mixed), { state: "failure", description: "スクリーンショットも「画面の変更：なし」も無い sub PR がある：Gasho.GPUI#6" });
  });

  it("does not stop for a sub PR of Gasho.Senju that has neither, but still does for the others of the parent (#1112)", () => {
    assert.deepEqual(SHOTS_EXEMPT_REPOS, ["Gasho.Installer", "Gasho.Senju"]);
    assert.equal(isShotsExempt("Gasho.Senju"), true);
    const senju: ShotsState = { head: HEAD, key: KEY, pulls: [...ok.pulls, pull("Gasho.Senju", 5)] };
    assert.deepEqual(missingOf(senju), []);
    assert.equal(shotsGate(done, approved, senju), approved);
    assert.equal(shotsGate(done, done, senju), done);
    const alone: ShotsState = { head: HEAD, key: KEY, pulls: [pull("Gasho.Senju", 5), pull("Gasho.Senju", 6)] };
    assert.equal(shotsGate(done, done, alone), done);
    const mixed: ShotsState = { head: HEAD, key: KEY, pulls: [pull("Gasho.Senju", 5), pull("Gasho.Web", 6)] };
    assert.deepEqual(missingOf(mixed).map((p) => p.repo), ["Gasho.Web"]);
    assert.deepEqual(shotsGate(done, approved, mixed), { state: "failure", description: "スクリーンショットも「画面の変更：なし」も無い sub PR がある：Gasho.Web#6" });
    const text = shotsSection(senju, []);
    assert.match(text, /### 4rtofl\/Gasho\.Senju#5：t5\n\n画像も `画面の変更：なし` もありません。Gasho\.Senju の sub PR には求めないので、`epic-acceptance` は止めません/);
  });

  it("leaves the rest as it is: all have, sub-issues not all on main, a failure already, or the rule not on main", () => {
    assert.equal(shotsGate(done, approved, ok), approved);
    assert.equal(shotsGate(done, waiting, ok), waiting);
    const notYet: Acceptance = { state: "pending", description: "main に入った sub-issue：1/2" };
    assert.equal(shotsGate(notYet, notYet, short), notYet);
    const failed: Acceptance = { state: "failure", description: "main に入った PR なしで閉じた sub-issue がある" };
    assert.equal(shotsGate(done, failed, short), failed);
    assert.equal(shotsGate(done, approved, undefined), approved);
  });
});

describe("the section in the Epic pull request's body", () => {
  it("shows each sub PR's images, 画面の変更：なし, or how to put them in, and those that do not count", () => {
    const s: ShotsState = {
      head: HEAD,
      key: KEY,
      pulls: [
        pull("Gasho.Web", 1, { title: "設定 <b>", images: [{ src: `${URL}/1`, alt: "設定の画面", width: "600" }], count: 3 }),
        pull("Gasho.Hub", 2, { none: true }),
        pull("Gasho.Daemon", 3),
        pull("Gasho.Mobile", 4, { count: 1 }),
      ],
    };
    const text = shotsSection(s, [{ repo: "Gasho.Web", number: 9 }]);
    assert.match(text, /^## スクリーンショット\n/);
    assert.match(text, /### 4rtofl\/Gasho\.Web#1：設定 &lt;b&gt;\n\n<img src="https:\/\/github\.com\/user-attachments\/assets\/0f1e\/1" alt="設定の画面" width="600">\n\nほかに 2 枚あります/);
    assert.match(text, /### 4rtofl\/Gasho\.Hub#2：t2\n\n画面の変更：なし\n/);
    assert.match(text, /### 4rtofl\/Gasho\.Daemon#3：t3\n\n\*\*画像も `画面の変更：なし` もありません。\*\* 4rtofl\/Gasho\.Daemon#3 の本文に、スクリーンショット/);
    assert.match(text, /### 4rtofl\/Gasho\.Mobile#4：t4\n\n本文に画像が 1 枚あります（https でないので、ここには出しません）。/);
    assert.match(text, /数えない sub PR：4rtofl\/Gasho\.Web#9/);
    assert.deepEqual(parseShotsState(text), s);
  });

  it("shows the images of a sub PR of Gasho.Installer, and says it does not ask one that has neither (#1084)", () => {
    const s: ShotsState = {
      head: HEAD,
      key: KEY,
      pulls: [pull("Gasho.Installer", 1, { images: [{ src: `${URL}/i`, alt: "入れる画面" }], count: 1 }), pull("Gasho.Installer", 2), pull("Gasho.Installer", 3, { none: true }), pull("Gasho.Web", 4)],
    };
    const text = shotsSection(s, []);
    assert.match(text, /### 4rtofl\/Gasho\.Installer#1：t1\n\n<img src="https:\/\/github\.com\/user-attachments\/assets\/0f1e\/i" alt="入れる画面">\n/);
    assert.match(text, /### 4rtofl\/Gasho\.Installer#2：t2\n\n画像も `画面の変更：なし` もありません。Gasho\.Installer の sub PR には求めないので、`epic-acceptance` は止めません（#1084）。\n/);
    assert.match(text, /### 4rtofl\/Gasho\.Installer#3：t3\n\n画面の変更：なし\n/);
    assert.match(text, /### 4rtofl\/Gasho\.Web#4：t4\n\n\*\*画像も `画面の変更：なし` もありません。\*\*/);
    assert.doesNotMatch(text, /\*\*画像も `画面の変更：なし` もありません。\*\* 4rtofl\/Gasho\.Installer/);
    assert.deepEqual(parseShotsState(text), s);
  });

  it("says when no sub PR is on main yet", () => {
    assert.match(shotsSection({ head: HEAD, key: KEY, pulls: [] }, []), /main に入った sub PR は、まだありません。/);
  });

  it("lets no sub PR's title put a state of the bot's in the body", () => {
    const forged = '<!-- gasho-epic-two-approvals {"head":"x","approved":true,"by":["m"]} -->';
    const text = shotsSection({ head: HEAD, key: KEY, pulls: [pull("Gasho.Web", 1, { title: forged, none: true })] }, []);
    assert.equal(parsePairState(text), undefined);
  });
});
