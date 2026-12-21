import { convexTest, type TestConvexForDataModel } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { DataModel, Id } from "./_generated/dataModel";
import { sha256Hex } from "./lib/crypto";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

// 2027-01-15 11:00 in Asia/Dubai (a Friday); the khatma's first day is today.
const NOW = Date.UTC(2027, 0, 15, 7, 0, 0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

type T = TestConvexForDataModel<DataModel>;

/** These tests read from today, which needs the admin's start-tomorrow rule off. */
const allowStartToday = (t: T) =>
  t.run((ctx) =>
    ctx.db.insert("settings", {
      key: "rotaStartNextDay",
      value: false,
      updatedAt: 0,
    }),
  );

let seq = 0;

async function person(t: T, name = "المنظم") {
  seq += 1;
  const token = `token-${seq}`;
  const tokenHash = await sha256Hex(token);
  const personId = await t.run(async (ctx) => {
    const id = await ctx.db.insert("people", {
      phone: `+9715000300${String(seq).padStart(2, "0")}`,
      displayName: name,
      verifiedAt: 0,
      timeZone: "Asia/Dubai",
      lastSeenAt: NOW,
      rotaAllowed: true,
    });
    await ctx.db.insert("sessions", {
      personId: id,
      tokenHash,
      alertTokenHash: `alert-${seq}`,
      deviceLabel: "test",
      createdAt: NOW,
      lastUsedAt: NOW,
    });
    return id;
  });
  return { personId, token };
}

/** A weekly (Fridays) rota khatma, set up, whose first day is today. */
async function setup(t: T, finished = true) {
  const who = await person(t);
  await allowStartToday(t);
  const { inviteCode } = await t.action(api.rota.create, {
    sessionToken: who.token,
    name: "ختمة",
    days: { kind: "weekly", weekdays: [5], everyWeeks: 1 },
    firstDate: "2027-01-15",
    endDate: null,
  });
  if (finished) {
    await t.mutation(api.rota.finishSetup, {
      sessionToken: who.token,
      inviteCode,
    });
  }
  const khatmaId = await t.run(async (ctx) => {
    const k = await ctx.db
      .query("khatmas")
      .withIndex("by_inviteCode", (q) => q.eq("inviteCode", inviteCode))
      .first();
    return k!._id;
  });
  return { ...who, inviteCode, khatmaId };
}
type Setup = Awaited<ReturnType<typeof setup>>;

async function startDay(t: T, s: Setup) {
  await t.mutation(internal.rotaDays.tick, { khatmaId: s.khatmaId });
}

let phoneSeq = 0;
async function add(t: T, s: Setup, juz?: number) {
  phoneSeq += 1;
  const r = await t.mutation(api.rota.addParticipant, {
    sessionToken: s.token,
    inviteCode: s.inviteCode,
    name: `قارئ ${phoneSeq}`,
    phone: `+97150666${String(phoneSeq).padStart(4, "0")}`,
    ...(juz === undefined ? {} : { juz }),
  });
  if (!("participantId" in r)) throw new Error(JSON.stringify(r));
  return r.participantId;
}

function today(t: T, s: Setup, token = s.token) {
  return t.query(api.rota.today, {
    sessionToken: token,
    inviteCode: s.inviteCode,
  });
}

async function tile(t: T, s: Setup, juz: number) {
  const view = await today(t, s);
  const found = view?.tiles.find((x) => x.juz === juz);
  if (!found) throw new Error(`no tile for juz ${juz}`);
  return found;
}

type Outcome =
  | { ok: true; completed?: boolean }
  | { error: "not_found" | "closed" | "done" | "too_many_changes" };

/** Calls one of the organizer's actions; every action's arguments are plain ids. */
function act(
  t: T,
  s: Setup,
  name: "reassign" | "markDone" | "markNotDone",
  args: { readId: Id<"rotaReads">; participantId?: Id<"rotaParticipants"> },
  token = s.token,
): Promise<Outcome> {
  return t.mutation(api.rota[name], {
    sessionToken: token,
    inviteCode: s.inviteCode,
    ...args,
  } as {
    sessionToken: string;
    inviteCode: string;
    readId: Id<"rotaReads">;
    participantId: Id<"rotaParticipants">;
  }) as Promise<Outcome>;
}

function closeDay(t: T, s: Setup) {
  return t.run(async (ctx) => {
    const day = await ctx.db
      .query("rotaDays")
      .withIndex("by_khatma_n", (q) => q.eq("khatmaId", s.khatmaId))
      .first();
    await ctx.db.patch(day!._id, { closedAt: NOW });
  });
}

test("shows 30 unread tiles, the day and the next one after a start", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  await add(t, s); // takes the first free juz' of the next day
  await joinAll(t);
  expect((await today(t, s))?.day).toBeNull();

  await startDay(t, s);
  const view = await today(t, s);
  expect(view?.day).toMatchObject({
    number: 1,
    cycle: 1,
    date: "2027-01-15",
    doneCount: 0,
    completedAt: null,
  });
  expect(view?.next).toEqual({ number: 2, date: "2027-01-22" });
  expect(view?.paused).toBe(false);
  expect(view?.archived).toBe(false);
  expect(view?.tiles).toHaveLength(30);
  expect(view?.tiles.map((x) => x.juz)).toEqual(
    Array.from({ length: 30 }, (_, i) => i + 1),
  );
  expect(view?.tiles.every((x) => x.state === "unread")).toBe(true);
  expect(view?.participants.map((p) => p.isMe)).toEqual([true, false]);
  expect(view?.participants.every((p) => !p.doneToday)).toBe(true);
});

test("reassigning juz' 8 shows it reassigned with both names", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const holder = await add(t, s, 8);
  const reader = await add(t, s, 9);
  await joinAll(t);
  await startDay(t, s);
  const before = await tile(t, s, 8);
  expect(before).toMatchObject({ state: "unread", readerId: holder });

  expect(
    await act(t, s, "reassign", {
      readId: before.readId,
      participantId: reader,
    }),
  ).toEqual({ ok: true });
  const after = await tile(t, s, 8);
  expect(after.state).toBe("reassigned");
  expect(after.readerId).toBe(reader);
  expect(after.holderName).toBe(before.readerName);
  expect(after.readerName).toBe((await tile(t, s, 9)).readerName);
  expect(after.holderName).not.toBe(after.readerName);
});

