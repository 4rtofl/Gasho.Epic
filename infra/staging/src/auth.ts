// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Who may open the staging stage (#614, #615): a person who logs in with Discord and whose Discord user ID is in the
// allow list (the Worker's setting ALLOWED_DISCORD_IDS). The dashboard (#615) shares this. No Discord server is used.
//
// After the login, the Worker keeps the user in a cookie it signs (HMAC-SHA-256 with SESSION_SECRET). The allow list is
// checked on every request too, so taking an ID off the list shuts that person out at once.
// Only Web Crypto here, so node --test runs it as it is.

export const SESSION_COOKIE = "gasho_staging";
export const STATE_COOKIE = "gasho_staging_oauth";
export const SESSION_MS = 12 * 60 * 60_000;
export const STATE_MS = 10 * 60_000;
export const DISCORD = "https://discord.com";

export interface User {
  id: string;
  name: string;
}

/** The IDs of the allow list: Discord user IDs (snowflakes), split by commas, spaces or new lines. Anything else is left out. */
export function allowList(raw: string | undefined): Set<string> {
  return new Set((raw ?? "").split(/[\s,]+/).filter((s) => /^\d{5,25}$/.test(s)));
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function unb64url(s: string): Uint8Array | undefined {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return undefined;
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function key(secret: string) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

/** `<payload>.<mac>`, both base64url. The payload carries `exp` (ms). */
export async function sign(secret: string, payload: Record<string, unknown>): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", await key(secret), enc.encode(body)));
  return `${body}.${b64url(mac)}`;
}

/** The payload of a value sign made with the same secret, while `exp` is ahead of now; else undefined. */
export async function verify(secret: string, value: string | undefined, now: number): Promise<Record<string, unknown> | undefined> {
  if (!value || !secret) return undefined;
  const [body, mac, extra] = value.split(".");
  if (!body || !mac || extra !== undefined) return undefined;
  const macBytes = unb64url(mac);
  const bodyBytes = unb64url(body);
  if (!macBytes || !bodyBytes) return undefined;
  if (!(await crypto.subtle.verify("HMAC", await key(secret), macBytes, enc.encode(body)))) return undefined;
  try {
    const p = JSON.parse(dec.decode(bodyBytes));
    if (typeof p !== "object" || p === null || typeof p.exp !== "number" || p.exp <= now) return undefined;
    return p;
  } catch {
    return undefined;
  }
}

/** The user of a session cookie, while it is good and the ID is still in the allow list. */
export async function sessionUser(secret: string, cookie: string | undefined, allowed: Set<string>, now: number): Promise<User | undefined> {
  const p = await verify(secret, cookie, now);
  if (!p || typeof p.id !== "string" || typeof p.name !== "string" || p.kind !== "session") return undefined;
  return allowed.has(p.id) ? { id: p.id, name: p.name } : undefined;
}

export const sessionValue = (secret: string, user: User, now: number) => sign(secret, { kind: "session", id: user.id, name: user.name, exp: now + SESSION_MS });

/** Where to go back to after the login: only a path of this site (not `//host`, not a URL). */
export function safeReturn(path: string | null | undefined): string {
  if (!path || !path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\")) return "/";
  return path;
}

export function cookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

export function setCookie(name: string, value: string, maxAgeMs: number, secure: boolean): string {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0, Math.floor(maxAgeMs / 1000))}${secure ? "; Secure" : ""}`;
}

/** Discord's authorize page, asking only for `identify` (the user ID and name). */
export function authorizeUrl(base: string, clientId: string, redirectUri: string, state: string): string {
  const u = new URL("/oauth2/authorize", base);
  u.search = new URLSearchParams({ response_type: "code", client_id: clientId, scope: "identify", redirect_uri: redirectUri, state, prompt: "none" }).toString();
  return u.toString();
}

/** Trades the code for a token, and the token for the user. Throws when Discord says no. */
export async function discordUser(
  base: string,
  o: { clientId: string; clientSecret: string; code: string; redirectUri: string },
  fetcher: typeof fetch = fetch,
): Promise<User> {
  const token = await fetcher(new URL("/api/oauth2/token", base), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: o.code, redirect_uri: o.redirectUri, client_id: o.clientId, client_secret: o.clientSecret }),
  });
  if (!token.ok) throw new Error(`Discord token: ${token.status}`);
  const { access_token } = (await token.json()) as { access_token?: string };
  if (!access_token) throw new Error("Discord token: no access_token");
  const me = await fetcher(new URL("/api/users/@me", base), { headers: { authorization: `Bearer ${access_token}`, accept: "application/json" } });
  if (!me.ok) throw new Error(`Discord user: ${me.status}`);
  const u = (await me.json()) as { id?: string; username?: string; global_name?: string | null };
  if (typeof u.id !== "string") throw new Error("Discord user: no id");
  return { id: u.id, name: u.global_name || u.username || u.id };
}

/** A random state for the OAuth round trip. */
export function nonce(): string {
  return b64url(crypto.getRandomValues(new Uint8Array(18)));
}

/** Compares two secrets in time that does not depend on where they differ. */
export function sameSecret(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i % (x.length || 1)] ?? 0) ^ (y[i % (y.length || 1)] ?? 0);
  return diff === 0 && x.length > 0;
}
