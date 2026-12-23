import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  action,
  internalMutation,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { membersByJoin, organizerOf, requireOrganizer } from "./organizer";
import { cheerConfigValidator } from "./lib/cheer";
import { randomToken } from "./lib/crypto";
import { nameFields, refreshPerson, refreshPhone } from "./lib/directory";
import { DEFAULT_GRACE } from "./lib/grace";
import { isArchived } from "./lib/khatma";
import { newPublicToken } from "./lib/publicStatus";
import { checkRateLimit } from "./lib/rateLimit";
import { canCreateRota } from "./lib/rotaAccess";
import { randomJoinCode } from "./lib/rotaJoin";
import {
  isDate,
  isReadingDate,
  isValidReadingDays,
  readingDaysValidator,
  rotaMessagesValidator,
  type ReadingDays,
  type RotaMessages,
} from "./lib/rota";
import {
  accessOf,
  allows,
  type Need,
  type OrganizerAccess,
  type OrganizerRole,
} from "./lib/organizerAuth";
import * as ops from "./lib/rotaOps";
import { earliestFirstDate, type RotaConfig } from "./lib/rotaPlace";
import type { SessionContext } from "./lib/session";
import { requirePerson, sessionMutation, sessionQuery } from "./lib/session";
import { getSetting } from "./lib/settings";
import { cleanKhatmaName } from "./lib/text";
import { khatmaTitle } from "./lib/whatsappTemplates";
import { localDate } from "./lib/wakingTime";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** Attempts at drawing an unused invite code; a collision is ~1e-20 likely. */
const INVITE_CODE_ATTEMPTS = 3;

// ---------------------------------------------------------------------------
// Create

/**
 * How many rota khatmas the person organizes that are not archived, counting
 * the ones an admin set up that wait for them: those have no membership yet,
 * only the person's row among the participants.
 */
async function activeRotaCount(
  ctx: QueryCtx,
  person: Doc<"people">,
): Promise<number> {
  const memberships = await ctx.db
    .query("members")
    .withIndex("by_person", (q) => q.eq("personId", person._id))
    .collect();
  const participants = await ctx.db
    .query("rotaParticipants")
    .withIndex("by_phone", (q) => q.eq("phone", person.phone))
    .collect();
  const organizes = (khatma: Doc<"khatmas"> | null) =>
    khatma?.kind === "rota" &&
    khatma.creatorPersonId === person._id &&
    !isArchived(khatma);

  let count = 0;
  for (const member of memberships) {
    if (organizes(await ctx.db.get(member.khatmaId))) count += 1;
  }
  for (const participant of participants) {
    if (participant.removedAt !== null) continue;
    const khatma = await ctx.db.get(participant.khatmaId);
    if (organizes(khatma) && khatma?.rota?.pendingOrganizer === true) {
      count += 1;
    }
  }
  return count;
}

async function defaultMessages(ctx: QueryCtx): Promise<RotaMessages> {
  return {
    dayAt: await getSetting(ctx, "rotaDayAt"),
    reminder: {
      at: await getSetting(ctx, "rotaReminderAt"),
      on: await getSetting(ctx, "rotaReminderOn"),
    },
    unread: {
      at: await getSetting(ctx, "rotaUnreadAt"),
      on: await getSetting(ctx, "rotaUnreadOn"),
    },
    summary: {
      at: await getSetting(ctx, "rotaSummaryAt"),
      on: await getSetting(ctx, "rotaSummaryOn"),
    },
  };
}

/**
 * The row of a new rota khatma, created by `person`. `null` on an invite or
 * join code collision. `countsAgainstLimit` is whether it counts against their
 * daily allowance of new khatmas, which refuses with `rate_limited`.
 */
async function insertRotaRow(
  ctx: MutationCtx,
  person: Doc<"people">,
  spec: {
    name: Doc<"khatmas">["name"];
    inviteCode: string;
    joinCode: string;
    rota: NonNullable<Doc<"khatmas">["rota"]>;
  },
  countsAgainstLimit: boolean,
  now: number,
): Promise<Id<"khatmas"> | null> {
  const taken = await ctx.db
    .query("khatmas")
    .withIndex("by_inviteCode", (q) => q.eq("inviteCode", spec.inviteCode))
    .first();
  if (taken) return null;
  const joinTaken = await ctx.db
    .query("khatmas")
    .withIndex("by_joinCode", (q) => q.eq("joinCode", spec.joinCode))
    .first();
  if (joinTaken) return null;

  if (countsAgainstLimit) {
    const allowed = await checkRateLimit(
      ctx,
      `khatmaCreate:${person._id}`,
      await getSetting(ctx, "createsPerPersonPerDay"),
      DAY_MS,
    );
    if (!allowed) throw new ConvexError({ code: "rate_limited" });
  }

  return ctx.db.insert("khatmas", {
    ...nameFields(spec.name),
    schedule: "none",
    grace: DEFAULT_GRACE.none,
    creatorPersonId: person._id,
    inviteCode: spec.inviteCode,
    joinCode: spec.joinCode,
    completedRounds: 0,
    createdAt: now,
    kind: "rota",
    rota: spec.rota,
  });
}

