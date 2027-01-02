// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// What stable.json must be (#265): the shape, a commit of Gasho.Epic's main, for each of daemon and hub a release of
// what was out at that commit, and for gpui, if it is there, a published Stable release (#1452).
//
// Since #1016, gasho-hub and gasho-daemon have one version, always the newest, and Stable and Canary differ in the apps
// only. stable.json's daemon, hub and web stay for the install Workers only: /hub/stable/ and /daemon/stable/ read theirs
// until the Workers of #1017 are deployed, and answer 502 without them. Nobody raises them any more; the check keeps daemon
// and hub pointing at real releases.
//
// gasho-web is retired, and its repository is only a record (#1020, #1021), but its releases and its Worker stay, for the
// gasho-hub out there (1.2.0 to 1.128.0) that reads /web/ in an update. /web/stable/latest.json of that Worker still reads
// web here, and answers 502 without it, so web stays as it is. Only its shape is checked: nothing is released there any
// more, and the submodule its releases were compared with is gone (#1743).
//
// gpui is the version of Gasho (Stable), the app: 4rtofl/Gasho.GPUI releases it as gpui-stable-v<version>, cut from a
// Canary version or fixed on its branch stable (#1017), and its install Worker's /gpui/stable/latest.json reads the
// version here. A person writes it once the release is checked, so the key is not there until the first cut. Its commit
// has nothing to do with epic: a fix is on the branch stable, not in the gitlink's history.
//
// A release is tagged on the commit Gasho.Epic's main points its submodule at (the gitlink, #232), so the releases out
// at an Epic commit are those whose tag is in the history of that commit's gitlink. The Beta channel hands out the
// newest of them that is neither a draft nor a pre-release (the install Worker reads GitHub's releases/latest, which
// leaves pre-releases out). stable.json must name a release of the same commit as that one for each app: code that
// was used together. It is the commit that is compared, not the version: a series raised with no change in a repository
// tags the same commit again (1.42.0 and 1.43.0 of #195), and either of them is right (#291).

export interface Stable {
  /** The commit of Gasho.Epic's main the versions are taken from. */
  epic: string;
  daemon: string;
  hub: string;
  /** Read by the Worker of gasho.4rtofl.org/web/ only (above). */
  web: string;
  /** The version of Gasho (Stable), the app; not there until the first one is cut. */
  gpui?: string;
}

interface Released {
  /** The repository that releases it (owner/name). */
  repo: string;
  /** The tag of version v is prefix + v. */
  prefix: string;
}

export interface App extends Released {
  key: "daemon" | "hub";
  /** The submodule's path in Gasho.Epic. */
  path: string;
}

export const EPIC_REPO = "4rtofl/Gasho.Epic";

export const APPS: readonly App[] = [
  { key: "daemon", repo: "4rtofl/Gasho.Daemon", path: "Gasho.Daemon", prefix: "daemon-v" },
  { key: "hub", repo: "4rtofl/Gasho.Hub", path: "Gasho.Hub", prefix: "hub-v" },
];

export const GPUI: Released & { key: "gpui" } = { key: "gpui", repo: "4rtofl/Gasho.GPUI", prefix: "gpui-stable-v" };

export interface Release {
  tag: string;
  draft: boolean;
  prerelease: boolean;
  /** The commit the tag is on, or undefined if the tag is not there. */
  commit: string | undefined;
}

/** What the check reads from GitHub. */
export interface Source {
  /** The releases of a repository with the commits of their tags (drafts only if the token may see them). */
  releases(repo: string): Promise<Release[]>;
  /** The commit Gasho.Epic's commit points the submodule at path at, or undefined if there is none. */
  gitlink(commit: string, path: string): Promise<string | undefined>;
  /** Whether the commit ancestor is head or in its history in repo; undefined if either is not there. */
  contains(repo: string, head: string, ancestor: string): Promise<boolean | undefined>;
}

const SHA = /^[0-9a-f]{40}$/;
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
/** The keys that hold a version and are always there: the apps', and web, whose shape alone is checked. */
const VERSIONS = [...APPS.map((a) => a.key), "web"] as const;
const KEYS = ["epic", ...VERSIONS, GPUI.key];

/** Reads stable.json's text; errors say what is wrong with it. */
export function parse(text: string): { stable: Stable } | { errors: string[] } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { errors: [`JSON として読めない：${(e as Error).message}`] };
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return { errors: ["オブジェクトでない"] };
  const o = data as Record<string, unknown>;
  const errors: string[] = [];
  for (const k of Object.keys(o)) if (!KEYS.includes(k)) errors.push(`知らないキー ${k}`);
  if (typeof o.epic !== "string" || !SHA.test(o.epic)) errors.push("epic が 40 桁のコミット（小文字の 16 進）でない");
  for (const key of GPUI.key in o ? [...VERSIONS, GPUI.key] : VERSIONS) {
    const v = o[key];
    if (typeof v !== "string" || !VERSION.test(v)) errors.push(`${key} が x.y.z の版でない`);
  }
  // A Canary version: Stable's z is Canary's z plus 1, times 100, and up by one for each fix (#1017).
  if (typeof o.gpui === "string" && Number(VERSION.exec(o.gpui)?.[3]) < 100) errors.push(`gpui ${o.gpui} は Canary の版（Stable の z は 100 以上）`);
  return errors.length ? { errors } : { stable: o as unknown as Stable };
}

