// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The dashboard (#615, #631) at /admin: who has the slots, the queue, the deployments, and this billing period's cost;
// and the forms that change n and put a deployment to sleep or take it down. No Cloudflare here, so node --test can
// render it. index.ts checks the login (the same Discord allow list as the stage) and does what the forms ask.

import { type Costs, PRICES, PRICES_CHECKED, SECTION_LABEL } from "./costs.ts";
import { esc, page } from "./pages.ts";
import type { Listing } from "./schedule.ts";

/** What the cost part shows: the cost, or why there is none (the key is missing, say). */
export type CostView = { kind: "costs"; costs: Costs } | { kind: "missing"; message: string };

export interface Notice {
  ok: boolean;
  text: string;
}

const PHASE: Record<string, string> = { awake: "起きている", asleep: "休んでいる", queued: "待っている" };

/** 1 時間 5 分, 3 分, 40 秒. */
export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d} 日 ${h} 時間`;
  if (h) return `${h} 時間 ${m} 分`;
  if (m) return `${m} 分`;
  return `${s} 秒`;
}

/** A moment in Japan's time: 2026/12/11 09:05, or 2026/12/11 09:05:07 with the seconds. */
export function when(ms: number | Date, seconds = false): string {
  const d = new Date(typeof ms === "number" ? ms + 9 * 3600_000 : ms.getTime() + 9 * 3600_000);
  return d.toISOString().slice(0, seconds ? 19 : 16).replace("T", " ").replaceAll("-", "/");
}

/** A table that scrolls sideways when the screen is narrower than it. */
const table = (head: string, rows: string[]) => `<div class="scroll"><table><thead><tr>${head}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;

export const usd = (v: number) => `$${v < 0.01 && v > 0 ? v.toFixed(4) : v.toFixed(2)}`;

/** A unit price as it is written on the pricing pages: $0.30, $0.0000025. */
export function rate(v: number): string {
  const t = v.toFixed(v >= 0.01 ? 4 : Math.ceil(-Math.log10(v)) + 1).replace(/0+$/, "");
  const decimals = t.length - t.indexOf(".") - 1;
  return `$${decimals < 2 ? v.toFixed(2) : t}`;
}

function quantity(v: number): string {
  if (v === 0) return "0";
  if (v >= 1000 || Number.isInteger(v)) return Math.round(v).toLocaleString("en-US");
  return v >= 1 ? v.toFixed(1) : v.toPrecision(2);
}

function slotsPart(l: Listing, now: number, repo: string): string {
  const awake = l.deployments.filter((d) => d.phase === "awake").sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0));
  const rows = awake.map(
    (d) => `<tr><td class="num">${(d.slot ?? 0) + 1}</td><td>${prLink(d.pr, repo)}</td><td>起きている</td><td class="num">${d.awakeSince !== undefined ? duration(now - d.awakeSince) : "—"}</td></tr>`,
  );
  for (let i = awake.length; i < l.n; i++) rows.push(`<tr><td class="num">—</td><td class="muted">空き</td><td>—</td><td class="num">—</td></tr>`);
  const over = awake.length > l.n ? `<p class="muted">起きている枠（${awake.length}）が n を超えています。止めずに、休むのを待ちます。</p>` : "";
  return `<h2>枠（n = ${l.n}）</h2>
${table(`<th class="num">枠</th><th>PR</th><th>状態</th><th class="num">起きてから</th>`, rows)}${over}
<form method="post" action="/admin/n">
<label>n（同時に起きている枠の数）を <input type="number" name="n" min="1" max="${l.max}" value="${l.n}" required> にする</label>
<button type="submit">変える</button> <span class="muted">上限は max_instances の ${l.max}。デプロイし直さずに変わります。減らしても、起きている枠は止めず、休むのを待ちます。</span>
</form>`;
}

const prLink = (pr: number, repo: string) => `<a href="/${pr}/">#${pr}</a> <a class="muted" href="https://github.com/${esc(repo)}/pull/${pr}">PR</a>`;

function queuePart(l: Listing, now: number, repo: string): string {
  if (!l.queue.length) return `<h2>待ち行列</h2><p class="muted">待っている PR はありません。</p>`;
  const rows = l.queue.map((pr, i) => {
    const d = l.deployments.find((x) => x.pr === pr);
    return `<tr><td class="num">${i + 1}</td><td>${prLink(pr, repo)}</td><td class="num">${d?.queuedAt !== undefined ? `${duration(now - d.queuedAt)}前から` : "—"}</td></tr>`;
  });
  return `<h2>待ち行列</h2>
${table(`<th class="num">順番</th><th>PR</th><th class="num">待っている時間</th>`, rows)}`;
}

