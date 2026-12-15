#!/usr/bin/env bash

# SPDX-FileCopyrightText: 2026 4rtofl
#
# SPDX-License-Identifier: MPL-2.0

# Builds what an Epic pull request's stage runs (#614, #623): gasho-daemon (with its mock agents), gasho-hub and gasho-web
# with the screen, and the plugins (#760), from the commits the pull request's submodules point to, and packs them into
# one tarball for R2 (pr/<number>/<sha>/bundle.tar.gz). infra/staging/container/entrypoint.sh unpacks it.
#
#   scripts/staging/build.sh <out folder> [<pr> <sha>]
#
# Each repository builds itself with its own scripts/native.ts, as its release does (Gasho.Daemon: musl, linked
# statically; Gasho.Hub and Gasho.Web: Go with CGO off), so that a change to how one builds needs no change here.
# Needs: the submodules Gasho.Daemon, Gasho.Hub, Gasho.Web and Gasho.Plugins checked out; cargo and rustup (Gasho.Daemon's
# rust-toolchain.toml), musl-tools, Go (Gasho.Hub's and Gasho.Web's go/go.mod) and Node 24.
#
# The plugins are what Gasho.Plugins' `node scripts/release.ts pack` writes (4rtofl/Gasho.Plugins#327), as its releases
# hold them: the container's gh answers gasho-hub's `gh release download` with them. Without them (a commit before
# `pack`, a failed install or build), the stage goes up with no plugin: a ::warning:: and plugins/.unavailable say why,
# and the plugins screen shows it.
#
# The programs say the version the pull request is released as (version.ts, #688), which it writes into the submodules'
# sources before they are built, without committing it: run by hand, that change stays in them. The build fails when a
# version cannot be decided or written, or when a built program says another one.
#
# No secret is used: the CI job that runs this runs the pull request's code. The one token is a read-only one for
# Gasho.Plugins' dependencies (the SDK is a private package of GitHub Packages), and only plugins-deps.sh sees it: CI runs
# that in a step of its own before this, and here NODE_AUTH_TOKEN (to build by hand) is taken out of the environment at
# the start and given to plugins-deps.sh alone.
#
# The tarball:
#   daemon/gasho-daemon, daemon/gasho-terminal-host, daemon/claude-plugin/
#   hub/gasho-hub
#   web/gasho-web, web/web/ (the screen)
#   plugins/catalog/catalog.json, plugins/<id>-v<version>/<id>-<version>.tgz (plugins/<release>/<file>), or
#     plugins/.unavailable (why there is none)
#   manifest.json  {pr, sha, commits: {Gasho.Daemon, Gasho.Hub, Gasho.Web, Gasho.Plugins},
#                   versions: {Gasho.Daemon, Gasho.Hub, Gasho.Web}, plugins: true/false, builtAt}
set -euo pipefail

plugin_token=${NODE_AUTH_TOKEN:-}
unset NODE_AUTH_TOKEN

out=${1:?usage: build.sh <out folder> [<pr> <sha>]}
pr=${2:-0}
sha=${3:-$(git rev-parse HEAD)}
root=$(cd "$(dirname "$0")/../.." && pwd)
platform=linux-x64
mkdir -p "$out"
out=$(cd "$out" && pwd)
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT

commit() { git -C "$root/$1" rev-parse HEAD 2>/dev/null || echo unknown; }

echo "::group::版"
versions=$(node "$root/scripts/staging/version.ts")
echo "$versions"
echo "::endgroup::"
version() { sed -n "s/^$1=//p" <<<"$versions"; }
# The program says the version written into its source.
check() {
  local said
  said=$("$2" version)
  [ -n "$said" ] && [ "$said" = "$(version "$1")" ] && return
  echo "::error title=検証ステージの版::$1 をビルドしたものの版が $said で、書き込んだ $(version "$1") と違う"
  exit 1
}

echo "::group::Gasho.Daemon"
(cd "$root/Gasho.Daemon" && node scripts/native.ts "$platform")
mkdir -p "$stage/daemon"
cp "$root/Gasho.Daemon/native/$platform/gasho-daemon" "$root/Gasho.Daemon/native/$platform/gasho-terminal-host" "$stage/daemon/"
cp -R "$root/Gasho.Daemon/claude-plugin" "$stage/daemon/"
check Gasho.Daemon "$stage/daemon/gasho-daemon"
echo "::endgroup::"

