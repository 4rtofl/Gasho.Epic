// A small GitHub client shared by the bots in scripts/: REST, every page of a list, raw file text, and GraphQL.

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

export const isStatus = (e: unknown, ...statuses: number[]) => e instanceof GitHubError && statuses.includes(e.status);

export interface GitHub {
  rest<T>(method: string, path: string, body?: unknown): Promise<T>;
  /** Every page of a list, 100 at a time. */
  all<T>(path: string): Promise<T[]>;
  /** A file's text through the contents API, or undefined if there is none. */
  text(path: string): Promise<string | undefined>;
  graphql<T>(query: string, variables?: Record<string, unknown>): Promise<T>;
}

export function github(token: string): GitHub {
  async function request(method: string, path: string, body: unknown, accept: string): Promise<Response> {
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
    if (!res.ok) {
      const text = await res.text();
      throw new GitHubError(res.status, `${method} ${path}: ${res.status} ${text.slice(0, 500)}`);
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
      const res = await rest<{ data?: T; errors?: { message: string }[] }>("POST", "/graphql", { query, variables });
      if (res.errors?.length) throw new Error(`GraphQL: ${res.errors.map((e) => e.message).join("; ")}`);
      return res.data as T;
    },
  };
}
