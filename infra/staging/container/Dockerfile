# SPDX-FileCopyrightText: 2026 4rtofl
#
# SPDX-License-Identifier: MPL-2.0

# The slot's container (#614, #623). The image holds no Gasho program: entrypoint.sh takes the pull request's build at
# each start (from R2, through the slot's Durable Object), so one image serves every pull request and a new build
# needs no new image.
FROM caddy:2 AS caddy

FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git bash procps \
 && rm -rf /var/lib/apt/lists/*
COPY --from=caddy /usr/bin/caddy /usr/local/bin/caddy
# The stage's gh (#760): gasho-hub and gasho-daemon run it as GASHO_GH_BIN. Not on PATH.
COPY gh /usr/local/lib/gasho-staging/gh
COPY entrypoint.sh /entrypoint.sh
RUN chmod 755 /entrypoint.sh /usr/local/lib/gasho-staging/gh \
 && git config --system user.name "Gasho staging" \
 && git config --system user.email "staging@invalid" \
 && git config --system init.defaultBranch main
# 8080: the screen and gasho-hub, as the person sees them. 7742: gasho-hub, for the Durable Object (GET /staging/idle).
EXPOSE 8080 7742
ENTRYPOINT ["/entrypoint.sh"]
