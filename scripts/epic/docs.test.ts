// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// CONTRIBUTING.md and docs/ tell the flow of 4rtofl/Gasho.Epic#1932: Chusai stays off the sub pull requests that wait
// for the approval, resolves their conflicts after it without costing the approval, and asks for changes on the ones it
// cannot resolve.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

/** The part of a document under a heading, so that a word elsewhere in the file does not pass for it. */
function section(file: string, heading: string): string {
  const [, rest] = read(file).split(`\n${heading}\n`);
  assert.ok(rest, `${file} has no ${heading}`);
  const level = /^#+/.exec(heading)![0].length;
  return rest.split(new RegExp(`\n#{1,${level}} `))[0];
}

describe("the chart of CONTRIBUTING.md (#1940)", () => {
  const chart = /```mermaid\n([\s\S]*?)```/.exec(section("CONTRIBUTING.md", "## 流れ"))?.[1] ?? "";
  /** The nodes: the id, the label, and the class (person or bot) that colours it. */
  const nodes = new Map([...chart.matchAll(/^  (\w+)[[{]"(.+)"[\]}]:::(\w+)$/gm)].map((m) => [m[1], { label: m[2], kind: m[3] }]));
  const edges = [...chart.matchAll(/^  (\w+) -->(?:\|"(.+)"\|)? (\w+)$/gm)].map((m) => ({ from: m[1], label: m[2] ?? "", to: m[3] }));
  const idOf = (label: RegExp) => [...nodes].find(([, n]) => label.test(n.label))?.[0];

  it("draws every line between nodes it has", () => {
    assert.ok(edges.length > 0);
    for (const e of edges) for (const id of [e.from, e.to]) assert.ok(nodes.has(id), id);
  });

  it("has Chusai resolve the conflicts after the approval, and go back to merging", () => {
    const approve = idOf(/CODEOWNERS の人が Approve する/)!;
    const merge = idOf(/sub PR を積みの下から main に入れる/)!;
    const chusai = idOf(/Chusai が.*衝突を解いて push する/)!;
    assert.equal(nodes.get(chusai)?.kind, "bot");
    assert.ok(edges.some((e) => e.from === approve && e.to === merge));
    assert.ok(edges.some((e) => e.from === merge && e.to === chusai && /衝突/.test(e.label)));
    assert.ok(edges.some((e) => e.from === chusai && e.to === merge));
  });

  it("parts the way on a change request left on a sub pull request, before the review is asked for", () => {
    const ready = idOf(/そろったか/)!;
    const ask = idOf(/レビューを依頼する/)!;
    const waiting = edges.find((e) => e.from === ready && /変更依頼/.test(e.label));
    assert.equal(nodes.get(waiting?.to ?? "")?.kind, "person");
    assert.ok(edges.some((e) => e.from === waiting!.to && e.to === ready));
    assert.ok(edges.some((e) => e.from === ready && e.to === ask));
  });

  it("has a person fix what Chusai could not, and the approval given again", () => {
    const chusai = idOf(/Chusai が.*衝突を解いて push する/)!;
    const failed = edges.find((e) => e.from === chusai && /Request changes/.test(e.label));
    assert.equal(nodes.get(failed?.to ?? "")?.kind, "person");
    assert.ok(edges.some((e) => e.from === failed!.to && /Approve し直し/.test(e.label)));
  });
});

describe("Chusai in CONTRIBUTING.md (#1940)", () => {
  const text = section("CONTRIBUTING.md", "### sub PR");

  it("says which pull requests it looks at", () => {
    assert.match(text, /Draft でなく、main と衝突した PR/);
    assert.match(text, /`chusai\.yml`[^\n]*すべて/);
    assert.doesNotMatch(text, /`chusai\.yml`[^\n]*ほかの [78] つのリポジトリ/);
    assert.doesNotMatch(text, /検証が落ちるときは、Chusai/);
  });

  it("says that it stays off the sub pull requests waiting for the approval", () => {
    assert.match(text, /承認を待つ sub PR では動きません/);
    assert.match(text, /`chusai:skip`/);
  });

  it("says that the label goes by whether the approval counts, not by epic-approved", () => {
    assert.match(text, /承認が今の中身に数えられていないあいだ[^\n]*`chusai:skip`/);
    assert.match(text, /CI を待つだけで `epic-approved` が pending に戻っても、付け直しません/);
    assert.doesNotMatch(text, /`epic-approved` が pending の sub PR にラベル/);
  });

  it("says that it asks for changes when its call to Claude failed too, and tries again the next time", () => {
    assert.match(text, /Claude の呼び出し[^\n]*落ちたときも[^\n]*Request changes/);
    assert.match(text, /次の回で呼び直します/);
  });

  it("says that it asks for changes when it cannot resolve, and that the person in charge fixes it", () => {
    assert.match(text, /直せないとき[^\n]*Request changes/);
    assert.match(text, /Request changes が付いたら、[^\n]*担当[^\n]*直し/);
  });

  it("says that a push by anyone else after the approval needs a new one", () => {
    assert.match(text, /承認のあとに[^\n]*push すると、[^\n]*Approve し直し/);
  });
});

