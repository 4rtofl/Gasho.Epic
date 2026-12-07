// A small GitHub client shared by the bots in scripts/: REST, every page of a list, raw file text, and GraphQL.
// It counts its calls and keeps the rate limit GitHub last reported, and tells a rate-limit refusal (RateLimitError) from
// any other. By default it throws that at once, as any other error; a bot that would rather wait a little passes
// `maxWaitMs` (#87).

const API = process.env.GITHUB_API_URL ?? "https://api.github.com";

export function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

export class GitHubError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** GitHub refused the call for its rate limit; `resetAt` is when it lets the calls through again. */
export class RateLimitError extends GitHubError {
  readonly resetAt: Date;
  constructor(status: number, message: string, resetAt: Date) {
    super(status, message);
    this.resetAt = resetAt;
  }
}

export const isStatus = (e: unknown, ...statuses: number[]) => e instanceof GitHubError && statuses.includes(e.status);

/** How long to wait when GitHub does not say (its docs: at least a minute for a secondary rate limit). */
const DEFAULT_WAIT_MS = 60_000;

/**
 * Whether a response is a rate-limit refusal, and how long to wait: the primary limit (`x-ratelimit-remaining: 0`, back at
 * `x-ratelimit-reset`), a secondary limit (`retry-after` seconds, or only "rate limit" in the body), or GraphQL's
 * RATE_LIMITED error (`graphqlLimited`), which comes with status 200. Undefined for anything else, such as a 403 for a missing permission.
 */
export function rateLimitWait(
  status: number,
  headers: { get(name: string): string | null },
  body: string,
  nowMs: number,
  graphqlLimited = false,
): { waitMs: number; resetAt: Date } | undefined {
  if (status !== 403 && status !== 429 && !graphqlLimited) return undefined;
  const at = (ms: number) => ({ waitMs: Math.max(0, ms), resetAt: new Date(nowMs + Math.max(0, ms)) });
  const retryAfter = Number(headers.get("retry-after"));
  if (headers.get("retry-after") !== null && Number.isFinite(retryAfter)) return at(retryAfter * 1000);
  const reset = Number(headers.get("x-ratelimit-reset"));
  if (headers.get("x-ratelimit-remaining") === "0" && Number.isFinite(reset) && reset > 0) return at(reset * 1000 - nowMs + 1000);
  if (graphqlLimited || /rate limit/i.test(body)) return at(DEFAULT_WAIT_MS);
  return undefined;
}

export interface RateLimit {
  /** The pool GitHub counts the call in: core (REST), graphql, … */
  resource: string;
  limit: number;
  remaining: number;
  reset: Date;
}

export interface GitHubOptions {
  /** On a rate-limit refusal, wait and try again once if GitHub lets the calls through within this; else throw. Unset: throw at once. */
  maxWaitMs?: number;
}

export interface GitHub {
  rest<T>(method: string, path: string, body?: unknown): Promise<T>;
  /** Every page of a list, 100 at a time. */
  all<T>(path: string): Promise<T[]>;
  /** A file's text through the contents API, or undefined if there is none. */
  text(path: string): Promise<string | undefined>;
  graphql<T>(query: string, variables?: Record<string, unknown>): Promise<T>;
  /** The calls made so far (each try counts, as GitHub counts it). */
  readonly calls: { rest: number; graphql: number };
  /** The rate limit GitHub last reported, by resource. */
  readonly limits: ReadonlyMap<string, RateLimit>;
}

/** Whether a GraphQL answer is GitHub's RATE_LIMITED error. */
function graphqlRateLimited(text: string): boolean {
  try {
    return (JSON.parse(text)?.errors ?? []).some((e: { type?: string }) => e?.type === "RATE_LIMITED");
  } catch {
    return false;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function github(token: string, options: GitHubOptions = {}): GitHub {
  const maxWaitMs = options.maxWaitMs; // undefined: never wait, as before #87
  const calls = { rest: 0, graphql: 0 };
  const limits = new Map<string, RateLimit>();

  function note(res: Response) {
    const resource = res.headers.get("x-ratelimit-resource");
    const remaining = res.headers.get("x-ratelimit-remaining");
    if (!resource || remaining === null) return;
    limits.set(resource, {
      resource,
      limit: Number(res.headers.get("x-ratelimit-limit")),
      remaining: Number(remaining),
      reset: new Date(Number(res.headers.get("x-ratelimit-reset")) * 1000),
    });
  }

  /** One call; the body is read here, so a rate-limited GraphQL answer (status 200) is caught too. */
  async function request(method: string, path: string, body: unknown, accept: string, waited = false): Promise<string> {
    if (path === "/graphql") calls.graphql++;
    else calls.rest++;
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
    note(res);
    const text = await res.text();
    const limited = rateLimitWait(res.status, res.headers, res.ok ? "" : text, Date.now(), res.ok && path === "/graphql" && graphqlRateLimited(text));
    if (limited) {
      if (!waited && maxWaitMs !== undefined && limited.waitMs <= maxWaitMs) {
        console.log(`${method} ${path}: rate limited; waiting ${Math.ceil(limited.waitMs / 1000)}s and trying again`);
        await sleep(limited.waitMs);
        return request(method, path, body, accept, true);
      }
      throw new RateLimitError(res.status, `${method} ${path}: ${res.status} ${text.slice(0, 500)}`, limited.resetAt);
    }
    if (!res.ok) throw new GitHubError(res.status, `${method} ${path}: ${res.status} ${text.slice(0, 500)}`);
    return text;
  }

  async function rest<T>(method: string, path: string, body?: unknown): Promise<T> {
    const text = await request(method, path, body, "application/vnd.github+json");
    return (text ? JSON.parse(text) : undefined) as T;
  }

  return {
    rest,
    calls,
    limits,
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
        return await request("GET", path, undefined, "application/vnd.github.raw+json");
      } catch (e) {
        if (isStatus(e, 404)) return undefined;
        throw e;
      }
    },
    async graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
      const res = await rest<{ data?: T; errors?: { message: string }[] }>("POST", "/graphql", { query, variables });
      if (res.errors?.length) throw new Error(`GraphQL: ${res.errors.map((e) => e.message).join("; ")}`);
      return res.data as T;
    },
  };
}
