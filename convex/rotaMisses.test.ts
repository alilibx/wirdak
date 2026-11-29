import { convexTest, type TestConvexForDataModel } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { internal } from "./_generated/api";
import type { DataModel, Id } from "./_generated/dataModel";
import { DEFAULT_GRACE } from "./lib/grace";
import type { RotaMessages } from "./lib/rota";
import { joinText } from "./lib/rotaJoin";
import { missWarningText } from "./lib/rotaTemplates";
import { enqueue } from "./rotaOutbox";
import schema from "./schema";

/**
 * The rule that stops a reader's messages after N reading days in a row that
 * ended with a juz' of theirs unread (ADA-388): what counts as a miss, the
 * warnings at N−2 and N−1, the stop at N and the organizer notes.
 */

const modules = import.meta.glob("./**/*.ts");

type T = TestConvexForDataModel<DataModel>;

/** A wall-clock time in Asia/Dubai (+04:00, no DST), written `YYYY-MM-DDTHH:MM`. */
function dubai(local: string): number {
  return Date.parse(`${local}:00+04:00`);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(dubai("2027-01-15T12:00"));
});
afterEach(() => {
  vi.useRealTimers();
});

const MESSAGES: RotaMessages = {
  dayAt: 480,
  reminder: { at: 960, on: false },
  unread: { at: 1140, on: false },
  summary: { at: 1260, on: false },
};

type Reader = {
  slot: number;
  /** Default 0 (long ago); null for someone who never joined. */
  joinedAt?: number | null;
  stoppedAt?: number | null;
  silencedAt?: number | null;
};

/** A daily rota khatma, first date 2027-01-16, with a participant per entry of `readers`. */
async function setup(
  t: T,
  readers: Reader[],
  over: { missStopCount?: number } = {},
) {
  return await t.run(async (ctx) => {
    const personId = await ctx.db.insert("people", {
      phone: "+971500000001",
      displayName: "المنظم",
      verifiedAt: 0,
      timeZone: "Asia/Dubai",
      lastSeenAt: 0,
      rotaAllowed: true,
    });
    const khatmaId = await ctx.db.insert("khatmas", {
      name: "ختمة",
      schedule: "none",
      grace: DEFAULT_GRACE.none,
      creatorPersonId: personId,
      inviteCode: "code",
      joinCode: "JNC234",
      completedRounds: 0,
      createdAt: 0,
      kind: "rota",
      rota: {
        days: { kind: "daily" },
        firstDate: "2027-01-16",
        endDate: null,
        timeZone: "Asia/Dubai",
        messages: MESSAGES,
        pausedAt: null,
        pauseDates: [],
        archivedAt: null,
        ...(over.missStopCount !== undefined
          ? { missStopCount: over.missStopCount }
          : {}),
      },
    });
    await ctx.db.insert("members", {
      khatmaId,
      personId,
      joinedAt: 0,
      shareToken: "share",
      status: "active",
      notificationsOn: true,
      lastNudgeAt: null,
      lastCelebratedRound: 0,
    });
    const participants: Id<"rotaParticipants">[] = [];
    for (const [i, r] of readers.entries()) {
      const participantId = await ctx.db.insert("rotaParticipants", {
        khatmaId,
        name: `قارئ ${i + 1}`,
        phone: `+97150000010${i}`,
        personId: null,
        addedAt: 0,
        removedAt: null,
        joinedAt: r.joinedAt === undefined ? 0 : r.joinedAt,
        stoppedAt: r.stoppedAt ?? null,
        silencedAt: r.silencedAt ?? null,
      });
      await ctx.db.insert("rotaSlots", {
        khatmaId,
        slot: r.slot,
        participantId,
      });
      participants.push(participantId);
    }
    return { personId, khatmaId, participants };
  });
}
type Setup = Awaited<ReturnType<typeof setup>>;

/**
 * What `deliver` does with each queued row of these kinds, without the HTTP
 * call: when `plan` says it can go, marks it sent and reports the send's
 * result (`delivered`); else skips it.
 */