/** The organizer's membership of a khatma they create. */
async function insertOrganizerMembership(
  ctx: MutationCtx,
  khatmaId: Id<"khatmas">,
  personId: Id<"people">,
  shareToken: string,
  now: number,
): Promise<void> {
  await ctx.db.insert("members", {
    khatmaId,
    personId,
    joinedAt: now,
    shareToken,
    status: "active",
    notificationsOn: true,
    lastNudgeAt: null,
    lastCelebratedRound: 0,
  });
  await refreshPerson(ctx, personId);
}

/**
 * Inserts a rota khatma with `person` as its organizer and as participant 1 on
 * slot 1, within the cap and with valid dates. `null` on a code collision. No
 * membership: with `pendingOrganizer`, it comes with the person's join message.
 */
export async function insertRotaKhatma(
  ctx: MutationCtx,
  person: Doc<"people">,
  args: {
    name: string;
    days: ReadingDays;
    firstDate: string;
    endDate: string | null;
    inviteCode: string;
    joinCode: string;
  },
  pendingOrganizer: boolean,
): Promise<Id<"khatmas"> | null> {
  if (
    (await activeRotaCount(ctx, person)) >=
    (await getSetting(ctx, "rotaMaxActivePerOrganizer"))
  ) {
    throw new ConvexError({ code: "rota_cap" });
  }
  if (!isValidReadingDays(args.days)) {
    throw new ConvexError({ code: "invalid_days" });
  }
  const today = localDate(Date.now(), person.timeZone);
  if (
    !isDate(args.firstDate) ||
    args.firstDate < (await earliestFirstDate(ctx, today)) ||
    (args.endDate !== null &&
      (!isDate(args.endDate) || args.endDate < args.firstDate)) ||
    !isReadingDate(args.days, args.firstDate, args.firstDate)
  ) {
    throw new ConvexError({ code: "invalid_dates" });
  }

  const now = Date.now();
  // An admin setting one up is not the organizer creating: it leaves their daily allowance alone.
  const khatmaId = await insertRotaRow(
    ctx,
    person,
    {
      name: args.name,
      inviteCode: args.inviteCode,
      joinCode: args.joinCode,
      rota: {
        days: args.days,
        firstDate: args.firstDate,
        endDate: args.endDate,
        timeZone: person.timeZone,
        messages: await defaultMessages(ctx),
        pausedAt: null,
        pauseDates: [],
        archivedAt: null,
        // No day starts until the organizer finishes adding people (`finishSetup`).
        setupDoneAt: null,
        ...(pendingOrganizer ? { pendingOrganizer: true } : {}),
      },
    },
    !pendingOrganizer,
    now,
  );
  if (khatmaId === null) return null;
  const participantId = await ctx.db.insert("rotaParticipants", {
    khatmaId,
    name: person.displayName,
    phone: person.phone,
    personId: person._id,
    addedAt: now,
    removedAt: null,
  });
  await ctx.db.insert("rotaSlots", { khatmaId, slot: 1, participantId });
  await refreshPhone(ctx, person.phone);
  return khatmaId;
}

/** Inserts a rota khatma for the person creating it, with their membership. */
export const insertRota = internalMutation({
  args: {
    personId: v.id("people"),
    name: v.string(),
    days: readingDaysValidator,
    firstDate: v.string(),
    endDate: v.union(v.string(), v.null()),
    inviteCode: v.string(),
    joinCode: v.string(),
    shareToken: v.string(),
  },
  handler: async (ctx, args): Promise<{ inviteCode: string } | null> => {
    if (await getSetting(ctx, "maintenanceMode")) {
      throw new ConvexError({ code: "maintenance" });
    }
    const person = await ctx.db.get(args.personId);
    if (!person) throw new ConvexError({ code: "not_signed_in" });
    if (!(await canCreateRota(ctx, person))) {
      throw new ConvexError({ code: "rota_not_allowed" });
    }
    const khatmaId = await insertRotaKhatma(ctx, person, args, false);
    if (khatmaId === null) return null;
    await insertOrganizerMembership(
      ctx,
      khatmaId,
      person._id,
      args.shareToken,
      Date.now(),
    );
    return { inviteCode: args.inviteCode };
  },
});

