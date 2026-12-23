import { convexTest, type TestConvexForDataModel } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import { sha256Hex } from "./lib/crypto";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

// 2027-01-15 11:00 in Asia/Dubai (a Friday); the khatma's first day is today.
const NOW = Date.UTC(2027, 0, 15, 7, 0, 0);
const SECRET = "preview-secret";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("PREVIEW_SECRET", SECRET);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

type T = TestConvexForDataModel<DataModel>;

let seq = 0;

async function person(t: T, name = "المنظم") {
  seq += 1;
  const token = `token-${seq}`;
  const phone = `+9715000400${String(seq).padStart(2, "0")}`;
  const tokenHash = await sha256Hex(token);
  const personId = await t.run(async (ctx) => {
    const id = await ctx.db.insert("people", {
      phone,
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
  return { personId, token, phone };
}

/** A weekly (Fridays) rota khatma, started, with one reader on juz' 1 and today's day open. */
async function setup(t: T) {
  const who = await person(t);
  await t.run((ctx) =>
    ctx.db.insert("settings", {
      key: "rotaStartNextDay",
      value: false,
      updatedAt: 0,
    }),
  );
  const { inviteCode } = await t.action(api.rota.create, {
    sessionToken: who.token,
    name: "ختمة العائلة",
    days: { kind: "weekly", weekdays: [5], everyWeeks: 1 },
    firstDate: "2027-01-15",
    endDate: null,
  });
  await t.mutation(api.rota.finishSetup, {
    sessionToken: who.token,
    inviteCode,
  });
  await t.mutation(api.rota.addParticipant, {
    sessionToken: who.token,
    inviteCode,
    name: "قارئ سري",
    phone: "+971506660001",
    juz: 1,
  });
  const khatmaId = await t.run(async (ctx) => {
    const k = await ctx.db
      .query("khatmas")
      .withIndex("by_inviteCode", (q) => q.eq("inviteCode", inviteCode))
      .first();
    for (const p of await ctx.db.query("rotaParticipants").collect()) {
      await ctx.db.patch(p._id, { joinedAt: NOW });
    }
    return k!._id;
  });
  await t.mutation(internal.rotaDays.tick, { khatmaId });
  return { ...who, inviteCode, khatmaId };
}
type Setup = Awaited<ReturnType<typeof setup>>;

async function turnOn(t: T, s: Setup, token = s.token) {
  const r = await t.mutation(api.rota.setPublicLink, {
    sessionToken: token,
    inviteCode: s.inviteCode,
    on: true,
  });
  return r.token!;
}

function status(t: T, token: string, ip = "203.0.113.5") {
  return t.fetch(`/api/status?token=${encodeURIComponent(token)}`, {
    headers: { "X-Preview-Secret": SECRET, "X-Visitor-Ip": ip },
  });
}

/** Every key anywhere in a JSON value. */
function keysOf(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => keysOf(v, into));
  else if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      into.add(k);
      keysOf(v, into);
    }
  }
  return into;
}

test("the link is off until an organizer turns it on", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  expect(
    await t.query(api.rota.publicLink, {
      sessionToken: s.token,
      inviteCode: s.inviteCode,
    }),
  ).toEqual({ token: null, names: false });

  const token = await turnOn(t, s);
  expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(
    await t.query(api.rota.publicLink, {
      sessionToken: s.token,
      inviteCode: s.inviteCode,
    }),
  ).toEqual({ token, names: false });
});

test("shows today's progress and nothing that names or reaches anyone", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  await t.run(async (ctx) => {
    const read = await ctx.db.query("rotaReads").first();
    await ctx.db.patch(read!._id, { doneAt: NOW });
  });
  const token = await turnOn(t, s);

  const res = await status(t, token);
  expect(res.status).toBe(200);
  const body = (await res.json()) as Record<string, unknown>;
  expect(body).toEqual({
    name: "ختمة العائلة",
    paused: false,
    archived: false,
    setupDone: true,
    day: {
      number: 1,
      cycle: 1,
      date: "2027-01-15",
      done: [1],
      total: 30,
      completed: false,
      readers: null,
    },
    next: { number: 2, date: "2027-01-22" },
    dayAt: expect.any(Number) as number,
    completedDays: null,
  });
  // A field added later must be one of these, never an id or a phone.
  expect([...keysOf(body)].sort()).toEqual(
    [
      "archived",
      "completed",
      "completedDays",
      "cycle",
      "date",
      "day",
      "dayAt",
      "done",
      "name",
      "next",
      "number",
      "paused",
      "readers",
      "setupDone",
      "total",
    ].sort(),
  );
  const raw = JSON.stringify(body);
  expect(raw).not.toContain("+971");
  expect(raw).not.toContain("قارئ سري");
  expect(raw).not.toContain(s.inviteCode);
});

