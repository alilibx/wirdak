import { convexTest, type TestConvexForDataModel } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { internal } from "./_generated/api";
import type { DataModel, Id } from "./_generated/dataModel";
import { DEFAULT_GRACE } from "./lib/grace";
import { encodePayload } from "./lib/rotaPayload";
import {
  ROTA_BUTTONS,
  completeText,
  duaText,
  juzText,
} from "./lib/rotaTemplates";
import { enqueue } from "./rotaOutbox";
import schema from "./schema";
import { describeMessage } from "./whatsapp";

const modules = import.meta.glob("./**/*.ts");

const HOUR = 3_600_000;
/** 2027-01-15 12:00 in Asia/Dubai (UTC+4), so awake. */
const NOW = 1_800_000_000_000;
/** 23:00 in Asia/Dubai, so quiet. */
const NIGHT = NOW + 11 * HOUR;
/** 07:00 the next morning in Asia/Dubai, when quiet hours end. */
const MORNING = NIGHT + 8 * HOUR;
/** The setup day's date, a Friday. */
const DATE = "2027-01-15";

type T = TestConvexForDataModel<DataModel>;
let sent: { to: string; text: string }[];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("WIRDAK_ENV", "dev");
  vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "1234567890");
  vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "test-access-token");
  vi.stubEnv("WHATSAPP_GRAPH_VERSION", "v21.0");
  vi.stubEnv("SITE_URL", "https://wirdak.app");
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const payload = JSON.parse(String(init.body)) as { to: string };
      sent.push({ to: payload.to, text: describeMessage(payload) });
      return new Response("{}", { status: 200 });
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const PHONE = "+971500000002";

type Over = Partial<{
  joinedAt: number | null;
  stoppedAt: number | null;
  silencedAt: number | null;
  windowOpen: boolean;
  archivedAt: number | null;
  closedAt: number | null;
  readDone: boolean;
}>;

/** A rota khatma with one participant on slot 2 and one day with juz' 2 and 3 held by them. */
/** Turns off sending assignments during quiet hours. */
const holdAssignments = (t: T) =>
  t.run((ctx) =>
    ctx.db.insert("settings", {
      key: "rotaAssignDuringQuiet",
      value: false,
      updatedAt: 0,
    }),
  );

async function setup(t: T, over: Over = {}) {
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
      name: "ختمة العائلة",
      schedule: "none",
      grace: DEFAULT_GRACE.none,
      creatorPersonId: personId,
      inviteCode: "code",
      completedRounds: 0,
      createdAt: 0,
      kind: "rota",
      rota: {
        days: { kind: "daily" },
        firstDate: "2027-01-15",
        endDate: null,
        timeZone: "Asia/Dubai",
        messages: {
          dayAt: 480,
          reminder: { at: 960, on: true },
          unread: { at: 1140, on: true },
          summary: { at: 1260, on: false },
        },
        pausedAt: null,
        pauseDates: [],
        archivedAt: over.archivedAt ?? null,
      },
    });
    const participantId = await ctx.db.insert("rotaParticipants", {
      khatmaId,
      name: "سارة",
      phone: PHONE,
      personId: null,
      addedAt: 0,
      removedAt: null,
      joinedAt: over.joinedAt === undefined ? NOW - HOUR : over.joinedAt,
      stoppedAt: over.stoppedAt ?? null,
      silencedAt: over.silencedAt ?? null,
    });
    const dayId = await ctx.db.insert("rotaDays", {
      khatmaId,
      n: 1,
      number: 1,
      cycle: 1,
      date: "2027-01-15",
      startedAt: NOW - 4 * HOUR,
      closesAt: NOW + 12 * HOUR,
      completedAt: null,
      closedAt: over.closedAt ?? null,
      unreadSentAt: null,
      summarySentAt: null,
    });
    for (const juz of [2, 3]) {
      await ctx.db.insert("rotaReads", {
        dayId,
        khatmaId,
        juz,
        slot: 2,
        holderId: participantId,
        readerId: participantId,
        doneAt: over.readDone ? NOW - HOUR : null,
        doneByOrganizer: false,
        reassignedAt: null,
      });
    }
    if (over.windowOpen) {
      await ctx.db.insert("waContacts", {
        phone: PHONE,
        lastInboundAt: NOW - HOUR,
      });
    }
    return { khatmaId, participantId, dayId };
  });
}

type Ids = {
  khatmaId: Id<"khatmas">;
  participantId: Id<"rotaParticipants">;
  dayId: Id<"rotaDays">;
};

