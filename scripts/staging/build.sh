#!/usr/bin/env bash
# Builds what an Epic pull request's stage runs (#614, #623): gasho-daemon (with its mock agents), gasho-hub and gasho-web
# with the screen, from the commits the pull request's submodules point to, and packs them into one tarball for R2
# (pr/<number>/<sha>/bundle.tar.gz). infra/staging/container/entrypoint.sh unpacks it.
#
#   scripts/staging/build.sh <out folder> [<pr> <sha>]
#
# Each repository builds itself with its own scripts/native.ts, as its release does (Gasho.Daemon: musl, linked
# statically; Gasho.Hub and Gasho.Web: Go with CGO off), so that a change to how one builds needs no change here.
# Needs: the submodules Gasho.Daemon, Gasho.Hub and Gasho.Web checked out; cargo and rustup (Gasho.Daemon's
# rust-toolchain.toml), musl-tools, Go (Gasho.Hub's and Gasho.Web's go/go.mod) and Node 24.
#
# The programs say the version the pull request is released as (version.ts, #688), which it writes into the submodules'
# sources before they are built, without committing it: run by hand, that change stays in them. The build fails when a
# version cannot be decided or written, or when a built program says another one.
#
# No secret is used or needed: the CI job that runs this runs the pull request's code.
#
# The tarball:
#   daemon/gasho-daemon, daemon/gasho-terminal-host, daemon/claude-plugin/
#   hub/gasho-hub
#   web/gasho-web, web/web/ (the screen)
#   manifest.json  {pr, sha, commits: {Gasho.Daemon, Gasho.Hub, Gasho.Web}, versions: {the same}, builtAt}
set -euo pipefail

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

cat >"$stage/manifest.json" <<EOF
{"pr": $pr, "sha": "$sha", "commits": {"Gasho.Daemon": "$(commit Gasho.Daemon)", "Gasho.Hub": "$(commit Gasho.Hub)", "Gasho.Web": "$(commit Gasho.Web)"}, "versions": {"Gasho.Daemon": "$(version Gasho.Daemon)", "Gasho.Hub": "$(version Gasho.Hub)", "Gasho.Web": "$(version Gasho.Web)"}, "builtAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"}
EOF
tar -C "$stage" -czf "$out/bundle.tar.gz" .
cp "$stage/manifest.json" "$out/manifest.json"
ls -l "$out"
