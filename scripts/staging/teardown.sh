#!/usr/bin/env bash

# SPDX-FileCopyrightText: 2026 4rtofl
#
# SPDX-License-Identifier: MPL-2.0

# Takes a pull request's stage down (#614, #623): from the front desk (the entry Worker), and its builds from R2
# (pr/<number>/). Run by .github/workflows/staging.yml, which has the keys. Doing it twice does nothing more: the
# status `staging` changes only when something was up, and the bot's comment (#664) only while it shows the link (so a
# comment that an earlier run failed to rewrite is put right).
#
#   scripts/staging/teardown.sh <pr> <head sha> <reason>
#
# Environment: AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, R2_ENDPOINT, BUCKET (R2); NOTIFY, URL (the Worker);
# GH_TOKEN, GITHUB_REPOSITORY (the status and the comment).
set -euo pipefail
pr=${1:?pr}
sha=${2:?sha}
reason=${3:-}
dir=$(cd "$(dirname "$0")" && pwd)

removed=$(curl -fsS -X DELETE -H "authorization: Bearer $NOTIFY" "${URL%/}/_staging/api/deployments/$pr" | jq -r .removed)
builds=$(aws s3 ls "s3://$BUCKET/pr/$pr/" --recursive --endpoint-url "$R2_ENDPOINT" | wc -l || true)
if [ "$builds" -gt 0 ]; then
  aws s3 rm "s3://$BUCKET/pr/$pr/" --recursive --endpoint-url "$R2_ENDPOINT" --only-show-errors
fi
echo "#$pr: removed from the front desk: $removed; builds removed from R2: $builds"
if [ "$removed" = "true" ] || [ "$builds" -gt 0 ]; then
  node "$dir/main.ts" status "$sha" success "検証ステージを破棄した：$reason"
fi
node "$dir/main.ts" comment "$pr" down "$reason"
