// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// A small GitHub client shared by the bots in scripts/: REST, every page of a list, raw file text, and GraphQL. It counts
// the requests it makes and keeps what the last responses said about the rate limit (4rtofl/Gasho.Epic#91); usageLines
// and reportUsage put them in the log and the job summary, by token (#966).

import { appendFileSync } from "node:fs";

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

export interface GraphQLIssue {
  type?: string;
  message: string;
  /** Where in the answer it stands: the names of the fields and the indexes of the lists. */
  path?: (string | number)[];
}

/** GraphQL answered with errors, and maybe with the rest of what was asked (data). */
export class GraphQLError extends Error {
  readonly errors: GraphQLIssue[];
  readonly data: unknown;
  constructor(errors: GraphQLIssue[], data: unknown) {
    super(`GraphQL: ${errors.map((e) => e.message).join("; ")}`);
    this.errors = errors;
    this.data = data;
  }
}

/** The path of the errors up to the sub-issue they are in: …, "subIssues", "nodes", its index. */
function subIssuePath(path: (string | number)[] | undefined): (string | number)[] | undefined {
  const i = (path ?? []).findIndex((p, i, all) => p === "subIssues" && all[i + 1] === "nodes" && typeof all[i + 2] === "number");
  return i < 0 ? undefined : path!.slice(0, i + 3);
}

/**
 * For the catch of a query that reads an issue's sub-issues (#1761): the answer without the sub-issues the token may not
 * read (one in a repository where the App is not installed), null in the list as GitHub leaves them, so that such a
 * sub-issue does not stop everything else. A sub-issue read in part is null too: what is missing of it is not known to
 * be missing. Throws any other error again.
 */
export function readableSubIssues<T>(e: unknown): T {
  const refused = e instanceof GraphQLError && e.data ? e.errors.map((x) => (x.type === "FORBIDDEN" || x.type === "NOT_FOUND" ? subIssuePath(x.path) : undefined)) : [undefined];
  if (refused.includes(undefined)) throw e;
  const { data } = e as GraphQLError;
  for (const path of refused as (string | number)[][]) {
    const nodes = path.slice(0, -1).reduce((at: any, p) => at?.[p], data);
    if (nodes) nodes[path.at(-1)!] = null;
  }
  return data as T;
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
      const res = await rest<{ data?: T; errors?: GraphQLIssue[] }>("POST", "/graphql", { query, variables });
      if (res.errors?.length) {
        const error = new GraphQLError(res.errors, res.data);
        // GraphQL answers a used-up limit with 200 and an error of type RATE_LIMITED.
        if (res.errors.some((e) => e.type === "RATE_LIMITED")) throw new GitHubError(403, error.message, true);
        throw error;
      }
      return res.data as T;
    },
    usage: () => usage,
  };
}

/** The lines that close a run's log and its job summary (#91): the API requests made and what was left of the limits. */
export function usageLines(clients: { name: string; usage: Usage }[]): string[] {
  const lines: string[] = [];
  for (const { name, usage } of clients) {
    const limits = Object.entries(usage.limits)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([resource, l]) => `${resource} ${l.remaining}/${l.limit} left until ${new Date(l.reset * 1000).toISOString().slice(11, 16)} UTC`);
    lines.push(`${name}: ${usage.calls} API request(s)${limits.length ? `; ${limits.join(", ")}` : ""}`);
  }
  return lines;
}

/**
 * Which token GH_TOKEN is, for the usage lines: GH_TOKEN_NAME as the workflow names it (GITHUB_TOKEN, an App's), or
 * GH_TOKEN. The tokens look alike (ghs_…), and each counts against its own limit (#963).
 */
export const tokenName = () => process.env.GH_TOKEN_NAME || "GH_TOKEN";

/**
 * Puts the usage lines in the log and as a list in the job summary (GITHUB_STEP_SUMMARY), each after what (the command
 * that made the requests), so that the steps of a job that run a script several times read one list (#966).
 */
export function reportUsage(what: string, clients: { name: string; usage: Usage }[]) {
  const lines = usageLines(clients).map((l) => `${what}: ${l}`);
  for (const l of lines) console.log(`GitHub API: ${l}`);
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, lines.map((l) => `- ${l}\n`).join(""));
}
