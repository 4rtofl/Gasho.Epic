// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// A small GitHub client shared by the bots in scripts/: REST, every page of a list, raw file text, and GraphQL. It counts
// the requests it makes and keeps what the last responses said about the rate limit (4rtofl/Gasho.Epic#91).

const API = process.env.GITHUB_API_URL ?? "https://api.github.com";

export function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

export class GitHubError extends Error {
  readonly status: number;
  /** GitHub refused the request because the token used up its rate limit (the hourly one or a secondary one). */
  readonly rateLimited: boolean;
  constructor(status: number, message: string, rateLimited = false) {
    super(message);
    this.status = status;
    this.rateLimited = rateLimited;
  }
}

export const isStatus = (e: unknown, ...statuses: number[]) => e instanceof GitHubError && statuses.includes(e.status);

export const isRateLimited = (e: unknown) => e instanceof GitHubError && e.rateLimited;

/**
 * Whether a refused response is the rate limit: 429, or 403 with no requests left or a body that says so (GitHub answers
 * a used-up limit, the hourly one or a secondary one, with 403 as often as with 429).
 */
export function rateLimitedResponse(status: number, remaining: string | null, body: string): boolean {
  if (status === 429) return true;
  return status === 403 && (remaining === "0" || /rate limit/i.test(body));
}

/** What the last response of a kind of limit (core, graphql, …) said. */
export interface RateLimit {
  limit: number;
  remaining: number;
  /** When the limit starts again, in seconds since the epoch. */
  reset: number;
}

export interface Usage {
  /** The requests made, answered or not. */
  calls: number;
  /** By the x-ratelimit-resource of the responses. */
  limits: Record<string, RateLimit>;
}

export interface GitHub {
  rest<T>(method: string, path: string, body?: unknown): Promise<T>;
  /** Every page of a list, 100 at a time. */
  all<T>(path: string): Promise<T[]>;
  /** A file's text through the contents API, or undefined if there is none. */
  text(path: string): Promise<string | undefined>;
  graphql<T>(query: string, variables?: Record<string, unknown>): Promise<T>;
  /** The requests made so far and the rate limits they left. */
  usage(): Usage;
}

export function github(token: string): GitHub {
  const usage: Usage = { calls: 0, limits: {} };

  async function request(method: string, path: string, body: unknown, accept: string): Promise<Response> {
    usage.calls++;
    const res = await fetch(API + path, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept,
        "x-github-api-version": "2022-11-28",
        "user-agent": "gasho-epic-bots",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const remaining = res.headers.get("x-ratelimit-remaining");
    const limit = Number(res.headers.get("x-ratelimit-limit"));
    if (remaining !== null && limit > 0) {
      usage.limits[res.headers.get("x-ratelimit-resource") ?? "core"] = { limit, remaining: Number(remaining), reset: Number(res.headers.get("x-ratelimit-reset")) };
    }
    if (!res.ok) {
      const text = await res.text();
      throw new GitHubError(res.status, `${method} ${path}: ${res.status} ${text.slice(0, 500)}`, rateLimitedResponse(res.status, remaining, text));
    }
    return res;
  }

  async function rest<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await request(method, path, body, "application/vnd.github+json");
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  return {
    rest,
    async all<T>(path: string): Promise<T[]> {
      const all: T[] = [];
      for (let page = 1; ; page++) {
        const sep = path.includes("?") ? "&" : "?";
        const items = await rest<T[]>("GET", `${path}${sep}per_page=100&page=${page}`);
        all.push(...items);
        if (items.length < 100) return all;
      }
    },
    async text(path: string): Promise<string | undefined> {
      try {
        return await (await request("GET", path, undefined, "application/vnd.github.raw+json")).text();
      } catch (e) {
        if (isStatus(e, 404)) return undefined;
        throw e;
      }
    },
    async graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
      const res = await rest<{ data?: T; errors?: { type?: string; message: string }[] }>("POST", "/graphql", { query, variables });
      if (res.errors?.length) {
        const message = `GraphQL: ${res.errors.map((e) => e.message).join("; ")}`;
        // GraphQL answers a used-up limit with 200 and an error of type RATE_LIMITED.
        if (res.errors.some((e) => e.type === "RATE_LIMITED")) throw new GitHubError(403, message, true);
        throw new Error(message);
      }
      return res.data as T;
    },
    usage: () => usage,
  };
}