export const create = action({
  args: {
    sessionToken: v.optional(v.string()),
    name: v.string(),
    days: readingDaysValidator,
    firstDate: v.string(),
    endDate: v.union(v.string(), v.null()),
  },
  handler: async (ctx, args): Promise<{ inviteCode: string }> => {
    const personId = await ctx.runQuery(internal.khatmas.personIdForToken, {
      sessionToken: args.sessionToken,
    });
    if (!personId) throw new ConvexError({ code: "not_signed_in" });
    const name = cleanKhatmaName(args.name);
    if (name === null) throw new ConvexError({ code: "invalid_name" });
    for (let attempt = 0; attempt < INVITE_CODE_ATTEMPTS; attempt++) {
      const created = await ctx.runMutation(internal.rota.insertRota, {
        personId,
        name,
        days: args.days,
        firstDate: args.firstDate,
        endDate: args.endDate,
        inviteCode: randomToken(9),
        joinCode: randomJoinCode(),
        shareToken: randomToken(8),
      });
      if (created) return created;
    }
    throw new Error("could not allocate an invite or join code");
  },
});

/**
 * Inserts a new rota khatma from an archived one: the same name, days, messages,
 * time zone and active participants on the same slots, and a membership for the
 * organizer. Nobody has joined it: everyone sends their own join message again.
 * `null` on invite or join code collision.
 */
export const insertAgain = internalMutation({
  args: {
    personId: v.id("people"),
    sourceInviteCode: v.string(),
    firstDate: v.string(),
    inviteCode: v.string(),
    joinCode: v.string(),
    shareToken: v.string(),
  },
  handler: async (ctx, args): Promise<{ inviteCode: string } | null> => {
    if (await getSetting(ctx, "maintenanceMode")) {
      throw new ConvexError({ code: "maintenance" });
    }
    const person = await ctx.db.get(args.personId);
    if (!person) throw new ConvexError({ code: "not_signed_in" });
    // The owner runs one already, so `rotaAllowed` isn't asked again.
    const found = await organizerOf(
      ctx,
      args.sourceInviteCode,
      person,
      "owner",
    );
    const rota = found?.khatma.rota;
    if (!found || found.khatma.kind !== "rota" || !rota) {
      throw new ConvexError({ code: "forbidden" });
    }
    const source = found.khatma;
    if (!isArchived(source)) throw new ConvexError({ code: "not_archived" });
    if (
      (await activeRotaCount(ctx, person)) >=
      (await getSetting(ctx, "rotaMaxActivePerOrganizer"))
    ) {
      throw new ConvexError({ code: "rota_cap" });
    }
    const today = localDate(Date.now(), rota.timeZone);
    if (
      !isDate(args.firstDate) ||
      args.firstDate < (await earliestFirstDate(ctx, today)) ||
      !isReadingDate(rota.days, args.firstDate, args.firstDate)
    ) {
      throw new ConvexError({ code: "invalid_dates" });
    }

    const now = Date.now();
    const khatmaId = await insertRotaRow(
      ctx,
      person,
      {
        name: source.name,
        inviteCode: args.inviteCode,
        joinCode: args.joinCode,
        rota: {
          days: rota.days,
          firstDate: args.firstDate,
          endDate: null,
          timeZone: rota.timeZone,
          messages: rota.messages,
          ...(rota.lateTapMs !== undefined
            ? { lateTapMs: rota.lateTapMs }
            : {}),
          ...(rota.missStopCount !== undefined
            ? { missStopCount: rota.missStopCount }
            : {}),
          pausedAt: null,
          pauseDates: [],
          archivedAt: null,
          setupDoneAt: null,
        },
      },
      true,
      now,
    );
    if (khatmaId === null) return null;
    await insertOrganizerMembership(
      ctx,
      khatmaId,
      person._id,
      args.shareToken,
      now,
    );

    const participants = (
      await ctx.db
        .query("rotaParticipants")
        .withIndex("by_khatma", (q) => q.eq("khatmaId", source._id))
        .collect()
    )
      .filter((p) => p.removedAt === null)
      .sort(
        (a, b) => a.addedAt - b.addedAt || a._creationTime - b._creationTime,
      );
    for (const old of participants) {
      const participantId = await ctx.db.insert("rotaParticipants", {
        khatmaId,
        name: old.name,
        phone: old.phone,
        personId: old.personId,
        addedAt: now,
        removedAt: null,
        ...(old.phoneHidden === true ? { phoneHidden: true } : {}),
      });
      await refreshPhone(ctx, old.phone);
      const slots = await ctx.db
        .query("rotaSlots")
        .withIndex("by_participant", (q) => q.eq("participantId", old._id))
        .collect();
      for (const slot of slots) {
        await ctx.db.insert("rotaSlots", {
          khatmaId,
          slot: slot.slot,
          participantId,
          ...(slot.second === true ? { second: true } : {}),
        });
      }
    }
    return { inviteCode: args.inviteCode };
  },
});

/**
 * Starts a rota khatma again from an archived one of the same organizer: its
 * settings and people on the same slots, first read on `firstDate`.
 */