echo "::group::Gasho.Hub"
(cd "$root/Gasho.Hub" && node scripts/native.ts "$platform")
mkdir -p "$stage/hub"
cp "$root/Gasho.Hub/native/$platform/gasho-hub" "$stage/hub/"
check Gasho.Hub "$stage/hub/gasho-hub"
echo "::endgroup::"

echo "::group::Gasho.Web"
(cd "$root/Gasho.Web" && npm ci --no-audit --no-fund && GASHO_WEB_BUILD="staging-pr$pr-${sha:0:12}" npm run web:build && node scripts/native.ts "$platform")
mkdir -p "$stage/web"
cp "$root/Gasho.Web/native/$platform/gasho-web" "$stage/web/"
check Gasho.Web "$stage/web/gasho-web"
cp -R "$root/Gasho.Web/apps/web/dist" "$stage/web/web"
echo "::endgroup::"

echo "::group::Gasho.Plugins"
# Each says why there are no plugins, or nothing. None of them stops the build.
plugins_dir="$root/Gasho.Plugins"
plugins_short=$(commit Gasho.Plugins | cut -c1-7)
plugin_deps() {
  [ -f "$plugins_dir/node_modules/.gasho-staging-deps" ] && return
  # CI installs them in a step before this one (staging-build.yml), and gives this no token.
  if [ "${GITHUB_ACTIONS:-}" = true ]; then
    echo "Gasho.Plugins の依存を入れられませんでした（GitHub Packages の SDK を読めないなど。手順「Gasho.Plugins の依存」のログを見てください）"
    return
  fi
  if [ -z "$plugin_token" ]; then
    echo "Gasho.Plugins の依存を入れられませんでした（SDK を読むトークン NODE_AUTH_TOKEN がありません）"
    return
  fi
  NODE_AUTH_TOKEN=$plugin_token "$root/scripts/staging/plugins-deps.sh" >&2 \
    || echo "Gasho.Plugins の依存を入れられませんでした（GitHub Packages の SDK を読めないなど。ログを見てください）"
}
plugins_problem() {
  if [ ! -f "$plugins_dir/package.json" ]; then
    echo "Gasho.Plugins の submodule がありません"
    return
  fi
  # pack: 4rtofl/Gasho.Plugins#327. An older commit has none.
  if ! grep -qE "[\"'\`]pack[\"'\`]" "$plugins_dir/scripts/release.ts" 2>/dev/null; then
    echo "Gasho.Plugins のコミット $plugins_short に pack がありません（4rtofl/Gasho.Plugins#327 より前）"
    return
  fi
  local deps
  deps=$(plugin_deps)
  if [ -n "$deps" ]; then
    echo "$deps"
    return
  fi
  # The dependencies' scripts run here, with no token.
  if ! (cd "$plugins_dir" && npm rebuild >&2 && npm run build >&2); then
    echo "Gasho.Plugins のコミット $plugins_short のビルドに失敗しました"
    return
  fi
  # pack writes over what is in the folder: give it an empty one.
  rm -rf "$stage/plugins" && mkdir -p "$stage/plugins"
  if ! (cd "$plugins_dir" && node scripts/release.ts pack "$stage/plugins" >&2); then
    echo "Gasho.Plugins のコミット $plugins_short の pack に失敗しました"
    return
  fi
  [ -f "$stage/plugins/catalog/catalog.json" ] || echo "Gasho.Plugins の pack が catalog/catalog.json を書きませんでした"
}
plugins_why=$(plugins_problem)
if [ -n "$plugins_why" ]; then
  echo "::warning title=検証ステージのプラグイン::$plugins_why。プラグインなしで上げます"
  rm -rf "$stage/plugins"
  mkdir -p "$stage/plugins"
  echo "$plugins_why" >"$stage/plugins/.unavailable"
  plugins_ok=false
else
  ls -R "$stage/plugins"
  plugins_ok=true
fi
echo "::endgroup::"

cat >"$stage/manifest.json" <<EOF
{"pr": $pr, "sha": "$sha", "commits": {"Gasho.Daemon": "$(commit Gasho.Daemon)", "Gasho.Hub": "$(commit Gasho.Hub)", "Gasho.Web": "$(commit Gasho.Web)", "Gasho.Plugins": "$(commit Gasho.Plugins)"}, "versions": {"Gasho.Daemon": "$(version Gasho.Daemon)", "Gasho.Hub": "$(version Gasho.Hub)", "Gasho.Web": "$(version Gasho.Web)"}, "plugins": $plugins_ok, "builtAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"}
EOF
tar -C "$stage" -czf "$out/bundle.tar.gz" .
cp "$stage/manifest.json" "$out/manifest.json"
ls -l "$out"
