import { convexTest, type TestConvexForDataModel } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { DataModel, Id } from "./_generated/dataModel";
import { ADMIN_SESSION_TTL_MS } from "./lib/adminSession";
import { sha256Hex } from "./lib/crypto";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

// 2027-01-15 11:00 in Asia/Dubai (a Friday); the khatma's first day is today.
const NOW = Date.UTC(2027, 0, 15, 7, 0, 0);
const adminToken = "history-admin";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("WHATSAPP_PUBLIC_NUMBER", "971500000000");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

type T = TestConvexForDataModel<DataModel>;

const setSetting = (t: T, key: string, value: unknown) =>
  t.run((ctx) => ctx.db.insert("settings", { key, value, updatedAt: 0 }));

let seq = 0;

async function person(t: T, name = "المنظم") {
  seq += 1;
  const token = `history-token-${seq}`;
  const tokenHash = await sha256Hex(token);
  const personId = await t.run(async (ctx) => {
    const id = await ctx.db.insert("people", {
      phone: `+9715000700${String(seq).padStart(2, "0")}`,
      displayName: name,
      verifiedAt: 0,
      timeZone: "Asia/Dubai",
      lastSeenAt: NOW,
      rotaAllowed: true,
    });
    await ctx.db.insert("sessions", {
      personId: id,
      tokenHash,
      alertTokenHash: `history-alert-${seq}`,
      deviceLabel: "test",
      createdAt: NOW,
      lastUsedAt: NOW,
    });
    return id;
  });
  return { personId, token };
}

/** A daily rota khatma, set up, whose first day is today and hasn't started. */
async function setup(t: T) {
  const who = await person(t);
  await setSetting(t, "rotaStartNextDay", false);
  const { inviteCode } = await t.action(api.rota.create, {
    sessionToken: who.token,
    name: "ختمة",
    days: { kind: "daily" },
    firstDate: "2027-01-15",
    endDate: null,
  });
  await t.mutation(api.rota.finishSetup, {
    sessionToken: who.token,
    inviteCode,
  });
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

let phoneSeq = 0;
async function add(t: T, s: Setup, juz: number) {
  phoneSeq += 1;
  const r = await t.mutation(api.rota.addParticipant, {
    sessionToken: s.token,
    inviteCode: s.inviteCode,
    name: `قارئ ${phoneSeq}`,
    phone: `+97150777${String(phoneSeq).padStart(4, "0")}`,
    juz,
  });
  if (!("participantId" in r)) throw new Error(JSON.stringify(r));
  return r.participantId;
}

function people(t: T, s: Setup) {
  return t.query(api.rota.people, {
    sessionToken: s.token,
    inviteCode: s.inviteCode,
  });
}

function history(t: T, s: Setup, token = s.token) {
  return t.query(api.rota.history, {
    sessionToken: token,
    inviteCode: s.inviteCode,
  });
}

function historyDay(t: T, s: Setup, dayId: Id<"rotaDays">) {
  return t.query(api.rota.historyDay, {
    sessionToken: s.token,
    inviteCode: s.inviteCode,
    dayId,
  });
}

function hide(t: T, s: Setup, dayId: Id<"rotaDays">, token = s.token) {
  return t.mutation(api.rota.hideHistoryDay, {
    sessionToken: token,
    inviteCode: s.inviteCode,
    dayId,
  });
}

/**
 * A reading day of the khatma, written straight to the database: 30 reads,
 * `reader` on juz' 1, and `done` the ajza' read.
 */
async function day(
  t: T,
  s: Setup,
  {
    n,
    date,
    closed = true,
    completed = false,
    hidden = false,
    done = [],
    reader = null,
  }: {
    n: number;
    date: string;
    closed?: boolean;
    completed?: boolean;
    hidden?: boolean;
    done?: number[];
    reader?: Id<"rotaParticipants"> | null;
  },
) {
  return t.run(async (ctx) => {
    const dayId = await ctx.db.insert("rotaDays", {
      khatmaId: s.khatmaId,
      n,
      number: n,
      cycle: 1,
      date,
      startedAt: 0,
      closesAt: 0,
      completedAt: completed ? 1 : null,
      closedAt: closed ? 1 : null,
      unreadSentAt: null,
      summarySentAt: null,
      ...(hidden ? { hiddenAt: 1 } : {}),
    });
    for (let juz = 1; juz <= 30; juz++) {
      await ctx.db.insert("rotaReads", {
        dayId,
        khatmaId: s.khatmaId,
        juz,
        slot: 0,
        holderId: juz === 1 ? reader : null,
        readerId: juz === 1 ? reader : null,
        doneAt: done.includes(juz) ? 1 : null,
        doneByOrganizer: false,
        reassignedAt: null,
      });
    }
    return dayId;
  });
}

// ---------------------------------------------------------------------------
// Today's khatma on the People view

test("the People view has no current khatma before the first day starts", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  await add(t, s, 8);
  const view = await people(t, s);
  expect(view?.current).toBeNull();
  expect(view?.target.number).toBe(1);
});