async function deliverRows(
  t: T,
  which: (kind: string) => boolean,
  delivered = true,
) {
  const rows = await t.run(async (ctx) =>
    (await ctx.db.query("rotaOutbox").collect()).filter(
      (r) => which(r.kind) && r.sentAt === null && r.skippedAt === null,
    ),
  );
  for (const row of rows) {
    const plan = await t.query(internal.rotaOutbox.plan, { outboxId: row._id });
    // Held for quiet hours: it waits, and a later tick tries again.
    if (plan && "retryAt" in plan) continue;
    if (plan && "phone" in plan) {
      await t.mutation(internal.rotaOutbox.markSent, { outboxId: row._id });
      await t.mutation(internal.rotaOutbox.afterSend, {
        outboxId: row._id,
        delivered,
      });
    } else {
      await t.mutation(internal.rotaOutbox.markSkipped, { outboxId: row._id });
    }
  }
}

const deliverWarnings = (t: T, delivered = true) =>
  deliverRows(t, (kind) => kind === "missWarning", delivered);

/** Ticks the khatma at a Dubai time; the juz' messages it queues reach their readers. */
async function tickAt(t: T, s: Setup, local: string) {
  vi.setSystemTime(dubai(local));
  await t.mutation(internal.rotaDays.tick, { khatmaId: s.khatmaId });
  await deliverRows(t, (kind) => kind !== "missWarning");
}

/**
 * Ticks at 08:00 on each January date from `from` to `to`: each closes and
 * counts the day before, and its warnings go out where they can.
 */
async function runDays(t: T, s: Setup, from: number, to: number) {
  for (let d = from; d <= to; d++) {
    await tickAt(t, s, `2027-01-${String(d).padStart(2, "0")}T08:00`);
    await deliverWarnings(t);
  }
}

/** Opens the reader's 24-hour window for the whole test, so free-form warnings reach them. */
function openWindow(t: T, phone = "+971500000100") {
  return t.run((ctx) =>
    ctx.db.insert("waContacts", {
      phone,
      lastInboundAt: dubai("2027-03-01T00:00"),
    }),
  );
}

function sentWarnings(t: T) {
  return t.run(async (ctx) =>
    (await ctx.db.query("rotaOutbox").collect())
      .filter((r) => r.kind === "missWarning" && r.sentAt !== null)
      .map((r) => r.miss),
  );
}

function dayOn(t: T, s: Setup, date: string) {
  return t.run(async (ctx) => {
    const day = await ctx.db
      .query("rotaDays")
      .withIndex("by_khatma_date", (q) =>
        q.eq("khatmaId", s.khatmaId).eq("date", date),
      )
      .first();
    return day!;
  });
}

function readOf(t: T, dayId: Id<"rotaDays">, juz: number) {
  return t.run(async (ctx) => {
    const read = await ctx.db
      .query("rotaReads")
      .withIndex("by_day_juz", (q) => q.eq("dayId", dayId).eq("juz", juz))
      .first();
    return read!;
  });
}

/** Marks the juz' of the day dated `date` done, as a reader's «أتممت» would. */
async function markRead(t: T, s: Setup, date: string, juz: number) {
  const day = await dayOn(t, s, date);
  const read = await readOf(t, day._id, juz);
  await t.run((ctx) => ctx.db.patch(read._id, { doneAt: Date.now() }));
}

const misses = (t: T, id: Id<"rotaParticipants">) =>
  t.run(async (ctx) => (await ctx.db.get(id))?.missCount ?? 0);

const participant = (t: T, id: Id<"rotaParticipants">) =>
  t.run(async (ctx) => (await ctx.db.get(id))!);

function warnings(t: T) {
  return t.run(async (ctx) =>
    (await ctx.db.query("rotaOutbox").collect())
      .filter((r) => r.kind === "missWarning")
      .map((r) => ({ participantId: r.participantId, miss: r.miss })),
  );
}

function organizerNotes(t: T, s: Setup, kind: string) {
  return t.run(async (ctx) => {
    const notes = await ctx.db
      .query("notes")
      .withIndex("by_person_khatma", (q) =>
        q.eq("personId", s.personId).eq("khatmaId", s.khatmaId),
      )
      .collect();
    return notes.filter((n) => n.kind === kind);
  });
}

function setSetting(t: T, key: string, value: number | boolean) {
  return t.run((ctx) =>
    ctx.db.insert("settings", { key, value, updatedAt: 0 }),
  );
}

// ---------------------------------------------------------------------------
// What counts

