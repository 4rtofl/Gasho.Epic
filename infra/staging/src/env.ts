// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The Worker's bindings and settings (wrangler.jsonc, and the secrets the person who runs it puts in: README.md).

import type { Reception } from "./reception.ts";
import type { Slot } from "./slot.ts";

export interface Env {
  RECEPTION: DurableObjectNamespace<Reception>;
  SLOT: DurableObjectNamespace<Slot>;
  /** The builds: pr/<number>/<sha>/bundle.tar.gz and manifest.json. */
  BUILDS: R2Bucket;
  /** The Discord user IDs let in (README.md). */
  ALLOWED_DISCORD_IDS?: string;
  DISCORD_CLIENT_ID?: string;
  /** Secret. */
  DISCORD_CLIENT_SECRET?: string;
  /** Only to try it by hand (a stand-in for Discord): unset, it is https://discord.com. */
  DISCORD_BASE?: string;
  /** Secret: signs the session cookie. */
  SESSION_SECRET?: string;
  /** Secret: the workflow's key for /_staging/api/ (put up, take down). */
  NOTIFY_TOKEN?: string;
  /** Only in .dev.vars, to try it by hand without a container of wrangler's: a slot started with docker run (README.md). */
  DEV_CONTAINER_URL?: string;
  /** With DEV_CONTAINER_URL: that slot's gasho-hub port, for GET /staging/idle. */
  DEV_HUB_URL?: string;
  /** The account the stage runs in (staging-deploy.yml passes it): the analytics API is asked about it. */
  CF_ACCOUNT_ID?: string;
  /** Secret: an API token with Account Analytics Read only, for the dashboard's cost (#631). Unset, the cost is not shown. */
  CF_ANALYTICS_TOKEN?: string;
  /**
   * The IDs the cost is narrowed to (README.md「費用の見込み」): the Durable Object namespaces of Reception and Slot, and
   * Slot's Containers application. staging-deploy.yml looks them up and puts them in the *_AUTO ones; one put in by hand
   * (the Environment's variables) wins.
   */
  DO_NAMESPACE_IDS?: string;
  DO_NAMESPACE_IDS_AUTO?: string;
  CONTAINER_APP_ID?: string;
  CONTAINER_APP_ID_AUTO?: string;
  /** The day of the month (1 to 28, UTC) the account's billing period starts on. Unset, 1. */
  BILLING_DAY?: string;
  /** Only to try it by hand (a stand-in for the analytics API): unset, it is Cloudflare's. */
  CF_GRAPHQL_URL?: string;
  /** max_instances of the container, as wrangler.jsonc says it: n cannot go over it. */
  MAX_INSTANCES?: string;
}

declare global {
  namespace Cloudflare {
    interface Env {
      BUILDS: R2Bucket;
    }
  }
}