test("once today's khatma starts, the People view has it beside the next one", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const reader = await add(t, s, 8);
  await t.mutation(internal.rotaDays.tick, { khatmaId: s.khatmaId });
  const view = await people(t, s);
  expect(view?.target.number).toBe(2);
  expect(view?.current?.number).toBe(1);
  expect(view?.current?.date).toBe("2027-01-15");
  expect(view?.current?.rows).toHaveLength(30);
  const eight = view?.current?.rows.find((row) => row.juz === 8);
  expect(eight?.reader).toMatchObject({ id: reader, isMe: false });
  expect(eight?.reader?.name).toMatch(/^قارئ /);
  expect(eight?.holder).toBeNull();
  // The next khatma has moved them on a juz'.
  expect(view?.rows[8]?.participant?.id).toBe(reader);
});

test("a juz' given to someone else today names its reader and its holder", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const holder = await add(t, s, 8);
  const other = await add(t, s, 9);
  await t.mutation(internal.rotaDays.tick, { khatmaId: s.khatmaId });
  const eight = (await people(t, s))!.current!.rows[7]!;
  await t.run(async (ctx) => {
    const read = await ctx.db
      .query("rotaReads")
      .withIndex("by_khatma", (q) => q.eq("khatmaId", s.khatmaId))
      .filter((q) => q.eq(q.field("juz"), 8))
      .first();
    await ctx.db.patch(read!._id, { readerId: other, reassignedAt: NOW });
  });
  const after = (await people(t, s))!.current!.rows[7]!;
  expect(eight.reader?.id).toBe(holder);
  expect(after.reader?.id).toBe(other);
  expect(after.holder?.id).toBe(holder);
});

test("today's rows say whether each juz' is read and who answered «ليس بعد»", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const eight = await add(t, s, 8);
  const nine = await add(t, s, 9);
  await t.mutation(internal.rotaDays.tick, { khatmaId: s.khatmaId });
  const before = (await people(t, s))!.current!.rows;
  expect(before[7]).toMatchObject({ reading: { done: false, notYet: [] } });
  await t.run(async (ctx) => {
    const reads = await ctx.db
      .query("rotaReads")
      .withIndex("by_khatma", (q) => q.eq("khatmaId", s.khatmaId))
      .collect();
    const of = (juz: number) => reads.find((r) => r.juz === juz)!._id;
    await ctx.db.patch(of(8), { doneAt: NOW, doneById: eight });
    await ctx.db.patch(of(9), { notYetAt: NOW });
  });
  const rows = (await people(t, s))!.current!.rows;
  expect(rows[7]).toMatchObject({ reading: { done: true, notYet: [] } });
  expect(rows[8]).toMatchObject({ reading: { done: false, notYet: [nine] } });
});

