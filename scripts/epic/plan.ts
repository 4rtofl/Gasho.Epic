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
/** The file with the series (the x.y the apps share) and the parent that set it (#14). */
export const VERSIONS = "versions.json";

export interface Versions {
  /** The x.y that gasho-daemon, gasho-hub, gasho-web, Mobile and GPUI release in. */
  series: string;
  /** The Gasho.Epic issue that set the series: the releases name it. */
  issue: number;
}

export function parseVersions(text: string): Versions {
  const v = JSON.parse(text);
  if (typeof v?.series !== "string" || !/^\d+\.\d+$/.test(v.series)) throw new Error(`${VERSIONS}: series is not x.y: ${JSON.stringify(v?.series)}`);
  if (!Number.isInteger(v.issue) || v.issue < 1) throw new Error(`${VERSIONS}: issue is not an issue number: ${JSON.stringify(v.issue)}`);
  return { series: v.series, issue: v.issue };
}

export const versionsText = (v: Versions) => `${JSON.stringify({ series: v.series, issue: v.issue }, null, 2)}\n`;

/** The largest bump of the labels: major over minor over patch. */
export function bumpOf(labels: string[]): "major" | "minor" | "patch" | undefined {
  return (["major", "minor", "patch"] as const).find((b) => labels.includes(`bump:${b}`));
}

/** The apps whose releases tell whether a series came out: the repository and the prefix of its tags. */
export const APP_RELEASES = [
  { repo: "Gasho.Daemon", prefix: "daemon-v" },
  { repo: "Gasho.Hub", prefix: "hub-v" },
  { repo: "Gasho.Web", prefix: "web-v" },
];

/**
 * The series after the parent's pull request, or undefined when it stays. minor raises y; major raises x and sets y to 0;
 * patch keeps it. Raises wait for a release (#14): while no app has released `<series>.0` yet, the series on main is
 * still to come out and takes this parent's work too, so minor keeps it, and major keeps an `x.0` (and raises any
 * other). It also stays when the series on main was set by this parent already.
 */
export function nextSeries(now: Versions, bump: string | undefined, parent: number, released: boolean): Versions | undefined {
  if ((bump !== "minor" && bump !== "major") || now.issue === parent) return undefined;
  const [x, y] = now.series.split(".").map(Number);
  if (!released && (bump === "minor" || y === 0)) return undefined;
  return { series: bump === "major" ? `${x + 1}.0` : `${x}.${y + 1}`, issue: parent };
}

export interface SeriesChange {
  from: string;
  to: string;
}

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
  | { kind: "done"; commit: string; at: string; pr: number }
  | { kind: "open" }
  | { kind: "excluded" }
  | { kind: "closed_without_merge" };

/**
 * Where a sub-issue stands. Done: closed by a pull request merged into the repository's default branch (#13). Not
 * planned: left out. Anything else that is closed (by hand, by a commit pushed to main, as a duplicate) has no merged
 * pull request, and `epic-acceptance` fails until it is closed by one, or as not planned.
 */