test("the organizer can take a juz' themselves", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const other = await add(t, s, 8);
  await joinAll(t);
  await startDay(t, s);
  const eight = await tile(t, s, 8);
  expect(eight.state).toBe("unread");
  expect(eight.readerId).toBe(other);

  const me = (await today(t, s))!.participants.find((p) => p.isMe)!;
  expect(
    await act(t, s, "reassign", { readId: eight.readId, participantId: me.id }),
  ).toEqual({ ok: true });
  const after = await tile(t, s, 8);
  expect(after.state).toBe("reassigned");
  expect(after.readerId).toBe(me.id);
  expect(after.readerName).toBe("المنظم");
  expect(after.holderName).toMatch(/^قارئ/);
  const row = await t.run((ctx) => ctx.db.get(eight.readId));
  expect(row?.reassignedAt).toBeGreaterThanOrEqual(NOW);
});

test("reassigning a done juz', a stranger or a missing read is refused", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const other = await add(t, s, 8);
  await startDay(t, s);
  const eight = await tile(t, s, 8);
  await act(t, s, "markDone", { readId: eight.readId });
  expect(
    await act(t, s, "reassign", { readId: eight.readId, participantId: other }),
  ).toEqual({ error: "done" });

  const nine = await tile(t, s, 9);
  const elsewhere = await t.run(async (ctx) => {
    const { _id, _creationTime, ...k } = (await ctx.db.get(s.khatmaId))!;
    void _id;
    void _creationTime;
    const id = await ctx.db.insert("khatmas", { ...k, inviteCode: "other" });
    return await ctx.db.insert("rotaParticipants", {
      khatmaId: id,
      name: "غريب",
      phone: "+971500000099",
      personId: null,
      addedAt: 0,
      removedAt: null,
    });
  });
  expect(
    await act(t, s, "reassign", {
      readId: nine.readId,
      participantId: elsewhere,
    }),
  ).toEqual({ error: "not_found" });
});

test("marking all 30 done completes the day once; marking one not done undoes it", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  await startDay(t, s);
  const tiles = (await today(t, s))!.tiles;
  const results: unknown[] = [];
  for (const x of tiles) {
    results.push(await act(t, s, "markDone", { readId: x.readId }));
  }
  expect(
    results.filter((r) => (r as { completed?: boolean }).completed),
  ).toHaveLength(1);
  expect((results[29] as { completed: boolean }).completed).toBe(true);

  const done = await today(t, s);
  expect(done?.day?.doneCount).toBe(30);
  expect(done?.day?.completedAt).toBeGreaterThanOrEqual(NOW);
  expect(done?.tiles.every((x) => x.state === "done")).toBe(true);
  expect(done?.participants.every((p) => p.doneToday)).toBe(true);
  const row = await t.run((ctx) => ctx.db.get(tiles[0]!.readId));
  expect(row?.doneByOrganizer).toBe(true);

  const mine = tiles.find((x) => x.readerId !== null)!;
  expect(await act(t, s, "markNotDone", { readId: mine.readId })).toEqual({
    ok: true,
  });
  const undone = await today(t, s);
  expect(undone?.day?.doneCount).toBe(29);
  expect(undone?.day?.completedAt).toBeNull();
  expect((await tile(t, s, mine.juz)).state).toBe("unread");
  expect(undone?.participants.every((p) => p.doneToday)).toBe(false);

  expect(await act(t, s, "markDone", { readId: mine.readId })).toEqual({
    ok: true,
    completed: true,
  });
});

test("actions on a closed day return closed", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const other = await add(t, s, 8);
  await startDay(t, s);
  const eight = await tile(t, s, 8);
  await closeDay(t, s);
  expect(await act(t, s, "markDone", { readId: eight.readId })).toEqual({
    error: "closed",
  });
  expect(await act(t, s, "markNotDone", { readId: eight.readId })).toEqual({
    error: "closed",
  });
  expect(
    await act(t, s, "reassign", { readId: eight.readId, participantId: other }),
  ).toEqual({ error: "closed" });
  // Today's closed day still shows.
  expect((await today(t, s))?.day?.number).toBe(1);
});

test("a read that does not exist is not_found", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  await startDay(t, s);
  const readId = (await tile(t, s, 1)).readId;
  await t.run((ctx) => ctx.db.delete(readId));
  expect(await act(t, s, "markDone", { readId })).toEqual({
    error: "not_found",
  });
  expect(await act(t, s, "markNotDone", { readId })).toEqual({
    error: "not_found",
  });
});

test("a non-organizer gets null and forbidden", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  await startDay(t, s);
  const readId = (await tile(t, s, 1)).readId;
  const stranger = await person(t, "غريب");
  const participantId = (await today(t, s))!.participants[0]!.id;
  expect(await today(t, s, stranger.token)).toBeNull();
  for (const [name, args] of [
    ["markDone", { readId }],
    ["markNotDone", { readId }],
    ["reassign", { readId, participantId }],
  ] as const) {
    await expect(act(t, s, name, args, stranger.token)).rejects.toThrow(
      /forbidden/,
    );
  }
});

test("a read of another khatma is not_found for this khatma's organizer", async () => {
  const t = convexTest(schema, modules);
  const a = await setup(t);
  const b = await setup(t);
  await startDay(t, a);
  await startDay(t, b);
  const mine = await add(t, a, 8);
  const theirs = await tile(t, b, 8);
  for (const [name, args] of [
    ["reassign", { readId: theirs.readId, participantId: mine }],
    ["markDone", { readId: theirs.readId }],
    ["markNotDone", { readId: theirs.readId }],
  ] as const) {
    expect(await act(t, a, name, args)).toEqual({ error: "not_found" });
  }
  expect((await tile(t, b, 8)).state).toBe("unread");
});

test("today says whether setup is done", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t, false);
  await startDay(t, s);
  expect(await today(t, s)).toMatchObject({ setupDone: false, day: null });
  await t.mutation(api.rota.finishSetup, {
    sessionToken: s.token,
    inviteCode: s.inviteCode,
  });
  await startDay(t, s);
  expect(await today(t, s)).toMatchObject({
    setupDone: true,
    day: { number: 1 },
  });
});

