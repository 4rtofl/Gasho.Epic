// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { lastRelease, nextVersion, stageVersions, writeVersion } from "./version.ts";

const refs = (...tags: string[]) => tags.map((t) => `${"a".repeat(40)}\trefs/tags/${t}\n`).join("");
const versions = (series: string) => JSON.stringify({ series, issue: 659 });
const TAGS: Record<string, string> = {
  "Gasho.Daemon": refs("daemon-v1.79.0", "daemon-v1.79.1"),
  "Gasho.Hub": refs("hub-v1.79.1", "hub-v1.79.0"),
  "Gasho.Web": refs("web-v1.79.0", "sdk-v2.0.0"),
};

describe("lastRelease", () => {
  it("orders by the numbers, not by the text", () => {
    assert.equal(lastRelease(refs("hub-v1.9.9", "hub-v1.79.10", "hub-v1.79.9"), "hub-v"), "1.79.10");
  });
  it("passes over other tags", () => {
    assert.equal(lastRelease(refs("web-v1.79.0", "web-v1.80.0-rc.1", "web-vnext", "sdk-v3.0.0", "hub-v1.81.0"), "web-v"), "1.79.0");
  });
  it("throws without a release", () => {
    assert.throws(() => lastRelease("", "web-v"), /no release/);
    assert.throws(() => lastRelease(refs("hub-v1.79.0"), "web-v"), /no release/);
  });
});

describe("nextVersion", () => {
  it("is <series>.0 for a newer series", () => {
    assert.equal(nextVersion("1.79.1", "1.80"), "1.80.0");
    assert.equal(nextVersion("1.79.1", "2.0"), "2.0.0");
    assert.equal(nextVersion("1.9.3", "1.10"), "1.10.0");
  });
  it("is z + 1 in the same series", () => {
    assert.equal(nextVersion("1.79.1", "1.79"), "1.79.2");
    assert.equal(nextVersion("1.79.9", "1.79"), "1.79.10");
  });
  it("throws for an older series", () => {
    assert.throws(() => nextVersion("1.80.0", "1.79"), /older/);
    assert.throws(() => nextVersion("2.0.0", "1.99"), /older/);
  });
});

describe("stageVersions", () => {
  it("gives every program <series>.0 when the pull request raises the series", () => {
    assert.deepEqual(stageVersions(versions("1.80"), (r) => TAGS[r]), { "Gasho.Daemon": "1.80.0", "Gasho.Hub": "1.80.0", "Gasho.Web": "1.80.0" });
  });
  it("gives each program its own next version when it does not", () => {
    assert.deepEqual(stageVersions(versions("1.79"), (r) => TAGS[r]), { "Gasho.Daemon": "1.79.2", "Gasho.Hub": "1.79.2", "Gasho.Web": "1.79.1" });
  });
  it("throws, naming the repository, when one cannot be decided", () => {
    assert.throws(() => stageVersions(versions("1.80"), (r) => (r === "Gasho.Web" ? "" : TAGS[r])), /^Error: Gasho\.Web: no release/);
    assert.throws(() => stageVersions(versions("1.78"), (r) => TAGS[r]), /^Error: Gasho\.Daemon: the series 1\.78 is older/);
    assert.throws(() => stageVersions("{}", (r) => TAGS[r]), /series/);
  });
});

describe("writeVersion", () => {
  const repo = (releaseTs: string) => {
    const dir = mkdtempSync(join(tmpdir(), "staging-version-"));
    mkdirSync(join(dir, "scripts"));
    writeFileSync(join(dir, "scripts/release.ts"), releaseTs);
    return dir;
  };
  it("runs the repository's own `release.ts apply` with the version in $PLAN", () => {
    const dir = repo(`import fs from "node:fs"; if (process.argv[2] === "apply") fs.writeFileSync("VERSION", JSON.parse(process.env.PLAN!).release.version);`);
    writeVersion(dir, "1.80.0");
    assert.equal(readFileSync(join(dir, "VERSION"), "utf8"), "1.80.0");
  });
  it("throws when it fails", () => {
    assert.throws(() => writeVersion(repo("process.exit(1);"), "1.80.0"));
  });
});