// The same rules in the two documents.
for (const [file, heading] of [
  ["CONTRIBUTING.md", "### Epic の PR"],
  ["docs/epic-pr.md", "## 承認の要る Epic の PR（マージ前の sub PR）"],
] as const) {
  describe(`${file}, ${heading} (#1940)`, () => {
    const text = section(file, heading);

    it("asks for the review only with no change request left, whatever the conflicts with main", () => {
      const ready = text.split("\n").find((l) => /^2\. \**そろった/.test(l)) ?? "";
      assert.match(ready, /変更依頼が残っていない/);
      assert.match(ready, /衝突[^\n]*条件にしません/);
      assert.match(ready, /Draft に戻し、`review:human` と[^\n]*依頼も外します/);
      assert.match(ready, /必須のチェックが流れ直しただけでは、[^\n]*Draft に戻しません/);
    });

    it("does not hold the review back for Chusai's own failure, and does for a person's request and Chusai asking a person (#1962)", () => {
      const ready = text.split("\n").find((l) => /^2\. \**そろった/.test(l)) ?? "";
      assert.match(ready, /Chusai の側の失敗[^。]*の Request changes だけが残る sub PR は、変更依頼が残っていると数えません/);
      assert.match(ready, /頼む前も、頼んだあとも/);
      assert.match(ready, /人の変更依頼と、Chusai が人の判断を求めた Request changes は、数えます/);
    });

    it("names Chusai's own failure among the reasons after the approval (#1962)", () => {
      assert.match(text, /変更依頼・Chusai の側の失敗・Chusai が人の判断を求めている/);
    });

    it("lets a change request after the approval stop its own sub pull request only", () => {
      const approved = text.split("\n").find((l) => /^3\. \**承認された/.test(l)) ?? "";
      assert.match(approved, /承認のあとに付いた変更依頼が止めるのは、その sub PR だけ/);
    });

    it("counts the approval when only Chusai pushed after it, by who pushed", () => {
      assert.match(text, /承認のあとに push したのが Chusai だけなら、差分が変わっても/);
      assert.match(text, /push した主/);
      assert.match(text, /ほかの主[^\n]*Approve し直し/);
      assert.doesNotMatch(text, /Chusai が衝突を解いて差分が変わる、などして/);
    });

    it("has Chusai resolve the conflicts after the approval, and lists them in a comment", () => {
      const approved = text.split("\n").find((l) => /^3\. \**承認された/.test(l)) ?? "";
      assert.match(approved, /衝突[^\n]*Chusai/);
      assert.match(text, /Epic の PR のコメントに、[^\n]*差分が変わった sub PR[^\n]*コミット/);
    });

    it("does not count it for a force push, a list it cannot read, or a merge of main by a person that Chusai then builds on", () => {
      assert.match(text, /force push[^\n]*読めないとき[^\n]*数えません/);
      assert.match(text, /人が main を取り込んだだけ[^\n]*Chusai が解いて差分が変わると、Approve し直し/);
    });

    it("says what happens when Chusai cannot", () => {
      assert.match(text, /直せないとき[^\n]*Request changes/);
    });
  });
}

describe("what starts Chusai in the repositories (#1940, #2085)", () => {
  for (const file of ["CONTRIBUTING.md", "docs/epic-pr.md", "docs/bots.md"]) {
    it(`condition 3: ${file} says that Chusai runs once a day and on the label chusai:run, and not where chusai:skip is`, () => {
      const text = read(file);
      assert.match(text, /毎朝 1 回（4:07 JST ごろ）[^\n]*`chusai:run`/);
      assert.match(text, /`chusai:skip` のある (sub )?PR[^\n]*(解きません|扱わない)/);
      assert.doesNotMatch(text, /次の main への push で|main への push を待たずに|Chusai。main への push と/);
    });
  }
  for (const file of ["CONTRIBUTING.md", "docs/epic-pr.md"]) {
    it(`condition 3: ${file} says that a conflict waits for the next morning, whatever is pushed`, () => {
      const text = read(file);
      assert.match(text, /次の朝の実行で[^\n]*解きます/);
      assert.match(text, /main への push や[^\n]*では動きません/);
    });
  }
});

describe("docs/bots.md (#1940)", () => {
  it("names the workflow that calls Chusai after the approval, and the token that starts it", () => {
    const text = read("docs/bots.md");
    assert.match(text, /^\|[^\n]*`chusai-approved\.yml`[^\n]*`CHUSAI_APP_ID`[^\n]*\|$/m);
    assert.match(text, /`GITHUB_TOKEN` のままなのは[^\n]*`chusai-approved\.yml` を起動する所/);
  });
});