test("with names on, each juz' names today's readers, and nothing more", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const token = await turnOn(t, s);
  await t.mutation(api.rota.setPublicNames, {
    sessionToken: s.token,
    inviteCode: s.inviteCode,
    on: true,
  });
  expect(
    await t.query(api.rota.publicLink, {
      sessionToken: s.token,
      inviteCode: s.inviteCode,
    }),
  ).toEqual({ token, names: true });
  // Juz' 2 shared with a second reader, juz' 3 given to someone since removed.
  await t.run(async (ctx) => {
    const reads = await ctx.db.query("rotaReads").collect();
    const readerId = reads.find((r) => r.juz === 1)!.readerId!;
    const add = (name: string, removedAt: number | null) =>
      ctx.db.insert("rotaParticipants", {
        khatmaId: s.khatmaId,
        name,
        phone: `+97150777${name.length}${removedAt === null ? 1 : 2}`,
        personId: null,
        addedAt: NOW,
        removedAt,
      });
    const partner = await add("شريك", null);
    const gone = await add("محذوف", NOW);
    for (const read of reads) {
      if (read.juz === 2) {
        await ctx.db.patch(read._id, { readerId, partnerId: partner });
      }
      if (read.juz === 3) await ctx.db.patch(read._id, { readerId: gone });
    }
  });

  const body = (await (await status(t, token)).json()) as {
    day: { readers: { juz: number; names: string[] }[] };
  };
  const readers = body.day.readers;
  expect(readers).toHaveLength(30);
  expect(readers[0]).toEqual({ juz: 1, names: ["المنظم"] });
  expect(readers[1]).toEqual({ juz: 2, names: ["المنظم", "شريك"] });
  expect(readers[2]).toEqual({ juz: 3, names: [] });
  const raw = JSON.stringify(body);
  expect(raw).not.toContain("+971");
  expect(raw).not.toContain("محذوف");
  expect([...keysOf(body)]).not.toContain("readerId");

  // Off again: the names go, and an archived khatma can't turn them back on.
  await t.mutation(api.rota.setPublicNames, {
    sessionToken: s.token,
    inviteCode: s.inviteCode,
    on: false,
  });
  expect(await (await status(t, token)).json()).toMatchObject({
    day: { readers: null },
  });
  await t.run((ctx) =>
    ctx.db
      .get(s.khatmaId)
      .then((k) =>
        ctx.db.patch(s.khatmaId, { rota: { ...k!.rota!, archivedAt: NOW } }),
      ),
  );
  await expect(
    t.mutation(api.rota.setPublicNames, {
      sessionToken: s.token,
      inviteCode: s.inviteCode,
      on: true,
    }),
  ).rejects.toThrow(/archived/);
});

test("a new link replaces the old one, and off takes it down", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const first = await turnOn(t, s);
  const second = await turnOn(t, s);
  expect(second).not.toBe(first);
  expect((await status(t, first)).status).toBe(404);
  expect((await status(t, second)).status).toBe(200);

  await t.mutation(api.rota.setPublicLink, {
    sessionToken: s.token,
    inviteCode: s.inviteCode,
    on: false,
  });
  expect((await status(t, second)).status).toBe(404);
});

test("an archived khatma's link can be turned off but not on", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const token = await turnOn(t, s);
  await t.run((ctx) =>
    ctx.db.get(s.khatmaId).then((k) =>
      ctx.db.patch(s.khatmaId, {
        rota: { ...k!.rota!, archivedAt: NOW },
      }),
    ),
  );
  expect(await (await status(t, token)).json()).toMatchObject({
    archived: true,
  });
  await expect(
    t.mutation(api.rota.setPublicLink, {
      sessionToken: s.token,
      inviteCode: s.inviteCode,
      on: true,
    }),
  ).rejects.toThrow(/archived/);
  await t.mutation(api.rota.setPublicLink, {
    sessionToken: s.token,
    inviteCode: s.inviteCode,
    on: false,
  });
  expect((await status(t, token)).status).toBe(404);
});

