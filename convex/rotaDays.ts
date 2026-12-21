import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { archiveKhatma } from "./khatmaLifecycle";
import { changeCompletedDays } from "./lib/directory";
import { isArchived } from "./lib/khatma";
import { organizerRecipients } from "./lib/organizerRecipients";
import { clearNotes, notify } from "./notes";
import {
  enqueue,
  participantNames,
  partnersIn,
  windowOpen,
} from "./rotaOutbox";
import {
  cycleOf,
  isReadingDate,
  khatmaNumber,
  readsFor,
  ROTA_SIZE,
  slotFor,
} from "./lib/rota";
import {
  dayEnd,
  firstDayFloor,
  lastRotaDay,
  lateTapOf,
  missStopOf,
  slotRows,
} from "./lib/rotaPlace";
import { getSetting } from "./lib/settings";
import { localDate, localMinutes } from "./lib/wakingTime";

type RotaConfig = NonNullable<Doc<"khatmas">["rota"]>;

/** Sets `completedAt` when all 30 reads are done. Returns whether it just completed. */
export async function completeIfDone(
  ctx: MutationCtx,
  dayId: Id<"rotaDays">,
): Promise<boolean> {
  const day = await ctx.db.get(dayId);
  if (!day || day.completedAt !== null) return false;
  const reads = await ctx.db
    .query("rotaReads")
    .withIndex("by_day_juz", (q) => q.eq("dayId", dayId))
    .collect();
  if (reads.length < ROTA_SIZE || reads.some((r) => r.doneAt === null)) {
    return false;
  }
  await ctx.db.patch(dayId, { completedAt: Date.now() });
  await changeCompletedDays(ctx, day.khatmaId, 1);
  return true;
}

/**
 * Queues the completion message to every joined participant (except one who
 * gets it in a reply), once per day: `celebratedAt` stays set even if the
 * day is un-done and done again.
 */
export async function celebrateIfComplete(
  ctx: MutationCtx,
  dayId: Id<"rotaDays">,
  exceptParticipantId?: Id<"rotaParticipants">,
): Promise<void> {
  const day = await ctx.db.get(dayId);
  if (!day || day.completedAt === null || day.celebratedAt != null) return;
  await ctx.db.patch(dayId, { celebratedAt: Date.now() });
  const participants = await ctx.db
    .query("rotaParticipants")
    .withIndex("by_khatma", (q) => q.eq("khatmaId", day.khatmaId))
    .collect();
  for (const p of participants) {
    if (p._id === exceptParticipantId) continue;
    await enqueue(ctx, {
      khatmaId: day.khatmaId,
      participantId: p._id,
      dayId,
      kind: "complete",
      juz: [],
      number: day.number,
    });
  }
}

/** The organizer notes about one rota day: the unread list and the summary. */
const DAY_NOTE_KINDS = ["rotaUnread", "rotaSummary"] as const;

/**
 * Keeps the organizers' unread lists and summaries in step with the open
 * day's reads, so a note never says something the khatma's page doesn't: a
 * list names the ajza' still unread (and goes when none is left), a summary
 * takes the new count. A note from before the day started is an earlier
 * day's, and a copy whose holder no longer gets readings notes (a
 * co-organizer who lost the permission) stops following the day: both go.
 */