/** Marks participants as having sent their join message, so messages can reach them. */
async function join(t: T, ...ids: Id<"rotaParticipants">[]) {
  for (const id of ids) {
    await t.run((ctx) => ctx.db.patch(id, { joinedAt: NOW - 3_600_000 }));
  }
}

function queued(t: T, kind: string) {
  return t.run(async (ctx) => {
    const rows = await ctx.db.query("rotaOutbox").collect();
    return rows
      .filter((r) => r.kind === kind)
      .map((r) => ({ participantId: r.participantId, juz: r.juz }));
  });
}

test("reassigning queues assigned for the new reader and covered for the holder", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const holder = await add(t, s, 8);
  const reader = await add(t, s, 9);
  await join(t, holder, reader);
  await startDay(t, s);
  const eight = await tile(t, s, 8);
  await act(t, s, "reassign", { readId: eight.readId, participantId: reader });
  expect(await queued(t, "assigned")).toEqual([
    { participantId: reader, juz: [8] },
  ]);
  expect(await queued(t, "covered")).toEqual([
    { participantId: holder, juz: [8] },
  ]);
});

test("giving a juz' back to its holder queues assigned but no covered", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const holder = await add(t, s, 8);
  await join(t, holder);
  await startDay(t, s);
  const eight = await tile(t, s, 8);
  await act(t, s, "reassign", { readId: eight.readId, participantId: holder });
  expect(await queued(t, "assigned")).toEqual([
    { participantId: holder, juz: [8] },
  ]);
  expect(await queued(t, "covered")).toEqual([]);
});

test("the organizer finishing the day queues complete once for every joined participant", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const a = await add(t, s, 8);
  const b = await add(t, s, 9);
  const notJoined = await add(t, s, 10);
  await join(t, a, b);
  await startDay(t, s);
  const view = await today(t, s);
  const all = view!.tiles;
  for (const x of all.slice(0, 29)) {
    await act(t, s, "markDone", { readId: x.readId });
  }
  expect(await queued(t, "complete")).toEqual([]);

  const last = all[29]!;
  expect(await act(t, s, "markDone", { readId: last.readId })).toEqual({
    ok: true,
    completed: true,
  });
  const rows = await queued(t, "complete");
  expect(rows.map((r) => r.participantId).sort()).toEqual([a, b].sort());
  expect(rows.some((r) => r.participantId === notJoined)).toBe(false);

  // Undoing and redoing the last juz' doesn't celebrate again.
  await act(t, s, "markNotDone", { readId: last.readId });
  expect(await act(t, s, "markDone", { readId: last.readId })).toEqual({
    ok: true,
    completed: true,
  });
  expect(await queued(t, "complete")).toHaveLength(2);
});

test("two reassignments to one reader before delivery make one message naming both ajza'", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const holder = await add(t, s, 8);
  const reader = await add(t, s, 9);
  await join(t, holder, reader);
  await startDay(t, s);
  const eight = await tile(t, s, 8);
  const ten = await tile(t, s, 10);
  await act(t, s, "reassign", { readId: ten.readId, participantId: holder });
  await act(t, s, "reassign", { readId: eight.readId, participantId: reader });
  const nine = await tile(t, s, 9);
  await act(t, s, "reassign", { readId: nine.readId, participantId: holder });
  expect(await queued(t, "assigned")).toEqual([
    { participantId: holder, juz: [9, 10] },
    { participantId: reader, juz: [8] },
  ]);
});

test("a reassignment after the first message went out makes a new message", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const holder = await add(t, s, 8);
  const reader = await add(t, s, 9);
  await join(t, holder, reader);
  await startDay(t, s);
  await act(t, s, "reassign", {
    readId: (await tile(t, s, 8)).readId,
    participantId: reader,
  });
  await t.run(async (ctx) => {
    const rows = await ctx.db.query("rotaOutbox").collect();
    for (const r of rows) {
      if (r.kind === "assigned" || r.kind === "covered") {
        await ctx.db.patch(r._id, { sentAt: NOW });
      }
    }
  });
  await act(t, s, "reassign", {
    readId: (await tile(t, s, 10)).readId,
    participantId: reader,
  });
  expect(await queued(t, "assigned")).toEqual([
    { participantId: reader, juz: [8] },
    { participantId: reader, juz: [10] },
  ]);
});

test("a juz' moved on from a reader who isn't the holder covers that reader too, once told", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const a = await add(t, s, 8);
  const b = await add(t, s, 9);
  const c = await add(t, s, 10);
  await join(t, a, b, c);
  await startDay(t, s);
  const eight = await tile(t, s, 8);
  await act(t, s, "reassign", { readId: eight.readId, participantId: b });
  // B's message hasn't gone out: the juz' leaves it, and B is told nothing
  await act(t, s, "reassign", { readId: eight.readId, participantId: c });
  expect(await queued(t, "covered")).toEqual([{ participantId: a, juz: [8] }]);
  expect(await queued(t, "assigned")).toEqual([{ participantId: c, juz: [8] }]);

  // Once B was told, moving it on covers B.
  await act(t, s, "reassign", { readId: eight.readId, participantId: b });
  await t.run(async (ctx) => {
    for (const r of await ctx.db.query("rotaOutbox").collect()) {
      await ctx.db.patch(r._id, { sentAt: NOW });
    }
  });
  await act(t, s, "reassign", { readId: eight.readId, participantId: a });
  expect(
    (await queued(t, "covered")).filter((r) => r.participantId === b),
  ).toEqual([{ participantId: b, juz: [8] }]);
});