test("a day closed with the juz' unread is a miss, counted once; a day read sets the count to 0", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [{ slot: 2 }]);
  const [id] = s.participants;
  await runDays(t, s, 16, 17); // closes the 16th
  await tickAt(t, s, "2027-01-17T09:00");
  expect(await misses(t, id!)).toBe(1);

  await markRead(t, s, "2027-01-17", 3);
  await runDays(t, s, 18, 18);
  expect(await misses(t, id!)).toBe(0);

  await runDays(t, s, 19, 20);
  expect(await misses(t, id!)).toBe(2);
});

test("a reply alone doesn't reset the count, and neither does «ليس بعد»", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [{ slot: 2 }]);
  const [id] = s.participants;
  await runDays(t, s, 16, 16);
  const day = await dayOn(t, s, "2027-01-16");
  const read = await readOf(t, day._id, 2);
  await t.run(async (ctx) => {
    await ctx.db.patch(id!, { lastReplyAt: dubai("2027-01-16T10:00") });
    await ctx.db.patch(read._id, { notYetAt: dubai("2027-01-16T10:00") });
  });
  await runDays(t, s, 17, 17);
  expect(await misses(t, id!)).toBe(1);
});

test("a juz' given to someone else is the new reader's miss, not the holder's", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [{ slot: 2 }, { slot: 3 }]);
  const [holder, other] = s.participants;
  await runDays(t, s, 16, 16);
  const day = await dayOn(t, s, "2027-01-16");
  const two = await readOf(t, day._id, 2);
  const three = await readOf(t, day._id, 3);
  await t.run(async (ctx) => {
    await ctx.db.patch(two._id, { readerId: other, reassignedAt: 1 });
    await ctx.db.patch(three._id, { doneAt: 1 });
    await enqueue(ctx, {
      khatmaId: s.khatmaId,
      participantId: other!,
      dayId: day._id,
      kind: "assigned",
      juz: [2],
      number: day.number,
    });
  });
  await tickAt(t, s, "2027-01-16T12:00"); // the reassignment reaches them
  await runDays(t, s, 17, 17);
  // The holder had nothing left to read that day; the other reader left juz' 2 unread.
  expect(await misses(t, holder!)).toBe(0);
  expect(await misses(t, other!)).toBe(1);
});

test("a juz' reassigned late at night, whose message waited for quiet hours to end and never went, is nobody's miss", async () => {
  const t = convexTest(schema, modules);
  await setSetting(t, "rotaAssignDuringQuiet", false);
  const s = await setup(t, [{ slot: 2 }, { slot: 3 }]);
  const [holder, other] = s.participants;
  await runDays(t, s, 16, 16);
  const day = await dayOn(t, s, "2027-01-16");
  const two = await readOf(t, day._id, 2);
  const three = await readOf(t, day._id, 3);
  vi.setSystemTime(dubai("2027-01-16T23:30"));
  await t.run(async (ctx) => {
    await ctx.db.patch(two._id, { readerId: other, reassignedAt: Date.now() });
    await ctx.db.patch(three._id, { doneAt: 1 });
    await enqueue(ctx, {
      khatmaId: s.khatmaId,
      participantId: other!,
      dayId: day._id,
      kind: "assigned",
      juz: [2],
      number: day.number,
    });
  });
  await tickAt(t, s, "2027-01-16T23:45"); // still quiet hours: it waits
  await runDays(t, s, 17, 17); // the day closed first, so it's skipped
  const assigned = await t.run(async (ctx) =>
    (await ctx.db.query("rotaOutbox").collect()).find(
      (r) => r.kind === "assigned",
    ),
  );
  expect(assigned?.skippedAt).not.toBeNull();
  expect(await misses(t, holder!)).toBe(0);
  expect(await misses(t, other!)).toBe(0);
});

test("a juz' whose message failed to send is no miss", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [{ slot: 2 }]);
  const [id] = s.participants;
  await t.run((ctx) => ctx.db.patch(id!, { missCount: 2 }));
  vi.setSystemTime(dubai("2027-01-16T08:00"));
  await t.mutation(internal.rotaDays.tick, { khatmaId: s.khatmaId });
  await deliverRows(t, (kind) => kind === "juz", false);
  await runDays(t, s, 17, 17);
  // Told of nothing and read nothing: the day says nothing either way.
  expect(await misses(t, id!)).toBe(2);
});