export async function refreshDayNotes(
  ctx: MutationCtx,
  dayId: Id<"rotaDays">,
): Promise<void> {
  const day = await ctx.db.get(dayId);
  if (!day || day.closedAt !== null) return;
  // Most marks come before the day's first note: nothing to read further.
  const showing = (
    await Promise.all(
      DAY_NOTE_KINDS.map((kind) =>
        ctx.db
          .query("notes")
          .withIndex("by_khatma_kind", (q) =>
            q
              .eq("khatmaId", day.khatmaId)
              .eq("kind", kind)
              .eq("clearedAt", null),
          )
          .collect(),
      ),
    )
  ).flat();
  if (showing.length === 0) return;
  const khatma = await ctx.db.get(day.khatmaId);
  if (!khatma) return;
  const reads = (
    await ctx.db
      .query("rotaReads")
      .withIndex("by_day_juz", (q) => q.eq("dayId", dayId))
      .collect()
  ).sort((a, b) => a.juz - b.juz);
  const unread = reads.filter((r) => r.doneAt === null).map((r) => r.juz);
  const done = reads.filter((r) => r.doneAt !== null).map((r) => r.juz);
  const recipients = new Set(
    (await organizerRecipients(ctx, khatma, "readings")).map((r) => r.personId),
  );
  const now = Date.now();
  for (const note of showing) {
    if (note.createdAt < day.startedAt || !recipients.has(note.personId)) {
      await ctx.db.patch(note._id, { clearedAt: now });
    } else if (note.kind === "rotaSummary") {
      await ctx.db.patch(note._id, { count: done.length, juz: done });
    } else {
      await ctx.db.patch(note._id, {
        juz: unread,
        ...(unread.length === 0 ? { clearedAt: now } : {}),
      });
    }
  }
}

/** A day's unread lists and summaries go when it closes: they were about it alone. */
async function clearDayNotes(
  ctx: MutationCtx,
  khatmaId: Id<"khatmas">,
): Promise<void> {
  const now = Date.now();
  for (const kind of DAY_NOTE_KINDS) {
    const notes = await ctx.db
      .query("notes")
      .withIndex("by_khatma_kind", (q) =>
        q.eq("khatmaId", khatmaId).eq("kind", kind).eq("clearedAt", null),
      )
      .collect();
    for (const note of notes) {
      await ctx.db.patch(note._id, { clearedAt: now });
    }
  }
}

/**
 * Whether a day should start now: setup is done, and today is a reading date
 * after the last started day (days only go forward, even if the time zone
 * moved west), so no started day can have today's date. The reading day is the
 * calendar day, so it starts as soon as the date comes, not at the juz' message.
 * A first day waits for `firstDayFloor`. A khatma from before setup was tracked
 * counts as set up.
 */
function shouldStart(
  rota: RotaConfig,
  last: Doc<"rotaDays"> | null,
  today: string,
  startsNextDay: boolean,
): boolean {
  if (rota.setupDoneAt === null) return false;
  if (rota.pausedAt !== null) return false;
  if (last && today <= last.date) return false;
  if (rota.endDate !== null && today > rota.endDate) return false;
  if (!isReadingDate(rota.days, rota.firstDate, today)) return false;
  if (rota.pauseDates.includes(today)) return false;
  return today >= firstDayFloor(rota, last, today, startsNextDay);
}

async function startDay(
  ctx: MutationCtx,
  khatma: Doc<"khatmas">,
  rota: RotaConfig,
  last: Doc<"rotaDays"> | null,
  today: string,
  now: number,
): Promise<Doc<"rotaDays">> {
  // A day that closed before its notes went with it leaves none behind.
  await clearDayNotes(ctx, khatma._id);
  const n = (last?.n ?? 0) + 1;
  const number = khatmaNumber(n);
  // A day that starts after a message's time has none of it that day.
  const minutes = localMinutes(now, rota.timeZone);
  const skipIfPast = (at: number) => (minutes >= at ? now : null);
  const dayId = await ctx.db.insert("rotaDays", {
    khatmaId: khatma._id,
    n,
    number,
    cycle: cycleOf(n),
    date: today,
    startedAt: now,
    closesAt: dayEnd(today, rota.timeZone),
    completedAt: null,
    closedAt: null,
    unreadSentAt: skipIfPast(rota.messages.unread.at),
    summarySentAt: skipIfPast(rota.messages.summary.at),
    reminderSentAt: skipIfPast(rota.messages.reminder.at),
    juzSentAt: null,
  });
  const { first: byJuz, second: partners } = await slotRows(
    ctx,
    khatma._id,
    number,
  );
  for (let juz = 1; juz <= ROTA_SIZE; juz++) {
    const slot = slotFor(juz, number);
    const holderId = byJuz.get(juz)?.participantId ?? null;
    await ctx.db.insert("rotaReads", {
      dayId,
      khatmaId: khatma._id,
      juz,
      slot,
      holderId,
      readerId: holderId,
      partnerId: partners.get(juz)?.participantId ?? null,
      doneAt: null,
      doneByOrganizer: false,
      reassignedAt: null,
    });
  }
  const day = await ctx.db.get(dayId);
  if (!day) throw new Error("rota day vanished");
  return day;
}