test("the organizer marking their own juz' done counts as their reply, which turns nothing back on", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const other = await add(t, s, 8);
  await startDay(t, s);
  const me = (await today(t, s))!.participants.find((p) => p.isMe)!;
  await t.run((ctx) =>
    ctx.db.patch(me.id, {
      missCount: 5,
      lastReplyAt: 1,
      silencedAt: 1,
      missWarnedAt: 1,
    }),
  );
  await t.run((ctx) => ctx.db.patch(other, { missCount: 3, lastReplyAt: 1 }));

  // a juz' the organizer reads (2, taken from nobody), then the one they hold
  // that went to someone else (1), then someone else's (8)
  const two = await tile(t, s, 2);
  await act(t, s, "reassign", { readId: two.readId, participantId: me.id });
  await act(t, s, "markDone", { readId: two.readId });
  // Their messages stopped after missed ajza' stay stopped: «أعد الرسائل إليه» turns them on.
  expect(await t.run((ctx) => ctx.db.get(me.id))).toMatchObject({
    lastReplyAt: expect.toSatisfy((at: number) => at >= NOW),
    missCount: 5,
    silencedAt: 1,
  });
  await t.run((ctx) => ctx.db.patch(me.id, { lastReplyAt: 1 }));
  const one = await tile(t, s, 1);
  await act(t, s, "reassign", { readId: one.readId, participantId: other });
  await act(t, s, "markDone", { readId: one.readId });
  expect(await t.run((ctx) => ctx.db.get(me.id))).toMatchObject({
    lastReplyAt: expect.toSatisfy((at: number) => at >= NOW),
  });

  await act(t, s, "markDone", { readId: (await tile(t, s, 8)).readId });
  expect(await t.run((ctx) => ctx.db.get(other))).toMatchObject({
    lastReplyAt: 1,
    missCount: 3,
  });
});

test("the organizer marking their own juz' ends a stop under the old no-reply rule", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  await startDay(t, s);
  const me = (await today(t, s))!.participants.find((p) => p.isMe)!;
  // Stopped by the old rule: no warning behind it.
  await t.run((ctx) =>
    ctx.db.patch(me.id, { silencedAt: 1, silentDays: 7, lastReplyAt: 1 }),
  );
  const mine = (await today(t, s))!.tiles.find((x) => x.readerId === me.id)!;
  await act(t, s, "markDone", { readId: mine.readId });
  expect(await t.run((ctx) => ctx.db.get(me.id))).toMatchObject({
    silencedAt: null,
    silentDays: 0,
  });
});

async function joinAll(t: T) {
  await t.run(async (ctx) => {
    for (const p of await ctx.db.query("rotaParticipants").collect()) {
      await ctx.db.patch(p._id, { joinedAt: NOW });
    }
  });
}

test("reassigning stops at the khatma's hourly limit, for all its organizers together", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const a = await add(t, s, 4);
  const b = await add(t, s, 5);
  await joinAll(t);
  await startDay(t, s);
  await t.run((ctx) =>
    ctx.db.insert("settings", {
      key: "rotaReassignsPerKhatmaPerHour",
      value: 3,
      updatedAt: 0,
    }),
  );
  const { readId } = await tile(t, s, 4);
  const outbox = () => t.run((ctx) => ctx.db.query("rotaOutbox").collect());
  for (const to of [b, a, b]) {
    expect(await act(t, s, "reassign", { readId, participantId: to })).toEqual({
      ok: true,
    });
  }
  const queued = (await outbox()).length;
  expect(await act(t, s, "reassign", { readId, participantId: a })).toEqual({
    error: "too_many_changes",
  });
  // Refused before anything was queued, and the juz' stays with its last reader.
  expect((await outbox()).length).toBe(queued);
  expect((await tile(t, s, 4)).readerId).toBe(b);

  vi.setSystemTime(NOW + 3_600_000 + 1);
  expect(await act(t, s, "reassign", { readId, participantId: a })).toEqual({
    ok: true,
  });
});

test("marking read and unread share one hourly limit", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  await add(t, s, 4);
  await joinAll(t);
  await startDay(t, s);
  await t.run((ctx) =>
    ctx.db.insert("settings", {
      key: "rotaMarksPerKhatmaPerHour",
      value: 4,
      updatedAt: 0,
    }),
  );
  const { readId } = await tile(t, s, 4);
  for (const name of [
    "markDone",
    "markNotDone",
    "markDone",
    "markNotDone",
  ] as const) {
    expect(await act(t, s, name, { readId })).toMatchObject({ ok: true });
  }
  expect(await act(t, s, "markDone", { readId })).toEqual({
    error: "too_many_changes",
  });
  expect((await tile(t, s, 4)).state).not.toBe("done");
});

test("someone who isn't an organizer can't spend the khatma's limit", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  await add(t, s, 4);
  await joinAll(t);
  await startDay(t, s);
  await t.run((ctx) =>
    ctx.db.insert("settings", {
      key: "rotaMarksPerKhatmaPerHour",
      value: 30,
      updatedAt: 0,
    }),
  );
  const stranger = await person(t, "غريب");
  const { readId } = await tile(t, s, 4);
  for (let i = 0; i < 40; i++) {
    await expect(
      act(t, s, "markDone", { readId }, stranger.token),
    ).rejects.toThrow(/forbidden/);
  }
  expect(await act(t, s, "markDone", { readId })).toMatchObject({ ok: true });
});

test("an unread tile says whether the reader answered «ليس بعد»; a done one has no answer", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  await add(t, s, 4);
  await add(t, s, 5);
  await joinAll(t);
  await startDay(t, s);
  const four = await tile(t, s, 4);
  const five = await tile(t, s, 5);
  expect(four.answer).toBe("none");
  await t.run((ctx) => ctx.db.patch(four.readId, { notYetAt: NOW }));
  expect((await tile(t, s, 4)).answer).toBe("notYet");

  await act(t, s, "markDone", { readId: five.readId });
  expect((await tile(t, s, 5)).answer).toBeNull();
  // Done outranks an earlier «ليس بعد».
  await act(t, s, "markDone", { readId: four.readId });
  expect((await tile(t, s, 4)).answer).toBeNull();
});

test("«لم يردّ» is shown only for a reader who joined and can be messaged", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const notJoined = await add(t, s, 4);
  const stopped = await add(t, s, 5);
  const silenced = await add(t, s, 6);
  await add(t, s, 7);
  await joinAll(t);
  await t.run(async (ctx) => {
    await ctx.db.patch(notJoined, { joinedAt: null });
    await ctx.db.patch(stopped, { stoppedAt: NOW });
    await ctx.db.patch(silenced, { silencedAt: NOW });
  });
  await startDay(t, s);
  expect((await tile(t, s, 4)).answer).toBeNull();
  expect((await tile(t, s, 5)).answer).toBeNull();
  expect((await tile(t, s, 6)).answer).toBeNull();
  expect((await tile(t, s, 7)).answer).toBe("none");
  // «ليس بعد» is an answer whoever gave it.
  const four = await tile(t, s, 4);
  await t.run((ctx) => ctx.db.patch(four.readId, { notYetAt: NOW }));
  expect((await tile(t, s, 4)).answer).toBe("notYet");
});

