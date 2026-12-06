// The parts of the submodule-update bot (#13) that decide things without touching GitHub: which sub-issues are done,
// where each submodule should point, whether `epic-acceptance` passes, and what the bot writes. main.ts does the rest.
// Tested in plan.test.ts.

export const OWNER = "4rtofl";
export const EPIC = "Gasho.Epic";
/** The commit status that says a parent's work is all on main; the ruleset on main requires it. */
export const CONTEXT = "epic-acceptance";
/** The hidden marker of the bot's pull requests. */
export const MARKER = "<!-- gasho-epic-submodules -->";
const BUMP_LABELS = ["bump:major", "bump:minor", "bump:patch"];

export const branchOf = (parent: number) => `epic/${parent}`;

/** The parent's number from a branch the bot made, or undefined for any other branch. */
export function parentOfBranch(ref: string): number | undefined {
  const m = /^epic\/([1-9][0-9]*)$/.exec(ref);
  return m ? Number(m[1]) : undefined;
}

/** Only parents that went through triage (or that a person gave a bump:* label) get a submodule pull request. */
export function isHandled(parent: { state: string; labels: string[]; subIssues: number }): boolean {
  return parent.state === "open" && parent.subIssues > 0 && parent.labels.some((l) => BUMP_LABELS.includes(l));
}

