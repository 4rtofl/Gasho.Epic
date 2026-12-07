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
 * Which parents a run works out (#91). A run whose event says what changed works out only the parents it touches, so
 * that a burst of events does not use up the App's rate limit: one parent issue opened, closed or relabeled is that
 * parent and the parent it hangs under; a sub-issue's notice (repository_dispatch from a repository's epic-notify.yml,
 * which carries only the repository and the number) is the sub-issue's parent, looked up on GitHub; CI on epic/<n> is
 * parent n; main moving is the parents with an open pull request, which are rebuilt on the new main. Only the
 * workflow_dispatch with no issue (the Cloudflare Worker every 10 minutes, or a person) works out every parent: it also
 * picks up what the others left (a run cancelled while waiting, a run that hit the rate limit, a sub-issue linked by hand).
 */
export type Scope =
  | { kind: "all"; why: string }
  | { kind: "parents"; parents: number[]; why: string }
  /** The issue itself if it is in Gasho.Epic, and its parent in Gasho.Epic. parentUrl undefined: look the parent up. */
  | { kind: "issue"; repo: string; number: number; parentUrl?: string | null; why: string }
  | { kind: "open-pulls"; why: string }
  | { kind: "none"; why: string };

const isIssueNumber = (n: unknown) => Number.isInteger(n) && (n as number) > 0;

export function scopeOf(name: string, event: any): Scope {
  switch (name) {
    case "issues": {
      const issue = event.issue;
      const parentUrl = issue && "parent_issue_url" in issue ? (issue.parent_issue_url ?? null) : undefined;
      return { kind: "issue", repo: EPIC, number: issue.number, parentUrl, why: `#${issue.number} ${event.action}` };
    }
    case "repository_dispatch": {
      const { repo, number } = event.client_payload ?? {};
      if (typeof repo !== "string" || !/^[A-Za-z0-9._-]+$/.test(repo) || !isIssueNumber(number)) {
        return { kind: "none", why: `a notice the bot cannot read: ${JSON.stringify(event.client_payload ?? null)}` };
      }
      return { kind: "issue", repo, number, why: `from ${repo}#${number}` };
    }
    case "workflow_run": {
      const run = event.workflow_run;
      const parent = parentOfBranch(String(run?.head_branch ?? ""));
      const why = `${run?.head_branch} at ${String(run?.head_sha ?? "").slice(0, 7)}`;
      return parent === undefined ? { kind: "none", why: `${why}: not a branch of the bot` } : { kind: "parents", parents: [parent], why };
    }
    case "push":
      return { kind: "open-pulls", why: `main at ${String(event.after ?? "").slice(0, 7)}` };
    case "workflow_dispatch": {
      const input = String(event.inputs?.issue ?? "").trim();
      if (!input) return { kind: "all", why: "workflow_dispatch (every 10 minutes, or by hand)" };
      const n = Number(input.replace(/^#/, ""));
      return isIssueNumber(n) ? { kind: "parents", parents: [n], why: `workflow_dispatch for #${n}` } : { kind: "none", why: `not an issue number: ${input}` };
    }
    default:
      return { kind: "all", why: name };
  }
}

/** The number of an issue in Gasho.Epic from its API URL (a parent_issue_url), or undefined for any other repository. */
export function epicIssueOfUrl(url: string | null | undefined): number | undefined {
  const m = /\/repos\/([^/]+)\/([^/]+)\/issues\/([1-9][0-9]*)$/.exec(url ?? "");
  return m && m[1] === OWNER && m[2] === EPIC ? Number(m[3]) : undefined;
}

/** The parents of an issue scope, in order and without repeats: the issue itself (in Gasho.Epic only), then its parent. */
export function issueParents(scope: { repo: string; number: number }, parent: number | undefined): number[] {
  const out = scope.repo === EPIC ? [scope.number] : [];
  if (parent !== undefined && !out.includes(parent)) out.push(parent);
  return out;
}

/** The lines that close a run's log and its job summary (#91): the API requests it made and what was left of the limits. */
export function usageLines(clients: { name: string; usage: { calls: number; limits: Record<string, { limit: number; remaining: number; reset: number }> } }[]): string[] {
  const lines: string[] = [];
  for (const { name, usage } of clients) {
    const limits = Object.entries(usage.limits)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([resource, l]) => `${resource} ${l.remaining}/${l.limit} left until ${new Date(l.reset * 1000).toISOString().slice(11, 16)} UTC`);
    lines.push(`${name}: ${usage.calls} API request(s)${limits.length ? `; ${limits.join(", ")}` : ""}`);
  }
  return lines;
}
