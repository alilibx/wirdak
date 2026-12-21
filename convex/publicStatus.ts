import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import {
  PUBLIC_TOKEN_RE,
  publicStatusOf,
  type PublicStatus,
} from "./lib/publicStatus";
import { checkRateLimits, shardedBucket } from "./lib/rateLimit";
import { getSetting } from "./lib/settings";

const MINUTE_MS = 60_000;

/**
 * The public status behind a token, for `GET /api/status` only: internal, so
 * nobody calls it straight from a Convex client and skips the rate limit.
 * Null for a malformed or unknown token, a link turned off, or while the
 * admin has every public page off.
 */
export const lookup = internalQuery({
  args: { token: v.string() },
  handler: async (ctx, args): Promise<PublicStatus | null> => {
    if (!PUBLIC_TOKEN_RE.test(args.token)) return null;
    if (!(await getSetting(ctx, "publicStatusOn"))) return null;
    const khatma = await ctx.db
      .query("khatmas")
      .withIndex("by_publicToken", (q) => q.eq("publicToken", args.token))
      .unique();
    return khatma ? publicStatusOf(ctx, khatma) : null;
  },
});

/**
 * Counts one public-status hit from `ip`: `false` once that IP's per-minute
 * budget, or everyone's together, is spent. Most visits never get here: the
 * CDN answers them from its cache.
 */
export const allowHit = internalMutation({
  args: { ip: v.string() },
  handler: async (ctx, args): Promise<boolean> =>
    await checkRateLimits(ctx, [
      {
        key: `publicStatus:ip:${args.ip}`,
        limit: await getSetting(ctx, "publicStatusPerIpPerMinute"),
        windowMs: MINUTE_MS,
      },
      shardedBucket(
        "publicStatus:global",
        await getSetting(ctx, "publicStatusGlobalPerMinute"),
        MINUTE_MS,
      ),
    ]),
});