/** The submodules in .gitmodules: the path and the repository (the last part of the URL, without .git). */
export function parseGitmodules(text: string): { path: string; repo: string }[] {
  const out: { path: string; repo: string }[] = [];
  for (const block of text.split(/^\[submodule /m).slice(1)) {
    const path = /^\s*path\s*=\s*(.+?)\s*$/m.exec(block)?.[1];
    const url = /^\s*url\s*=\s*(.+?)\s*$/m.exec(block)?.[1];
    if (!path || !url) continue;
    const repo = url.replace(/\.git$/, "").split("/").at(-1)!;
    out.push({ path, repo });
  }
  return out;
}

export type Closer =
  | { kind: "pull_request"; number: number; merged: boolean; baseRefName: string; mergeCommit?: string; mergedAt?: string }
  | { kind: "commit"; oid: string };

export interface SubIssue {
  repo: string;
  number: number;
  title: string;
  state: "OPEN" | "CLOSED";
  stateReason: string | null;
  defaultBranch: string;
  closedAt?: string;
  closer?: Closer;
}

export type Verdict =
  | { kind: "done"; commit: string; at: string; pr?: number }
  | { kind: "open" }
  | { kind: "excluded" }
  | { kind: "closed_without_merge" };

/**
 * Where a sub-issue stands. Done: closed as completed by a pull request merged into the repository's default branch,
 * or by a commit (GitHub closes an issue from a commit only when it lands there). Not planned or a duplicate: left out.
 */
export function classify(s: SubIssue): Verdict {
  if (s.state === "OPEN") return { kind: "open" };
  if (s.stateReason === "NOT_PLANNED" || s.stateReason === "DUPLICATE") return { kind: "excluded" };
  const c = s.closer;
  if (c?.kind === "pull_request" && c.merged && c.mergeCommit && c.baseRefName === s.defaultBranch) {
    return { kind: "done", commit: c.mergeCommit, at: c.mergedAt ?? s.closedAt ?? "", pr: c.number };
  }
  if (c?.kind === "commit") return { kind: "done", commit: c.oid, at: s.closedAt ?? "" };
  return { kind: "closed_without_merge" };
}

export interface Target {
  path: string;
  repo: string;
  commit: string;
  pr?: number;
  issues: number[];
}

/** For each submodule with done sub-issues, the commit of the last one merged: main has the earlier ones too. */
export function targets(subs: SubIssue[], submodules: { path: string; repo: string }[]): Target[] {
  const out: (Target & { at: string })[] = [];
  for (const s of subs) {
    const v = classify(s);
    const sm = submodules.find((m) => m.repo === s.repo);
    if (v.kind !== "done" || !sm) continue;
    const had = out.find((t) => t.path === sm.path);
    if (!had) out.push({ path: sm.path, repo: s.repo, commit: v.commit, pr: v.pr, issues: [s.number], at: v.at });
    else {
      had.issues.push(s.number);
      if (v.at > had.at) Object.assign(had, { commit: v.commit, pr: v.pr, at: v.at });
    }
  }
  return out.map(({ at: _, ...t }) => t);
}

export interface Acceptance {
  state: "success" | "pending" | "failure";
  description: string;
}

const ref = (s: SubIssue) => `${s.repo}#${s.number}`;

/** `epic-acceptance`: every sub-issue that counts is done. Not planned ones do not count. */
export function acceptance(subs: SubIssue[]): Acceptance {
  const verdicts = subs.map((s) => ({ s, v: classify(s) }));
  const counted = verdicts.filter(({ v }) => v.kind !== "excluded");
  const done = counted.filter(({ v }) => v.kind === "done").length;
  const bad = counted.filter(({ v }) => v.kind === "closed_without_merge").map(({ s }) => ref(s));
  if (bad.length > 0) return { state: "failure", description: clip(`main に入った PR なしで閉じた sub-issue がある：${bad.join("・")}`) };
  if (counted.length === 0) return { state: "failure", description: "数に入る sub-issue が無い（すべて対象外）" };
  if (done < counted.length) return { state: "pending", description: `main に入った sub-issue：${done}/${counted.length}` };
  return { state: "success", description: `すべての sub-issue が main に入った（${done}/${counted.length}）` };
}

function clip(text: string, max = 140): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export interface Change {
  path: string;
  repo: string;
  from: string;
  to: string;
  pr?: number;
}

const short = (sha: string) => sha.slice(0, 7);
const issueLink = (repo: string, n: number) => (repo === EPIC ? `#${n}` : `${OWNER}/${repo}#${n}`);

export function prTitle(parent: { number: number; title: string }): string {
  const title = parent.title.replace(/^\[EpicGames\]\s*/, "");
  const text = `submodule を更新する（#${parent.number}）：${title}`;
  return text.length > 200 ? `${text.slice(0, 199)}…` : text;
}

/**
 * The commit on top of main. Its text depends only on the changes, so the same state makes the same message. With no
 * changes the commit is empty: the pull request then shows nothing to merge, not an older state.
 */
export function commitMessage(parent: { number: number; title: string }, changes: Change[]): string {
  if (changes.length === 0) {
    return `submodule を更新する: 進めるものは無い（#${parent.number}）\n\n#${parent.number} の sub-issue の作業で、main の submodule より先に進めるものは無い。`;
  }
  const lines = [`submodule を更新する: ${changes.map((c) => c.path).join("・")}（#${parent.number}）`, ""];
  lines.push(`#${parent.number} の sub-issue の作業が main に入ったので、submodule をそのコミットに進める。`, "");
  for (const c of changes) {
    lines.push(`- ${c.path}: ${short(c.from)} → ${short(c.to)}${c.pr ? `（${OWNER}/${c.repo}#${c.pr}）` : ""}`);
  }
  return lines.join("\n");
}

/** The pull request's body: what closes, the acceptance checklist, and what moves. */
export function prBody(parent: { number: number; title: string }, subs: SubIssue[], changes: Change[], kept: { path: string; why: string }[]): string {
  const lines = [MARKER, `#${parent.number} の sub-issue の作業が main に入ったので、submodule を更新します。`, "", `Closes #${parent.number}`, ""];
  lines.push("## 受け入れの条件", "", `すべての sub-issue が、各リポジトリの main に入った PR で閉じると、\`${CONTEXT}\` が通ります。not planned で閉じたものは数えません。`, "");
  for (const s of subs) {
    const v = classify(s);
    const link = issueLink(s.repo, s.number);
    if (v.kind === "done") lines.push(`- [x] ${link}：${s.title}${v.pr ? `（${OWNER}/${s.repo}#${v.pr} で main に入った）` : "（main に入った）"}`);
    else if (v.kind === "open") lines.push(`- [ ] ${link}：${s.title}`);
    else if (v.kind === "excluded") lines.push(`- ~~${link}：${s.title}~~（not planned で閉じたので、数えない）`);
    else lines.push(`- [ ] ${link}：${s.title}（閉じたが、main に入った PR が無い。PR で閉じ直すか、not planned にする）`);
  }
  lines.push("", "## submodule", "");
  if (changes.length === 0) lines.push("進めるものはありません。");
  else {
    lines.push("| パス | 今 | 更新後 |", "|---|---|---|");
    for (const c of changes) {
      const compare = `https://github.com/${OWNER}/${c.repo}/compare/${c.from}...${c.to}`;
      lines.push(`| ${c.path} | \`${short(c.from)}\` | [\`${short(c.to)}\`](${compare})${c.pr ? `（${OWNER}/${c.repo}#${c.pr}）` : ""} |`);
    }
  }
  for (const k of kept) lines.push(`- ${k.path} は進めない：${k.why}`);
  lines.push(
    "",
    "<sub>このブランチは bot（scripts/epic）が作り直すので、手で push しないでください。sub-issue を手でつないだときは、Actions の「Epic」を手で動かすと、やり直します。</sub>",
    "",
  );
  return lines.join("\n");
}