test("a welcome that named today's juz' tells the reader of it", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [{ slot: 2, joinedAt: null }]);
  const [id] = s.participants;
  await tickAt(t, s, "2027-01-16T08:00");
  vi.setSystemTime(dubai("2027-01-16T10:00"));
  await t.mutation(internal.rotaInbound.handle, {
    phone: "+971500000100",
    text: joinText("ختمة", "JNC234"),
    now: Date.now(),
  });
  const day = await dayOn(t, s, "2027-01-16");
  expect((await readOf(t, day._id, 2)).toldIds).toEqual([id]);
  // Still, a day that began before they joined isn't counted; the next one is.
  await runDays(t, s, 17, 18);
  expect(await misses(t, id!)).toBe(1);
});

test("a holder with nothing to read keeps their count as it was", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [{ slot: 2 }, { slot: 3 }]);
  const [holder, other] = s.participants;
  await t.run((ctx) => ctx.db.patch(holder!, { missCount: 2 }));
  await runDays(t, s, 16, 16);
  const day = await dayOn(t, s, "2027-01-16");
  const two = await readOf(t, day._id, 2);
  await t.run((ctx) =>
    ctx.db.patch(two._id, { readerId: other, reassignedAt: 1 }),
  );
  await runDays(t, s, 17, 17);
  expect(await misses(t, holder!)).toBe(2);
});

test("a shared juz' either reader finished is read for both; unread, it's a miss for both", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [{ slot: 2 }, { slot: 3 }]);
  const [first, second] = s.participants;
  // The second reader shares slot 2 instead of holding slot 3.
  await t.run(async (ctx) => {
    const own = await ctx.db
      .query("rotaSlots")
      .withIndex("by_participant", (q) => q.eq("participantId", second!))
      .first();
    await ctx.db.patch(own!._id, { slot: 2, second: true });
  });
  await runDays(t, s, 16, 17);
  expect(await misses(t, first!)).toBe(1);
  expect(await misses(t, second!)).toBe(1);

  // The second reader finishes the 17th's shared juz' (3 on khatma 2).
  const day = await dayOn(t, s, "2027-01-17");
  const shared = await readOf(t, day._id, 3);
  expect(shared.partnerId).toBe(second);
  await t.run((ctx) =>
    ctx.db.patch(shared._id, { doneAt: Date.now(), doneById: second }),
  );
  await runDays(t, s, 18, 18);
  expect(await misses(t, first!)).toBe(0);
  expect(await misses(t, second!)).toBe(0);
});

test("a juz' the organizer marked done is no miss", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [{ slot: 2 }]);
  const [id] = s.participants;
  await t.run((ctx) => ctx.db.patch(id!, { missCount: 3 }));
  await runDays(t, s, 16, 16);
  const day = await dayOn(t, s, "2027-01-16");
  const read = await readOf(t, day._id, 2);
  await t.run((ctx) =>
    ctx.db.patch(read._id, { doneAt: Date.now(), doneByOrganizer: true }),
  );
  await runDays(t, s, 17, 17);
  expect(await misses(t, id!)).toBe(0);
});

test("a late «أتممت» within the window saves the day: the count waits for it", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [{ slot: 2 }]);
  const [id] = s.participants;
  await tickAt(t, s, "2027-01-16T08:00");
  await tickAt(t, s, "2027-01-17T00:00"); // closes the 16th; the window runs to 08:00
  expect((await dayOn(t, s, "2027-01-16")).settledAt).toBeNull();
  await markRead(t, s, "2027-01-16", 2);
  await tickAt(t, s, "2027-01-17T08:00");
  expect(await misses(t, id!)).toBe(0);
  expect((await dayOn(t, s, "2027-01-16")).settledAt).toBe(
    dubai("2027-01-17T08:00"),
  );
});

