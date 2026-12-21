import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { sha256Hex } from "./crypto";

/**
 * How long a browser or network an admin finished signing in from stays trusted. Fixed, not a
 * setting, like the admin start limits: an admin could otherwise loosen what guards the panel.
 */
export const ADMIN_TRUST_MS = 90 * 86_400_000;

/**
 * The trust keys of an admin sign-in start: its browser (the hashed client key, which the panel
 * keeps in local storage) and its network (the IP). Stored hashed, never raw.
 */
export async function adminTrustKeys(
  clientKeyHash: string,
  ip: string | null,
): Promise<string[]> {
  const keys = [await sha256Hex(`client:${clientKeyHash}`)];
  if (ip !== null) keys.push(await sha256Hex(`ip:${ip}`));
  return keys;
}

/**
 * Whether any of these keys is where a current admin finished signing in, within
 * `ADMIN_TRUST_MS`. Only a whole sign-in (an allowlisted phone and its PIN) makes one, so a
 * caller who has never been an admin can't be trusted.
 */
export async function isAdminTrusted(
  ctx: QueryCtx,
  keys: string[],
): Promise<boolean> {
  const now = Date.now();
  for (const keyHash of keys) {
    const rows = await ctx.db
      .query("adminTrust")
      .withIndex("by_keyHash", (q) => q.eq("keyHash", keyHash))
      .collect();
    for (const row of rows) {
      // An admin removed since then trusts nothing.
      if (row.expiresAt > now && (await ctx.db.get(row.adminId)) !== null) {
        return true;
      }
    }
  }
  return false;
}

/** Trusts these keys for `admin` for `ADMIN_TRUST_MS` from now, after a whole sign-in. */
export async function trustAdminKeys(
  ctx: MutationCtx,
  adminId: Id<"admins">,
  keys: string[],
): Promise<void> {
  const expiresAt = Date.now() + ADMIN_TRUST_MS;
  for (const keyHash of keys) {
    const rows = await ctx.db
      .query("adminTrust")
      .withIndex("by_keyHash", (q) => q.eq("keyHash", keyHash))
      .collect();
    const mine = rows.find((r) => r.adminId === adminId);
    if (mine) await ctx.db.patch(mine._id, { expiresAt });
    else await ctx.db.insert("adminTrust", { keyHash, adminId, expiresAt });
  }
}