const queue = (
  t: T,
  ids: Ids,
  kind:
    | "juz"
    | "reminder"
    | "assigned"
    | "covered"
    | "complete"
    | "cycle"
    | "welcome" = "juz",
) =>
  t.run((ctx) =>
    enqueue(ctx, {
      khatmaId: ids.khatmaId,
      participantId: ids.participantId,
      dayId: kind === "welcome" ? null : ids.dayId,
      kind,
      juz: [2, 3],
      number: 1,
    }),
  );

const rows = (t: T) => t.run((ctx) => ctx.db.query("rotaOutbox").collect());

test("enqueue skips a participant who hasn't joined", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { joinedAt: null });
  expect(await queue(t, ids)).toBeNull();
  expect(await rows(t)).toEqual([]);
});

test("enqueue skips a participant who stopped or was silenced", async () => {
  const t = convexTest(schema, modules);
  const stopped = await setup(t, { stoppedAt: NOW - 1 });
  expect(await queue(t, stopped)).toBeNull();
  const silenced = await setup(t, { silencedAt: NOW - 1 });
  expect(await queue(t, silenced)).toBeNull();
  expect(await rows(t)).toEqual([]);
});

test("the same day, kind and participant enqueued twice makes one row", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t);
  expect(await queue(t, ids)).not.toBeNull();
  expect(await queue(t, ids)).toBeNull();
  expect(await rows(t)).toHaveLength(1);
  // A different kind is a different message.
  expect(await queue(t, ids, "reminder")).not.toBeNull();
  expect(await rows(t)).toHaveLength(2);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
});

test("assigned and covered join an unsent row's ajza', and become a new row once it was sent or skipped", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t);
  const add = (kind: "assigned" | "covered", juz: number[]) =>
    t.run((ctx) =>
      enqueue(ctx, {
        khatmaId: ids.khatmaId,
        participantId: ids.participantId,
        dayId: ids.dayId,
        kind,
        juz,
        number: 1,
      }),
    );
  for (const kind of ["assigned", "covered"] as const) {
    const first = await add(kind, [8]);
    expect(await add(kind, [5])).toBe(first);
    expect(await add(kind, [8, 12])).toBe(first);
    const merged = (await rows(t)).filter((r) => r.kind === kind);
    expect(merged.map((r) => r.juz)).toEqual([[5, 8, 12]]);

    await t.run((ctx) => ctx.db.patch(first!, { sentAt: NOW }));
    const second = await add(kind, [20]);
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
    expect(
      (await rows(t)).filter((r) => r.kind === kind).map((r) => r.juz),
    ).toEqual([[5, 8, 12], [20]]);

    await t.run((ctx) => ctx.db.patch(second!, { skippedAt: NOW }));
    expect(await add(kind, [21])).not.toBe(second);
  }
  // Other kinds keep the strict dedupe.
  expect(await queue(t, ids, "reminder")).not.toBeNull();
  await t.run((ctx) => ctx.db.patch(ids.dayId, {}));
  expect(await queue(t, ids, "reminder")).toBeNull();
  await t.finishAllScheduledFunctions(vi.runAllTimers);
});

test("rows without a day are never deduplicated", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t);
  const row = {
    khatmaId: ids.khatmaId,
    participantId: ids.participantId,
    dayId: null,
    kind: "cycle" as const,
    juz: [],
    number: null,
  };
  await t.run(async (ctx) => {
    expect(await enqueue(ctx, row)).not.toBeNull();
    expect(await enqueue(ctx, row)).not.toBeNull();
  });
  expect(await rows(t)).toHaveLength(2);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
});

test("a juz' message inside the window goes as interactive buttons", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { windowOpen: true });
  await queue(t, ids);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const done = encodePayload(
    { action: "done", dayId: ids.dayId, participantId: ids.participantId },
    false,
  );
  const notYet = encodePayload(
    { action: "notYet", dayId: ids.dayId, participantId: ids.participantId },
    false,
  );
  expect(sent).toEqual([
    {
      to: "971500000002",
      text: `*ختمة العائلة*\nالسلام عليكم، أجزاؤكم ليوم الجمعة 15 يناير هي 2 و3. انقروا «أتممت» بعد القراءة.\n[أتممت] ${done}\n[ليس بعد] ${notYet}`,
    },
  ]);
  expect((await rows(t))[0]?.sentAt).toBeGreaterThanOrEqual(NOW);
});

test("the juz' message names its reading day's date, not today's", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { windowOpen: true });
  // A day still open after midnight, in its late window.
  await t.run((ctx) => ctx.db.patch(ids.dayId, { date: "2027-01-14" }));
  await queue(t, ids);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent[0]?.text).toContain(
    "السلام عليكم، أجزاؤكم ليوم الخميس 14 يناير هي 2 و3.",
  );
});