/** Who reads `read`: its reader, and its partner while it's shared. */
function readersOf(read: Doc<"rotaReads">): Id<"rotaParticipants">[] {
  const ids = new Set<Id<"rotaParticipants">>();
  for (const id of [read.readerId, read.partnerId]) {
    if (id != null && readsFor(read, id)) ids.add(id);
  }
  return [...ids];
}

/** Each reader's unread ajza' among `reads`, both readers of a shared one. */
function unreadByReader(
  reads: Doc<"rotaReads">[],
): Map<Id<"rotaParticipants">, Doc<"rotaReads">[]> {
  const byReader = new Map<Id<"rotaParticipants">, Doc<"rotaReads">[]>();
  for (const r of reads) {
    if (r.doneAt !== null) continue;
    for (const id of readersOf(r)) {
      byReader.set(id, [...(byReader.get(id) ?? []), r]);
    }
  }
  return byReader;
}

/**
 * One juz' message per reader at the khatma's message time, with all their
 * ajza' of the day: both readers of a shared juz' get it, each naming the
 * other. It leaves out what someone has heard already: a juz' read or
 * reassigned since midnight, and anyone who joined since, in their welcome
 * (which only reached them if their window is open). A message a pause held
 * past the reminder's time stands in for the reminder.
 */
async function sendJuzMessages(
  ctx: MutationCtx,
  khatma: Doc<"khatmas">,
  rota: RotaConfig,
  day: Doc<"rotaDays">,
  now: number,
): Promise<Doc<"rotaDays">> {
  const minutes = localMinutes(now, rota.timeZone);
  if (day.juzSentAt !== null || minutes < rota.messages.dayAt) return day;
  const reads = await ctx.db
    .query("rotaReads")
    .withIndex("by_day_juz", (q) => q.eq("dayId", day._id))
    .collect();
  const names = await participantNames(ctx, khatma._id);
  const byReader = unreadByReader(reads.filter((r) => r.reassignedAt === null));
  for (const [participantId, own] of byReader) {
    const p = await ctx.db.get(participantId);
    if (
      p?.joinedAt != null &&
      p.joinedAt >= day.startedAt &&
      (await windowOpen(ctx, p.phone, now))
    ) {
      continue;
    }
    await enqueue(ctx, {
      khatmaId: khatma._id,
      participantId,
      dayId: day._id,
      kind: "juz",
      juz: own.map((r) => r.juz),
      number: day.number,
      partners: partnersIn(own, participantId, names),
    });
  }
  const sent = {
    juzSentAt: now,
    reminderSentAt:
      minutes >= rota.messages.reminder.at
        ? (day.reminderSentAt ?? now)
        : day.reminderSentAt,
  };
  await ctx.db.patch(day._id, sent);
  return { ...day, ...sent };
}

/**
 * A new unread list or summary replaces the organizer's older ones in the
 * khatma, so only the latest stays on their screen.
 */
async function clearOlderOrganizerNotes(
  ctx: MutationCtx,
  khatma: Doc<"khatmas">,
  personId: Id<"people">,
): Promise<void> {
  for (const kind of DAY_NOTE_KINDS) {
    await clearNotes(ctx, { khatmaId: khatma._id, personId, kind });
  }
}

