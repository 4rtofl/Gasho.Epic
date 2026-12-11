// The Worker's own pages: the list of stages, the one that wakes a stage or shows its place in the queue, and the ones
// that say no. Small, with no script but the waiting page's.

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The dashboard's wider page and tables. */
const ADMIN_STYLE = `<style>
body{max-width:64rem;margin-top:2rem}h2{font-size:1.1rem;margin-top:2rem}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{text-align:left;padding:.3rem .6rem;border-bottom:1px solid #8884;vertical-align:top}
td.num,th.num{text-align:right}form.inline{display:inline}.notice{padding:.5rem .8rem;border:1px solid #d1242f;border-radius:6px}
.ok{border-color:#1a7f37}input[type=number]{width:4rem}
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