test("only a joined, listed reader who wasn't stopped and joined before the day began is counted", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [
    { slot: 2 },
    { slot: 3, joinedAt: dubai("2027-01-16T10:00") },
    { slot: 4, joinedAt: null },
    { slot: 5, stoppedAt: 1 },
    { slot: 6, silencedAt: 1 },
    { slot: 7 },
  ]);
  const [reader, late, never, stopped, silenced, removed] = s.participants;
  await t.run(async (ctx) => {
    await ctx.db.patch(silenced!, { missCount: 5 });
    await ctx.db.patch(removed!, { removedAt: 1 });
  });
  await runDays(t, s, 16, 17);
  expect(await misses(t, reader!)).toBe(1);
  // Joined after the 16th began: that day doesn't count against them.
  expect(await misses(t, late!)).toBe(0);
  expect(await misses(t, never!)).toBe(0);
  expect(await misses(t, stopped!)).toBe(0);
  expect(await misses(t, silenced!)).toBe(5);
  expect(await misses(t, removed!)).toBe(0);
});

test("a day that closes while the khatma is paused doesn't count", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [{ slot: 2 }]);
  const [id] = s.participants;
  await runDays(t, s, 16, 16);
  await t.run(async (ctx) => {
    const k = await ctx.db.get(s.khatmaId);
    await ctx.db.patch(s.khatmaId, { rota: { ...k!.rota!, pausedAt: 1 } });
  });
  await runDays(t, s, 17, 17);
  expect(await misses(t, id!)).toBe(0);
});

// ---------------------------------------------------------------------------
// Warnings and the stop

test("with the default 5: warnings at 3 and 4, the organizer told at the first sent, and the stop at 5", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [{ slot: 2 }]);
  await openWindow(t);
  const [id] = s.participants;
  await runDays(t, s, 16, 18); // two misses
  expect(await warnings(t)).toEqual([]);
  expect(await organizerNotes(t, s, "rotaMissWarned")).toEqual([]);

  await runDays(t, s, 19, 19); // the third
  expect(await warnings(t)).toEqual([
    { participantId: id, miss: { count: 3, stopAt: 5 } },
  ]);
  expect((await participant(t, id!)).missWarnedAt).toBeGreaterThanOrEqual(
    dubai("2027-01-19T08:00"),
  );
  const told = await organizerNotes(t, s, "rotaMissWarned");
  expect(told).toHaveLength(1);
  expect(told[0]).toMatchObject({ name: "قارئ 1", count: 3 });

  await runDays(t, s, 20, 20); // the fourth: the last warning, no second note
  expect(await sentWarnings(t)).toEqual([
    { count: 3, stopAt: 5 },
    { count: 4, stopAt: 5 },
  ]);
  expect(await organizerNotes(t, s, "rotaMissWarned")).toHaveLength(1);
  expect((await participant(t, id!)).silencedAt ?? null).toBeNull();

  await runDays(t, s, 21, 21); // the fifth stops the messages
  const stopped = await participant(t, id!);
  expect(stopped.silencedAt).toBe(dubai("2027-01-21T08:00"));
  expect(stopped.missCount).toBe(5);
  expect(await warnings(t)).toHaveLength(2);
  const silenced = await organizerNotes(t, s, "rotaMissStopped");
  expect(silenced).toHaveLength(1);
  expect(silenced[0]).toMatchObject({ name: "قارئ 1", count: 5 });
  // The old silence rule's kinds aren't used any more.
  expect(await organizerNotes(t, s, "rotaSilent")).toEqual([]);
  expect(await organizerNotes(t, s, "rotaSilenced")).toEqual([]);

  // Nothing more is counted, and no juz' message goes to them.
  await runDays(t, s, 22, 22);
  expect(await misses(t, id!)).toBe(5);
  expect(await organizerNotes(t, s, "rotaMissStopped")).toHaveLength(1);
  const juz = await t.run(async (ctx) =>
    (await ctx.db.query("rotaOutbox").collect()).filter(
      (r) => r.kind === "juz" && r.createdAt >= dubai("2027-01-22T00:00"),
    ),
  );
  expect(juz).toEqual([]);
});