/** The organizer's unread list and summary, once each, on the day dated today. */
async function sendOrganizerNotes(
  ctx: MutationCtx,
  khatma: Doc<"khatmas">,
  rota: RotaConfig,
  day: Doc<"rotaDays">,
  now: number,
): Promise<void> {
  const minutes = localMinutes(now, rota.timeZone);
  const { unread, summary } = rota.messages;
  const wantsUnread =
    unread.on &&
    minutes >= unread.at &&
    day.unreadSentAt === null &&
    day.completedAt === null;
  const wantsSummary =
    summary.on && minutes >= summary.at && day.summarySentAt === null;
  if (!wantsUnread && !wantsSummary) return;

  const reads = await ctx.db
    .query("rotaReads")
    .withIndex("by_day_juz", (q) => q.eq("dayId", day._id))
    .collect();
  if (wantsUnread) {
    const juz = reads.filter((r) => r.doneAt === null).map((r) => r.juz);
    if (juz.length > 0) {
      for (const r of await organizerRecipients(ctx, khatma, "readings")) {
        await clearOlderOrganizerNotes(ctx, khatma, r.personId);
        await notify(ctx, {
          personId: r.personId,
          khatmaId: khatma._id,
          kind: "rotaUnread",
          juz,
          whatsappOff: r.whatsappOff,
        });
      }
    }
    await ctx.db.patch(day._id, { unreadSentAt: now });
  }
  if (wantsSummary) {
    const done = reads.filter((r) => r.doneAt !== null);
    for (const r of await organizerRecipients(ctx, khatma, "readings")) {
      await clearOlderOrganizerNotes(ctx, khatma, r.personId);
      await notify(ctx, {
        personId: r.personId,
        khatmaId: khatma._id,
        kind: "rotaSummary",
        count: done.length,
        juz: done.map((j) => j.juz),
        whatsappOff: r.whatsappOff,
      });
    }
    await ctx.db.patch(day._id, { summarySentAt: now });
  }
}

/**
 * The reminder for each reader with unread ajza', both readers of a shared
 * one, once on the day dated today.
 */
async function sendReminders(
  ctx: MutationCtx,
  khatma: Doc<"khatmas">,
  rota: RotaConfig,
  day: Doc<"rotaDays">,
  now: number,
): Promise<void> {
  const { reminder } = rota.messages;
  if (
    !reminder.on ||
    localMinutes(now, rota.timeZone) < reminder.at ||
    day.reminderSentAt != null
  ) {
    return;
  }
  const reads = await ctx.db
    .query("rotaReads")
    .withIndex("by_day_juz", (q) => q.eq("dayId", day._id))
    .collect();
  const names = await participantNames(ctx, khatma._id);
  for (const [participantId, own] of unreadByReader(reads)) {
    await enqueue(ctx, {
      khatmaId: khatma._id,
      participantId,
      dayId: day._id,
      kind: "reminder",
      juz: own.map((r) => r.juz),
      number: day.number,
      partners: partnersIn(own, participantId, names),
    });
  }
  await ctx.db.patch(day._id, { reminderSentAt: now });
}

/**
 * Counts the day for each joined participant who had a read to do: a miss
 * when one of their reads that a message told them of (`toldIds`) is still
 * unread, else their count starts over. What
 * they read is what `readsFor` says at the end of the day, so a juz' given to
 * someone else is no longer the holder's, a shared juz' either reader finished
 * is done for both, and one the organizer marked is done. Someone who joined
 * or had their messages back after the day began (its juz' message never
 * reached them), stopped their messages or was stopped already isn't counted.
 *
 * With N the khatma's stop count, each miss from N−2 (and from 1) queues a
 * warning, and a miss at N or past it stops the messages, but only once a
 * warning of this streak actually went out (`missWarnedAt`, set when one is
 * sent, which also tells the organizers). Until then the warnings go on, each
 * saying the next miss stops the messages. N = 0 counts nothing.
 */
