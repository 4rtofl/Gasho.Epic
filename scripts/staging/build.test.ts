// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// scripts/staging/build.sh, run on a made-up checkout: each repository's own scripts are stand-ins that write what the
// real ones write, and npm is a stand-in that says what it was called with. What it packs is what the container unpacks.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";

const repository = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, repository), "utf8");

const made: string[] = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** A program that says `version` when run with the argument `version`. */
const says = (version: string) => `#!/bin/sh\\necho ${version}\\n`;
/** A scripts/native.ts that writes `files` into native/linux-x64/. */
const native = (files: Record<string, string>) => `import fs from "node:fs";
fs.mkdirSync("native/linux-x64", { recursive: true });
${Object.entries(files)
  .map(([name, text]) => `fs.writeFileSync("native/linux-x64/${name}", "${text}", { mode: 0o755 });`)
  .join("\n")}
`;

interface Built {
  status: number | null;
  log: string;
  /** The tarball's files, unpacked. */
  bundle: string;
  /**
   * What npm was called with, one call a line: the folder, the arguments, and that it had NODE_AUTH_TOKEN, or cargo's
   * settings of the release profile, when it had.
   */
  npm: string[];
}

/** Runs build.sh on a made-up checkout. `npmFails`: the npm command of Gasho.Plugins that fails. */
function build({ npmFails = "", env = {} }: { npmFails?: string; env?: Record<string, string> } = {}): Built {
  const dir = mkdtempSync(join(tmpdir(), "staging-build-"));
  made.push(dir);
  const root = join(dir, "root");
  const write = (path: string, text: string, mode = 0o644) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text, { mode });
  };
  mkdirSync(join(root, "scripts/staging"), { recursive: true });
  copyFileSync(new URL("scripts/staging/build.sh", repository), join(root, "scripts/staging/build.sh"));
  chmodSync(join(root, "scripts/staging/build.sh"), 0o755);
  write("scripts/staging/version.ts", 'console.log("Gasho.Daemon=1.2.0\\nGasho.Hub=1.2.1\\nGasho.Web=1.2.2");');

  for (const repo of ["Gasho.Daemon", "Gasho.Hub", "Gasho.Web", "Gasho.Plugins"]) write(`${repo}/package.json`, '{ "type": "module" }');
  write("Gasho.Daemon/scripts/native.ts", native({ "gasho-daemon": says("1.2.0"), "gasho-terminal-host": says("1.2.0") }));
  write("Gasho.Daemon/claude-plugin/plugin.json", "{}");
  // As Gasho.Hub's: plugin-host.ts builds gasho-plugin-host from Gasho.Daemon's checkout into a folder, and native.ts
  // puts the one GASHO_PLUGIN_HOST names beside gasho-hub.
  write(
    "Gasho.Hub/scripts/plugin-host.ts",
    `import fs from "node:fs";
const [command, platform, daemon, out] = process.argv.slice(2);
if (command !== "build" || platform !== "linux-x64" || !fs.existsSync(daemon + "/scripts/native.ts")) process.exit(2);
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(out + "/gasho-plugin-host", "built from Gasho.Daemon", { mode: 0o755 });
`,
  );
  write(
    "Gasho.Hub/scripts/native.ts",
    `${native({ "gasho-hub": says("1.2.1") })}if (process.env.GASHO_PLUGIN_HOST) fs.copyFileSync(process.env.GASHO_PLUGIN_HOST, "native/linux-x64/gasho-plugin-host");\n`,
  );
  write("Gasho.Web/scripts/native.ts", native({ "gasho-web": says("1.2.2") }));
  write("Gasho.Web/apps/web/dist/index.html", "the screen");
  write(
    "Gasho.Plugins/scripts/release.ts",
    `import fs from "node:fs";
const [command, out] = process.argv.slice(2);
if (command !== "pack") process.exit(2);
for (const [file, text] of [["catalog/catalog.json", "{}"], ["git-v2.0.0/git-2.0.0.tgz", "git"]]) {
  fs.mkdirSync(out + "/" + file.split("/")[0], { recursive: true });
  fs.writeFileSync(out + "/" + file, text);
}
`,
  );

  const bin = join(dir, "bin");
  mkdirSync(bin);
  const calls = join(dir, "npm.txt");
  writeFileSync(
    join(bin, "npm"),
    `#!/bin/sh
here=$(basename "$PWD")
echo "$here: $*\${NODE_AUTH_TOKEN:+ (with a token)}\${CARGO_PROFILE_RELEASE_LTO:+ (lto)}\${CARGO_PROFILE_RELEASE_CODEGEN_UNITS:+ (codegen-units)}" >>"${calls}"
if [ -n "${npmFails}" ] && [ "$here" = Gasho.Plugins ]; then case "$*" in "${npmFails}"*) exit 1 ;; esac; fi
exit 0
`,
    { mode: 0o755 },
  );
  // Not the environment of this run: a token of the one who runs the tests must not make a build pass.
  const { NODE_AUTH_TOKEN: _, ...rest } = process.env;
  const run = spawnSync("bash", [join(root, "scripts/staging/build.sh"), join(dir, "out"), "7", "a".repeat(40)], {
    cwd: root,
    encoding: "utf8",
    env: { ...rest, PATH: `${bin}:${process.env.PATH}`, ...env },
  });
  const bundle = join(dir, "bundle");
  mkdirSync(bundle);
  if (run.status === 0) execFileSync("tar", ["-C", bundle, "-xzf", join(dir, "out/bundle.tar.gz")]);
  return { status: run.status, log: run.stdout + run.stderr, bundle, npm: existsSync(calls) ? readFileSync(calls, "utf8").trimEnd().split("\n") : [] };
}