test("today's row of a shared juz' says which reader answered «ليس بعد», until it is read", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const first = await add(t, s, 8);
  const second = await add(t, s, 9);
  await t.mutation(internal.rotaDays.tick, { khatmaId: s.khatmaId });
  const readOf8 = () =>
    t.run(
      async (ctx) =>
        (await ctx.db
          .query("rotaReads")
          .withIndex("by_khatma", (q) => q.eq("khatmaId", s.khatmaId))
          .filter((q) => q.eq(q.field("juz"), 8))
          .first())!,
    );
  const id = (await readOf8())._id;
  await t.run((ctx) =>
    ctx.db.patch(id, { partnerId: second, partnerNotYetAt: NOW }),
  );
  const shared = (await people(t, s))!.current!.rows[7]!;
  expect(shared.partner?.id).toBe(second);
  expect(shared.reading).toEqual({ done: false, notYet: [second] });

  await t.run((ctx) => ctx.db.patch(id, { notYetAt: NOW }));
  expect((await people(t, s))!.current!.rows[7]!.reading).toEqual({
    done: false,
    notYet: [first, second],
  });

  // Once read, nobody is waiting on it.
  await t.run((ctx) => ctx.db.patch(id, { doneAt: NOW }));
  expect((await people(t, s))!.current!.rows[7]!.reading).toEqual({
    done: true,
    notYet: [],
  });

  // Given to someone else, the partner no longer reads it: their answer goes with them.
  await t.run((ctx) =>
    ctx.db.patch(id, { doneAt: null, notYetAt: null, reassignedAt: NOW }),
  );
  const given = (await people(t, s))!.current!.rows[7]!;
  expect(given.partner).toBeNull();
  expect(given.reading).toEqual({ done: false, notYet: [] });
});

// ---------------------------------------------------------------------------
// History

test("history lists closed days newest first, with what was read", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  await day(t, s, {
    n: 1,
    date: "2027-01-12",
    completed: true,
    done: range(30),
  });
  await day(t, s, { n: 2, date: "2027-01-13", done: [1, 2, 3] });
  await day(t, s, { n: 3, date: "2027-01-14", closed: false });
  const list = (await history(t, s))?.items;
  // An open day is still today's; it isn't history yet.
  expect(list?.map((item) => item.number)).toEqual([2, 1]);
  expect(list?.[0]).toMatchObject({
    date: "2027-01-13",
    completed: false,
    doneCount: 3,
    total: 30,
  });
  expect(list?.[1]).toMatchObject({ completed: true, doneCount: 30 });
});

test("today's closed day stays on Today, not in the history", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  await day(t, s, { n: 1, date: "2027-01-14" });
  const today = await day(t, s, { n: 2, date: "2027-01-15" });
  expect((await history(t, s))?.items.map((item) => item.number)).toEqual([1]);
  expect(await historyDay(t, s, today)).toBeNull();
  expect(await hide(t, s, today)).toEqual({ error: "not_found" });
});

test("days older than rotaHistoryDays drop off the history", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  await setSetting(t, "rotaHistoryDays", 3);
  const old = await day(t, s, { n: 1, date: "2027-01-11" });
  await day(t, s, { n: 2, date: "2027-01-12" });
  await day(t, s, { n: 3, date: "2027-01-14" });
  expect((await history(t, s))?.items.map((item) => item.number)).toEqual([
    3, 2,
  ]);
  expect(await historyDay(t, s, old)).toBeNull();
});

test("a past day shows each juz', who read it and whether it was read", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const reader = await add(t, s, 8);
  const dayId = await day(t, s, {
    n: 1,
    date: "2027-01-14",
    done: [1, 5],
    reader,
  });
  const view = await historyDay(t, s, dayId);
  expect(view).toMatchObject({ number: 1, date: "2027-01-14", doneCount: 2 });
  expect(view?.rows).toHaveLength(30);
  expect(view?.rows[0]).toEqual({
    juz: 1,
    reader: { id: reader, name: expect.stringMatching(/^قارئ /), isMe: false },
    partner: null,
    holder: null,
    done: true,
  });
  expect(view?.rows[1]?.done).toBe(false);
  expect(view?.rows[1]?.reader).toBeNull();
});