async function countMissedDay(
  ctx: MutationCtx,
  khatma: Doc<"khatmas">,
  rota: RotaConfig,
  day: Doc<"rotaDays">,
  now: number,
): Promise<void> {
  const stopAt = await missStopOf(ctx, rota);
  const reads = await ctx.db
    .query("rotaReads")
    .withIndex("by_day_juz", (q) => q.eq("dayId", day._id))
    .collect();
  const readerIds = new Set(reads.flatMap(readersOf));
  for (const participantId of readerIds) {
    const p = await ctx.db.get(participantId);
    if (
      !p ||
      p.removedAt != null ||
      p.joinedAt == null ||
      p.joinedAt >= day.startedAt ||
      (p.resumedAt != null && p.resumedAt >= day.startedAt) ||
      p.stoppedAt != null ||
      p.silencedAt != null
    ) {
      continue;
    }
    const before = p.missCount ?? 0;
    // Only a juz' a message told them of can be missed; a day with nothing
    // they were told of and nothing done says nothing either way.
    const mine = reads.filter((r) => readsFor(r, p._id));
    const told = (r: Doc<"rotaReads">) => (r.toldIds ?? []).includes(p._id);
    const missed = mine.some((r) => r.doneAt === null && told(r));
    const counted = mine.some((r) => r.doneAt !== null || told(r));
    if (stopAt !== 0 && !missed && !counted) continue;
    // Off: nothing builds up to stop them when it's turned on again.
    if (stopAt === 0 || !missed) {
      if (before !== 0 || p.missWarnedAt != null || p.missUnwarnedAt != null) {
        await ctx.db.patch(p._id, {
          missCount: 0,
          missWarnedAt: null,
          missUnwarnedAt: null,
        });
      }
      continue;
    }
    const missCount = before + 1;
    await ctx.db.patch(p._id, { missCount });
    if (missCount >= stopAt && p.missWarnedAt != null) {
      await ctx.db.patch(p._id, { silencedAt: now });
      for (const r of await organizerRecipients(ctx, khatma, "people")) {
        await notify(ctx, {
          personId: r.personId,
          khatmaId: khatma._id,
          kind: "rotaMissStopped",
          name: p.name,
          count: missCount,
          whatsappOff: r.whatsappOff,
        });
      }
      continue;
    }
    if (missCount < stopAt - 2) continue;
    // Past N with no warning sent yet, the next miss is the one that stops.
    await enqueue(ctx, {
      khatmaId: khatma._id,
      participantId: p._id,
      dayId: day._id,
      kind: "missWarning",
      juz: [],
      number: day.number,
      miss: { count: missCount, stopAt: Math.max(stopAt, missCount + 1) },
    });
  }
}

/**
 * After the 30th day of a cycle, a thank-you for everyone who held a slot all
 * cycle, a second reader too.
 */
async function sendCycleMessages(
  ctx: MutationCtx,
  day: Doc<"rotaDays">,
): Promise<void> {
  const first = await ctx.db
    .query("rotaDays")
    .withIndex("by_khatma_n", (q) =>
      q.eq("khatmaId", day.khatmaId).eq("n", (day.cycle - 1) * ROTA_SIZE + 1),
    )
    .first();
  if (!first) return;
  const holdsOn = async (d: Doc<"rotaDays">) => {
    const reads = await ctx.db
      .query("rotaReads")
      .withIndex("by_day_juz", (q) => q.eq("dayId", d._id))
      .collect();
    return new Set(
      reads.flatMap((r) =>
        [r.holderId, r.partnerId].filter((id) => id != null),
      ),
    );
  };
  const heldFirst = await holdsOn(first);
  const heldLast = await holdsOn(day);
  for (const participantId of heldLast) {
    const p = await ctx.db.get(participantId);
    if (
      !p ||
      !heldFirst.has(participantId) ||
      p.joinedAt == null ||
      p.joinedAt > first.startedAt
    ) {
      continue;
    }
    await enqueue(ctx, {
      khatmaId: day.khatmaId,
      participantId,
      dayId: day._id,
      kind: "cycle",
      juz: [],
      number: day.number,
    });
  }
}

/**
 * Closes a day and runs its cycle messages, once per day: it does nothing for
 * a closed day. (Archiving a khatma closes its open day without them.) A late
 * «أتممت» still counts until `lateUntil`, and the miss count waits for that.
 * A day that closes paused, or with no juz' message sent, doesn't count at all:
 * nobody was asked to reply. The organizers' notes about the day go with it.
 */