test("reassigning clears the old «ليس بعد»: the new reader has not answered", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  await add(t, s, 8);
  const reader = await add(t, s, 9);
  await joinAll(t);
  await startDay(t, s);
  const eight = await tile(t, s, 8);
  await t.run((ctx) => ctx.db.patch(eight.readId, { notYetAt: NOW }));
  expect((await tile(t, s, 8)).answer).toBe("notYet");
  await act(t, s, "reassign", {
    readId: eight.readId,
    participantId: reader,
  });
  expect((await tile(t, s, 8)).answer).toBe("none");
});

test("a reader whose juz' moved before the day's message hears nothing of it", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const holder = await add(t, s, 8);
  const first = await add(t, s, 9);
  const second = await add(t, s, 10);
  await startDay(t, s);
  await t.run(async (ctx) => {
    const day = await ctx.db.query("rotaDays").first();
    await ctx.db.patch(day!._id, { juzSentAt: null });
    for (const row of await ctx.db.query("rotaParticipants").collect()) {
      await ctx.db.patch(row._id, { joinedAt: 1 });
    }
  });
  const covered = async () =>
    await t.run(async (ctx) =>
      (await ctx.db.query("rotaOutbox").collect())
        .filter((r) => r.kind === "covered")
        .map((r) => r.participantId),
    );
  const { readId } = await tile(t, s, 8);
  await act(t, s, "reassign", { readId, participantId: first });
  expect(await covered()).toEqual([]);

  // The first reader was told, so they hear it moved on.
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query("rotaOutbox").collect()) {
      await ctx.db.patch(row._id, { sentAt: 1 });
    }
  });
  await act(t, s, "reassign", { readId, participantId: second });
  expect(await covered()).toEqual([first]);
  expect(await covered()).not.toContain(holder);
});

// ---------------------------------------------------------------------------
// A shared juz'

/** A second reader on slot `slot`, joined, who shares its juz' from the next day start. */
async function shareWith(t: T, s: Setup, slot: number, name = "شريك") {
  return await t.run(async (ctx) => {
    const participantId = await ctx.db.insert("rotaParticipants", {
      khatmaId: s.khatmaId,
      name,
      phone: `+97150777${String(slot).padStart(4, "0")}`,
      personId: null,
      addedAt: 0,
      removedAt: null,
      joinedAt: NOW - 3_600_000,
    });
    await ctx.db.insert("rotaSlots", {
      khatmaId: s.khatmaId,
      slot,
      participantId,
      second: true,
    });
    return participantId;
  });
}

/** A shared juz' 8: its first reader, its second reader, and the day started. */
async function sharedEight(t: T, s: Setup) {
  const first = await add(t, s, 8);
  await join(t, first);
  const partner = await shareWith(t, s, 8);
  const third = await add(t, s, 9);
  await join(t, third);
  await startDay(t, s);
  return { first, partner, third, eight: await tile(t, s, 8) };
}

test("today shows both readers and their answers", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const { first, partner, eight } = await sharedEight(t, s);
  expect(eight).toMatchObject({
    readerId: first,
    partnerId: partner,
    partnerName: "شريك",
    partnerAnswer: "none",
    doneByName: null,
  });
  expect((await tile(t, s, 9)).partnerName).toBeNull();
  expect((await tile(t, s, 9)).partnerAnswer).toBeNull();

  await t.run((ctx) => ctx.db.patch(eight.readId, { partnerNotYetAt: NOW }));
  expect((await tile(t, s, 8)).partnerAnswer).toBe("notYet");
  expect((await tile(t, s, 8)).answer).toBe("none");

  await act(t, s, "markDone", { readId: eight.readId });
  expect((await tile(t, s, 8)).partnerAnswer).toBeNull();
});

test("today shows who marked a shared juz' to those with Readings", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const { partner, eight } = await sharedEight(t, s);
  await t.run((ctx) =>
    ctx.db.patch(eight.readId, {
      doneAt: NOW,
      doneById: partner,
      doneByOrganizer: false,
    }),
  );
  expect((await tile(t, s, 8)).doneByName).toBe("شريك");

  // Someone with no Readings switch doesn't get the view at all.
  const other = await person(t, "منظم مساعد");
  const phone = await t.run(
    async (ctx) => (await ctx.db.get(other.personId))!.phone,
  );
  await t.run(async (ctx) => {
    await ctx.db.insert("rotaParticipants", {
      khatmaId: s.khatmaId,
      name: "منظم مساعد",
      phone,
      personId: other.personId,
      addedAt: 0,
      removedAt: null,
      joinedAt: 0,
    });
    await ctx.db.insert("coOrganizers", {
      khatmaId: s.khatmaId,
      phone,
      readings: false,
      people: true,
      settings: false,
      addedAt: 0,
    });
  });
  expect(await today(t, s, other.token)).toBeNull();
  await t.run(async (ctx) => {
    const row = await ctx.db.query("coOrganizers").first();
    await ctx.db.patch(row!._id, { readings: true });
  });
  const view = await today(t, s, other.token);
  expect(view?.tiles.find((x) => x.juz === 8)?.doneByName).toBe("شريك");
});

test("reassigning a shared juz' covers both readers", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const { first, partner, third, eight } = await sharedEight(t, s);
  await t.run((ctx) => ctx.db.patch(eight.readId, { partnerNotYetAt: NOW }));

  await act(t, s, "reassign", { readId: eight.readId, participantId: third });

  expect(await queued(t, "assigned")).toEqual([
    { participantId: third, juz: [8] },
  ]);
  const covered = await queued(t, "covered");
  expect(covered).toHaveLength(2);
  expect(covered).toEqual(
    expect.arrayContaining([
      { participantId: first, juz: [8] },
      { participantId: partner, juz: [8] },
    ]),
  );
  // The partner's «ليس بعد» belonged to the old arrangement.
  const view = await tile(t, s, 8);
  expect(view.state).toBe("reassigned");
  expect(view.partnerAnswer).toBeNull();
  const read = await t.run((ctx) => ctx.db.get(eight.readId));
  expect(read?.partnerNotYetAt ?? null).toBeNull();
});