export function classify(s: SubIssue): Verdict {
  if (s.state === "OPEN") return { kind: "open" };
  if (s.stateReason === "NOT_PLANNED") return { kind: "excluded" };
  const c = s.closer;
  if (c?.kind === "pull_request" && c.merged && c.mergeCommit && c.baseRefName === s.defaultBranch) {
    return { kind: "done", commit: c.mergeCommit, at: c.mergedAt ?? s.closedAt ?? "", pr: c.number };
  }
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
export function commitMessage(parent: { number: number; title: string }, changes: Change[], series?: SeriesChange): string {
  if (series) {
    const lines = [`submodule を更新し、系列を ${series.to} にする（#${parent.number}）`, ""];
    lines.push(`#${parent.number} の sub-issue の作業が main に入ったので、submodule をそのコミットに進め、アプリの版の系列を ${series.from} から ${series.to} に上げる。`, "");
    for (const c of changes) lines.push(`- ${c.path}: ${short(c.from)} → ${short(c.to)}${c.pr ? `（${OWNER}/${c.repo}#${c.pr}）` : ""}`);
    lines.push(`- ${VERSIONS}: ${series.from} → ${series.to}`);
    return lines.join("\n");
  }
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
export function prBody(
  parent: { number: number; title: string },
  subs: SubIssue[],
  changes: Change[],
  kept: { path: string; why: string }[],
  series?: SeriesChange,
): string {
  const lines = [MARKER, `#${parent.number} の sub-issue の作業が main に入ったので、submodule を更新します。`, "", `Closes #${parent.number}`, ""];
  lines.push("## 受け入れの条件", "", `すべての sub-issue が、各リポジトリの main に入った PR で閉じると、\`${CONTEXT}\` が通ります。not planned で閉じたものは数えません。`, "");
  for (const s of subs) {
    const v = classify(s);
    const link = issueLink(s.repo, s.number);
    if (v.kind === "done") lines.push(`- [x] ${link}：${s.title}（${OWNER}/${s.repo}#${v.pr} で main に入った）`);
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
  if (series) {
    lines.push("", "## 版の系列", "");
    lines.push(`\`${VERSIONS}\` の系列を ${series.from} から ${series.to} に上げます。マージすると、gasho-daemon・gasho-hub・gasho-web の次のリリースが ${series.to}.0 になります（変更の無いリポジトリも出します）。`);
  }
  lines.push(
    "",
    "<sub>このブランチは bot（scripts/epic）が作り直すので、手で push しないでください。sub-issue を手でつないだときは、10 分ごとの見直しで拾います。すぐにやり直すなら、Actions の「Epic」を手で動かします。</sub>",
    "",
  );
  return lines.join("\n");
}

/** What the bot does about auto-merge on its open pull request (#81). */
export type AutoMergeStep = { kind: "enable" } | { kind: "leave"; why: string };

/**
 * The bot turns on auto-merge (squash) on its own pull request whenever it is off, so the pull request merges once the
 * required checks (`scripts` and `epic-acceptance`) pass, with no one looking. It leaves it alone when someone turned it
 * on already (a person's choice of method stays), when the pull request is a draft (how a person holds it back), and
 * when the head is not the commit the bot just put there (another push came; the next run sees it).
 */
export function autoMergeStep(pr: { draft: boolean; headSha: string; autoMergeBy?: string | null; autoMerge: boolean }, botHead: string): AutoMergeStep {
  if (pr.draft) return { kind: "leave", why: "Draft なので、人が止めている" };
  if (pr.autoMerge) return { kind: "leave", why: `自動マージは、もう有効（${pr.autoMergeBy ?? "だれか"}）` };
  if (pr.headSha !== botHead) return { kind: "leave", why: `head が bot の置いたコミット（${short(botHead)}）でない` };
  return { kind: "enable" };
}

/**
 * Whether GitHub refused auto-merge because the pull request can be merged already (the required checks passed): then
 * the bot merges it now, as scripts/review does.
 */
export const mergeableNow = (error: unknown) => /\b(clean|unstable|has_hooks) status\b/i.test(String(error));

/**
 * Which parents a run works out, from its event (#87). Only the 10-minute run and a run started by hand with no issue
 * work out every parent; the others, only the parents the event touches:
 * - an issue in any repository (repository_dispatch) or in Gasho.Epic (issues): its parent in Gasho.Epic, looked up next;
 *   an issue of Gasho.Epic may be a parent itself, so it is worked out too
 * - CI that finished on epic/<n> (workflow_run): parent n
 * - a push to main: the parents whose pull request is open, rebuilt on top of the new main
 */
export type Scope =
  | { kind: "all" }
  | { kind: "parents"; parents: number[] }
  | { kind: "issue"; repo: string; number: number }
  | { kind: "open-pulls" }
  | { kind: "none"; why: string };

export function scopeOf(name: string, event: any): Scope {
  switch (name) {
    case "workflow_dispatch": {
      const issue = String(event?.inputs?.issue ?? "").trim();
      if (!issue) return { kind: "all" };
      const n = Number(issue.replace(/^#/, ""));
      return Number.isInteger(n) && n > 0 ? { kind: "parents", parents: [n] } : { kind: "none", why: `the input is not an issue number: ${issue}` };
    }
    case "repository_dispatch": {
      const repo = String(event?.client_payload?.repo ?? "");
      const number = Number(event?.client_payload?.number);
      if (!/^[A-Za-z0-9._-]+$/.test(repo) || !Number.isInteger(number) || number < 1) {
        return { kind: "none", why: `the payload names no issue: ${JSON.stringify(event?.client_payload ?? null)}` };
      }
      return { kind: "issue", repo, number };
    }
    case "issues":
      return { kind: "issue", repo: EPIC, number: event.issue.number };
    case "workflow_run": {
      const n = parentOfBranch(String(event?.workflow_run?.head_branch ?? ""));
      return n === undefined ? { kind: "none", why: `${event?.workflow_run?.head_branch} is not a branch of the bot` } : { kind: "parents", parents: [n] };
    }
    case "push":
      return { kind: "open-pulls" };
    default:
      return { kind: "none", why: `the event ${name} is not one the bot acts on` };
  }
}

/** The parents of an issue to work out: its parent if that is in Gasho.Epic, and the issue itself if it is in Gasho.Epic. */
export function parentsOfIssue(issue: { repo: string; number: number }, parent: { owner: string; repo: string; number: number } | undefined): number[] {
  const out: number[] = [];
  if (parent && parent.owner === OWNER && parent.repo === EPIC) out.push(parent.number);
  if (issue.repo === EPIC && !out.includes(issue.number)) out.push(issue.number);
  return out;
}

/** The parents whose bot pull request is open: open pull requests from epic/<n> of Gasho.Epic itself. */
export function parentsWithOpenPull(pulls: { headRef: string; headRepo: string | undefined }[]): number[] {
  const ns = pulls.filter((p) => p.headRepo === `${OWNER}/${EPIC}`).map((p) => parentOfBranch(p.headRef));
  return [...new Set(ns.filter((n) => n !== undefined))].sort((a, b) => a - b);
}