test("a juz' message outside the window goes as the template with payloads", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t);
  await queue(t, ids);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const done = encodePayload(
    { action: "done", dayId: ids.dayId, participantId: ids.participantId },
    false,
  );
  const notYet = encodePayload(
    { action: "notYet", dayId: ids.dayId, participantId: ids.participantId },
    false,
  );
  expect(sent).toEqual([
    {
      to: "971500000002",
      text: `[wirdak_rota_juz_v2] ختمة العائلة | 1 | الجزآن 2 و3 | ${done} | ${notYet}`,
    },
  ]);
});

test("with rotaDatedJuzTemplateOn, the template names the day: one name for one juz', another for more", async () => {
  const datedTemplate = async (doneJuz: number[]) => {
    const t = convexTest(schema, modules);
    const ids = await setup(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("settings", {
        key: "rotaDatedJuzTemplateOn",
        value: true,
        updatedAt: 0,
      });
      for (const juz of doneJuz) {
        const read = await ctx.db
          .query("rotaReads")
          .withIndex("by_day_juz", (q) =>
            q.eq("dayId", ids.dayId).eq("juz", juz),
          )
          .unique();
        await ctx.db.patch(read!._id, { doneAt: NOW });
      }
    });
    sent = [];
    await queue(t, ids);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const done = encodePayload(
      { action: "done", dayId: ids.dayId, participantId: ids.participantId },
      false,
    );
    const notYet = encodePayload(
      { action: "notYet", dayId: ids.dayId, participantId: ids.participantId },
      false,
    );
    return sent.map((s) => s.text.replace(` | ${done} | ${notYet}`, ""));
  };
  expect(await datedTemplate([])).toEqual([
    "[wirdak_rota_juz_dated] ختمة العائلة | الجمعة 15 يناير | الجزآن 2 و3",
  ]);
  // Juz' 3 is read already, so the message names juz' 2 alone.
  expect(await datedTemplate([3])).toEqual([
    "[wirdak_rota_juz_dated] ختمة العائلة | الجمعة 15 يناير | الجزء 2",
  ]);
});

test("a dated template Meta refuses falls back to the undated one, so the day's message isn't lost", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t);
  await t.run((ctx) =>
    ctx.db.insert("settings", {
      key: "rotaDatedJuzTemplateOn",
      value: true,
      updatedAt: 0,
    }),
  );
  // Meta refuses the dated template (not approved yet) and accepts the rest.
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const payload = JSON.parse(String(init.body)) as { to: string };
      const text = describeMessage(payload);
      sent.push({ to: payload.to, text });
      return text.startsWith("[wirdak_rota_juz_dated")
        ? new Response('{"error":{"code":132001}}', { status: 404 })
        : new Response("{}", { status: 200 });
    }),
  );
  sent = [];
  await queue(t, ids);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent.map((s) => s.text.split(" | ")[0])).toEqual([
    "[wirdak_rota_juz_dated] ختمة العائلة",
    "[wirdak_rota_juz_v2] ختمة العائلة",
  ]);
});

test("staging marks its payloads, told by WIRDAK_ENV and not by its site", async () => {
  vi.stubEnv("SITE_URL", "https://stg.wirdak.app");
  vi.stubEnv("WHATSAPP_ALLOWED_RECIPIENTS", "+971500000001, +971500000002");
  const t = convexTest(schema, modules);
  const ids = await setup(t);
  await queue(t, ids);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent[0]?.text).toContain(
    `r1|p|done|${ids.dayId}|${ids.participantId}`,
  );

  sent.length = 0;
  vi.stubEnv("SITE_URL", "https://wirdak.app");
  vi.stubEnv("WIRDAK_ENV", "staging");
  vi.stubEnv("WHATSAPP_ALLOWED_RECIPIENTS", "+971500000001, +971500000002");
  const staging = await setup(t);
  await queue(t, staging);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent[0]?.text).toContain(
    `r1|s|done|${staging.dayId}|${staging.participantId}`,
  );
});

const complete = (t: T, ids: Ids) =>
  t.run((ctx) => ctx.db.patch(ids.dayId, { completedAt: NOW - 1 }));

test("a completion message inside the window is the completion line, then the dua, as plain text", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { windowOpen: true });
  await complete(t, ids);
  await queue(t, ids, "complete");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toEqual([
    {
      to: "971500000002",
      text: `*ختمة العائلة*\n${completeText(1)}\n\n${duaText()}`,
    },
  ]);
  expect(completeText(1)).toBe(
    "تحديث على الختمة: اكتملت قراءة الأجزاء الثلاثين في الختمة 1 لهذا اليوم.",
  );
});