async function closeDay(
  ctx: MutationCtx,
  khatma: Doc<"khatmas">,
  rota: RotaConfig,
  day: Doc<"rotaDays">,
  now: number,
): Promise<Doc<"rotaDays">> {
  if (day.closedAt !== null) return day;
  const lateUntil =
    dayEnd(day.date, rota.timeZone) + (await lateTapOf(ctx, rota));
  const counts = rota.pausedAt === null && day.juzSentAt !== null;
  const closed = { closedAt: now, lateUntil, settledAt: counts ? null : now };
  await ctx.db.patch(day._id, closed);
  await clearDayNotes(ctx, khatma._id);
  if (day.number === ROTA_SIZE) await sendCycleMessages(ctx, day);
  return { ...day, ...closed };
}

/**
 * Runs the miss count of closed days whose late window has ended, once per
 * day. Returns whether one is still waiting. A window is at most 12 hours, so
 * only the last two days can be. Nobody is asked to reply while the khatma is
 * paused, so a day settling then doesn't count.
 */
async function settleDays(
  ctx: MutationCtx,
  khatma: Doc<"khatmas">,
  rota: RotaConfig,
  now: number,
): Promise<boolean> {
  const recent = await ctx.db
    .query("rotaDays")
    .withIndex("by_khatma_n", (q) => q.eq("khatmaId", khatma._id))
    .order("desc")
    .take(2);
  let waiting = false;
  for (const day of recent) {
    // `settledAt` is missing on days closed before late windows, which are done.
    if (day.closedAt === null || day.settledAt !== null) continue;
    if (now < (day.lateUntil ?? 0)) {
      waiting = true;
      continue;
    }
    if (rota.pausedAt === null) {
      await countMissedDay(ctx, khatma, rota, day, now);
    }
    await ctx.db.patch(day._id, { settledAt: now });
  }
  return waiting;
}

/**
 * Moves one rota khatma forward: closes the open day when it is due, starts
 * today's day, sends the day's messages, counts misses once a late window
 * ends and archives a finished khatma.
 * Every step is safe to repeat.
 */
export const tick = internalMutation({
  args: { khatmaId: v.id("khatmas") },
  handler: async (ctx, args) => {
    const khatma = await ctx.db.get(args.khatmaId);
    const rota = khatma?.rota;
    if (!khatma || khatma.kind !== "rota" || !rota) return;
    if (isArchived(khatma)) return;
    const now = Date.now();
    const today = localDate(now, rota.timeZone);

    let last = await lastRotaDay(ctx, khatma._id);
    if (last && last.closedAt === null && now >= last.closesAt) {
      last = await closeDay(ctx, khatma, rota, last, now);
    }

    const startsNextDay = await getSetting(ctx, "rotaStartNextDay");
    if (shouldStart(rota, last, today, startsNextDay)) {
      if (last) await closeDay(ctx, khatma, rota, last, now);
      last = await startDay(ctx, khatma, rota, last, today, now);
    }

    // A paused khatma sends the organizer nothing.
    if (
      last &&
      last.closedAt === null &&
      last.date === today &&
      rota.pausedAt === null
    ) {
      last = await sendJuzMessages(ctx, khatma, rota, last, now);
      await sendOrganizerNotes(ctx, khatma, rota, last, now);
      await sendReminders(ctx, khatma, rota, last, now);
    }

    const settling = await settleDays(ctx, khatma, rota, now);
    const open = last !== null && last.closedAt === null;
    if (rota.endDate !== null && today > rota.endDate && !open && !settling) {
      await archiveKhatma(ctx, khatma);
    }
  },
});

/** Every 15 minutes: ticks each rota khatma that is not archived. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const khatmas = await ctx.db
      .query("khatmas")
      .withIndex("by_kind", (q) => q.eq("kind", "rota"))
      .collect();
    for (const khatma of khatmas) {
      if (!isArchived(khatma)) {
        await ctx.scheduler.runAfter(0, internal.rotaDays.tick, {
          khatmaId: khatma._id,
        });
      }
    }
  },
});