test("only the owner and a co-organizer with Settings manage the link", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const stranger = await person(t, "غريب");
  const readings = await person(t, "قراءات");
  const settings = await person(t, "إعدادات");
  // A rota co-organizer is one of its participants.
  for (const who of [readings, settings]) {
    await t.mutation(api.rota.addParticipant, {
      sessionToken: s.token,
      inviteCode: s.inviteCode,
      name: "منظم",
      phone: who.phone,
    });
  }
  await t.run(async (ctx) => {
    for (const [who, on] of [
      [readings, false],
      [settings, true],
    ] as const) {
      await ctx.db.insert("coOrganizers", {
        khatmaId: s.khatmaId,
        phone: who.phone,
        readings: true,
        people: false,
        settings: on,
        addedAt: NOW,
      });
    }
  });

  for (const who of [stranger, readings]) {
    expect(
      await t.query(api.rota.publicLink, {
        sessionToken: who.token,
        inviteCode: s.inviteCode,
      }),
    ).toBeNull();
    await expect(turnOn(t, s, who.token)).rejects.toThrow(/forbidden/);
    await expect(
      t.mutation(api.rota.setPublicNames, {
        sessionToken: who.token,
        inviteCode: s.inviteCode,
        on: true,
      }),
    ).rejects.toThrow(/forbidden/);
  }
  await expect(
    t.query(api.rota.publicLink, { inviteCode: s.inviteCode }),
  ).resolves.toBeNull();
  expect(await turnOn(t, s, settings.token)).toMatch(/^[A-Za-z0-9_-]{22}$/);
});

test("the endpoint wants the website's secret", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const token = await turnOn(t, s);
  const url = `/api/status?token=${token}`;
  expect((await t.fetch(url)).status).toBe(401);
  expect(
    (await t.fetch(url, { headers: { "X-Preview-Secret": "nope" } })).status,
  ).toBe(401);
  vi.stubEnv("PREVIEW_SECRET", "");
  expect(
    (await t.fetch(url, { headers: { "X-Preview-Secret": "" } })).status,
  ).toBe(401);
});

test("a malformed or unknown token is not found, and a malformed one costs no hit", async () => {
  const t = convexTest(schema, modules);
  await setup(t);
  for (const bad of ["", "short", "x".repeat(23), "a/b".padEnd(22, "c")]) {
    expect((await status(t, bad)).status).toBe(404);
  }
  const rows = await t.run((ctx) => ctx.db.query("rateLimits").collect());
  expect(rows.filter((r) => r.key.startsWith("publicStatus:"))).toEqual([]);
  expect((await status(t, "A".repeat(22))).status).toBe(404);
});

test("each IP gets its per-minute budget, then 429 until the next minute", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const token = await turnOn(t, s);
  await t.run((ctx) =>
    ctx.db.insert("settings", {
      key: "publicStatusPerIpPerMinute",
      value: 3,
      updatedAt: 0,
    }),
  );
  for (let i = 0; i < 3; i++) {
    expect((await status(t, token)).status).toBe(200);
  }
  expect((await status(t, token)).status).toBe(429);
  expect((await status(t, token, "198.51.100.7")).status).toBe(200);
  vi.setSystemTime(NOW + 61_000);
  expect((await status(t, token)).status).toBe(200);
});

test("the admin's switch hides every public page", async () => {
  const t = convexTest(schema, modules);
  const s = await setup(t);
  const token = await turnOn(t, s);
  await t.run((ctx) =>
    ctx.db.insert("settings", {
      key: "publicStatusOn",
      value: false,
      updatedAt: 0,
    }),
  );
  expect((await status(t, token)).status).toBe(404);
});

test("no public Convex function hands out the status", () => {
  // The lookup and its rate limit stay internal: the only way in is the rate-limited route.
  expect(Object.keys(api)).not.toContain("publicStatus");
});
