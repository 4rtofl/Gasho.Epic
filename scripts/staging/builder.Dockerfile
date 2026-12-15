# SPDX-FileCopyrightText: 2026 4rtofl
#
# SPDX-License-Identifier: MPL-2.0

# The tools scripts/staging/build.sh needs, for building on a machine without them (README の「手元で試す」):
#
#   docker build -t gasho-staging-builder -f scripts/staging/builder.Dockerfile scripts/staging
#   docker run --rm -e NODE_AUTH_TOKEN -v "$PWD:/src" -w /src gasho-staging-builder scripts/staging/build.sh out/staging
#
# NODE_AUTH_TOKEN: a token that reads packages (read:packages; gh auth token, say), for Gasho.Plugins' SDK
# (@4rtofl/gasho-plugin-sdk, a private package of GitHub Packages). `-e NODE_AUTH_TOKEN` passes it from the environment,
# not on the command line; build.sh gives it to scripts/staging/plugins-deps.sh alone. Without it the build has no plugins.
# Nothing of it is kept in the image.
#
# CI does not use it: the workflow sets the same tools up on the runner.
FROM golang:1.27-bookworm AS go
FROM node:24-bookworm AS node

FROM rust:1.91-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends musl-tools && rm -rf /var/lib/apt/lists/*
COPY --from=go /usr/local/go /usr/local/go
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx
ENV PATH=/usr/local/go/bin:$PATH GOTOOLCHAIN=auto
RUN git config --system --add safe.directory '*'