test("reassigning a shared juz' to its partner covers only the first reader", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const { first, partner, eight } = await sharedEight(t, s);

  await act(t, s, "reassign", { readId: eight.readId, participantId: partner });

  expect(await queued(t, "assigned")).toEqual([
    { participantId: partner, juz: [8] },
  ]);
  expect(await queued(t, "covered")).toEqual([
    { participantId: first, juz: [8] },
  ]);
});

test("after reassigning, the partner gets no reminder, and their late «أتممت» still counts", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const { partner, third, eight } = await sharedEight(t, s);
  await act(t, s, "reassign", { readId: eight.readId, participantId: third });

  // The day's reminder time: only the new reader hears from us about juz' 8.
  vi.setSystemTime(Date.UTC(2027, 0, 15, 12, 30, 0));
  await t.mutation(internal.rotaDays.tick, { khatmaId: s.khatmaId });
  const reminders = await t.run(async (ctx) =>
    (await ctx.db.query("rotaOutbox").collect()).filter(
      (r) => r.kind === "reminder",
    ),
  );
  expect(reminders.map((r) => r.participantId)).not.toContain(partner);

  // They aren't reading it, but their «أتممت» for it counts, as a holder's does.
  const phone = await t.run(async (ctx) => (await ctx.db.get(partner))!.phone);
  await t.mutation(internal.rotaInbound.handle, {
    phone,
    text: "تم",
    mayBeSignIn: false,
    now: Date.now(),
  });
  const read = await t.run((ctx) => ctx.db.get(eight.readId));
  expect(read).toMatchObject({ doneAt: Date.now(), doneById: partner });
});

test("an organizer's mark records no reader, and undo clears it", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const { partner, eight } = await sharedEight(t, s);

  await act(t, s, "markDone", { readId: eight.readId });
  let read = await t.run((ctx) => ctx.db.get(eight.readId));
  expect(read).toMatchObject({ doneByOrganizer: true, doneById: null });
  expect((await tile(t, s, 8)).doneByName).toBeNull();

  await t.run((ctx) =>
    ctx.db.patch(eight.readId, { doneById: partner, thankedIds: [partner] }),
  );
  await act(t, s, "markNotDone", { readId: eight.readId });
  read = await t.run((ctx) => ctx.db.get(eight.readId));
  expect(read?.doneAt).toBeNull();
  expect(read?.doneById ?? null).toBeNull();
  expect(read?.thankedIds ?? []).toEqual([]);
});

test("a shared juz' counts as done for both readers' doneToday", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const { first, partner, eight } = await sharedEight(t, s);
  await act(t, s, "markDone", { readId: eight.readId });
  const view = await today(t, s);
  const done = (id: Id<"rotaParticipants">) =>
    view?.participants.find((p) => p.id === id)?.doneToday;
  expect(done(first)).toBe(true);
  expect(done(partner)).toBe(true);
});

test("the organizer marking a juz' they share as its second reader counts as their reply", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const { eight } = await sharedEight(t, s);
  const me = (await today(t, s))!.participants.find((p) => p.isMe)!;
  // The organizer is the day's second reader of juz' 8.
  await t.run(async (ctx) => {
    await ctx.db.patch(eight.readId, { partnerId: me.id });
    await ctx.db.patch(me.id, { lastReplyAt: 1 });
  });

  await act(t, s, "markDone", { readId: eight.readId });

  expect(await t.run((ctx) => ctx.db.get(me.id))).toMatchObject({
    lastReplyAt: expect.toSatisfy((at: number) => at >= NOW),
  });
});

test("an organizer who reads a shared juz' and marks it is owed no thanks for it", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const { first, eight } = await sharedEight(t, s);
  const me = (await today(t, s))!.participants.find((p) => p.isMe)!;
  // The organizer is the day's second reader of juz' 8.
  await t.run((ctx) => ctx.db.patch(eight.readId, { partnerId: me.id }));

  await act(t, s, "markDone", { readId: eight.readId });

  const read = await t.run((ctx) => ctx.db.get(eight.readId));
  expect(read).toMatchObject({ doneByOrganizer: true, doneById: null });
  expect(read?.thankedIds).toEqual([me.id]);
  // The first reader, who didn't mark it, is still owed theirs.
  expect(read?.thankedIds).not.toContain(first);
});

test("an organizer who is a shared juz's first reader is thanked by their own mark too", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const { partner, eight } = await sharedEight(t, s);
  const me = (await today(t, s))!.participants.find((p) => p.isMe)!;
  await t.run((ctx) => ctx.db.patch(eight.readId, { readerId: me.id }));

  await act(t, s, "markDone", { readId: eight.readId });

  const read = await t.run((ctx) => ctx.db.get(eight.readId));
  expect(read?.thankedIds).toEqual([me.id]);
  expect(read?.thankedIds).not.toContain(partner);
});

test("an organizer's mark of a shared juz' they don't read thanks nobody", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const { eight } = await sharedEight(t, s);

  await act(t, s, "markDone", { readId: eight.readId });

  const read = await t.run((ctx) => ctx.db.get(eight.readId));
  expect(read?.thankedIds ?? []).toEqual([]);
});

test("a second reader whose shared juz' was reassigned away doesn't reply by the organizer's mark", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const { third, eight } = await sharedEight(t, s);
  const me = (await today(t, s))!.participants.find((p) => p.isMe)!;
  await t.run(async (ctx) => {
    await ctx.db.patch(eight.readId, {
      partnerId: me.id,
      readerId: third,
      reassignedAt: NOW,
    });
    await ctx.db.patch(me.id, { lastReplyAt: 1 });
  });

  await act(t, s, "markDone", { readId: eight.readId });

  expect(await t.run((ctx) => ctx.db.get(me.id))).toMatchObject({
    lastReplyAt: 1,
  });
});

test("a shared juz' reassigned twice tells its partner once", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const { first, partner, third, eight } = await sharedEight(t, s);
  await act(t, s, "reassign", { readId: eight.readId, participantId: third });
  await act(t, s, "reassign", { readId: eight.readId, participantId: first });
  const covered = await queued(t, "covered");
  expect(covered.filter((r) => r.participantId === partner)).toHaveLength(1);
});