test("a completion message outside the window is the template with the dua button", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t);
  await complete(t, ids);
  await queue(t, ids, "complete");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const dua = encodePayload(
    { action: "dua", dayId: ids.dayId, participantId: ids.participantId },
    false,
  );
  expect(sent).toEqual([
    {
      to: "971500000002",
      text: `[wirdak_rota_complete] ختمة العائلة | 1 | ${dua}`,
    },
  ]);
});

test("a completion message for a day no longer complete is skipped", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { windowOpen: true });
  await complete(t, ids);
  await queue(t, ids, "complete");
  // the organizer marked a juz' not done before it went out
  await t.run((ctx) => ctx.db.patch(ids.dayId, { completedAt: null }));
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toEqual([]);
  expect((await rows(t))[0]?.skippedAt).toBeGreaterThanOrEqual(NOW);
});

test("covered for a juz' still in the reader's unsent assigned message takes it out of that message instead", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t);
  const add = (kind: "assigned" | "covered", juz: number[]) =>
    t.run((ctx) =>
      enqueue(ctx, {
        khatmaId: ids.khatmaId,
        participantId: ids.participantId,
        dayId: ids.dayId,
        kind,
        juz,
        number: 1,
      }),
    );
  const assigned = await add("assigned", [8, 9]);
  // juz' 8 moved on before the message went out: no covered, one juz' less
  expect(await add("covered", [8])).toBeNull();
  expect((await rows(t)).map((r) => [r.kind, r.juz])).toEqual([
    ["assigned", [9]],
  ]);
  // 9 too, and with 12 they never had: the message is gone, 12 is covered
  const covered = await add("covered", [9, 12]);
  expect(covered).not.toBeNull();
  expect(await t.run((ctx) => ctx.db.get(assigned!))).toBeNull();
  expect((await rows(t)).map((r) => [r.kind, r.juz])).toEqual([
    ["covered", [12]],
  ]);
  // once an assigned message went out, covered is sent as usual
  const sentRow = await add("assigned", [20]);
  await t.run((ctx) => ctx.db.patch(sentRow!, { sentAt: NOW }));
  await add("covered", [20]);
  expect(
    (await rows(t)).filter((r) => r.kind === "covered").map((r) => r.juz),
  ).toEqual([[12, 20]]);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
});

test("covered and cycle messages go as their template, or as plain text in the window", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t);
  await queue(t, ids, "covered");
  await t.run((ctx) =>
    enqueue(ctx, {
      khatmaId: ids.khatmaId,
      participantId: ids.participantId,
      dayId: null,
      kind: "cycle",
      juz: [],
      number: null,
    }),
  );
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent.map((s) => s.text)).toEqual([
    "[wirdak_rota_covered_v2] ختمة العائلة | الجزأين 2 و3",
    "[wirdak_rota_cycle] ختمة العائلة",
  ]);

  sent.length = 0;
  const open = await setup(t, { windowOpen: true });
  await queue(t, open, "covered");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toEqual([
    {
      to: "971500000002",
      text: "*ختمة العائلة*\nتحديث على قراءتك: سُجِّلت اليوم قراءة الجزأين 2 و3 باسم قارئ آخر في هذه الختمة.",
    },
  ]);
});

test("deliver reschedules a held assignment during quiet hours and sends once they end", async () => {
  vi.setSystemTime(NIGHT);
  const t = convexTest(schema, modules);
  await holdAssignments(t);
  const ids = await setup(t, { windowOpen: true });
  await queue(t, ids);
  const scheduled = await t.run((ctx) =>
    ctx.db.system.query("_scheduled_functions").collect(),
  );
  expect(scheduled).toHaveLength(1);
  expect(scheduled[0]?.scheduledTime).toBe(MORNING);
  // Run it early: still quiet, so it reschedules instead of sending.
  const outboxId = (await rows(t))[0]?._id as Id<"rotaOutbox">;
  await t.action(internal.rotaOutbox.deliver, { outboxId });
  expect(sent).toEqual([]);
  expect((await rows(t))[0]?.sentAt).toBeNull();
  vi.setSystemTime(MORNING);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toHaveLength(1);
});

test("a reminder for reads already done is skipped", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { windowOpen: true, readDone: true });
  await queue(t, ids, "reminder");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toEqual([]);
  const [row] = await rows(t);
  expect(row?.sentAt).toBeNull();
  expect(row?.skippedAt).toBeGreaterThanOrEqual(NOW);
});

test("a message for a closed day is skipped", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { closedAt: NOW - 1 });
  await queue(t, ids);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toEqual([]);
  expect((await rows(t))[0]?.skippedAt).toBeGreaterThanOrEqual(NOW);
});

