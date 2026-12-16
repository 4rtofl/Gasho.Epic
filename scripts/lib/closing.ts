// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The issues a pull request's body closes, read from its closing keywords as GitHub reads them (4rtofl/Gasho.Epic#954).
// GitHub links them only when the base is the default branch: a sub PR stacked on another one's branch (#894) has none
// in closingIssuesReferences, nor does its sub-issue in closedByPullRequestsReferences. So the Epic bot (scripts/epic/)
// and the sub PR auto-merge (scripts/sub-pr/) read the body too, and take what it closes along with what GitHub linked.
//
// Here, under scripts/lib/, as epic-approval.ts is: a pull request that changes scripts/lib/ is merged by a person
// (#866), so what holds a stacked sub PR back does not change with no one looking. Tested in closing.test.ts.
//
// - The keywords are GitHub's: close, closes, closed, fix, fixes, fixed, resolve, resolves, resolved, in any case, with
//   a colon after them or not
// - Only the issues of the pull request's own repository: `#N` and `<owner>/<repository>#N` naming it. Others are not
//   read (a sub PR closes only sub-issues in its own repository)
// - Code blocks and inline code are not read, as GitHub does not link from them. Everything else is read, generously:
//   reading too much holds a sub PR back, it does not let one through

const KEYWORD = String.raw`(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)`;
const NAME = String.raw`[A-Za-z0-9_.-]+`;
/** A keyword, an optional colon, then `#N` or `owner/name#N`, the reference ending at no letter or digit. */
const CLOSING = new RegExp(String.raw`(?<![\w-])${KEYWORD}:?[ \t]+(?:(${NAME})/(${NAME}))?#(\d+)(?![\w-])`, "gi");

/** The body with its fenced code blocks and inline code taken out. */
export function withoutCode(body: string): string {
  const kept: string[] = [];
  let fence: string | undefined;
  for (const line of body.split(/\r?\n/)) {
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence === undefined) {
      // A ``` fence's info string has no backtick in it (CommonMark); otherwise the line is inline code
      if (m && !(m[1][0] === "`" && line.slice(m[0].length).includes("`"))) fence = m[1];
      else kept.push(line);
    } else if (m && m[1][0] === fence[0] && m[1].length >= fence.length && line.slice(m[0].length).trim() === "") fence = undefined;
  }
  return kept.join("\n").replace(/(?<!`)(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g, " ");
}

/**
 * The numbers of the issues of `repo` (owner/name) that the body closes, each once, in the order they come. A pull
 * request may be among them: GitHub does not close one, so the caller drops what is not an issue.
 */
export function closesIn(body: string | null | undefined, repo: string): number[] {
  if (!body) return [];
  const [owner, name] = repo.toLowerCase().split("/");
  const out: number[] = [];
  for (const m of withoutCode(body).matchAll(CLOSING)) {
    if (m[1] !== undefined && (m[1].toLowerCase() !== owner || m[2].toLowerCase() !== name)) continue;
    const n = Number(m[3]);
    if (n > 0 && !out.includes(n)) out.push(n);
  }
  return out;
}