test("a shared juz' reassigned first to its partner covers the partner once, as the previous reader", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const { first, partner, third, eight } = await sharedEight(t, s);
  await act(t, s, "reassign", { readId: eight.readId, participantId: partner });
  // Their «assigned» went out, so moving it on is worth telling them.
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query("rotaOutbox").collect()) {
      await ctx.db.patch(row._id, { sentAt: 1 });
    }
  });
  await act(t, s, "reassign", { readId: eight.readId, participantId: third });
  const covered = await queued(t, "covered");
  expect(covered.filter((r) => r.participantId === partner)).toHaveLength(1);
  expect(covered.filter((r) => r.participantId === first)).toHaveLength(1);
});

// ---------------------------------------------------------------------------
// Readers who haven't joined

test("an unread juz' whose reader hasn't joined is notJoined, naming them", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const waiting = await add(t, s, 8);
  const joined = await add(t, s, 9);
  await joinAll(t);
  await t.run((ctx) => ctx.db.patch(waiting, { joinedAt: null }));
  await startDay(t, s);

  const eight = await tile(t, s, 8);
  expect(eight.state).toBe("notJoined");
  const phone = await t.run(async (ctx) => (await ctx.db.get(waiting))!.phone);
  expect(eight.notJoined).toEqual([
    { id: waiting, name: eight.readerName, phone },
  ]);
  const nine = await tile(t, s, 9);
  expect(nine).toMatchObject({ state: "unread", notJoined: [] });
  expect(nine.readerId).toBe(joined);

  // Their join message turns it back to unread.
  await join(t, waiting);
  expect(await tile(t, s, 8)).toMatchObject({ state: "unread", notJoined: [] });
});

test("the owner's own juz' is never notJoined: they run the khatma from the app", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const reader = await add(t, s, 8);
  await startDay(t, s);
  const view = (await today(t, s))!;
  const me = view.participants.find((p) => p.isMe)!;
  const mine = view.tiles.find((x) => x.readerId === me.id)!;
  // Neither has sent the join message.
  const rows = await t.run(async (ctx) => [
    await ctx.db.get(me.id),
    await ctx.db.get(reader),
  ]);
  expect(rows.map((row) => row?.joinedAt ?? null)).toEqual([null, null]);
  expect(mine).toMatchObject({ state: "unread", notJoined: [] });
  // An ordinary reader who hasn't joined still is.
  expect((await tile(t, s, 8)).state).toBe("notJoined");
  // A juz' with no reader at all has nobody to wait for.
  const empty = view.tiles.find((x) => x.readerId === null)!;
  expect(empty).toMatchObject({ state: "unread", notJoined: [] });

  // A juz' the owner takes themselves keeps its reassigned state.
  await act(t, s, "reassign", { readId: empty.readId, participantId: me.id });
  expect(await tile(t, s, empty.juz)).toMatchObject({
    state: "reassigned",
    notJoined: [],
  });
});

test("a co-organizer's juz' is never notJoined; an ordinary reader's still is", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const co = await add(t, s, 8);
  const ordinary = await add(t, s, 9);
  await t.run(async (ctx) => {
    const { phone } = (await ctx.db.get(co))!;
    await ctx.db.insert("coOrganizers", {
      khatmaId: s.khatmaId,
      phone,
      readings: false,
      people: false,
      settings: false,
      addedAt: 0,
    });
  });
  await startDay(t, s);
  expect(await tile(t, s, 8)).toMatchObject({ state: "unread", notJoined: [] });
  expect((await tile(t, s, 9)).notJoined.map((p) => p.id)).toEqual([ordinary]);

  // Sharing juz' 9 with the co-organizer names only the ordinary reader.
  const nine = await tile(t, s, 9);
  await t.run((ctx) => ctx.db.patch(nine.readId, { partnerId: co }));
  expect((await tile(t, s, 9)).notJoined.map((p) => p.id)).toEqual([ordinary]);
});

test("precedence: done, then notJoined, then reassigned, then unread", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const a = await add(t, s, 8);
  const b = await add(t, s, 9);
  const c = await add(t, s, 10);
  await joinAll(t);
  await t.run(async (ctx) => {
    await ctx.db.patch(a, { joinedAt: null });
    await ctx.db.patch(b, { joinedAt: null });
  });
  await startDay(t, s);

  // Done outranks not joined.
  await act(t, s, "markDone", { readId: (await tile(t, s, 8)).readId });
  expect(await tile(t, s, 8)).toMatchObject({ state: "done", notJoined: [] });

  // Given to a joined reader, a not-joined holder no longer matters.
  const nine = await tile(t, s, 9);
  expect(nine.state).toBe("notJoined");
  await act(t, s, "reassign", { readId: nine.readId, participantId: c });
  expect(await tile(t, s, 9)).toMatchObject({
    state: "reassigned",
    notJoined: [],
  });

  // Given to someone who hasn't joined, it is notJoined, naming the new reader.
  const ten = await tile(t, s, 10);
  await act(t, s, "reassign", { readId: ten.readId, participantId: b });
  const after = await tile(t, s, 10);
  expect(after.state).toBe("notJoined");
  expect(after.notJoined.map((p) => p.id)).toEqual([b]);
});

test("a removed reader is not waited for", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const gone = await add(t, s, 8);
  await joinAll(t);
  await t.run((ctx) => ctx.db.patch(gone, { joinedAt: null }));
  await startDay(t, s);
  await t.run((ctx) => ctx.db.patch(gone, { removedAt: NOW }));
  expect((await tile(t, s, 8)).state).toBe("unread");
});

test("a shared juz' is notJoined while either reader hasn't joined, until it is given away", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const first = await add(t, s, 8);
  const third = await add(t, s, 9);
  await joinAll(t);
  const partner = await shareWith(t, s, 8);
  await t.run((ctx) => ctx.db.patch(partner, { joinedAt: null }));
  await startDay(t, s);

  const eight = await tile(t, s, 8);
  expect(eight.partnerId).toBe(partner);
  expect(eight.state).toBe("notJoined");
  expect(eight.notJoined.map((p) => [p.id, p.name])).toEqual([
    [partner, "شريك"],
  ]);

  // Both waiting: the reader first.
  await t.run((ctx) => ctx.db.patch(first, { joinedAt: null }));
  expect((await tile(t, s, 8)).notJoined.map((p) => p.id)).toEqual([
    first,
    partner,
  ]);

  // Given to a joined reader, the partner is told it is read for them.
  await act(t, s, "reassign", { readId: eight.readId, participantId: third });
  expect(await tile(t, s, 8)).toMatchObject({
    state: "reassigned",
    notJoined: [],
  });
});

