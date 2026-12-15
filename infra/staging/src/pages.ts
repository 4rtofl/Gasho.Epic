// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The Worker's own pages: the list of stages, the one that wakes a stage or shows its place in the queue, and the ones
// that say no. Small, with no script but the waiting page's.

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The dashboard's look (#641): an office intranet system of the 2000s. A navy bar on top, ruled tables with grey
 * heads and every other row tinted, blue underlined links, plain square buttons, notices in a pale yellow box, and the
 * system's own small Gothic. No rounded corners, shadows, gradients or cards; always light. Tables scroll sideways on
 * a narrow screen. Every text colour is 4.5:1 or more on its ground (WCAG 2.1 AA).
 */
const ADMIN_STYLE = `<style>
html{color-scheme:light}
body{max-width:none;margin:0;padding:0;color:#000;background:#fff;font:13px/1.5 "MS PGothic","Hiragino Kaku Gothic ProN","Noto Sans JP",Meiryo,sans-serif}
a{color:#0000ee;text-decoration:underline}a:visited{color:#551a8b}
.muted{opacity:1;color:#555}a.muted{color:#0000ee}a.muted:visited{color:#551a8b}
header.bar{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:2px 16px;background:#0a246a;color:#fff;padding:5px 10px;border-bottom:3px solid #6b7fb3}
header.bar h1{margin:0;font-size:15px;font-weight:bold;letter-spacing:.1em}
header.bar nav{font-size:12px}header.bar a,header.bar a:visited{color:#fff}
main{max-width:980px;padding:8px 12px 0}
h2{margin:18px 0 6px;padding:3px 6px;font-size:13px;font-weight:bold;background:#e4e4e4;border-left:6px solid #0a246a;border-bottom:1px solid #a0a0a0}
h2::before{content:"■ ";color:#0a246a}
p{margin:6px 0}
.scroll{overflow-x:auto;margin:6px 0}
table{border-collapse:collapse;border:1px solid #808080;font-variant-numeric:tabular-nums;background:#fff}
th,td{border:1px solid #a0a0a0;padding:2px 6px;text-align:left;vertical-align:top;white-space:nowrap}
thead th{background:#d4d8e0;font-weight:bold}tbody th{background:#ececec;font-weight:bold}
tbody tr:nth-child(even) td{background:#f0f4fa}
td[colspan]{white-space:normal}td.num,th.num{text-align:right}
code{font-family:"MS Gothic",Osaka-Mono,monospace;font-size:12px}
button{font:inherit;font-size:12px;color:#000;background:#e8e8e8;border:1px solid #707070;border-radius:0;padding:1px 10px;cursor:pointer}
button:hover{background:#dbe8f8;border-color:#3c7fb1}button:active{background:#c8d8ee}
input[type=number]{font:inherit;width:4em;border:1px solid #707070;border-radius:0;padding:1px 2px}
form{margin:6px 0}form.inline{display:inline;margin:0}
.notice{margin:8px 0;padding:6px 10px;background:#ffffe1;border:1px solid #c9a800;color:#a00000;font-weight:bold;border-radius:0}
.notice.ok{color:#000;font-weight:normal}
footer{margin:24px 0 0;padding:4px 12px 8px;border-top:1px solid #a0a0a0;font-size:11px;color:#555}
</style>`;

export function page(title: string, body: string, status = 200, headers: Record<string, string> = {}, wide = false): Response {
  const html = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>
body{font:15px/1.6 system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem;color:#1f2328;background:#fff}
@media (prefers-color-scheme:dark){body{color:#e6edf3;background:#0d1117}a{color:#58a6ff}}
h1{font-size:1.3rem}.muted{opacity:.7}ul{padding-left:1.2rem}
</style>${wide ? ADMIN_STYLE : ""}</head><body>${body}</body></html>`;
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...headers } });
}

export interface StageRow {
  pr: number;
  sha: string;
  phase: string;
}

export function listPage(user: string, rows: StageRow[], repo: string): Response {
  const items = rows.length
    ? rows.map((r) => `<li><a href="/${r.pr}/">#${r.pr}</a> <span class="muted">${esc(r.sha.slice(0, 12))}・${esc(r.phase)}</span> <a class="muted" href="https://github.com/${esc(repo)}/pull/${r.pr}">PR</a></li>`).join("")
    : "<li>上がっている PR はありません</li>";
  return page("Gasho の検証ステージ", `<h1>Gasho の検証ステージ</h1><p class="muted">${esc(user)} でログイン中・<a href="/admin">管理</a>・<a href="/auth/logout">ログアウト</a></p><ul>${items}</ul>`);
}

/** Wakes the stage or waits in the queue: asks /_staging/status/<pr> every few seconds, and opens / when it is up. */
export function waitPage(pr: number, view: { kind: string; position?: number; of?: number }): Response {
  const line =
    view.kind === "queued"
      ? `枠が空くのを待っています。順番は <b id="pos">${view.position} / ${view.of}</b> です。`
      : `起こしています。1 分ほどかかります。`;
  const body = `<h1>PR #${pr} の検証ステージ</h1><p id="line">${line}</p><p class="muted">このページを開いている間、順番を保ちます。閉じると順番を失います。</p>
<script>
const tick = async () => {
  try {
    const r = await fetch("/_staging/status/${pr}", { cache: "no-store" });
    const v = await r.json();
    if (v.kind === "awake" && v.ready) { location.replace("/"); return; }
    const line = document.getElementById("line");
    if (v.kind === "queued") line.innerHTML = "枠が空くのを待っています。順番は <b>" + v.position + " / " + v.of + "</b> です。";
    else if (v.kind === "awake") line.textContent = "起こしています。1 分ほどかかります。";
    else if (v.kind === "missing") { line.textContent = "この PR は検証ステージにありません（破棄されたか、まだ上がっていません）。"; return; }
  } catch {}
  setTimeout(tick, 3000);
};
setTimeout(tick, 1000);
</script>`;
  return page(`PR #${pr} の検証ステージ`, body, 200);
}

/** Puts the pull request in the cookie and opens /. When it is another pull request, clears what the page stored. */
export function switchPage(pr: number, setCookie: string, clear: boolean): Response {
  const headers: Record<string, string> = { "set-cookie": setCookie };
  if (clear) headers["clear-site-data"] = '"storage"';
  return page(`PR #${pr} の検証ステージ`, `<p>PR #${pr} の検証ステージを開きます…</p><script>location.replace("/")</script><noscript><a href="/">開く</a></noscript>`, 200, headers);
}

export function missingPage(pr: number): Response {
  return page("見つかりません", `<h1>PR #${pr} は検証ステージにありません</h1><p>破棄されたか、まだ上がっていません。<a href="/_staging/">一覧</a></p>`, 404);
}

export function noStagePage(): Response {
  return page("PR を選んでください", `<h1>PR を選んでください</h1><p>検証ステージは <code>/&lt;PR の番号&gt;/</code> で開きます。<a href="/_staging/">一覧</a></p>`, 404);
}

export function forbiddenPage(id: string): Response {
  return page("入れません", `<h1>入れません</h1><p>この Discord のアカウント（ID ${esc(id)}）は、検証ステージの許可の一覧にありません。Org の人なら、管理する人に ID を伝えてください。</p><p><a href="/auth/logout">ログアウト</a></p>`, 403);
}

export function errorPage(message: string, status = 500): Response {
  return page("エラー", `<h1>エラー</h1><p>${esc(message)}</p>`, status);
}
