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
