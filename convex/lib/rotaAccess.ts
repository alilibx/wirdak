import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { getSetting } from "./settings";

/**
 * Whether this person may create a rota khatma: anyone while `rotaOpenToAll` is on, otherwise
 * only someone an admin allowed (`rotaAllowed`). The cap on active ones applies either way.
 */
export async function canCreateRota(
  ctx: QueryCtx,
  person: Doc<"people">,
): Promise<boolean> {
  return (
    person.rotaAllowed === true || (await getSetting(ctx, "rotaOpenToAll"))
  );
}
