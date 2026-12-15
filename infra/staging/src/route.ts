// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Which part of the Worker answers a path (no Cloudflare here, for node --test).
//
// The screen runs at the origin's / (Gasho.Web's screen and gasho-hub's /api, /ws/client, … are at fixed paths), so a
// stage is not under /<number>/: /<number>/ puts the pull request in a cookie and opens /, and every path that is not
// the Worker's own goes to the container of the pull request in the cookie. One browser has one stage open at a time.
// The Worker's own paths are /auth/, /_staging/ and /admin (the dashboard, #615, #631). gasho-hub's paths for the front
// desk (/staging/) never go to a container from outside.

export type Route =
  | { kind: "login" }
  | { kind: "callback" }
  | { kind: "logout" }
  | { kind: "list" }
  | { kind: "status"; pr: number }
  | { kind: "api"; pr?: number; action?: "sleep" }
  | { kind: "open"; pr: number }
  | { kind: "admin" }
  | { kind: "adminAction"; action: "setN" }
  | { kind: "adminAction"; action: "sleep" | "remove"; pr: number }
  | { kind: "blocked" }
  | { kind: "app" };

const PR = /^[1-9]\d{0,8}$/;

export function route(pathname: string): Route {
  if (pathname === "/auth/login") return { kind: "login" };
  if (pathname === "/auth/callback") return { kind: "callback" };
  if (pathname === "/auth/logout") return { kind: "logout" };
  if (pathname === "/_staging" || pathname === "/_staging/") return { kind: "list" };
  let m = /^\/_staging\/status\/([^/]+)$/.exec(pathname);
  if (m && PR.test(m[1])) return { kind: "status", pr: Number(m[1]) };
  if (pathname === "/_staging/api/deployments") return { kind: "api" };
  m = /^\/_staging\/api\/deployments\/([^/]+)$/.exec(pathname);
  if (m && PR.test(m[1])) return { kind: "api", pr: Number(m[1]) };
  m = /^\/_staging\/api\/deployments\/([^/]+)\/sleep$/.exec(pathname);
  if (m && PR.test(m[1])) return { kind: "api", pr: Number(m[1]), action: "sleep" };
  if (pathname.startsWith("/_staging/") || pathname.startsWith("/auth/")) return { kind: "blocked" };
  // The dashboard (#615, #631): the page, and the forms it posts.
  if (pathname === "/admin" || pathname === "/admin/") return { kind: "admin" };
  if (pathname === "/admin/n") return { kind: "adminAction", action: "setN" };
  m = /^\/admin\/deployments\/([^/]+)\/(sleep|remove)$/.exec(pathname);
  if (m && PR.test(m[1])) return { kind: "adminAction", action: m[2] as "sleep" | "remove", pr: Number(m[1]) };
  if (pathname.startsWith("/admin/")) return { kind: "blocked" };
  // gasho-hub's paths for the front desk only.
  if (/^\/+staging(\/|$)/i.test(pathname) || /%2f/i.test(pathname)) return { kind: "blocked" };
  m = /^\/([^/]+)\/?$/.exec(pathname);
  if (m && PR.test(m[1])) return { kind: "open", pr: Number(m[1]) };
  return { kind: "app" };
}

export const PR_COOKIE = "gasho_staging_pr";

/** The pull request in the cookie, if it is a number. */
export function prOf(value: string | undefined): number | undefined {
  return value && PR.test(value) ? Number(value) : undefined;
}

/** Whether a request is a page being loaded (it gets the waiting page), not the screen's own requests (they get 503). */
export function isNavigation(method: string, headers: { get(name: string): string | null }): boolean {
  if (method !== "GET") return false;
  const mode = headers.get("sec-fetch-mode");
  if (mode) return mode === "navigate";
  return (headers.get("accept") ?? "").includes("text/html");
}
