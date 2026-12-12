// The version the stage's gasho-daemon, gasho-hub and gasho-web say they are (#685): the first release of the series in
// the pull request's versions.json (1.80 → 1.80.0), whether or not the pull request raises it. build.sh builds with it.
//
//   node scripts/staging/version.ts   prints it

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseVersions, VERSIONS } from "../epic/plan.ts";

/** The version for the text of versions.json. */
export const stageVersion = (versions: string) => `${parseVersions(versions).series}.0`;

if (import.meta.main) console.log(stageVersion(readFileSync(join(resolve(import.meta.dirname, "../.."), VERSIONS), "utf8")));