export const startAgain = action({
  args: {
    sessionToken: v.optional(v.string()),
    inviteCode: v.string(),
    firstDate: v.string(),
  },
  handler: async (ctx, args): Promise<{ inviteCode: string }> => {
    const personId = await ctx.runQuery(internal.khatmas.personIdForToken, {
      sessionToken: args.sessionToken,
    });
    if (!personId) throw new ConvexError({ code: "not_signed_in" });
    for (let attempt = 0; attempt < INVITE_CODE_ATTEMPTS; attempt++) {
      const created = await ctx.runMutation(internal.rota.insertAgain, {
        personId,
        sourceInviteCode: args.inviteCode,
        firstDate: args.firstDate,
        inviteCode: randomToken(9),
        joinCode: randomJoinCode(),
        shareToken: randomToken(8),
      });
      if (created) return created;
    }
    throw new Error("could not allocate an invite or join code");
  },
});

/**
 * The rota khatma's join code, drawing and storing one when it has none (a
 * khatma created before join codes). For mutations: `by_joinCode` is checked
 * inside the transaction, so a drawn code is never taken. A join code is not a
 * secret: it is shared in the group and only admits a phone the organizer
 * listed, or files a request they approve. Uniqueness comes from that
 * in-transaction check; real secrets must still be drawn in actions (see the
 * header of `lib/crypto.ts`).
 */
export async function ensureJoinCode(
  ctx: MutationCtx,
  khatma: Doc<"khatmas">,
): Promise<string> {
  if (khatma.joinCode !== undefined) return khatma.joinCode;
  for (let attempt = 0; attempt < INVITE_CODE_ATTEMPTS * 3; attempt++) {
    const joinCode = randomJoinCode();
    const taken = await ctx.db
      .query("khatmas")
      .withIndex("by_joinCode", (q) => q.eq("joinCode", joinCode))
      .first();
    if (taken) continue;
    await ctx.db.patch(khatma._id, { joinCode });
    return joinCode;
  }
  throw new Error("could not allocate a join code");
}

// ---------------------------------------------------------------------------
// The organizer's operations: who may call is decided here, and the work is in
// `lib/rotaOps`.

/**
 * The organizer, their rota khatma and its settings, for every change the
 * organizer makes: `forbidden` unless their role meets `need` (and for a pool
 * khatma), and `archived` once the khatma is archived, which leaves it read-only.
 */
async function requireRotaOrganizer(
  ctx: MutationCtx & SessionContext,
  inviteCode: string,
  need: Need = "owner",
): Promise<{
  person: Doc<"people">;
  khatma: Doc<"khatmas">;
  rota: RotaConfig;
  role: OrganizerRole;
}> {
  const { person, khatma, role } = await requireOrganizer(
    ctx,
    inviteCode,
    need,
  );
  const rota = khatma.rota;
  if (khatma.kind !== "rota" || !rota) {
    throw new ConvexError({ code: "forbidden" });
  }
  if (isArchived(khatma)) throw new ConvexError({ code: "archived" });
  return { person, khatma, rota, role };
}

/**
 * The organizer's rota khatma, to read: null unless their role meets `need`,
 * and for a pool khatma.
 */
async function organizerRota(
  ctx: QueryCtx & SessionContext,
  inviteCode: string,
  need: Need,
): Promise<{
  person: Doc<"people">;
  khatma: Doc<"khatmas">;
  rota: RotaConfig;
  role: OrganizerRole;
} | null> {
  const found = await organizerOf(ctx, inviteCode, ctx.person, need);
  const rota = found?.khatma.rota;
  if (!found || found.khatma.kind !== "rota" || !rota) return null;
  return { ...found, rota };
}

// ---------------------------------------------------------------------------
// People

/** The owner, and a co-organizer with Settings: starting the khatma's days is a setting. */
export const finishSetup = sessionMutation({
  args: { inviteCode: v.string() },
  handler: async (ctx, args): ReturnType<typeof ops.finishSetup> => {
    const { khatma, rota } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "settings",
    );
    return ops.finishSetup(ctx, khatma, rota);
  },
});

/** The owner, and a co-organizer with People. */
export const people = sessionQuery({
  args: { inviteCode: v.string() },
  handler: async (ctx, args): Promise<ops.PeopleView | null> => {
    const found = await organizerRota(ctx, args.inviteCode, "people");
    if (!found) return null;
    const { person, khatma, rota, role } = found;
    return ops.people(
      ctx,
      khatma,
      rota,
      { personId: person._id },
      { readings: allows(role, "readings") },
    );
  },
});

export const addParticipant = sessionMutation({
  args: {
    inviteCode: v.string(),
    name: v.string(),
    phone: v.string(),
    juz: v.optional(v.number()),
    readsToday: v.optional(v.boolean()),
    share: v.optional(v.boolean()),
  },
  handler: async (ctx, args): ReturnType<typeof ops.addParticipant> => {
    const { person, khatma, rota } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "people",
    );
    return ops.addParticipant(ctx, khatma, rota, args, {
      personId: person._id,
    });
  },
});

