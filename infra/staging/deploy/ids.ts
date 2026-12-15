// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Looks up the IDs the dashboard's cost is narrowed to (#631): the Durable Object namespaces of the stage's classes
// (Reception, Slot) and Slot's Containers application. staging-deploy.yml runs it before and after `wrangler deploy`,
// with the deploy's own token (it can read Workers scripts and Containers already), and puts what it finds in the
// Worker's vars DO_NAMESPACE_IDS_AUTO and CONTAINER_APP_ID_AUTO. The analytics key stays read-only.
//
// It never fails the run: when it cannot look them up it says so (a notice) and gives empty values.
//
//   CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… node infra/staging/deploy/ids.ts
//
// Writes do_ids=<id>,<id> and app_id=<id> to $GITHUB_OUTPUT (or stdout).

import { appendFileSync } from "node:fs";

export const SCRIPT = "gasho-epic-staging";
export const CLASSES = ["Reception", "Slot"] as const;
/** The class with the container. */
export const CONTAINER_CLASS = "Slot";

export interface Namespace {
  id?: string;
  script?: string;
  class?: string;
}

export interface Application {
  id?: string;
  name?: string;
  durable_objects?: { namespace_id?: string };
}

export interface Ids {
  doIds: string[];
  appId?: string;
}

/** The namespaces of the stage's script and classes (Reception first), and the application of Slot's namespace. */
export function pick(namespaces: Namespace[], apps: Application[], script = SCRIPT): Ids {
  const doIds: string[] = [];
  let slot: string | undefined;
  for (const c of CLASSES) {
    const ns = namespaces.find((n) => n.script === script && n.class === c && typeof n.id === "string");
    if (ns?.id) doIds.push(ns.id);
    if (c === CONTAINER_CLASS) slot = ns?.id;
  }
  // wrangler names the application <script>-<class>, lower case; its namespace says it for sure.
  const app =
    (slot ? apps.find((a) => a.durable_objects?.namespace_id === slot) : undefined) ??
    apps.find((a) => a.name === `${script}-${CONTAINER_CLASS.toLowerCase()}`);
  return { doIds, appId: typeof app?.id === "string" ? app.id : undefined };
}

const API = "https://api.cloudflare.com/client/v4";

async function get<T>(path: string, token: string): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= 50; page++) {
    const sep = path.includes("?") ? "&" : "?";
    const res = await fetch(`${API}${path}${sep}page=${page}&per_page=100`, { headers: { authorization: `Bearer ${token}`, accept: "application/json" } });
    const v = (await res.json().catch(() => undefined)) as { success?: boolean; result?: T[]; errors?: { message?: string }[]; result_info?: { total_pages?: number } } | undefined;
    if (!res.ok || !v?.success || !Array.isArray(v.result)) {
      throw new Error(`${path}: HTTP ${res.status} ${(v?.errors ?? []).map((e) => e.message).join("; ")}`);
    }
    out.push(...v.result);
    if (v.result.length < 100 || (v.result_info?.total_pages !== undefined && page >= v.result_info.total_pages)) break;
  }
  return out;
}

function output(values: Record<string, string>) {
  const text = Object.entries(values)
    .map(([k, v]) => `${k}=${v}\n`)
    .join("");
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, text);
  else process.stdout.write(text);
}

async function main() {
  const token = process.env.CLOUDFLARE_API_TOKEN ?? "";
  const account = process.env.CLOUDFLARE_ACCOUNT_ID ?? "";
  let ids: Ids = { doIds: [] };
  try {
    if (!token || !/^[0-9a-f]{32}$/.test(account)) throw new Error("CLOUDFLARE_API_TOKEN か CLOUDFLARE_ACCOUNT_ID が無い");
    const [namespaces, apps] = await Promise.all([
      get<Namespace>(`/accounts/${account}/workers/durable_objects/namespaces`, token),
      get<Application>(`/accounts/${account}/containers/applications`, token).catch((err) => {
        console.log(`::notice title=検証ステージ::コンテナのアプリを引けなかった（${err instanceof Error ? err.message : err}）`);
        return [];
      }),
    ]);
    ids = pick(namespaces, apps);
  } catch (err) {
    console.log(`::notice title=検証ステージ::費用の見込みに使う ID を引けなかった（${err instanceof Error ? err.message : err}）。手で入れる方法は infra/staging/README.md「費用の見込み」`);
  }
  if (ids.doIds.length < CLASSES.length) console.log(`::notice title=検証ステージ::DO の名前空間の ID は ${ids.doIds.length} / ${CLASSES.length} 個だけ見つかった（初めてのデプロイの前なら、デプロイのあとに見つかる）`);
  if (!ids.appId) console.log("::notice title=検証ステージ::コンテナのアプリの ID が見つからなかった（初めてのデプロイの前なら、デプロイのあとに見つかる）");
  output({ do_ids: ids.doIds.join(","), app_id: ids.appId ?? "" });
}

if (import.meta.main) await main();