test("a message in an archived khatma is skipped", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { archivedAt: NOW - 1 });
  await queue(t, ids, "complete");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toEqual([]);
  expect((await rows(t))[0]?.skippedAt).toBeGreaterThanOrEqual(NOW);
});

test("a cycle thank-you still goes out in an archived khatma", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { archivedAt: NOW - 1 });
  await queue(t, ids, "cycle");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent.map((s) => s.text)).toEqual(["[wirdak_rota_cycle] ختمة العائلة"]);
  expect((await rows(t))[0]?.sentAt).toBeGreaterThanOrEqual(NOW);
});

test("a cycle thank-you to someone who stopped is skipped in an archived khatma", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { archivedAt: NOW - 1 });
  await queue(t, ids, "cycle");
  await t.run((ctx) => ctx.db.patch(ids.participantId, { stoppedAt: NOW }));
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toEqual([]);
  expect((await rows(t))[0]?.skippedAt).toBeGreaterThanOrEqual(NOW);
});

test("a participant who stopped after the message was queued is skipped", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { windowOpen: true });
  await queue(t, ids);
  await t.run((ctx) => ctx.db.patch(ids.participantId, { stoppedAt: NOW }));
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toEqual([]);
  expect((await rows(t))[0]?.skippedAt).toBeGreaterThanOrEqual(NOW);
});

test("a participant removed after the message was queued is skipped", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { windowOpen: true });
  await queue(t, ids);
  await t.run((ctx) => ctx.db.patch(ids.participantId, { removedAt: NOW }));
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toEqual([]);
  expect((await rows(t))[0]?.skippedAt).toBeGreaterThanOrEqual(NOW);
});

test("enqueue skips a participant who was removed", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t);
  await t.run((ctx) => ctx.db.patch(ids.participantId, { removedAt: NOW }));
  expect(await queue(t, ids)).toBeNull();
});

test("a juz' reassigned away before delivery doesn't reach its old reader", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { windowOpen: true });
  await queue(t, ids);
  await t.run(async (ctx) => {
    const other = await ctx.db.insert("rotaParticipants", {
      khatmaId: ids.khatmaId,
      name: "هدى",
      phone: "+971500000003",
      personId: null,
      addedAt: 0,
      removedAt: null,
    });
    for (const read of await ctx.db.query("rotaReads").collect()) {
      await ctx.db.patch(read._id, { readerId: other });
    }
  });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toEqual([]);
  expect((await rows(t))[0]?.skippedAt).toBeGreaterThanOrEqual(NOW);
});

test("a juz' still waiting on the participant is sent even when another one was reassigned", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { windowOpen: true });
  await queue(t, ids);
  await t.run(async (ctx) => {
    const read = await ctx.db
      .query("rotaReads")
      .withIndex("by_day_juz", (q) => q.eq("dayId", ids.dayId).eq("juz", 2))
      .unique();
    await ctx.db.patch(read!._id, { readerId: null });
  });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toHaveLength(1);
});

test("a message names only the ajza' still waiting on the participant, not the ones queued", async () => {
  for (const kind of ["juz", "reminder", "assigned"] as const) {
    sent = [];
    const t = convexTest(schema, modules);
    const ids = await setup(t, { windowOpen: true });
    await queue(t, ids, kind);
    await t.run(async (ctx) => {
      const read = await ctx.db
        .query("rotaReads")
        .withIndex("by_day_juz", (q) => q.eq("dayId", ids.dayId).eq("juz", 3))
        .unique();
      await ctx.db.patch(read!._id, { readerId: null });
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toMatch(/(الجزء| هو) 2[^\d]/);
    expect(sent[0]?.text).not.toMatch(/و3|الجزآن|الجزأين|أجزاؤكم/);
  }
});

test("outside the window the template carries only the ajza' still waiting", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t);
  await queue(t, ids);
  await t.run(async (ctx) => {
    const read = await ctx.db
      .query("rotaReads")
      .withIndex("by_day_juz", (q) => q.eq("dayId", ids.dayId).eq("juz", 3))
      .unique();
    await ctx.db.patch(read!._id, { doneAt: NOW });
  });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toHaveLength(1);
  expect(sent[0]?.text).toContain("| الجزء 2 |");
  expect(sent[0]?.text).not.toMatch(/الجزآن|الجزأين|و3/);
});