function deploymentsPart(l: Listing, repo: string): string {
  if (!l.deployments.length) return `<h2>デプロイ</h2><p class="muted">上がっている PR はありません。</p>`;
  const rows = [...l.deployments]
    .sort((a, b) => a.pr - b.pr)
    .map((d) => {
      const sleep =
        d.phase === "asleep"
          ? ""
          : `<form class="inline" method="post" action="/admin/deployments/${d.pr}/sleep"><button type="submit">休ませる</button></form> `;
      const remove = `<form class="inline" method="post" action="/admin/deployments/${d.pr}/remove" onsubmit="return confirm('PR #${d.pr} のデプロイを破棄しますか？')"><button type="submit">破棄する</button></form>`;
      return `<tr><td>${prLink(d.pr, repo)}</td><td><code>${esc(d.sha.slice(0, 12))}</code></td><td>${when(d.deployedAt)}</td><td>${PHASE[d.phase] ?? esc(d.phase)}</td><td class="num">${duration(d.awakeTotalMs)}</td><td>${sleep}${remove}</td></tr>`;
    });
  return `<h2>デプロイ</h2>
${table(`<th>PR</th><th>sha</th><th>上げた時刻（日本時間）</th><th>状態</th><th class="num">起きていた時間の合計</th><th>操作</th>`, rows)}
<p class="muted">破棄すると受付から消え、枠が空きます。R2 のビルドは消しません（PR が閉じるか Approve がそろうと、workflow が消します）。head が変わると、また上がります。</p>`;
}

function costsPart(v: CostView): string {
  const head = `<h2>今の請求の期間の費用の見込み</h2>`;
  const caveat = `<p class="muted">検証ステージの Worker・DO・コンテナ・R2 の使用量だけを CF の分析 API から読み、値段（${PRICES_CHECKED} に CF の料金のページで確かめたもの）を掛けた、<b>込みの量を引く前の額（上限の見込み）</b>です。込みの量はアカウントのほかの Worker と分け合っていて、ほかの Worker の使用量は読まないので引いていません。請求の額そのものではありません。</p>`;
  if (v.kind === "missing") return `${head}<p class="notice">${esc(v.message)}</p>${caveat}`;
  const c = v.costs;
  const rows: string[] = [];
  for (const s of c.sections) {
    const sub = s.lines.reduce((a, l) => a + l.usd, 0);
    rows.push(`<tr><th colspan="3">${SECTION_LABEL[s.section]}</th><th class="num">${s.lines.length ? usd(sub) : "—"}</th></tr>`);
    for (const l of s.lines) {
      const p = PRICES[l.key];
      const unitPrice = `${rate(p.usd)} / ${p.per === 1 ? "" : `${p.per / 1e6}M `}${p.unit}`;
      rows.push(`<tr><td>${esc(l.label)}</td><td class="num">${quantity(l.quantity)} ${esc(p.unit)}</td><td class="muted">${esc(unitPrice)}</td><td class="num">${usd(l.usd)}</td></tr>`);
    }
    for (const p of s.problems) rows.push(`<tr><td colspan="4" class="muted">出せません：${esc(p)}</td></tr>`);
  }
  return `${head}
<p>期間 ${when(c.period.start)} 〜 ${when(c.period.end)}（日本時間）の、${when(c.asOf)}（日本時間）までの額：<b>${usd(c.usd)}</b>。この調子で期間の終わりまで使うと <b>${usd(c.projectedUsd)}</b>。</p>
${caveat}
${table(`<th>項目</th><th class="num">使用量</th><th>値段</th><th class="num">額</th>`, rows)}
<p class="muted">分析 API の値は、CF の請求に使う値と少しずれることがあります。値段の端数の切り上げはしていません。</p>`;
}

export function adminPage(o: { user: string; listing: Listing; costs: CostView; repo: string; now: number; notice?: Notice; status?: number }): Response {
  const notice = o.notice ? `<p class="notice${o.notice.ok ? " ok" : ""}">${esc(o.notice.text)}</p>` : "";
  const body = `<header class="bar"><h1>検証ステージ 管理</h1>
<nav>${esc(o.user)} さん でログイン中 ｜ <a href="/_staging/">一覧</a> ｜ <a href="/auth/logout">ログアウト</a></nav></header>
<main>${notice}${slotsPart(o.listing, o.now, o.repo)}${queuePart(o.listing, o.now, o.repo)}${deploymentsPart(o.listing, o.repo)}${costsPart(o.costs)}</main>
<footer>表示した時刻：${when(o.now, true)}（日本時間）</footer>`;
  return page("検証ステージの管理", body, o.status ?? 200, {}, true);
}