export const giveJuz = sessionMutation({
  args: {
    inviteCode: v.string(),
    participantId: v.id("rotaParticipants"),
    juz: v.number(),
  },
  handler: async (ctx, args): ReturnType<typeof ops.giveJuz> => {
    const { khatma, rota } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "people",
    );
    return ops.giveJuz(ctx, khatma, rota, args);
  },
});

export const spreadFreeJuz = sessionMutation({
  args: { inviteCode: v.string() },
  handler: async (ctx, args): ReturnType<typeof ops.spreadFreeJuz> => {
    const { khatma } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "people",
    );
    return ops.spreadFreeJuz(ctx, khatma);
  },
});

export const moveJuz = sessionMutation({
  args: {
    inviteCode: v.string(),
    participantId: v.id("rotaParticipants"),
    fromJuz: v.number(),
    toJuz: v.number(),
  },
  handler: async (ctx, args): ReturnType<typeof ops.moveJuz> => {
    const { khatma, rota, role } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "people",
    );
    return ops.moveJuz(ctx, khatma, rota, args, role);
  },
});

export const freeJuz = sessionMutation({
  args: {
    inviteCode: v.string(),
    participantId: v.id("rotaParticipants"),
    juz: v.number(),
  },
  handler: async (ctx, args): ReturnType<typeof ops.freeJuz> => {
    const { khatma, rota, role } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "people",
    );
    return ops.freeJuz(ctx, khatma, rota, args, role);
  },
});

export const renameParticipant = sessionMutation({
  args: {
    inviteCode: v.string(),
    participantId: v.id("rotaParticipants"),
    name: v.string(),
  },
  handler: async (ctx, args): ReturnType<typeof ops.renameParticipant> => {
    const { person, khatma, rota } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "people",
    );
    return ops.renameParticipant(ctx, khatma, rota, args, {
      personId: person._id,
    });
  },
});

/** «أعد الرسائل إليه»: for whoever has People. */
export const resumeMessages = sessionMutation({
  args: {
    inviteCode: v.string(),
    participantId: v.id("rotaParticipants"),
  },
  handler: async (ctx, args): ReturnType<typeof ops.resumeMessages> => {
    const { khatma, rota } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "people",
    );
    return ops.resumeMessages(ctx, khatma, rota, args);
  },
});

export const removeParticipant = sessionMutation({
  args: {
    inviteCode: v.string(),
    participantId: v.id("rotaParticipants"),
  },
  handler: async (ctx, args): ReturnType<typeof ops.removeParticipant> => {
    const { khatma, rota, role } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "people",
    );
    return ops.removeParticipant(ctx, khatma, rota, args, role);
  },
});

// ---------------------------------------------------------------------------
// Saved participants

/** The caller's own saved list: the owner's, or a co-organizer's with People. */
export const saved = sessionQuery({
  args: { inviteCode: v.string() },
  handler: async (ctx, args): Promise<ops.SavedContact[] | null> => {
    const found = await organizerRota(ctx, args.inviteCode, "people");
    return (
      found && ops.saved(ctx, found.khatma, { personId: found.person._id })
    );
  },
});

export const addSaved = sessionMutation({
  args: {
    inviteCode: v.string(),
    contactId: v.id("rotaContacts"),
    juz: v.optional(v.number()),
    readsToday: v.optional(v.boolean()),
    share: v.optional(v.boolean()),
  },
  handler: async (ctx, args): ReturnType<typeof ops.addSaved> => {
    const { person, khatma, rota } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "people",
    );
    return ops.addSaved(ctx, khatma, rota, args, { personId: person._id });
  },
});

/** Several saved people at once, each on the lowest free juz', then sharing one. */
export const addSavedMany = sessionMutation({
  args: {
    inviteCode: v.string(),
    contactIds: v.array(v.id("rotaContacts")),
    readsToday: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<ops.AddSavedManyResult> => {
    const { person, khatma, rota } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "people",
    );
    return ops.addSavedMany(ctx, khatma, rota, args, { personId: person._id });
  },
});

export const removeSaved = sessionMutation({
  args: { contactId: v.id("rotaContacts") },
  handler: async (
    ctx,
    args,
  ): Promise<{ ok: true } | { error: "not_found" }> => {
    const person = requirePerson(ctx);
    const contact = await ctx.db.get(args.contactId);
    if (!contact || contact.ownerPersonId !== person._id) {
      return { error: "not_found" };
    }
    if (contact.removedAt !== undefined) return { error: "not_found" };
    if (contact.phone === null) {
      // The row also records that their number stays hidden from this organizer.
      await ctx.db.patch(contact._id, { removedAt: Date.now() });
    } else {
      await ctx.db.delete(contact._id);
    }
    return { ok: true };
  },
});