test("a stop that lands between plan and markSent stops the send", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { windowOpen: true });
  await queue(t, ids);
  const outboxId = (await rows(t))[0]?._id as Id<"rotaOutbox">;
  expect(await t.query(internal.rotaOutbox.plan, { outboxId })).toMatchObject({
    phone: PHONE,
  });
  await t.run((ctx) => ctx.db.patch(ids.participantId, { stoppedAt: NOW }));
  expect(await t.mutation(internal.rotaOutbox.markSent, { outboxId })).toBe(
    false,
  );
  const [row] = await rows(t);
  expect(row?.sentAt).toBeNull();
  expect(row?.skippedAt).toBeGreaterThanOrEqual(NOW);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toEqual([]);
});

test("a retried deliver sends once", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { windowOpen: true });
  await queue(t, ids);
  const outboxId = (await rows(t))[0]?._id as Id<"rotaOutbox">;
  await t.action(internal.rotaOutbox.deliver, { outboxId });
  await t.action(internal.rotaOutbox.deliver, { outboxId });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toHaveLength(1);
  expect((await rows(t))[0]?.skippedAt).toBeNull();
});

test("a welcome inside the window goes free-form with today's juz' and the buttons", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { windowOpen: true });
  expect(await queue(t, ids, "welcome")).not.toBeNull();
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toHaveLength(1);
  const text = sent[0]?.text ?? "";
  expect(sent[0]?.to).toBe(PHONE.slice(1));
  expect(text).toContain("*ختمة العائلة*");
  expect(text).toContain("أهلاً سارة");
  expect(text).toContain(juzText([2, 3], DATE, false));
  expect(text).toContain(`[${ROTA_BUTTONS.done}]`);
  expect(text).toContain(`[${ROTA_BUTTONS.notYet}]`);
  expect((await rows(t))[0]?.sentAt).not.toBeNull();
});

test("a welcome with no juz' to read today says when the next day comes", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { windowOpen: true, readDone: true });
  await queue(t, ids, "welcome");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toHaveLength(1);
  expect(sent[0]?.text).toContain("أهلاً سارة");
  expect(sent[0]?.text).toContain("تصلك رسالة جزئك يوم");
  expect(sent[0]?.text).not.toContain(`[${ROTA_BUTTONS.done}]`);
});

test("a welcome before setup is finished promises no day: the juz' comes when the organizer starts", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { windowOpen: true, readDone: true });
  await t.run(async (ctx) => {
    const k = (await ctx.db.get(ids.khatmaId))!;
    await ctx.db.patch(ids.khatmaId, {
      rota: { ...k.rota!, setupDoneAt: null },
    });
  });
  await queue(t, ids, "welcome");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent.map((s) => s.text)).toEqual([
    "*ختمة العائلة*\nأهلاً سارة، انضممت إلى ختمة العائلة. تصلك رسالة جزئك حين يبدأ المنظّم الختمة.",
  ]);
});

test("a welcome outside the window is skipped: there is no template, the next juz' message follows", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t);
  await queue(t, ids, "welcome");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toEqual([]);
  const [row] = await rows(t);
  expect(row?.sentAt).toBeNull();
  expect(row?.skippedAt).not.toBeNull();
});

test("a held welcome waits for quiet hours to end", async () => {
  vi.setSystemTime(NIGHT);
  const t = convexTest(schema, modules);
  await holdAssignments(t);
  const ids = await setup(t, { windowOpen: true, readDone: true });
  // They wrote just now (the setup's window opened at noon), so it is still open in the morning.
  await t.run(async (ctx) => {
    const contact = await ctx.db.query("waContacts").first();
    await ctx.db.patch(contact!._id, { lastInboundAt: NIGHT });
  });
  await queue(t, ids, "welcome");
  const outboxId = (await rows(t))[0]?._id as Id<"rotaOutbox">;
  await t.action(internal.rotaOutbox.deliver, { outboxId });
  expect(sent).toEqual([]);
  vi.setSystemTime(MORNING);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toHaveLength(1);
});

test("welcomes are never merged or deduped", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { windowOpen: true });
  await queue(t, ids, "welcome");
  await queue(t, ids, "welcome");
  expect(await rows(t)).toHaveLength(2);
});

test("sendSample sends every rota template, only on dev or staging", async () => {
  const t = convexTest(schema, modules);
  await t.action(internal.rotaOutbox.sendSample, { phone: PHONE });
  expect(sent.map((s) => s.text.split("]")[0])).toEqual([
    "[wirdak_rota_juz_v2",
    "[wirdak_rota_juz_dated",
    "[wirdak_rota_reminder",
    "[wirdak_rota_assigned_v2",
    "[wirdak_rota_covered_v2",
    "[wirdak_rota_complete",
    "[wirdak_rota_cycle",
    "[wirdak_rota_miss_warning",
  ]);
  vi.stubEnv("WIRDAK_ENV", "prod");
  await expect(
    t.action(internal.rotaOutbox.sendSample, { phone: PHONE }),
  ).rejects.toThrow();
});