test("nobody is stopped before a warning reached them: the warnings go on, each saying the next miss stops", async () => {
  const t = convexTest(schema, modules);
  // No window and no template: every warning is dropped.
  const s = await setup(t, [{ slot: 2 }]);
  const [id] = s.participants;
  await runDays(t, s, 16, 22); // six misses
  let p = await participant(t, id!);
  expect(p.missCount).toBe(6);
  expect(p.silencedAt ?? null).toBeNull();
  expect(p.missWarnedAt ?? null).toBeNull();
  expect(await sentWarnings(t)).toEqual([]);
  expect((await warnings(t)).map((w) => w.miss)).toEqual([
    { count: 3, stopAt: 5 },
    { count: 4, stopAt: 5 },
    { count: 5, stopAt: 6 },
    { count: 6, stopAt: 7 },
  ]);
  // No organizer note for a warning that never went.
  expect(await organizerNotes(t, s, "rotaMissWarned")).toEqual([]);
  expect(await organizerNotes(t, s, "rotaMissStopped")).toEqual([]);

  // They write in: the seventh miss's warning reaches them and tells the organizers.
  await openWindow(t);
  await runDays(t, s, 23, 23);
  expect(await sentWarnings(t)).toEqual([{ count: 7, stopAt: 8 }]);
  expect(missWarningText(7, 8)).toContain("إن لم تُسجَّل قراءتك القادمة");
  expect((await organizerNotes(t, s, "rotaMissWarned"))[0]?.count).toBe(7);
  p = await participant(t, id!);
  expect(p.silencedAt ?? null).toBeNull();

  // The next miss stops them.
  await runDays(t, s, 24, 24);
  p = await participant(t, id!);
  expect(p.silencedAt).toBe(dubai("2027-01-24T08:00"));
  expect((await organizerNotes(t, s, "rotaMissStopped"))[0]?.count).toBe(8);
});

test("a warning that couldn't go tells the organizers once a streak, so they can reach the reader", async () => {
  const t = convexTest(schema, modules);
  // No window and no template: every warning is dropped.
  const s = await setup(t, [{ slot: 2 }]);
  const [id] = s.participants;
  await runDays(t, s, 16, 19); // the third miss: its warning can't go
  let told = await organizerNotes(t, s, "rotaMissUnwarned");
  expect(told).toHaveLength(1);
  expect(told[0]).toMatchObject({ name: "قارئ 1", count: 3 });
  expect((await participant(t, id!)).missUnwarnedAt).not.toBeNull();
  await runDays(t, s, 20, 22); // more dropped warnings: no more notes
  expect(await organizerNotes(t, s, "rotaMissUnwarned")).toHaveLength(1);

  // A day read starts a new streak, which may tell them again.
  await markRead(t, s, "2027-01-22", 8);
  await runDays(t, s, 23, 23);
  expect(await participant(t, id!)).toMatchObject({
    missCount: 0,
    missUnwarnedAt: null,
  });
  await runDays(t, s, 24, 26);
  told = await organizerNotes(t, s, "rotaMissUnwarned");
  expect(told.map((n) => n.count)).toEqual([3, 3]);
});

test("a warning whose send failed leaves the streak unwarned: no stop, and the organizers hear", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [{ slot: 2 }], { missStopCount: 3 });
  await openWindow(t);
  const [id] = s.participants;
  for (const d of [16, 17, 18, 19]) {
    await tickAt(t, s, `2027-01-${d}T08:00`);
    await deliverWarnings(t, false);
  }
  const p = await participant(t, id!);
  expect(p.missCount).toBe(3);
  expect(p.missWarnedAt ?? null).toBeNull();
  expect(p.silencedAt ?? null).toBeNull();
  expect(await organizerNotes(t, s, "rotaMissWarned")).toEqual([]);
  expect(await organizerNotes(t, s, "rotaMissUnwarned")).toHaveLength(1);

  // The next warning goes through; the miss after it stops them.
  await runDays(t, s, 20, 20);
  expect((await participant(t, id!)).missWarnedAt).not.toBeNull();
  expect(await organizerNotes(t, s, "rotaMissWarned")).toHaveLength(1);
  await runDays(t, s, 21, 21);
  expect((await participant(t, id!)).silencedAt).not.toBeNull();
});

test("a lowered count stops nobody without a warning sent in this streak", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [{ slot: 2 }], { missStopCount: 10 });
  await openWindow(t);
  const [id] = s.participants;
  await runDays(t, s, 16, 22); // six misses, below the first warning at 8
  expect(await warnings(t)).toEqual([]);
  await t.run(async (ctx) => {
    const k = await ctx.db.get(s.khatmaId);
    await ctx.db.patch(s.khatmaId, { rota: { ...k!.rota!, missStopCount: 5 } });
  });
  await runDays(t, s, 23, 23); // the seventh: past 5, but no warning yet
  expect((await participant(t, id!)).silencedAt ?? null).toBeNull();
  expect(await sentWarnings(t)).toEqual([{ count: 7, stopAt: 8 }]);
  await runDays(t, s, 24, 24);
  expect((await participant(t, id!)).silencedAt).not.toBeNull();
});