// ---------------------------------------------------------------------------
// Pool import

/**
 * The pool khatmas the organizer runs that are live and have members besides
 * them that this khatma doesn't have yet: one whose members are all in is left out.
 */
export const importable = sessionQuery({
  args: { inviteCode: v.string() },
  handler: async (
    ctx,
    args,
  ): Promise<{ inviteCode: string; title: string; memberCount: number }[]> => {
    const found = await organizerOf(ctx, args.inviteCode, ctx.person, "people");
    if (!found || found.khatma.kind !== "rota") return [];
    const { person } = found;
    const { phones, personIds } = await ops.activeIdentities(
      ctx,
      found.khatma._id,
    );
    const memberships = await ctx.db
      .query("members")
      .withIndex("by_person", (q) => q.eq("personId", person._id))
      .collect();
    const list: { inviteCode: string; title: string; memberCount: number }[] =
      [];
    for (const membership of memberships) {
      if (membership.status !== "active") continue;
      const khatma = await ctx.db.get(membership.khatmaId);
      if (
        !khatma ||
        khatma.kind === "rota" ||
        khatma.creatorPersonId !== person._id ||
        isArchived(khatma)
      ) {
        continue;
      }
      const others = (await membersByJoin(ctx, khatma._id)).filter(
        (m) => m.status === "active" && m.personId !== person._id,
      );
      let addable = 0;
      for (const member of others) {
        const them = await ctx.db.get(member.personId);
        if (them && !personIds.has(them._id) && !phones.has(them.phone)) {
          addable += 1;
        }
      }
      if (addable === 0) continue;
      list.push({
        inviteCode: khatma.inviteCode,
        title: khatmaTitle(khatma),
        memberCount: addable,
      });
    }
    return list.sort((a, b) => a.title.localeCompare(b.title, "ar"));
  },
});

/**
 * Adds the active members of one of the organizer's pool khatmas to the free
 * ajza' in the order they joined it, then, once every juz' has a reader, as
 * second readers from the lowest juz' while sharing is open. The organizer
 * never sees their numbers: the participants are marked `phoneHidden`, and
 * each has to join on WhatsApp themselves. Stops when the ajza' run out; the
 * rest count as skipped. `shared` counts the ones added as second readers.
 */
export const importMembers = sessionMutation({
  args: { inviteCode: v.string(), sourceInviteCode: v.string() },
  handler: async (
    ctx,
    args,
  ): Promise<
    | { ok: true; added: number; skipped: number; shared: number }
    | { error: "not_found" }
  > => {
    const { person, khatma } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "people",
    );
    // The caller must own the pool khatma they bring people from.
    const source = await organizerOf(
      ctx,
      args.sourceInviteCode,
      person,
      "owner",
    );
    if (!source || source.khatma.kind === "rota" || isArchived(source.khatma)) {
      return { error: "not_found" };
    }
    const { phones, personIds } = await ops.activeIdentities(ctx, khatma._id);

    const candidates = (await membersByJoin(ctx, source.khatma._id)).filter(
      (m) => m.status === "active" && m.personId !== person._id,
    );
    let added = 0;
    let skipped = 0;
    let shared = 0;
    for (const [index, member] of candidates.entries()) {
      const them = await ctx.db.get(member.personId);
      if (!them || personIds.has(them._id) || phones.has(them.phone)) {
        skipped += 1;
        continue;
      }
      const placed = await ops.placeNewParticipant(
        ctx,
        khatma,
        {
          name: them.displayName,
          phone: them.phone,
          personId: them._id,
          phoneHidden: true,
        },
        undefined,
        { mode: "fill", actor: { personId: person._id } },
      );
      if ("error" in placed) {
        skipped += candidates.length - index;
        break;
      }
      added += 1;
      if (placed.second) shared += 1;
      personIds.add(them._id);
      phones.add(them.phone);
      await ops.saveContact(ctx, person, {
        name: them.displayName,
        phone: them.phone,
        hidden: true,
        personId: them._id,
      });
    }
    return { ok: true, added, skipped, shared };
  },
});

// ---------------------------------------------------------------------------
// Joining

/**
 * Makes sure the khatma has a join code, so the People screen can show its
 * link. Queries can't write, so the screen asks for this when it has none.
 */
export const ensureJoinLink = sessionMutation({
  args: { inviteCode: v.string() },
  handler: async (ctx, args): Promise<{ ok: true }> => {
    const { khatma } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "people",
    );
    await ensureJoinCode(ctx, khatma);
    return { ok: true };
  },
});

export const acceptJoinRequest = sessionMutation({
  args: {
    inviteCode: v.string(),
    requestId: v.id("rotaJoinRequests"),
    juz: v.number(),
    name: v.optional(v.string()),
    readsToday: v.optional(v.boolean()),
    share: v.optional(v.boolean()),
  },
  handler: async (ctx, args): ReturnType<typeof ops.acceptJoinRequest> => {
    const { person, khatma, rota } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "people",
    );
    return ops.acceptJoinRequest(ctx, khatma, rota, args, {
      personId: person._id,
    });
  },
});