const PARTNER_PHONE = "+971500000003";

/** «هدى», joined, shares both of the day's reads with «سارة»; her window is open. */
async function addPartner(t: T, ids: Ids) {
  return await t.run(async (ctx) => {
    const partnerId = await ctx.db.insert("rotaParticipants", {
      khatmaId: ids.khatmaId,
      name: "هدى",
      phone: PARTNER_PHONE,
      personId: null,
      addedAt: 0,
      removedAt: null,
      joinedAt: NOW - HOUR,
    });
    await ctx.db.insert("waContacts", {
      phone: PARTNER_PHONE,
      lastInboundAt: NOW - HOUR,
    });
    for (const read of await ctx.db.query("rotaReads").collect()) {
      await ctx.db.patch(read._id, { partnerId });
    }
    return partnerId;
  });
}

const queuePartner = (
  t: T,
  ids: Ids,
  partnerId: Id<"rotaParticipants">,
  kind: "juz" | "reminder" | "welcome" = "juz",
) =>
  t.run((ctx) =>
    enqueue(ctx, {
      khatmaId: ids.khatmaId,
      participantId: partnerId,
      dayId: kind === "welcome" ? null : ids.dayId,
      kind,
      juz: [2, 3],
      number: 1,
      partners: [
        { juz: 2, name: "سارة" },
        { juz: 3, name: "سارة" },
      ],
    }),
  );

const markRead = (t: T, ids: Ids, juz: number) =>
  t.run(async (ctx) => {
    const read = await ctx.db
      .query("rotaReads")
      .withIndex("by_day_juz", (q) => q.eq("dayId", ids.dayId).eq("juz", juz))
      .unique();
    await ctx.db.patch(read!._id, {
      doneAt: NOW,
      doneById: ids.participantId,
    });
  });

test("a partner's juz' message names the reader, for the ajza' still waiting", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t);
  const partnerId = await addPartner(t, ids);
  await queuePartner(t, ids, partnerId);
  expect((await rows(t))[0]?.partners).toEqual([
    { juz: 2, name: "سارة" },
    { juz: 3, name: "سارة" },
  ]);
  await markRead(t, ids, 2);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toHaveLength(1);
  expect(sent[0]?.to).toBe(PARTNER_PHONE.slice(1));
  expect(sent[0]?.text).toContain(
    juzText([3], DATE, true, new Map([[3, "سارة"]])),
  );
  expect(sent[0]?.text).toContain(
    "السلام عليكم، جزؤكم ليوم الجمعة 15 يناير هو 3 (مشترك مع سارة). انقروا «أتممت» بعد القراءة.",
  );
});

test("a partner's reminder inside the window names the reader after its juz'", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t);
  const partnerId = await addPartner(t, ids);
  await queuePartner(t, ids, partnerId, "reminder");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toHaveLength(1);
  expect(sent[0]?.text).toContain(
    "لم تُسجَّل بعد قراءة الجزأين 2 (مشترك مع سارة) و3 (مشترك مع سارة) في هذه الختمة.",
  );
});

test("a queued juz' message to the partner drops once the juz' is done", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t);
  const partnerId = await addPartner(t, ids);
  await queuePartner(t, ids, partnerId);
  await queuePartner(t, ids, partnerId, "reminder");
  await markRead(t, ids, 2);
  await markRead(t, ids, 3);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toEqual([]);
  expect((await rows(t)).every((r) => r.skippedAt !== null)).toBe(true);
});

test("a juz' reassigned away from a shared slot no longer reaches its partner", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t);
  const partnerId = await addPartner(t, ids);
  await queuePartner(t, ids, partnerId);
  await t.run(async (ctx) => {
    for (const read of await ctx.db.query("rotaReads").collect()) {
      await ctx.db.patch(read._id, { reassignedAt: NOW });
    }
  });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toEqual([]);
});

test("a partner's welcome has today's shared juz', naming the reader", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t);
  const partnerId = await addPartner(t, ids);
  await markRead(t, ids, 2);
  await queuePartner(t, ids, partnerId, "welcome");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent).toHaveLength(1);
  const text = sent[0]?.text ?? "";
  expect(text).toContain("أهلاً هدى");
  expect(text).toContain(juzText([3], DATE, false, new Map([[3, "سارة"]])));
  expect(text).toContain(
    "\nجزؤكم ليوم الجمعة 15 يناير هو 3 (مشترك مع سارة). انقروا",
  );
  expect(text).toContain(`[${ROTA_BUTTONS.done}]`);
});