/** The version of tag, or undefined if it is not prefix + x.y.z. */
function version(tag: string, prefix: string): number[] | undefined {
  if (!tag.startsWith(prefix)) return undefined;
  const m = VERSION.exec(tag.slice(prefix.length));
  return m ? m.slice(1).map(Number) : undefined;
}

const newer = (a: number[], b: number[]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

interface Out {
  /** The commit of the newest release out at the gitlink. */
  commit: string;
  /** The versions released on that commit, newest first. */
  versions: string[];
}

/**
 * The newest release of app out at the gitlink: neither a draft nor a pre-release, its tag in the gitlink's history.
 * Reads the releases newest first and stops at the first one in the history.
 */
async function outAt(app: App, releases: Release[], gitlink: string, src: Source): Promise<Out | undefined> {
  const candidates = releases
    .filter((r) => !r.draft && !r.prerelease && r.commit)
    .flatMap((r) => {
      const v = version(r.tag, app.prefix);
      return v ? [{ version: r.tag.slice(app.prefix.length), commit: r.commit!, v }] : [];
    })
    .sort((a, b) => newer(b.v, a.v));
  const seen = new Set<string>();
  for (const c of candidates) {
    if (seen.has(c.commit)) continue;
    seen.add(c.commit);
    if (await src.contains(app.repo, gitlink, c.commit)) {
      return { commit: c.commit, versions: candidates.filter((o) => o.commit === c.commit).map((o) => o.version) };
    }
  }
  return undefined;
}

/** The newest few versions of a commit, and how many more. */
function shown(versions: string[]): string {
  const head = versions.slice(0, 3).join("・");
  return versions.length > 3 ? `${head} ほか ${versions.length - 3} 個` : head;
}

/** What is wrong with gpui: its Stable release must be published. */
async function checkGpui(v: string, src: Source): Promise<string[]> {
  const tag = GPUI.prefix + v;
  const release = (await src.releases(GPUI.repo)).find((r) => r.tag === tag);
  if (!release) return [`gpui ${v}：${GPUI.repo} に ${tag} のリリースが無い`];
  const errors: string[] = [];
  if (release.draft) errors.push(`gpui ${v}：${tag} のリリースが下書き`);
  if (release.prerelease) errors.push(`gpui ${v}：${tag} のリリースが pre-release`);
  if (!errors.length && !release.commit) errors.push(`gpui ${v}：${GPUI.repo} に ${tag} のタグが無い`);
  return errors;
}

/** What is wrong with stable.json; empty when it is right. main is the branch of Gasho.Epic epic must be on. */
export async function check(stable: Stable, src: Source, main = "main"): Promise<string[]> {
  const gpui = stable.gpui === undefined ? [] : await checkGpui(stable.gpui, src);
  return [...(await checkApps(stable, src, main)), ...gpui];
}

/** What is wrong with epic, and with daemon and hub as of it. */
async function checkApps(stable: Stable, src: Source, main: string): Promise<string[]> {
  const errors: string[] = [];
  const onMain = await src.contains(EPIC_REPO, main, stable.epic);
  if (onMain === undefined) return [`epic ${stable.epic} が ${EPIC_REPO} に無い`];
  if (!onMain) errors.push(`epic ${stable.epic} が ${EPIC_REPO} の ${main} の祖先でない`);
  for (const app of APPS) {
    const v = stable[app.key];
    const tag = app.prefix + v;
    const releases = await src.releases(app.repo);
    const release = releases.find((r) => r.tag === tag);
    if (!release) {
      errors.push(`${app.key} ${v}：${app.repo} に ${tag} のリリースが無い`);
      continue;
    }
    if (release.draft) errors.push(`${app.key} ${v}：${tag} のリリースが下書き`);
    if (release.prerelease) errors.push(`${app.key} ${v}：${tag} のリリースが pre-release`);
    if (release.draft || release.prerelease) continue;
    const gitlink = await src.gitlink(stable.epic, app.path);
    if (!gitlink) {
      errors.push(`${app.key}：epic ${stable.epic} に submodule ${app.path} が無い`);
      continue;
    }
    if (!release.commit) {
      errors.push(`${app.key} ${v}：${app.repo} に ${tag} のタグが無い`);
      continue;
    }
    const out = await outAt(app, releases, gitlink, src);
    if (release.commit !== out?.commit) {
      errors.push(
        `${app.key} ${v}：${tag} のコミット ${release.commit.slice(0, 7)} が、epic の時点（${app.path} の gitlink ${gitlink.slice(0, 7)}）で出ていた一番新しいリリースのコミット` +
          (out ? ` ${out.commit.slice(0, 7)}（版 ${shown(out.versions)}）と違う` : "が無い（gitlink の履歴にタグがある、下書きでも pre-release でもないリリースが無い）"),
      );
    }
  }
  return errors;
}