test("a day read between the warnings starts over: warnings and the organizer note come again only at 3", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [{ slot: 2 }]);
  await openWindow(t);
  const [id] = s.participants;
  await runDays(t, s, 16, 19); // three misses, one warning sent
  expect((await participant(t, id!)).missWarnedAt).not.toBeNull();
  await markRead(t, s, "2027-01-19", 5);
  await runDays(t, s, 20, 20);
  expect(await participant(t, id!)).toMatchObject({
    missCount: 0,
    missWarnedAt: null,
  });
  await runDays(t, s, 21, 23); // three more
  expect((await warnings(t)).map((w) => w.miss?.count)).toEqual([3, 3]);
  expect(await organizerNotes(t, s, "rotaMissWarned")).toHaveLength(2);
});

test("a warning whose count moved on since it was queued isn't sent", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [{ slot: 2 }]);
  await openWindow(t);
  const [id] = s.participants;
  for (const d of [16, 17, 18, 19]) {
    await tickAt(t, s, `2027-01-${d}T08:00`); // queues the warning at 3, unsent
  }
  const row = await t.run(async (ctx) =>
    (await ctx.db.query("rotaOutbox").collect()).find(
      (r) => r.kind === "missWarning",
    ),
  );
  // The organizer marked the day read meanwhile, and the count started over.
  await t.run((ctx) => ctx.db.patch(id!, { missCount: 0 }));
  expect(
    await t.query(internal.rotaOutbox.plan, { outboxId: row!._id }),
  ).toBeNull();
});

test("a khatma's own count of 3 warns at 1 and 2 and stops at 3", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [{ slot: 2 }], { missStopCount: 3 });
  await openWindow(t);
  const [id] = s.participants;
  await runDays(t, s, 16, 17);
  expect((await warnings(t)).map((w) => w.miss)).toEqual([
    { count: 1, stopAt: 3 },
  ]);
  expect(await organizerNotes(t, s, "rotaMissWarned")).toHaveLength(1);
  await runDays(t, s, 18, 18);
  expect((await warnings(t)).map((w) => w.miss?.count)).toEqual([1, 2]);
  await runDays(t, s, 19, 19);
  expect((await participant(t, id!)).silencedAt).not.toBeNull();
  expect((await organizerNotes(t, s, "rotaMissStopped"))[0]?.count).toBe(3);
});

test("a count of 10 warns at 8 and 9", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [{ slot: 2 }], { missStopCount: 10 });
  await openWindow(t);
  const [id] = s.participants;
  await runDays(t, s, 16, 23); // seven misses
  expect(await warnings(t)).toEqual([]);
  await runDays(t, s, 24, 25);
  expect((await warnings(t)).map((w) => w.miss)).toEqual([
    { count: 8, stopAt: 10 },
    { count: 9, stopAt: 10 },
  ]);
  expect((await organizerNotes(t, s, "rotaMissWarned"))[0]?.count).toBe(8);
  expect((await participant(t, id!)).silencedAt ?? null).toBeNull();
  await runDays(t, s, 26, 26);
  expect((await participant(t, id!)).silencedAt).not.toBeNull();
});

test("a count of 2 warns once, at 1, and tells the organizer then", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [{ slot: 2 }], { missStopCount: 2 });
  await openWindow(t);
  const [id] = s.participants;
  await runDays(t, s, 16, 17);
  expect((await warnings(t)).map((w) => w.miss)).toEqual([
    { count: 1, stopAt: 2 },
  ]);
  expect(await organizerNotes(t, s, "rotaMissWarned")).toHaveLength(1);
  await runDays(t, s, 18, 18);
  expect((await participant(t, id!)).silencedAt).not.toBeNull();
});

test("the admin's default applies to a khatma without its own count", async () => {
  const t = convexTest(schema, modules);
  await setSetting(t, "rotaMissStopCount", 3);
  const s = await setup(t, [{ slot: 2 }]);
  await runDays(t, s, 16, 17);
  expect((await warnings(t)).map((w) => w.miss)).toEqual([
    { count: 1, stopAt: 3 },
  ]);

  // The khatma's own count wins over the default.
  const t2 = convexTest(schema, modules);
  await setSetting(t2, "rotaMissStopCount", 3);
  const s2 = await setup(t2, [{ slot: 2 }], { missStopCount: 5 });
  await runDays(t2, s2, 16, 17);
  expect(await warnings(t2)).toEqual([]);
});