test("the reader's welcome names the partner too", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { windowOpen: true });
  await addPartner(t, ids);
  await queue(t, ids, "welcome");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(sent[0]?.text).toContain(
    juzText(
      [2, 3],
      DATE,
      false,
      new Map([
        [2, "هدى"],
        [3, "هدى"],
      ]),
    ),
  );
  expect(sent[0]?.text).toContain(
    "أجزاؤكم ليوم الجمعة 15 يناير هي 2 (مشترك مع هدى) و3 (مشترك مع هدى). انقروا",
  );
});

// ---------------------------------------------------------------------------
// What a message changes once it reached the reader (ADA-388)

const toldIds = (t: T, ids: Ids) =>
  t.run(async (ctx) =>
    (
      await ctx.db
        .query("rotaReads")
        .withIndex("by_day_juz", (q) => q.eq("dayId", ids.dayId))
        .collect()
    ).map((r) => r.toldIds ?? []),
  );

/** Every WhatsApp call from here on is refused (a 4xx, never retried). */
const failSends = () =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}", { status: 400 })),
  );

test("a juz' message that went out tells the reader of its ajza'; one that failed doesn't", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { windowOpen: true });
  const outboxId = (await queue(t, ids))!;
  await t.action(internal.rotaOutbox.deliver, { outboxId });
  expect(sent).toHaveLength(1);
  expect(await toldIds(t, ids)).toEqual([
    [ids.participantId],
    [ids.participantId],
  ]);

  const t2 = convexTest(schema, modules);
  const ids2 = await setup(t2, { windowOpen: true });
  const failed = (await queue(t2, ids2))!;
  failSends();
  await t2.action(internal.rotaOutbox.deliver, { outboxId: failed });
  expect(await toldIds(t2, ids2)).toEqual([[], []]);
});

/** A miss warning at 3 of 5 for the participant, whose count is 3. */
async function queueWarning(t: T, ids: Ids) {
  await t.run((ctx) => ctx.db.patch(ids.participantId, { missCount: 3 }));
  return (await t.run((ctx) =>
    enqueue(ctx, {
      khatmaId: ids.khatmaId,
      participantId: ids.participantId,
      dayId: ids.dayId,
      kind: "missWarning",
      juz: [],
      number: 1,
      miss: { count: 3, stopAt: 5 },
    }),
  ))!;
}

const notesOf = (t: T, kind: string) =>
  t.run(async (ctx) =>
    (await ctx.db.query("notes").collect()).filter((n) => n.kind === kind),
  );

test("a miss warning counts as given only once WhatsApp took it", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { windowOpen: true });
  const outboxId = await queueWarning(t, ids);
  await t.action(internal.rotaOutbox.deliver, { outboxId });
  expect(sent).toHaveLength(1);
  const p = await t.run((ctx) => ctx.db.get(ids.participantId));
  expect(p?.missWarnedAt).not.toBeNull();
  expect(await notesOf(t, "rotaMissWarned")).toHaveLength(1);
  expect(await notesOf(t, "rotaMissUnwarned")).toEqual([]);
});

test("a miss warning whose send failed leaves the streak unwarned, and tells the organizers once", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t, { windowOpen: true });
  const outboxId = await queueWarning(t, ids);
  failSends();
  await t.action(internal.rotaOutbox.deliver, { outboxId });
  const p = await t.run((ctx) => ctx.db.get(ids.participantId));
  expect(p?.missWarnedAt ?? null).toBeNull();
  expect(p?.missUnwarnedAt).not.toBeNull();
  expect(await notesOf(t, "rotaMissWarned")).toEqual([]);
  const told = await notesOf(t, "rotaMissUnwarned");
  expect(told).toHaveLength(1);
  expect(told[0]).toMatchObject({ name: "سارة", count: 3 });
});

test("a miss warning dropped outside the window tells the organizers, unless it no longer holds", async () => {
  const t = convexTest(schema, modules);
  const ids = await setup(t);
  const outboxId = await queueWarning(t, ids);
  await t.action(internal.rotaOutbox.deliver, { outboxId });
  expect(sent).toEqual([]);
  expect(await notesOf(t, "rotaMissUnwarned")).toHaveLength(1);

  // The count moved on before the warning went: nothing to tell.
  const t2 = convexTest(schema, modules);
  const ids2 = await setup(t2);
  const stale = await queueWarning(t2, ids2);
  await t2.run((ctx) => ctx.db.patch(ids2.participantId, { missCount: 0 }));
  await t2.action(internal.rotaOutbox.deliver, { outboxId: stale });
  expect(await notesOf(t2, "rotaMissUnwarned")).toEqual([]);
});