export const declineJoinRequest = sessionMutation({
  args: { inviteCode: v.string(), requestId: v.id("rotaJoinRequests") },
  handler: async (ctx, args): ReturnType<typeof ops.declineJoinRequest> => {
    const { khatma, rota } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "people",
    );
    return ops.declineJoinRequest(ctx, khatma, rota, args);
  },
});

// ---------------------------------------------------------------------------
// Today

/** The owner, and a co-organizer with Readings. */
export const today = sessionQuery({
  args: { inviteCode: v.string() },
  handler: async (ctx, args): Promise<ops.TodayView | null> => {
    const found = await organizerRota(ctx, args.inviteCode, "readings");
    if (!found) return null;
    const { person, khatma, rota, role } = found;
    // Numbers are the People view's: a co-organizer without People sees none.
    return ops.today(
      ctx,
      khatma,
      rota,
      { personId: person._id },
      { phones: allows(role, "people") },
    );
  },
});

/** An organizer's change refused once the khatma's hourly budget for it is spent. */
type TooMany = { error: "too_many_changes" };

/**
 * Spends one of the khatma's hourly budget for an organizer's change to today's reads: one
 * budget for all its organizers together, since what it costs (WhatsApp messages, cheers) is the
 * khatma's. Checked after the caller is known to be an organizer, so nobody else can spend it.
 * An admin's changes go through `adminRota` and are not counted.
 */
async function withinTodayBudget(
  ctx: MutationCtx,
  khatma: Doc<"khatmas">,
  kind: "reassign" | "mark",
): Promise<boolean> {
  const [key, setting] =
    kind === "reassign"
      ? (["rotaReassign", "rotaReassignsPerKhatmaPerHour"] as const)
      : (["rotaMark", "rotaMarksPerKhatmaPerHour"] as const);
  return await checkRateLimit(
    ctx,
    `${key}:${khatma._id}`,
    await getSetting(ctx, setting),
    HOUR_MS,
  );
}

/** Each one sends WhatsApp messages (to the new reader and the one it was taken from), so it is limited. */
export const reassign = sessionMutation({
  args: {
    inviteCode: v.string(),
    readId: v.id("rotaReads"),
    participantId: v.id("rotaParticipants"),
  },
  handler: async (
    ctx,
    args,
  ): Promise<Awaited<ReturnType<typeof ops.reassign>> | TooMany> => {
    const { khatma, rota } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "readings",
    );
    if (!(await withinTodayBudget(ctx, khatma, "reassign"))) {
      return { error: "too_many_changes" };
    }
    return ops.reassign(ctx, khatma, rota, args);
  },
});

/** Shares one hourly budget with `markNotDone`: each mark schedules a cheer. */
export const markDone = sessionMutation({
  args: { inviteCode: v.string(), readId: v.id("rotaReads") },
  handler: async (
    ctx,
    args,
  ): Promise<Awaited<ReturnType<typeof ops.markDone>> | TooMany> => {
    const { person, khatma, rota } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "readings",
    );
    if (!(await withinTodayBudget(ctx, khatma, "mark"))) {
      return { error: "too_many_changes" };
    }
    return ops.markDone(ctx, khatma, rota, args, { personId: person._id });
  },
});

export const markNotDone = sessionMutation({
  args: { inviteCode: v.string(), readId: v.id("rotaReads") },
  handler: async (
    ctx,
    args,
  ): Promise<Awaited<ReturnType<typeof ops.markNotDone>> | TooMany> => {
    const { khatma, rota } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "readings",
    );
    if (!(await withinTodayBudget(ctx, khatma, "mark"))) {
      return { error: "too_many_changes" };
    }
    return ops.markNotDone(ctx, khatma, rota, args);
  },
});

// ---------------------------------------------------------------------------
// History

/** The owner, and a co-organizer with Readings: the khatma's past days. */
export const history = sessionQuery({
  args: { inviteCode: v.string() },
  handler: async (ctx, args): Promise<ops.HistoryView | null> => {
    const found = await organizerRota(ctx, args.inviteCode, "readings");
    return found && ops.history(ctx, found.khatma, found.rota);
  },
});

/** One past day, juz' by juz'; null when the history doesn't show it. */
export const historyDay = sessionQuery({
  args: { inviteCode: v.string(), dayId: v.id("rotaDays") },
  handler: async (ctx, args): Promise<ops.HistoryDayView | null> => {
    const found = await organizerRota(ctx, args.inviteCode, "readings");
    if (!found) return null;
    const { person, khatma, rota } = found;
    return ops.historyDay(ctx, khatma, rota, args, { personId: person._id });
  },
});

