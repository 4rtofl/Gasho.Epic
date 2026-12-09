// What stable.json (the versions the Stable channel hands out, 4rtofl/Gasho.Epic#261) must be (#265): the shape, a
// commit of Gasho.Epic's main, and for each app the release the Beta channel handed out from that commit.
//
// A release is tagged on the commit Gasho.Epic's main points its submodule at (the gitlink, #232), so the releases out
// at an Epic commit are those whose tag is in the history of that commit's gitlink. The Beta channel hands out the
// newest of them that is neither a draft nor a pre-release (the install Worker reads GitHub's releases/latest, which
// leaves pre-releases out). stable.json must name that one for each app: the versions Beta used together.

export interface Stable {
  /** The commit of Gasho.Epic's main the versions are taken from. */
  epic: string;
  daemon: string;
  hub: string;
  web: string;
}

export interface App {
  key: "daemon" | "hub" | "web";
  /** The repository that releases it (owner/name). */
  repo: string;
  /** The submodule's path in Gasho.Epic. */
  path: string;
  /** The tag of version v is prefix + v. */
  prefix: string;
}

export const EPIC_REPO = "4rtofl/Gasho.Epic";

export const APPS: readonly App[] = [
  { key: "daemon", repo: "4rtofl/Gasho.Daemon", path: "Gasho.Daemon", prefix: "daemon-v" },
  { key: "hub", repo: "4rtofl/Gasho.Hub", path: "Gasho.Hub", prefix: "hub-v" },
  { key: "web", repo: "4rtofl/Gasho.Web", path: "Gasho.Web", prefix: "web-v" },
];

export interface Release {
  tag: string;
  draft: boolean;
  prerelease: boolean;
}

/** What the check reads from GitHub. */
export interface Source {
  /** The releases of a repository (drafts only if the token may see them). */
  releases(repo: string): Promise<Release[]>;
  /** The commit Gasho.Epic's commit points the submodule at path at, or undefined if there is none. */
  gitlink(commit: string, path: string): Promise<string | undefined>;
  /** Whether ancestor (a commit or a tag) is head or in its history in repo; undefined if either is not there. */
  contains(repo: string, head: string, ancestor: string): Promise<boolean | undefined>;
}

const SHA = /^[0-9a-f]{40}$/;
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const KEYS = ["epic", ...APPS.map((a) => a.key)];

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
  for (const a of APPS) {
    const v = o[a.key];
    if (typeof v !== "string" || !VERSION.test(v)) errors.push(`${a.key} が x.y.z の版でない`);
  }
  return errors.length ? { errors } : { stable: o as unknown as Stable };
}

/** The version of tag, or undefined if it is not prefix + x.y.z. */
function version(tag: string, prefix: string): number[] | undefined {
  if (!tag.startsWith(prefix)) return undefined;
  const m = VERSION.exec(tag.slice(prefix.length));
  return m ? m.slice(1).map(Number) : undefined;
}

const newer = (a: number[], b: number[]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/**
 * The newest release of app out at the gitlink: neither a draft nor a pre-release, its tag in the gitlink's history.
 * Reads the releases newest first and stops at the first one in the history.
 */
async function outAt(app: App, releases: Release[], gitlink: string, src: Source): Promise<string | undefined> {
  const candidates = releases
    .filter((r) => !r.draft && !r.prerelease)
    .flatMap((r) => {
      const v = version(r.tag, app.prefix);
      return v ? [{ tag: r.tag, v }] : [];
    })
    .sort((a, b) => newer(b.v, a.v));
  for (const c of candidates) if (await src.contains(app.repo, gitlink, c.tag)) return c.tag.slice(app.prefix.length);
  return undefined;
}

/** What is wrong with stable.json; empty when it is right. main is the branch of Gasho.Epic epic must be on. */
export async function check(stable: Stable, src: Source, main = "main"): Promise<string[]> {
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
    const out = await outAt(app, releases, gitlink, src);
    if (out !== v) {
      errors.push(
        `${app.key} ${v}：epic の時点（${app.path} の gitlink ${gitlink.slice(0, 7)}）で出ていた版は ${out ?? "無い"}` +
          `（gitlink の履歴にタグがある、下書きでも pre-release でもない一番新しいリリース）`,
      );
    }
  }
  return errors;
}