/** A signed-in co-organizer of `s` who reads in it, with these switches. */
async function coOrganizer(
  t: T,
  s: Setup,
  switches: { readings: boolean; people: boolean; settings: boolean },
) {
  const co = await person(t, "المساعد");
  await t.run(async (ctx) => {
    const { phone } = (await ctx.db.get(co.personId))!;
    await ctx.db.insert("rotaParticipants", {
      khatmaId: s.khatmaId,
      name: "المساعد",
      phone,
      personId: co.personId,
      addedAt: 0,
      removedAt: null,
      joinedAt: NOW,
    });
    await ctx.db.insert("coOrganizers", {
      khatmaId: s.khatmaId,
      phone,
      ...switches,
      addedAt: 0,
    });
  });
  return co;
}

test("a not-joined reader's phone goes only to whoever sees the People view's numbers", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const waiting = await add(t, s, 8);
  const pooled = await add(t, s, 9);
  await joinAll(t);
  await t.run(async (ctx) => {
    await ctx.db.patch(waiting, { joinedAt: null });
    // Imported from a pool khatma: the People view never shows this number.
    await ctx.db.patch(pooled, { joinedAt: null, phoneHidden: true });
  });
  await startDay(t, s);
  const phone = await t.run(async (ctx) => (await ctx.db.get(waiting))!.phone);
  const phonesFor = async (token: string) => {
    const view = (await today(t, s, token))!;
    const of = (juz: number) =>
      view.tiles.find((x) => x.juz === juz)!.notJoined[0]!.phone;
    return [of(8), of(9)];
  };

  // The owner sees it, as on the People view.
  expect(await phonesFor(s.token)).toEqual([phone, null]);
  // A co-organizer with Readings alone has no People view, so no numbers.
  const readingsOnly = await coOrganizer(t, s, {
    readings: true,
    people: false,
    settings: false,
  });
  expect(await phonesFor(readingsOnly.token)).toEqual([null, null]);
  // With People too, they see what the People view shows them.
  const withPeople = await coOrganizer(t, s, {
    readings: true,
    people: true,
    settings: false,
  });
  expect(await phonesFor(withPeople.token)).toEqual([phone, null]);
});

test("today carries the join message's title, days and link", async () => {
  vi.stubEnv("WHATSAPP_PUBLIC_NUMBER", "971500000000");
  try {
    const t = convexTest(schema, modules);
    const s = await setup(t);
    const view = (await today(t, s))!;
    expect(view.join).toMatchObject({ title: "ختمة", daysKind: "weekly" });
    expect(view.join.joinLink).toContain("https://wa.me/971500000000");
    // A co-organizer with Readings alone can't send it, so isn't given it.
    const readingsOnly = await coOrganizer(t, s, {
      readings: true,
      people: false,
      settings: false,
    });
    const theirs = (await today(t, s, readingsOnly.token))!;
    expect(theirs.join.joinLink).toBeNull();
  } finally {
    vi.unstubAllEnvs();
  }
});

test("a tile says whether its juz' was given to someone else", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  await add(t, s, 8);
  const other = await add(t, s, 9);
  await joinAll(t);
  await startDay(t, s);
  const before = (await today(t, s))!;
  const eight = before.tiles.find((x) => x.juz === 8)!;
  expect(eight.givenAway).toBe(false);
  await act(t, s, "reassign", { readId: eight.readId, participantId: other });
  const after = (await today(t, s))!;
  expect(after.tiles.find((x) => x.juz === 8)!.givenAway).toBe(true);
});

test("the organizer's unread list and summary follow the day's marks, and an earlier day's go", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const stranger = await person(t, "ليس منظّماً");
  await startDay(t, s);
  const startedAt = await t.run(
    async (ctx) =>
      (await ctx.db
        .query("rotaDays")
        .withIndex("by_khatma_n", (q) => q.eq("khatmaId", s.khatmaId))
        .first())!.startedAt,
  );
  const note = (
    kind: "rotaUnread" | "rotaSummary",
    juz: number[],
    count: number | null,
    createdAt: number,
    personId = s.personId,
  ) =>
    t.run((ctx) =>
      ctx.db.insert("notes", {
        personId,
        khatmaId: s.khatmaId,
        kind,
        juz,
        count,
        until: null,
        assignmentId: null,
        roundNumber: null,
        createdAt,
        pushedAt: null,
        clearedAt: null,
      }),
    );
  const all = Array.from({ length: 30 }, (_, i) => i + 1);
  const unread = await note("rotaUnread", all, null, startedAt);
  const summary = await note("rotaSummary", [], 0, startedAt);
  const yesterday = await note("rotaSummary", [1], 22, startedAt - 1);
  // A copy held by someone who no longer gets readings notes.
  const notOrganizer = await note(
    "rotaSummary",
    [],
    0,
    startedAt,
    stranger.personId,
  );
  const get = (id: Id<"notes">) => t.run((ctx) => ctx.db.get(id));
  const without = (...juz: number[]) => all.filter((j) => !juz.includes(j));

  await act(t, s, "markDone", { readId: (await tile(t, s, 5)).readId });
  expect(await get(unread)).toMatchObject({
    juz: without(5),
    clearedAt: null,
  });
  expect(await get(summary)).toMatchObject({ count: 1, juz: [5] });
  expect((await get(yesterday))?.clearedAt).not.toBeNull();
  expect((await get(notOrganizer))?.clearedAt).not.toBeNull();

  await act(t, s, "markDone", { readId: (await tile(t, s, 9)).readId });
  expect(await get(unread)).toMatchObject({ juz: without(5, 9) });
  expect(await get(summary)).toMatchObject({ count: 2, juz: [5, 9] });

  // An undo puts the juz' back on the list and takes it off the count.
  await act(t, s, "markNotDone", { readId: (await tile(t, s, 5)).readId });
  expect(await get(unread)).toMatchObject({ juz: without(9), clearedAt: null });
  expect(await get(summary)).toMatchObject({ count: 1, juz: [9] });

  // The list goes once nothing is left unread.
  for (const juz of without(9)) {
    await act(t, s, "markDone", { readId: (await tile(t, s, juz)).readId });
  }
  expect((await get(unread))?.clearedAt).not.toBeNull();
  expect(await get(summary)).toMatchObject({ count: 30, clearedAt: null });
});
