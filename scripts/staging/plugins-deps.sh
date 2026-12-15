#!/usr/bin/env bash

# SPDX-FileCopyrightText: 2026 4rtofl
#
# SPDX-License-Identifier: MPL-2.0

# Installs Gasho.Plugins' dependencies for the stage's build (#760), the one step that is given a token: the SDK
# (@4rtofl/gasho-plugin-sdk) is a private package of GitHub Packages, not on npmjs.
#
#   NODE_AUTH_TOKEN=<a token that reads packages> scripts/staging/plugins-deps.sh
#
# The token reaches npm.pkg.github.com and nothing else:
# - No script of a dependency runs (--ignore-scripts). build.sh runs them after, with no token (npm rebuild).
# - Gasho.Plugins' own .npmrc is set aside while it installs, and ours is used instead: an .npmrc of the commit could
#   send ${NODE_AUTH_TOKEN} to another registry or through a proxy. The token is in a user config of our own, for
#   //npm.pkg.github.com/ only.
# - The token is never printed, and the config holding it is removed when this ends.
#
# On success it leaves node_modules/.gasho-staging-deps, which build.sh looks for. It fails (not 0) when it cannot
# install; build.sh then goes on without the plugins.
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
plugins="$root/Gasho.Plugins"
: "${NODE_AUTH_TOKEN:?NODE_AUTH_TOKEN (a token that reads packages) is needed for @4rtofl/gasho-plugin-sdk}"

work=$(mktemp -d)
saved=""
cleanup() {
  if [ -n "$saved" ]; then mv -f "$saved" "$plugins/.npmrc"; fi
  rm -rf "$work"
}
trap cleanup EXIT

cat >"$work/userconfig" <<'EOF'
//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}
EOF
if [ -e "$plugins/.npmrc" ]; then
  saved="$work/npmrc.saved"
  mv "$plugins/.npmrc" "$saved"
fi
# What Gasho.Plugins' .npmrc says on main: the scope's registry, and stop on an older Node.js.
cat >"$plugins/.npmrc" <<'EOF'
@4rtofl:registry=https://npm.pkg.github.com
engine-strict=true
EOF

rm -f "$plugins/node_modules/.gasho-staging-deps"
(cd "$plugins" && npm ci --ignore-scripts --no-audit --no-fund --userconfig "$work/userconfig")
touch "$plugins/node_modules/.gasho-staging-deps"