export const hideHistoryDay = sessionMutation({
  args: { inviteCode: v.string(), dayId: v.id("rotaDays") },
  handler: async (ctx, args): ReturnType<typeof ops.hideHistoryDay> => {
    const { khatma, rota } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "readings",
    );
    return ops.hideHistoryDay(ctx, khatma, rota, args);
  },
});

// ---------------------------------------------------------------------------
// Settings

/** The owner, and a co-organizer with Settings; `access` says what else is theirs. */
export const settings = sessionQuery({
  args: { inviteCode: v.string() },
  handler: async (
    ctx,
    args,
  ): Promise<(ops.SettingsView & { access: OrganizerAccess }) | null> => {
    const found = await organizerRota(ctx, args.inviteCode, "settings");
    const access = found && accessOf(found.role);
    if (!found || !access) return null;
    return {
      ...(await ops.settings(ctx, found.khatma, found.rota)),
      access,
    };
  },
});

export const update = sessionMutation({
  args: {
    inviteCode: v.string(),
    name: v.optional(v.union(v.string(), v.null())),
    days: v.optional(readingDaysValidator),
    firstDate: v.optional(v.string()),
    endDate: v.optional(v.union(v.string(), v.null())),
    timeZone: v.optional(v.string()),
    messages: v.optional(rotaMessagesValidator),
    lateTapMs: v.optional(v.union(v.number(), v.null())),
    missStopCount: v.optional(v.union(v.number(), v.null())),
    cheer: v.optional(v.union(cheerConfigValidator, v.null())),
  },
  handler: async (ctx, args): ReturnType<typeof ops.update> => {
    const { khatma, rota } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "settings",
    );
    return ops.update(ctx, khatma, rota, args);
  },
});

export const setPaused = sessionMutation({
  args: { inviteCode: v.string(), paused: v.boolean() },
  handler: async (ctx, args): ReturnType<typeof ops.setPaused> => {
    const { khatma, rota } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "settings",
    );
    return ops.setPaused(ctx, khatma, rota, args);
  },
});

export const addPauseDate = sessionMutation({
  args: { inviteCode: v.string(), date: v.string() },
  handler: async (ctx, args): ReturnType<typeof ops.addPauseDate> => {
    const { khatma, rota } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "settings",
    );
    return ops.addPauseDate(ctx, khatma, rota, args);
  },
});

export const removePauseDate = sessionMutation({
  args: { inviteCode: v.string(), date: v.string() },
  handler: async (ctx, args): ReturnType<typeof ops.removePauseDate> => {
    const { khatma, rota } = await requireRotaOrganizer(
      ctx,
      args.inviteCode,
      "settings",
    );
    return ops.removePauseDate(ctx, khatma, rota, args);
  },
});

// ---------------------------------------------------------------------------
// The public status link

/**
 * The owner, and a co-organizer with Settings: the khatma's public status
 * link's token, or null while it is off, and whether the page names the
 * readers. Null for anyone else.
 */
export const publicLink = sessionQuery({
  args: { inviteCode: v.string() },
  handler: async (
    ctx,
    args,
  ): Promise<{ token: string | null; names: boolean } | null> => {
    const found = await organizerRota(ctx, args.inviteCode, "settings");
    return (
      found && {
        token: found.khatma.publicToken ?? null,
        names: found.khatma.publicNames === true,
      }
    );
  },
});

/**
 * Whether the public status page names each juz''s readers. It stays with the
 * khatma when the link is replaced. Turning it off works on an archived khatma
 * too, like the link itself.
 */
export const setPublicNames = sessionMutation({
  args: { inviteCode: v.string(), on: v.boolean() },
  handler: async (ctx, args): Promise<{ ok: true }> => {
    const { khatma } = args.on
      ? await requireRotaOrganizer(ctx, args.inviteCode, "settings")
      : await requireOrganizer(ctx, args.inviteCode, "settings");
    if (khatma.kind !== "rota") throw new ConvexError({ code: "forbidden" });
    await ctx.db.patch(khatma._id, { publicNames: args.on || undefined });
    return { ok: true };
  },
});

/**
 * Turns the public status link on with a new token (which also replaces a
 * link that was on: the old one stops working), or off. Turning it off works
 * on an archived khatma too, so an old link can always be taken down.
 */
export const setPublicLink = sessionMutation({
  args: { inviteCode: v.string(), on: v.boolean() },
  handler: async (ctx, args): Promise<{ ok: true; token: string | null }> => {
    const { khatma } = args.on
      ? await requireRotaOrganizer(ctx, args.inviteCode, "settings")
      : await requireOrganizer(ctx, args.inviteCode, "settings");
    if (khatma.kind !== "rota") throw new ConvexError({ code: "forbidden" });
    const token = args.on ? newPublicToken() : null;
    await ctx.db.patch(khatma._id, { publicToken: token ?? undefined });
    return { ok: true, token };
  },
});
