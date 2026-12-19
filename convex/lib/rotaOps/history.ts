import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { addDays, ROTA_SIZE } from "../rota";
import { currentDay, type RotaConfig } from "../rotaPlace";
import { getSetting } from "../settings";
import { localDate } from "../wakingTime";
import { isActor, type Actor } from "./people";

/** One past khatma in «الختمات السابقة». */
export type HistoryItem = {
  dayId: Id<"rotaDays">;
  number: number;
  cycle: number;
  date: string;
  /** All 30 ajza' were read. */
  completed: boolean;
  /** How many of its ajza' were read, of `total`. */
  doneCount: number;
  total: number;
};

/** «الختمات السابقة»: the past days, and how many days back the list reaches. */
export type HistoryView = { keepDays: number; items: HistoryItem[] };

/** Who read a juz' of a started day. */
export type DayReader = {
  id: Id<"rotaParticipants">;
  name: string;
  isMe: boolean;
};

/** One past khatma, juz' by juz': who read each one that day, and whether it was read. */
export type HistoryDayView = {
  dayId: Id<"rotaDays">;
  number: number;
  cycle: number;
  date: string;
  completed: boolean;
  doneCount: number;
  rows: (DayRow & { done: boolean })[];
};

/** One juz' of a started day: who read it, its second reader, and its holder when given away. */
export type DayRow = {
  juz: number;
  /** Who read it that day: its holder, or whoever it was given to. */
  reader: DayReader | null;
  /** The second reader of a shared juz', unless it was given to someone else. */
  partner: DayReader | null;
  /** Its holder, when it was given to someone else that day. */
  holder: DayReader | null;
};

/**
 * The rows of a started day's reads, in the order given (sort them by juz'
 * first). Removed participants keep their name: it is who read it that day.
 */
export async function dayRows(
  ctx: QueryCtx,
  reads: Doc<"rotaReads">[],
  actor: Actor,
): Promise<DayRow[]> {
  const byId = new Map<Id<"rotaParticipants">, Doc<"rotaParticipants">>();
  for (const r of reads) {
    for (const id of [r.readerId, r.holderId, r.partnerId ?? null]) {
      if (!id || byId.has(id)) continue;
      const p = await ctx.db.get(id);
      if (p) byId.set(id, p);
    }
  }
  const who = (id: Id<"rotaParticipants"> | null): DayReader | null => {
    const p = id ? byId.get(id) : undefined;
    return p ? { id: p._id, name: p.name, isMe: isActor(p, actor) } : null;
  };
  return reads.map((r) => ({
    juz: r.juz,
    reader: who(r.readerId),
    // A reassigned shared juz' was read for both of its readers.
    partner: r.reassignedAt === null ? who(r.partnerId ?? null) : null,
    holder: r.readerId !== r.holderId ? who(r.holderId) : null,
  }));
}

/** The first date still in the history: older days drop off it (`rotaHistoryDays`). */
async function historyFrom(ctx: QueryCtx, rota: RotaConfig): Promise<string> {
  const days = await getSetting(ctx, "rotaHistoryDays");
  return addDays(localDate(Date.now(), rota.timeZone), -days);
}

/**
 * The day, when the history shows it: one of the khatma's, closed, not
 * removed, recent enough, and not the day the Today view still shows.
 */
async function historyDayDoc(
  ctx: QueryCtx,
  khatma: Doc<"khatmas">,
  rota: RotaConfig,
  dayId: Id<"rotaDays">,
): Promise<Doc<"rotaDays"> | null> {
  const day = await ctx.db.get(dayId);
  if (!day || day.khatmaId !== khatma._id) return null;
  if (day.closedAt === null || day.hiddenAt != null) return null;
  if (day.date < (await historyFrom(ctx, rota))) return null;
  // Only days before today: one dated today or later (the time zone changed since) isn't past.
  if (day.date >= localDate(Date.now(), rota.timeZone)) return null;
  const current = await currentDay(ctx, khatma, rota.timeZone);
  return current?._id === day._id ? null : day;
}

/** The khatma's past days, newest first, as far back as `rotaHistoryDays` reaches. */
export async function history(
  ctx: QueryCtx,
  khatma: Doc<"khatmas">,
  rota: RotaConfig,
): Promise<HistoryView> {
  const keepDays = await getSetting(ctx, "rotaHistoryDays");
  const today = localDate(Date.now(), rota.timeZone);
  const from = addDays(today, -keepDays);
  const current = await currentDay(ctx, khatma, rota.timeZone);
  const days = await ctx.db
    .query("rotaDays")
    .withIndex("by_khatma_date", (q) =>
      q.eq("khatmaId", khatma._id).gte("date", from).lt("date", today),
    )
    .order("desc")
    .collect();
  const shown = days.filter(
    (day) =>
      day.closedAt !== null && day.hiddenAt == null && day._id !== current?._id,
  );
  const items: HistoryItem[] = [];
  for (const day of shown) {
    const item = {
      dayId: day._id,
      number: day.number,
      cycle: day.cycle,
      date: day.date,
    };
    // A completed day had every juz' read: no need to count them.
    if (day.completedAt !== null) {
      items.push({
        ...item,
        completed: true,
        doneCount: ROTA_SIZE,
        total: ROTA_SIZE,
      });
      continue;
    }
    const reads = await ctx.db
      .query("rotaReads")
      .withIndex("by_day_juz", (q) => q.eq("dayId", day._id))
      .collect();
    items.push({
      ...item,
      completed: false,
      doneCount: reads.filter((r) => r.doneAt !== null).length,
      total: reads.length,
    });
  }
  return { keepDays, items };
}

/** One past day of the khatma, or null when the history doesn't show it. */
export async function historyDay(
  ctx: QueryCtx,
  khatma: Doc<"khatmas">,
  rota: RotaConfig,
  args: { dayId: Id<"rotaDays"> },
  actor: Actor,
): Promise<HistoryDayView | null> {
  const day = await historyDayDoc(ctx, khatma, rota, args.dayId);
  if (!day) return null;
  const reads = (
    await ctx.db
      .query("rotaReads")
      .withIndex("by_day_juz", (q) => q.eq("dayId", day._id))
      .collect()
  ).sort((a, b) => a.juz - b.juz);
  const rows = await dayRows(ctx, reads, actor);
  return {
    dayId: day._id,
    number: day.number,
    cycle: day.cycle,
    date: day.date,
    completed: day.completedAt !== null,
    doneCount: reads.filter((r) => r.doneAt !== null).length,
    rows: rows.map((row, i) => ({ ...row, done: reads[i]!.doneAt !== null })),
  };
}

/**
 * Takes a past day off the khatma's history. The day stays in the database:
 * the miss count, the stats and the next khatma's number still read it.
 */
export async function hideHistoryDay(
  ctx: MutationCtx,
  khatma: Doc<"khatmas">,
  rota: RotaConfig,
  args: { dayId: Id<"rotaDays"> },
): Promise<{ ok: true } | { error: "not_found" }> {
  const day = await historyDayDoc(ctx, khatma, rota, args.dayId);
  if (!day) return { error: "not_found" };
  await ctx.db.patch(day._id, { hiddenAt: Date.now() });
  return { ok: true };
}
