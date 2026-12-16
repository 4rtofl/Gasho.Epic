#!/usr/bin/env bash

# SPDX-FileCopyrightText: 2026 4rtofl
#
# SPDX-License-Identifier: MPL-2.0

# The slot's container (#614, #623): takes the pull request's build (bundle.tar.gz, made by scripts/staging/build.sh)
# and runs gasho-hub, gasho-web and gasho-daemon with its mock agents, behind one port (Caddy, :8080).
#
# - The build comes from http://builds.internal/bundle.tar.gz: the slot's Durable Object answers that host from R2
#   (pr/<number>/<sha>/), so the container needs no key and no way out. A file at /bundle/bundle.tar.gz is taken
#   first (docker run -v, to try it by hand).
# - Nothing of an AI: the daemon's agents are its mocks (GASHO_MOCK_AGENTS=1, Gasho.Daemon's docs/mock-agents.md). No
#   login, no key is put here.
# - The person is already let in by the Worker (Discord and the allow list). The browser is registered here, at the
#   start, with a code of `gasho-hub pair`, and Caddy puts its cookie on every request to gasho-hub, so nobody types a
#   code. gasho-hub also listens on :7742 for the Durable Object, which reads GET /staging/idle there; a person's
#   request never reaches :7742 (the Worker sends them to :8080 and answers /staging/* with 404 itself).
# - GET /web/update, which the settings read for the row of gasho-web, is answered by Caddy (#688). gasho-web would ask
#   gasho-hub at GASHO_HUB_URL whether the browser is registered: the stage's origin, which is out of the container's
#   reach. The answer is what the screen needs (Gasho.Web's WebUpdateInfo): its version, and that it is not updated from
#   here. Nothing else of gasho-web is answered for it: POST /web/update still reaches it, and is refused.
# - The plugins (#760) are those of the pull request's Gasho.Plugins, in the build (plugins/). gasho-hub reads the
#   catalog and the plugins' files with `gh release download`: the stage's gh (/usr/local/lib/gasho-staging/gh,
#   GASHO_GH_BIN) answers it from /opt/gasho/plugins, and says any other gh command does not reach GitHub. gasho-daemon is
#   given the same gh, so cloning from GitHub and a plugin's ctx.github say so too. A plugin's daemon part runs with the
#   image's node.
# - node is read once in the background at the start (#824): the whole of /usr/local/bin/node, then node -e 0. A
#   plugin's daemon part has 10 seconds to start before gasho-daemon gives it up (Gasho.Daemon's plugin_host.rs, READY),
#   and a container just woken reads its first node (about 120 MB) from a disk that has not read it yet, on 1/16 of a
#   vCPU: so the first plugin put in after a wake did not make it in time. Nothing waits for it, and it failing stops
#   nothing: a `staging: node …` line says how long it took, or that it failed.
# - Every start is new: the disk does not outlive a sleep. The daemon puts its sample conversations again.
#
# Environment (the Durable Object passes them): GASHO_STAGING_PR, GASHO_STAGING_SHA, GASHO_STAGING_ORIGIN (the
# stage's origin, which the screen reaches gasho-hub on).
set -euo pipefail

: "${GASHO_STAGING_PR:?}"
: "${GASHO_STAGING_ORIGIN:?}"
export GASHO_STAGING=1 GASHO_STAGING_PR
export HOME=/home/gasho XDG_RUNTIME_DIR=/tmp/run XDG_DATA_HOME=/home/gasho/.local/share XDG_CACHE_HOME=/home/gasho/.cache
export SHELL=/bin/bash
mkdir -p "$HOME/work" "$XDG_RUNTIME_DIR" /opt/gasho
chmod 700 "$XDG_RUNTIME_DIR"

log() { echo "staging: $*"; }

# ---- node, read once in the background ----
warm_node() {
  local start=${EPOCHREALTIME/./} ok=0 us
  cat /usr/local/bin/node >/dev/null && /usr/local/bin/node -e 0 && ok=1
  us=$(( ${EPOCHREALTIME/./} - start ))
  local took="$(( us / 1000000 )).$(printf '%02d' $(( us / 10000 % 100 )))s"
  if [ "$ok" = 1 ]; then log "node read in $took"; else log "could not read node ($took): a plugin's daemon part may be slow to start"; fi
}
warm_node &

# ---- The build ----
if [ -f /bundle/bundle.tar.gz ]; then
  cp /bundle/bundle.tar.gz /tmp/bundle.tar.gz
