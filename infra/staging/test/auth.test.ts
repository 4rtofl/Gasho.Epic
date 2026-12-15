// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { allowList, authorizeUrl, cookies, discordUser, safeReturn, sameSecret, sessionUser, sessionValue, sign, verify } from "../src/auth.ts";

const SECRET = "s3cret-for-tests";

describe("allowList", () => {
  it("takes Discord user IDs split by commas, spaces or lines", () => {
    assert.deepEqual([...allowList("123456789012345678, 234567890123456789\n345678901234567890")], ["123456789012345678", "234567890123456789", "345678901234567890"]);
    assert.deepEqual([...allowList("alice, 12, 123456789012345678")], ["123456789012345678"]);
    assert.equal(allowList(undefined).size, 0);
  });
});

describe("sign and verify", () => {
  it("round-trips while exp is ahead", async () => {
    const v = await sign(SECRET, { a: 1, exp: 100 });
    assert.deepEqual(await verify(SECRET, v, 99), { a: 1, exp: 100 });
    assert.equal(await verify(SECRET, v, 100), undefined);
  });
  it("refuses another secret, a changed payload and junk", async () => {
    const v = await sign(SECRET, { a: 1, exp: 100 });
    assert.equal(await verify("other", v, 0), undefined);
    const [body, mac] = v.split(".");
    const forged = btoa(JSON.stringify({ a: 2, exp: 100 })).replace(/=+$/, "");
    assert.equal(await verify(SECRET, `${forged}.${mac}`, 0), undefined);
    assert.equal(await verify(SECRET, `${body}.${mac}.x`, 0), undefined);
    assert.equal(await verify(SECRET, "nope", 0), undefined);
    assert.equal(await verify("", v, 0), undefined);
  });
});

describe("sessionUser", () => {
  const user = { id: "123456789012345678", name: "rg" };
  it("is the user while the ID is in the allow list", async () => {
    const v = await sessionValue(SECRET, user, 0);
    assert.deepEqual(await sessionUser(SECRET, v, new Set([user.id]), 1), user);
    assert.equal(await sessionUser(SECRET, v, new Set(), 1), undefined);
  });
  it("does not take the OAuth state cookie for a session", async () => {
    const v = await sign(SECRET, { kind: "state", id: user.id, name: user.name, exp: 100 });
    assert.equal(await sessionUser(SECRET, v, new Set([user.id]), 1), undefined);
  });
});

describe("safeReturn", () => {
  it("keeps paths of this site only", () => {
    assert.equal(safeReturn("/123/"), "/123/");
    assert.equal(safeReturn("//evil.example/"), "/");
    assert.equal(safeReturn("/\\evil.example"), "/");
    assert.equal(safeReturn("https://evil.example/"), "/");
    assert.equal(safeReturn(null), "/");
  });
});

describe("cookies", () => {
  it("reads a Cookie header", () => {
    assert.deepEqual(cookies("a=1; gasho_staging=x.y"), { a: "1", gasho_staging: "x.y" });
    assert.deepEqual(cookies(null), {});
  });
});

describe("sameSecret", () => {
  it("compares whole secrets", () => {
    assert.equal(sameSecret("abc", "abc"), true);
    assert.equal(sameSecret("abc", "abd"), false);
    assert.equal(sameSecret("abc", "abcd"), false);
    assert.equal(sameSecret("", ""), false);
  });
});

describe("Discord", () => {
  it("asks for identify only", () => {
    const u = new URL(authorizeUrl("https://discord.com", "cid", "https://stage.example/auth/callback", "st"));
    assert.equal(u.pathname, "/oauth2/authorize");
    assert.equal(u.searchParams.get("scope"), "identify");
    assert.equal(u.searchParams.get("state"), "st");
  });
  it("trades the code for the user", async () => {
    const calls: string[] = [];
    const fake = (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith("/api/oauth2/token")) return Response.json({ access_token: "t" });
      return Response.json({ id: "123456789012345678", username: "rg", global_name: "RG" });
    }) as typeof fetch;
    const u = await discordUser("https://discord.com", { clientId: "c", clientSecret: "s", code: "x", redirectUri: "r" }, fake);
    assert.deepEqual(u, { id: "123456789012345678", name: "RG" });
    assert.deepEqual(calls, ["https://discord.com/api/oauth2/token", "https://discord.com/api/users/@me"]);
  });
  it("throws when Discord refuses", async () => {
    const fake = (async () => new Response("no", { status: 401 })) as typeof fetch;
    await assert.rejects(discordUser("https://discord.com", { clientId: "c", clientSecret: "s", code: "x", redirectUri: "r" }, fake), /401/);
  });
});