test("0 is off: no warnings, no stop, and no count left to stop someone later", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [{ slot: 2 }], { missStopCount: 0 });
  await openWindow(t);
  const [id] = s.participants;
  await t.run((ctx) => ctx.db.patch(id!, { missCount: 4, missWarnedAt: 1 }));
  await runDays(t, s, 16, 30);
  expect(await warnings(t)).toEqual([]);
  expect(await organizerNotes(t, s, "rotaMissWarned")).toEqual([]);
  expect(await organizerNotes(t, s, "rotaMissStopped")).toEqual([]);
  const p = await participant(t, id!);
  expect(p.silencedAt ?? null).toBeNull();
  expect(p.missCount).toBe(0);
  expect(p.missWarnedAt).toBeNull();
});

// ---------------------------------------------------------------------------
// Back on

test("a day that started before the organizer turned messages back on isn't counted", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [{ slot: 2 }]);
  const [id] = s.participants;
  await t.run((ctx) =>
    ctx.db.patch(id!, { silencedAt: 1, missCount: 5, missWarnedAt: 1 }),
  );
  await tickAt(t, s, "2027-01-16T08:00"); // their juz' message is skipped
  // Turned back on mid-day, the way «أعد الرسائل إليه» does.
  await t.run((ctx) =>
    ctx.db.patch(id!, {
      silencedAt: null,
      missCount: 0,
      missWarnedAt: null,
      resumedAt: dubai("2027-01-16T12:00"),
    }),
  );
  await runDays(t, s, 17, 17); // closes the 16th, which started before
  expect(await misses(t, id!)).toBe(0);
  await runDays(t, s, 18, 18); // the 17th counts
  expect(await misses(t, id!)).toBe(1);
});

// ---------------------------------------------------------------------------
// How a warning goes out

/** The plan of the reader's only miss warning, once three misses queued it. */
async function warningPlan(t: T, window: boolean) {
  const s = await setup(t, [{ slot: 2 }]);
  if (window) {
    await t.run((ctx) =>
      ctx.db.insert("waContacts", {
        phone: "+971500000100",
        lastInboundAt: dubai("2027-01-19T07:00"),
      }),
    );
  }
  for (const d of [16, 17, 18, 19]) {
    await tickAt(t, s, `2027-01-${d}T08:00`);
  }
  const row = await t.run(async (ctx) =>
    (await ctx.db.query("rotaOutbox").collect()).find(
      (r) => r.kind === "missWarning",
    ),
  );
  return await t.query(internal.rotaOutbox.plan, { outboxId: row!._id });
}

test("inside the window a warning goes as free-form text", async () => {
  const t = convexTest(schema, modules);
  expect(await warningPlan(t, true)).toEqual({
    phone: "+971500000100",
    message: { text: `*ختمة*\n${missWarningText(3, 5)}` },
  });
});

test("outside the window a warning is dropped while its template awaits Meta", async () => {
  const t = convexTest(schema, modules);
  expect(await warningPlan(t, false)).toBeNull();
});

test("once the template is switched on, a warning outside the window goes as the template", async () => {
  const t = convexTest(schema, modules);
  await setSetting(t, "rotaMissWarningTemplateOn", true);
  expect(await warningPlan(t, false)).toEqual({
    phone: "+971500000100",
    message: {
      name: "wirdak_rota_miss_warning",
      header: "ختمة",
      body: ["3 مرات", "5 مرات متتالية"],
    },
  });
});

test("a warning queued before the reader was stopped isn't sent", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, [{ slot: 2 }]);
  await runDays(t, s, 16, 19);
  const row = await t.run(async (ctx) =>
    (await ctx.db.query("rotaOutbox").collect()).find(
      (r) => r.kind === "missWarning",
    ),
  );
  await t.run((ctx) => ctx.db.patch(s.participants[0]!, { silencedAt: 1 }));
  expect(
    await t.query(internal.rotaOutbox.plan, { outboxId: row!._id }),
  ).toBeNull();
});