else
  for i in $(seq 1 30); do
    curl -fsS -o /tmp/bundle.tar.gz http://builds.internal/bundle.tar.gz && break
    log "the build is not there yet ($i)"
    sleep 2
  done
fi
tar -C /opt/gasho -xzf /tmp/bundle.tar.gz
rm -f /tmp/bundle.tar.gz
if [ -n "${GASHO_STAGING_SHA:-}" ] && ! grep -q "\"sha\": \"$GASHO_STAGING_SHA\"" /opt/gasho/manifest.json; then
  log "the build is not of $GASHO_STAGING_SHA: $(cat /opt/gasho/manifest.json)"
  exit 1
fi
log "build: $(cat /opt/gasho/manifest.json)"
if [ -f /opt/gasho/plugins/.unavailable ]; then log "no plugins: $(cat /opt/gasho/plugins/.unavailable)"; fi

# ---- gasho-hub ----
export GASHO_HUB_ENV=off GASHO_WEB_ENV=off GASHO_LATEST_CHECK=off
export GASHO_DB="$HOME/hub.db"
export GASHO_GH_BIN=/usr/local/lib/gasho-staging/gh
# Only the Worker reaches the container: its requests come from addresses that are not a LAN's.
export GASHO_ALLOW_NETS="0.0.0.0/0,::/0"
GASHO_HUB_HOST=0.0.0.0 GASHO_HUB_PORT=7742 GASHO_WEB_PORT=7740 /opt/gasho/hub/gasho-hub start &
hub=$!
for _ in $(seq 1 100); do curl -fsS -o /dev/null http://127.0.0.1:7742/api/health && break; sleep 0.2; done
code() { /opt/gasho/hub/gasho-hub pair | sed -n 's/^registration code: //p'; }

# ---- gasho-web ----
GASHO_WEB_HOST=127.0.0.1 GASHO_WEB_PORT=7740 GASHO_HUB_URL="$GASHO_STAGING_ORIGIN" GASHO_WEB_DIST=/opt/gasho/web/web /opt/gasho/web/gasho-web start &
web=$!

# ---- gasho-daemon, with the mock agents ----
/opt/gasho/daemon/gasho-daemon register --server http://127.0.0.1:7742 --code "$(code)" --name "PR #$GASHO_STAGING_PR"
GASHO_MOCK_AGENTS=1 GASHO_MOCK_AGENTS_FOLDER="$HOME/work" GASHO_HIBERNATE=off \
  /opt/gasho/daemon/gasho-daemon run &
daemon=$!

# ---- The browser ----
cookie=$(curl -fsS -D - -o /dev/null -H 'content-type: application/json' -H 'origin: http://127.0.0.1:7742' \
  -d "{\"code\":\"$(code)\",\"kind\":\"browser\",\"name\":\"staging\"}" \
  http://127.0.0.1:7742/api/pair | tr -d '\r' | sed -n 's/^[Ss]et-[Cc]ookie: \(gasho_device=[^;]*\).*/\1/p')
[ -n "$cookie" ] || { log "could not register the browser"; exit 1; }

# ---- One port ----
web_update="{\"version\":\"$(/opt/gasho/web/gasho-web version)\",\"canUpdate\":false,\"reason\":\"検証ステージなので、ここからは更新できません。\"}"
cat >/tmp/Caddyfile <<EOF
{
	admin off
	auto_https off
	persist_config off
}
:8080 {
	@hub path /api /api/* /ws /ws/* /plugins/* /media/*
	handle @hub {
		reverse_proxy 127.0.0.1:7742 {
			header_up Cookie "$cookie"
		}
	}
	@webUpdate {
		method GET
		path /web/update
	}
	handle @webUpdate {
		header Content-Type application/json
		header Cache-Control no-store
		respond \`$web_update\` 200
	}
	handle {
		reverse_proxy 127.0.0.1:7740
	}
}
EOF
caddy run --config /tmp/Caddyfile --adapter caddyfile &
caddy=$!
log "ready: PR #$GASHO_STAGING_PR on :8080"

# One of the four stopping stops the container: the Durable Object starts it again on the next request. Only those four:
# the reading of node is a job too, and it ending must not stop the stage.
trap 'kill $(jobs -p) 2>/dev/null; exit 0' TERM INT
wait -n "$hub" "$web" "$daemon" "$caddy" || true
log "a process stopped"
kill $(jobs -p) 2>/dev/null || true
exit 1