test("removing a day hides it from the history and keeps it in the database", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const first = await day(t, s, { n: 1, date: "2027-01-13" });
  await day(t, s, { n: 2, date: "2027-01-14" });
  expect(await hide(t, s, first)).toEqual({ ok: true });
  expect((await history(t, s))?.items.map((item) => item.number)).toEqual([2]);
  expect(await historyDay(t, s, first)).toBeNull();
  expect(await hide(t, s, first)).toEqual({ error: "not_found" });
  const kept = await t.run((ctx) => ctx.db.get(first));
  expect(kept?.hiddenAt).toBeGreaterThanOrEqual(NOW);
});

test("a day dated after today (the time zone changed) isn't history yet", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  await day(t, s, { n: 1, date: "2027-01-14" });
  const ahead = await day(t, s, { n: 2, date: "2027-01-16" });
  await day(t, s, { n: 3, date: "2027-01-17", closed: false });
  expect((await history(t, s))?.items.map((item) => item.number)).toEqual([1]);
  expect(await historyDay(t, s, ahead)).toBeNull();
  expect(await hide(t, s, ahead)).toEqual({ error: "not_found" });
});

test("a closed day dated today isn't history, even when a later day is open", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const todays = await day(t, s, { n: 1, date: "2027-01-15" });
  await day(t, s, { n: 2, date: "2027-01-16", closed: false });
  expect((await history(t, s))?.items).toEqual([]);
  expect(await hide(t, s, todays)).toEqual({ error: "not_found" });
});

test("an already hidden day isn't listed", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  await day(t, s, { n: 1, date: "2027-01-13", hidden: true });
  expect(await history(t, s)).toEqual({ keepDays: 90, items: [] });
});

test("another khatma's day is not this khatma's history", async () => {
  const t = convexTest(schema, modules);
  const a = await setup(t);
  const b = await setup(t);
  const theirs = await day(t, b, { n: 1, date: "2027-01-14" });
  expect(await historyDay(t, a, theirs)).toBeNull();
  expect(await hide(t, a, theirs)).toEqual({ error: "not_found" });
  expect((await history(t, b))?.items.length).toBe(1);
});

test("someone who doesn't run the khatma gets null and forbidden", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const dayId = await day(t, s, { n: 1, date: "2027-01-14" });
  const stranger = await person(t, "غريب");
  expect(await history(t, s, stranger.token)).toBeNull();
  await expect(hide(t, s, dayId, stranger.token)).rejects.toThrow(/forbidden/);
});

test("an archived khatma keeps its history to read, but nothing can be removed", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const dayId = await day(t, s, { n: 1, date: "2027-01-14" });
  await t.mutation(api.khatmaLifecycle.archive, {
    sessionToken: s.token,
    inviteCode: s.inviteCode,
  });
  expect((await history(t, s))?.items.length).toBe(1);
  await expect(hide(t, s, dayId)).rejects.toThrow(/archived/);
});

test("an admin reads the history and removes a day, which is audited", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const dayId = await day(t, s, { n: 1, date: "2027-01-14" });
  const tokenHash = await sha256Hex(adminToken);
  await t.run(async (ctx) => {
    const adminId = await ctx.db.insert("admins", {
      phone: "+971500000099",
      addedBy: null,
      addedAt: 0,
    });
    await ctx.db.insert("adminSessions", {
      adminId,
      tokenHash,
      alertTokenHash: tokenHash,
      deviceLabel: "x",
      createdAt: NOW,
      expiresAt: NOW + ADMIN_SESSION_TTL_MS,
    });
  });
  const args = { adminToken, khatmaId: s.khatmaId };
  expect((await t.query(api.adminRota.history, args))?.items.length).toBe(1);
  expect(
    (await t.query(api.adminRota.historyDay, { ...args, dayId }))?.number,
  ).toBe(1);
  expect(
    await t.mutation(api.adminRota.hideHistoryDay, { ...args, dayId }),
  ).toEqual({ ok: true });
  expect((await t.query(api.adminRota.history, args))?.items).toEqual([]);
  const audit = await t.run((ctx) => ctx.db.query("auditLog").collect());
  expect(audit.at(-1)?.note).toMatch(/hideHistoryDay/);
});

function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i + 1);
}