describe("build.sh", () => {
  for (const [where, env] of [
    ["by hand", { GITHUB_ACTIONS: "" }],
    ["in CI", { GITHUB_ACTIONS: "true" }],
  ] as const) {
    it(`packs the plugins with no token, ${where}`, () => {
      const b = build({ env });
      assert.equal(b.status, 0, b.log);
      assert.equal(JSON.parse(readFileSync(join(b.bundle, "manifest.json"), "utf8")).plugins, true, b.log);
      assert.equal(existsSync(join(b.bundle, "plugins/.unavailable")), false);
      assert.equal(readFileSync(join(b.bundle, "plugins/catalog/catalog.json"), "utf8"), "{}");
      assert.equal(readFileSync(join(b.bundle, "plugins/git-v2.0.0/git-2.0.0.tgz"), "utf8"), "git");
      const plugins = b.npm.filter((c) => c.startsWith("Gasho.Plugins:"));
      assert.match(plugins[0]!, /^Gasho\.Plugins: ci\b/, "it installs the dependencies itself");
      assert.ok(plugins.includes("Gasho.Plugins: run build"), plugins.join("\n"));
    });
  }

  it("builds the components as a release does, without the lighter profile CI builds the programs with", () => {
    const b = build({ env: { CARGO_PROFILE_RELEASE_LTO: "false", CARGO_PROFILE_RELEASE_CODEGEN_UNITS: "16" } });
    assert.equal(b.status, 0, b.log);
    assert.ok(b.npm.includes("Gasho.Plugins: run build"), b.npm.join("\n"));
  });

  it("puts gasho-plugin-host, which runs the plugins' hub parts, beside gasho-hub", () => {
    const b = build();
    assert.equal(b.status, 0, b.log);
    assert.equal(readFileSync(join(b.bundle, "hub/gasho-plugin-host"), "utf8"), "built from Gasho.Daemon");
    assert.equal(existsSync(join(b.bundle, "hub/gasho-hub")), true);
  });

  for (const [npmFails, why] of [
    ["ci", /依存を入れられませんでした/],
    ["run build", /のビルドに失敗しました/],
  ] as const) {
    it(`goes on without the plugins, saying why, when their \`npm ${npmFails}\` fails`, () => {
      const b = build({ npmFails });
      assert.equal(b.status, 0, b.log);
      assert.equal(JSON.parse(readFileSync(join(b.bundle, "manifest.json"), "utf8")).plugins, false);
      assert.match(readFileSync(join(b.bundle, "plugins/.unavailable"), "utf8"), why);
      assert.doesNotMatch(readFileSync(join(b.bundle, "plugins/.unavailable"), "utf8"), /SDK|トークン/);
      assert.match(b.log, /::warning title=検証ステージのプラグイン::/);
    });
  }
});

describe("the stage's build and image", () => {
  it("are given no token of GitHub Packages", () => {
    assert.equal(existsSync(new URL("scripts/staging/plugins-deps.sh", repository)), false);
    for (const path of [".github/workflows/staging-build.yml", "scripts/staging/build.sh", "scripts/staging/builder.Dockerfile"]) {
      assert.doesNotMatch(read(path), /NODE_AUTH_TOKEN|packages: read|npm\.pkg\.github\.com|gasho-plugin-sdk/, path);
    }
  });

  it("take the plugins' components and pictures to gasho-hub, not to gasho-web", () => {
    const hub = /^\t@hub path (.+)$/m.exec(read("infra/staging/container/entrypoint.sh"))?.[1]?.split(" ") ?? [];
    for (const path of ["/plugins/*", "/plugin-assets/*"]) assert.ok(hub.includes(path), `${path}: ${hub.join(" ")}`);
  });

  it("have no Node.js in the container: the plugins are components", () => {
    // The lines that do something, without the comments.
    const code = (path: string) => read(path).split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
    for (const path of ["infra/staging/container/Dockerfile", "infra/staging/container/entrypoint.sh"]) {
      assert.doesNotMatch(code(path), /\bnode\b/i, path);
    }
  });
});
