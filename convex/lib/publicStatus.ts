import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { randomToken } from "./crypto";
import { isArchived } from "./khatma";
import { readerNames } from "./rota";
import { currentDay, targetDay } from "./rotaPlace";

/** `randomToken(16)`: 22 base64url characters, 128 bits. Nobody guesses one. */
export const PUBLIC_TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;

export function newPublicToken(): string {
  return randomToken(16);
}

/**
 * What anyone with a khatma's public link sees, built field by field. It carries
 * no id, phone or reader's answer: only how far the khatma has got, and, when
 * the organizer turns names on, each juz''s readers by the name they were given.
 * Nothing else may be added here without the same care, since the page needs no
 * sign-in.
 */
export type PublicStatus = {
  name: string;
  paused: boolean;
  archived: boolean;
  /** False until the organizer starts the khatma; no day starts before. */
  setupDone: boolean;
  /** The open day, or the one that ended today; null between days. */
  day: {
    number: number;
    cycle: number;
    date: string;
    /** The ajza' read so far, by number (1 to 30). */
    done: number[];
    total: number;
    completed: boolean;
    /**
     * Who reads each juz' today, by the name the organizer gave them; null
     * unless the organizer turned names on.
     */
    readers: { juz: number; names: string[] }[] | null;
  } | null;
  /** The next reading day; `date` is null when the reading days have ended. */
  next: { number: number; date: string | null };
  /** When each day's message goes out, in minutes after the khatma's midnight. */
  dayAt: number;
  /** Reading days that reached every juz'; null until they were first counted. */
  completedDays: number | null;
};

/** A rota khatma's public status, or null when it has none (link off, or not a rota khatma). */
export async function publicStatusOf(
  ctx: QueryCtx,
  khatma: Doc<"khatmas">,
): Promise<PublicStatus | null> {
  const rota = khatma.rota;
  if (khatma.kind !== "rota" || !rota) return null;
  const day = await currentDay(ctx, khatma, rota.timeZone);
  const reads = day
    ? await ctx.db
        .query("rotaReads")
        .withIndex("by_day_juz", (q) => q.eq("dayId", day._id))
        .collect()
    : [];
  const target = await targetDay(ctx, khatma);
  const people =
    khatma.publicNames === true && reads.length > 0
      ? new Map(
          (
            await ctx.db
              .query("rotaParticipants")
              .withIndex("by_khatma", (q) => q.eq("khatmaId", khatma._id))
              .collect()
          ).map((p) => [p._id, p]),
        )
      : null;
  return {
    name: khatma.name ?? "",
    paused: rota.pausedAt !== null,
    archived: isArchived(khatma),
    setupDone: rota.setupDoneAt !== null,
    day: day
      ? {
          number: day.number,
          cycle: day.cycle,
          date: day.date,
          done: reads
            .filter((r) => r.doneAt !== null)
            .map((r) => r.juz)
            .sort((a, b) => a - b),
          total: reads.length,
          completed: day.completedAt !== null,
          readers: people
            ? reads
                .map((r) => ({ juz: r.juz, names: readerNames(r, people) }))
                .sort((a, b) => a.juz - b.juz)
            : null,
        }
      : null,
    next: { number: target.number, date: target.date },
    dayAt: rota.messages.dayAt,
    completedDays: khatma.completedDays ?? null,
  };
}
