import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { stageVersion } from "./version.ts";

const ROOT = resolve(import.meta.dirname, "../..");
const SHA = "f".repeat(40);

describe("stageVersion", () => {
  it("is the first release of the series", () => {
    assert.equal(stageVersion('{"series": "1.80", "issue": 647}'), "1.80.0");
    assert.equal(stageVersion('{"series": "2.0", "issue": 1}'), "2.0.0");
    assert.throws(() => stageVersion('{"series": "1.80.0", "issue": 647}'), /series/);
  });
});

/** A repository's next-release.ts in small: the release has one program, which holds the version it was built under. */
const nextRelease = (name: string) => `
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
const [version, , platform, , out] = process.argv.slice(2);
const dir = \`\${out}/\${version}\`;
mkdirSync(dir, { recursive: true });
writeFileSync(\`\${dir}/gasho-${name}\`, version);
execFileSync("tar", ["-czf", \`\${dir}/gasho-${name}-\${platform}.tar.gz\`, "-C", dir, "gasho-${name}"]);
`;

describe("build.sh", () => {
  it("builds the three under the version of the series, and says it in manifest.json", () => {
    const root = mkdtempSync(join(tmpdir(), "gasho-staging-build-"));
    try {
      for (const f of ["scripts/staging/build.sh", "scripts/staging/version.ts", "scripts/epic/plan.ts"]) cpSync(join(ROOT, f), join(root, f));
      writeFileSync(join(root, "package.json"), '{"type": "module"}');
      writeFileSync(join(root, "versions.json"), '{"series": "1.80", "issue": 647}');
      for (const [repo, name] of [["Gasho.Daemon", "daemon"], ["Gasho.Hub", "hub"], ["Gasho.Web", "web"]]) {
        mkdirSync(join(root, repo, "scripts"), { recursive: true });
        writeFileSync(join(root, repo, "scripts/next-release.ts"), nextRelease(name));
      }
      // The screen is built with npm: here, one that does nothing.
      mkdirSync(join(root, "bin"));
      writeFileSync(join(root, "bin/npm"), "#!/bin/sh\n");
      chmodSync(join(root, "bin/npm"), 0o755);

      execFileSync(join(root, "scripts/staging/build.sh"), [join(root, "out"), "648", SHA], {
        env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}` },
        stdio: "pipe",
      });

      const manifest = JSON.parse(readFileSync(join(root, "out/manifest.json"), "utf8"));
      assert.deepEqual([manifest.pr, manifest.sha, manifest.version], [648, SHA, "1.80.0"]);
      const unpacked = join(root, "unpacked");
      mkdirSync(unpacked);
      execFileSync("tar", ["-C", unpacked, "-xzf", join(root, "out/bundle.tar.gz")]);
      for (const name of ["daemon", "hub", "web"]) assert.equal(readFileSync(join(unpacked, name, `gasho-${name}`), "utf8"), "1.80.0");
      assert.ok(existsSync(join(unpacked, "manifest.json")));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
