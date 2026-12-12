#!/usr/bin/env bash
# Builds what an Epic pull request's stage runs (#614, #623): gasho-daemon (with its mock agents), gasho-hub and gasho-web
# with the screen, from the commits the pull request's submodules point to, and packs them into one tarball for R2
# (pr/<number>/<sha>/bundle.tar.gz). infra/staging/container/entrypoint.sh unpacks it.
#
#   scripts/staging/build.sh <out folder> [<pr> <sha>]
#
# Each repository builds itself with its own scripts/next-release.ts: a release of the commit under the version it is
# given, built as its release builds (scripts/native.ts. Gasho.Daemon: musl, linked statically; Gasho.Hub and Gasho.Web:
# Go with CGO off) from a copy of the source, so that the submodules' working trees are never written to, and a change to
# how one builds needs no change here. The version is <series>.0 of versions.json (version.ts): the source has an old one
# (a release writes its own and does not commit it), and gasho-hub keeps every Beta feature off for a gasho-daemon or a
# gasho-web older than what the feature requires (#685).
# Needs: the submodules Gasho.Daemon, Gasho.Hub and Gasho.Web checked out; cargo and rustup (Gasho.Daemon's
# rust-toolchain.toml), musl-tools, Go (Gasho.Hub's and Gasho.Web's go/go.mod) and Node 24.
#
# No secret is used or needed: the CI job that runs this runs the pull request's code.
#
# The tarball:
#   daemon/gasho-daemon, daemon/gasho-terminal-host, daemon/claude-plugin/
#   hub/gasho-hub
#   web/gasho-web, web/web/ (the screen)
#   manifest.json  {pr, sha, version, commits: {Gasho.Daemon, Gasho.Hub, Gasho.Web}, builtAt}
set -euo pipefail

out=${1:?usage: build.sh <out folder> [<pr> <sha>]}
pr=${2:-0}
sha=${3:-$(git rev-parse HEAD)}
root=$(cd "$(dirname "$0")/../.." && pwd)
platform=linux-x64
mkdir -p "$out"
out=$(cd "$out" && pwd)
version=$(node "$root/scripts/staging/version.ts")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
stage=$work/bundle

commit() { git -C "$root/$1" rev-parse HEAD 2>/dev/null || echo unknown; }

# The release of Gasho.<Name> under $version, unpacked into $stage/<name>.
release() {
  (cd "$root/$1" && node scripts/next-release.ts "$version" --platform "$platform" --out "$work/$2")
  mkdir -p "$stage/$2"
  tar -C "$stage/$2" -xzf "$work/$2/$version/gasho-$2-$platform.tar.gz"
}

echo "version: $version"

echo "::group::Gasho.Daemon"
release Gasho.Daemon daemon
echo "::endgroup::"

echo "::group::Gasho.Hub"
release Gasho.Hub hub
echo "::endgroup::"

echo "::group::Gasho.Web"
(cd "$root/Gasho.Web" && npm ci --no-audit --no-fund && GASHO_WEB_BUILD="staging-pr$pr-${sha:0:12}" npm run web:build)
release Gasho.Web web
echo "::endgroup::"

cat >"$stage/manifest.json" <<EOF
{"pr": $pr, "sha": "$sha", "version": "$version", "commits": {"Gasho.Daemon": "$(commit Gasho.Daemon)", "Gasho.Hub": "$(commit Gasho.Hub)", "Gasho.Web": "$(commit Gasho.Web)"}, "builtAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"}
EOF
tar -C "$stage" -czf "$out/bundle.tar.gz" .
cp "$stage/manifest.json" "$out/manifest.json"
ls -l "$out"
