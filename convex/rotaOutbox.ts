import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { organizerRecipients } from "./lib/organizerRecipients";
import { juzFor, partnersOf, readsFor } from "./lib/rota";
import { lastRotaDay, targetDay, type RotaConfig } from "./lib/rotaPlace";
import { encodePayload } from "./lib/rotaPayload";
import {
  ROTA_BUTTONS,
  assignedText,
  assignedTemplate,
  cheerText,
  clockText,
  completeTemplate,
  completeText,
  coveredTemplate,
  coveredText,
  cycleTemplate,
  cycleText,
  datedJuzTemplate,
  duaText,
  juzTemplate,
  juzText,
  missWarningTemplate,
  missWarningText,
  reminderTemplate,
  reminderText,
  weekdayText,
  welcomeText,
} from "./lib/rotaTemplates";
import { getSetting, quietHours } from "./lib/settings";
import { localDate, nextAwake } from "./lib/wakingTime";
import { khatmaTitle, type TemplateMessage } from "./lib/whatsappTemplates";
import { notify } from "./notes";
import {
  isDev,
  isStaging,
  sendWhatsAppButtons,
  sendWhatsAppTemplate,
  sendWhatsAppText,
} from "./whatsapp";

type Kind = Doc<"rotaOutbox">["kind"];
type Participant = Doc<"rotaParticipants">;
/** Who shares each of a message's ajza' with its reader. */
type Partners = { juz: number; name: string }[];

/** A free-form message, with reply buttons where the template has quick replies. */
type FreeForm = { text: string; buttons?: { id: string; title: string }[] };

const WINDOW_MS = 24 * 3_600_000;

/** Whether a participant may be sent messages Wirdak starts: on the list, joined, not stopped or silenced. */
export function reachable(p: Participant | null): p is Participant {
  return (
    p !== null &&
    p.removedAt == null &&
    p.joinedAt != null &&
    p.stoppedAt == null &&
    p.silencedAt == null
  );
}

/** Whether a phone wrote to us in the last 24 hours, so free-form messages reach it. */
export async function windowOpen(
  ctx: QueryCtx,
  phone: string,
  now: number,
): Promise<boolean> {
  const contact = await ctx.db
    .query("waContacts")
    .withIndex("by_phone", (q) => q.eq("phone", phone))
    .unique();
  return contact !== null && contact.lastInboundAt >= now - WINDOW_MS;
}

/** Kinds that tell a reader their juz': they don't wait for quiet hours, when the admin says so. */
const ASSIGNMENT_KINDS: ReadonlySet<Kind> = new Set([
  "juz",
  "assigned",
  "welcome",
]);

/** When a message of `kind` may go: `now`, or when quiet hours end. */
async function sendableAt(
  ctx: QueryCtx,
  kind: Kind,
  timeZone: string,
  now: number,
): Promise<number> {
  if (
    ASSIGNMENT_KINDS.has(kind) &&
    (await getSetting(ctx, "rotaAssignDuringQuiet"))
  ) {
    return now;
  }
  return nextAwake(now, timeZone, await quietHours(ctx));
}

/** Kinds that name the ajza' of a reassignment: several on one day make one message. */
const MERGED_KINDS: ReadonlySet<Kind> = new Set(["assigned", "covered"]);

/**
 * Queues one message to one participant and schedules its delivery, for when
 * quiet hours end unless it may go during them. Nothing is queued for someone who hasn't joined, has
 * stopped or was silenced, or for a message already queued for the same
 * day, kind and participant (rows without a day are never duplicates). The
 * exception is `assigned` and `covered`: ajza' added while the message waits
 * join it, and once it was sent or skipped they get a new one. A juz' covered
 * before the message that assigned it went out leaves that message instead
 * (which goes when it names nothing more): the reader never heard of it.
 */
export async function enqueue(
  ctx: MutationCtx,
  row: {
    khatmaId: Id<"khatmas">;
    participantId: Id<"rotaParticipants">;
    dayId: Id<"rotaDays"> | null;
    kind: Kind;
    juz: number[];
    number: number | null;
    name?: string | null;
    partners?: Partners;
    miss?: { count: number; stopAt: number };
  },
): Promise<Id<"rotaOutbox"> | null> {
  const participant = await ctx.db.get(row.participantId);
  if (!reachable(participant)) return null;
  const khatma = await ctx.db.get(row.khatmaId);
  if (!khatma?.rota) return null;
  if (row.dayId !== null) {
    const dayId = row.dayId;
    const existing = await ctx.db
      .query("rotaOutbox")
      .withIndex("by_day_kind_participant", (q) =>
        q
          .eq("dayId", dayId)
          .eq("kind", row.kind)
          .eq("participantId", row.participantId),
      )
      .collect();
    if (row.kind === "covered") {
      const juz = await unassignUnsent(ctx, row.participantId, dayId, row.juz);
      if (juz.length === 0) return null;
      row = { ...row, juz };
    }
    if (MERGED_KINDS.has(row.kind)) {
      // More ajza' for a message not yet sent join it; once it went out, the
      // new ones are a message of their own.
      const unsent = existing.find(
        (r) => r.sentAt === null && r.skippedAt === null,
      );
      if (unsent) {
        const juz = [...new Set([...unsent.juz, ...row.juz])].sort(
          (a, b) => a - b,
        );
        await ctx.db.patch(unsent._id, { juz });
        return unsent._id;
      }
    } else if (existing.length > 0) {
      return null;
    }
  }
  const now = Date.now();
  const { partners, ...rest } = row;
  const outboxId = await ctx.db.insert("rotaOutbox", {
    ...rest,
    ...(partners !== undefined && partners.length > 0 && { partners }),
    createdAt: now,
    sentAt: null,
    skippedAt: null,
  });
  const at = await sendableAt(ctx, row.kind, khatma.rota.timeZone, now);
  await ctx.scheduler.runAt(at, internal.rotaOutbox.deliver, { outboxId });
  return outboxId;
}

/**
 * Takes `juz` out of the participant's unsent `assigned` messages of the day,
 * deleting one left with nothing, and returns the ajza' none of them named.
 */
async function unassignUnsent(
  ctx: MutationCtx,
  participantId: Id<"rotaParticipants">,
  dayId: Id<"rotaDays">,
  juz: number[],
): Promise<number[]> {
  const unsent = (
    await ctx.db
      .query("rotaOutbox")
      .withIndex("by_day_kind_participant", (q) =>
        q
          .eq("dayId", dayId)
          .eq("kind", "assigned")
          .eq("participantId", participantId),
      )
      .collect()
  ).filter((r) => r.sentAt === null && r.skippedAt === null);
  let left = juz;
  for (const r of unsent) {
    const kept = r.juz.filter((j) => !juz.includes(j));
    if (kept.length === r.juz.length) continue;
    left = left.filter((j) => !r.juz.includes(j));
    if (kept.length === 0) await ctx.db.delete(r._id);
    else await ctx.db.patch(r._id, { juz: kept });
  }
  return left;
}

/** The names of the khatma's participants still on its list, to name a juz' partner by. */
export async function participantNames(
  ctx: QueryCtx,
  khatmaId: Id<"khatmas">,
): Promise<Map<Id<"rotaParticipants">, string>> {
  const rows = await ctx.db
    .query("rotaParticipants")
    .withIndex("by_khatma", (q) => q.eq("khatmaId", khatmaId))
    .collect();
  return new Map(
    rows.filter((p) => p.removedAt == null).map((p) => [p._id, p.name]),
  );
}

/** The partners of `participantId`'s shared ajza' among `reads`, for a message's `partners`. */
export function partnersIn(
  reads: Doc<"rotaReads">[],
  participantId: Id<"rotaParticipants">,
  names: ReadonlyMap<Id<"rotaParticipants">, string>,
): Partners {
  return reads.flatMap((r) => {
    const name = partnersOf(r, participantId, names);
    return name === null ? [] : [{ juz: r.juz, name }];
  });
}

/** A message's `partners` as the juz' phrase takes them. */
function partnerMap(partners: Partners | undefined): Map<number, string> {
  return new Map((partners ?? []).map((p) => [p.juz, p.name]));
}

/** The payloads of a day's «أتممت» and «ليس بعد» buttons. */
function donePayloads(
  row: { dayId: string | null; participantId: Id<"rotaParticipants"> },
  staging: boolean,
) {
  const ids = { dayId: row.dayId as string, participantId: row.participantId };
  return {
    done: encodePayload({ action: "done", ...ids }, staging),
    notYet: encodePayload({ action: "notYet", ...ids }, staging),
  };
}

/** A free-form message under the khatma's title in bold, as a template has it in its header. */
export function titled(
  khatma: { name: string | null; createdAt: number },
  text: string,
): string {
  return `*${khatmaTitle(khatma)}*\n${text}`;
}

/** The khatma's last day, if it's dated today and still open. */
async function openDayToday(
  ctx: QueryCtx,
  khatmaId: Id<"khatmas">,
  timeZone: string,
  now: number,
): Promise<Doc<"rotaDays"> | null> {
  const last = await lastRotaDay(ctx, khatmaId);
  return last &&
    last.closedAt === null &&
    last.date === localDate(now, timeZone)
    ? last
    : null;
}

/** The unread read a slot has on a day, if nobody has it. */
async function freeRead(
  ctx: QueryCtx,
  day: Doc<"rotaDays">,
  slot: number,
): Promise<Doc<"rotaReads"> | null> {
  const juz = juzFor(slot, day.number);
  const read = await ctx.db
    .query("rotaReads")
    .withIndex("by_day_juz", (q) => q.eq("dayId", day._id).eq("juz", juz))
    .first();
  return read && read.readerId === null && read.doneAt === null ? read : null;
}

/** Whether someone given this slot now could still take today's juz'. */
export async function slotFreeToday(
  ctx: QueryCtx,
  rota: RotaConfig,
  khatmaId: Id<"khatmas">,
  slot: number,
  now: number,
): Promise<boolean> {
  if (rota.pausedAt !== null) return false;
  const day = await openDayToday(ctx, khatmaId, rota.timeZone, now);
  return day !== null && (await freeRead(ctx, day, slot)) !== null;
}

/**
 * Gives a member joining for the first time during a day the ajza' their slots have that day,
 * where nobody has them: a day's assignments are fixed when its juz' message
 * goes out, so someone added since would otherwise wait for the next one. A
 * juz' given to someone else or already marked read stays as it is, and so
 * does today's when the organizer said they start on a later day.
 */
export async function takeFreeJuzToday(
  ctx: MutationCtx,
  rota: RotaConfig,
  khatmaId: Id<"khatmas">,
  participantId: Id<"rotaParticipants">,
  now: number,
): Promise<void> {
  if (rota.pausedAt !== null) return;
  const day = await openDayToday(ctx, khatmaId, rota.timeZone, now);
  if (!day) return;
  const participant = await ctx.db.get(participantId);
  if (
    participant?.readsFrom !== undefined &&
    day.date < participant.readsFrom
  ) {
    return;
  }
  const slots = await ctx.db
    .query("rotaSlots")
    .withIndex("by_participant", (q) => q.eq("participantId", participantId))
    .collect();
  for (const { slot, second } of slots) {
    // A second reader has a first who holds the juz' already.
    if (second === true) continue;
    const read = await freeRead(ctx, day, slot);
    if (read) {
      await ctx.db.patch(read._id, {
        holderId: participantId,
        readerId: participantId,
      });
    }
  }
}

/** Whether a welcome queued now would go at once: `plan` may hold it in quiet hours, and drops it outside the window. */
export async function welcomeGoesNow(
  ctx: QueryCtx,
  rota: RotaConfig,
  phone: string,
  now: number,
): Promise<boolean> {
  const at = await sendableAt(ctx, "welcome", rota.timeZone, now);
  return at <= now && (await windowOpen(ctx, phone, now));
}

/**
 * The reads a welcome sent now names: their unread ones on the day dated
 * today, if it's open and the khatma is set up; null with none.
 */
export async function welcomeReads(
  ctx: QueryCtx,
  khatma: Doc<"khatmas">,
  participant: Participant,
  now: number,
): Promise<{ day: Doc<"rotaDays">; reads: Doc<"rotaReads">[] } | null> {
  const rota = khatma.rota;
  if (!rota || rota.setupDoneAt === null) return null;
  const day = await openDayToday(ctx, khatma._id, rota.timeZone, now);
  if (!day) return null;
  const asReader = await ctx.db
    .query("rotaReads")
    .withIndex("by_reader_day", (q) =>
      q.eq("readerId", participant._id).eq("dayId", day._id),
    )
    .collect();
  const asPartner = await ctx.db
    .query("rotaReads")
    .withIndex("by_partner_day", (q) =>
      q.eq("partnerId", participant._id).eq("dayId", day._id),
    )
    .collect();
  // A shared juz' reassigned to its own partner is in both.
  const reads = [
    ...new Map(
      [...asReader, ...asPartner]
        .filter((r) => r.doneAt === null && readsFor(r, participant._id))
        .map((r) => [r._id, r]),
    ).values(),
  ].sort((a, b) => a.juz - b.juz);
  return reads.length > 0 ? { day, reads } : null;
}

/** Records that a message about these reads reached `participantId`: only then can they miss them. */
export async function markTold(
  ctx: MutationCtx,
  reads: Doc<"rotaReads">[],
  participantId: Id<"rotaParticipants">,
): Promise<void> {
  for (const r of reads) {
    const told = r.toldIds ?? [];
    if (!told.includes(participantId)) {
      await ctx.db.patch(r._id, { toldIds: [...told, participantId] });
    }
  }
}

/**
 * The welcome for a member who has just joined: today's juz' with the buttons
 * when a day dated today is open and has unread reads for them (a shared juz'
 * names its other reader), else when their next reading day comes. Free-form:
 * it needs the phone's 24-hour window.
 */
export async function welcomeMessage(
  ctx: QueryCtx,
  khatma: Doc<"khatmas">,
  participant: Participant,
  now: number,
): Promise<FreeForm> {
  const rota = khatma.rota;
  if (!rota) throw new Error("not a rota khatma");
  const title = khatmaTitle(khatma);
  // No day starts before the organizer finishes setting the khatma up.
  if (rota.setupDoneAt === null) {
    return {
      text: titled(khatma, welcomeText(participant.name, title, "notStarted")),
    };
  }
  const today = await welcomeReads(ctx, khatma, participant, now);
  if (today) {
    const { day, reads } = today;
    const names = await participantNames(ctx, khatma._id);
    const partners = partnerMap(partnersIn(reads, participant._id, names));
    const juz = reads.map((r) => r.juz);
    const text = `${welcomeText(participant.name, title, null)}\n${juzText(juz, day.date, false, partners)}`;
    const payloads = donePayloads(
      { dayId: day._id, participantId: participant._id },
      isStaging(),
    );
    return {
      text: titled(khatma, text),
      buttons: [
        { id: payloads.done, title: ROTA_BUTTONS.done },
        { id: payloads.notYet, title: ROTA_BUTTONS.notYet },
      ],
    };
  }
  const target = await targetDay(ctx, khatma);
  const next =
    target.date === null
      ? null
      : {
          weekday: weekdayText(target.date),
          time: clockText(rota.messages.dayAt),
        };
  return { text: titled(khatma, welcomeText(participant.name, title, next)) };
}

/**
 * What a row says, as its template or, inside the 24-hour window, as free-form.
 * `day.date` is the row's reading day (`YYYY-MM-DD`), which the juz' message
 * names; `day.datedJuz` sends the juz' template that names it too
 * (`rotaDatedJuzTemplateOn`).
 */
function compose(
  row: Doc<"rotaOutbox">,
  khatma: { name: string | null; createdAt: number },
  inWindow: boolean,
  staging: boolean,
  day: { date: string | null; datedJuz: boolean },
): TemplateMessage | FreeForm | null {
  const number = row.number ?? 0;
  switch (row.kind) {
    case "juz":
    case "reminder":
    case "assigned": {
      if (row.dayId === null || row.number === null) return null;
      // Only the juz' message names the day, so only it needs the date.
      if (row.kind === "juz" && day.date === null) return null;
      const payloads = donePayloads(row, staging);
      const partners = partnerMap(row.partners);
      if (!inWindow) {
        if (row.kind === "juz") {
          return day.datedJuz && day.date !== null
            ? datedJuzTemplate(khatma, row.juz, day.date, payloads, partners)
            : juzTemplate(khatma, row.juz, number, payloads, partners);
        }
        if (row.kind === "reminder") {
          return reminderTemplate(khatma, row.juz, payloads, partners);
        }
        return assignedTemplate(khatma, row.juz, number, payloads, partners);
      }
      const text =
        row.kind === "juz"
          ? juzText(row.juz, day.date ?? "", true, partners)
          : row.kind === "reminder"
            ? reminderText(row.juz, partners)
            : assignedText(row.juz, number, partners);
      return {
        text: titled(khatma, text),
        buttons: [
          { id: payloads.done, title: ROTA_BUTTONS.done },
          { id: payloads.notYet, title: ROTA_BUTTONS.notYet },
        ],
      };
    }
    case "covered":
      return inWindow
        ? { text: titled(khatma, coveredText(row.juz)) }
        : coveredTemplate(khatma, row.juz);
    case "complete": {
      if (row.dayId === null || row.number === null) return null;
      if (inWindow) {
        return {
          text: titled(khatma, `${completeText(number)}\n\n${duaText()}`),
        };
      }
      const dua = encodePayload(
        {
          action: "dua",
          dayId: row.dayId,
          participantId: row.participantId,
        },
        staging,
      );
      return completeTemplate(khatma, number, dua);
    }
    case "cycle":
      return inWindow
        ? { text: titled(khatma, cycleText) }
        : cycleTemplate(khatma);
    case "cheer":
      // No template, as Meta would count it as marketing.
      return inWindow
        ? { text: titled(khatma, cheerText(number, row.name ?? null, row.juz)) }
        : null;
    case "missWarning":
      // `plan` drops it outside the window while the template awaits Meta.
      if (!row.miss) return null;
      return inWindow
        ? {
            text: titled(
              khatma,
              missWarningText(row.miss.count, row.miss.stopAt),
            ),
          }
        : missWarningTemplate(khatma, row.miss.count, row.miss.stopAt);
    case "welcome":
      // Needs the database; `plan` builds it (there is no template for it).
      return null;
  }
}

/**
 * What `deliver` sends for a row: null when it no longer calls for a message
 * (already sent or skipped, the participant isn't reachable, the khatma is gone,
 * or archived unless the row is a cycle thank-you, which is for reading already
 * finished, or a day's reading is closed or done, or a miss warning would need
 * its template before `rotaMissWarningTemplateOn`), `retryAt` when it must wait
 * for quiet hours to end in the khatma's time zone, or the phone and the message to send. Inside
 * the phone's 24-hour window the message is free-form, outside it a template.
 */
export const plan = internalQuery({
  args: { outboxId: v.id("rotaOutbox") },
  handler: async (
    ctx,
    args,
  ): Promise<
    | {
        phone: string;
        message: TemplateMessage | FreeForm;
        /** The undated juz' template, sent when the dated one is refused. */
        fallback?: TemplateMessage;
      }
    | { retryAt: number }
    | null
  > => {
    const row = await ctx.db.get(args.outboxId);
    if (!row || row.sentAt !== null || row.skippedAt !== null) return null;
    const participant = await ctx.db.get(row.participantId);
    if (!reachable(participant)) return null;
    const khatma = await ctx.db.get(row.khatmaId);
    const rota = khatma?.rota;
    if (!khatma || !rota) return null;
    if (rota.archivedAt !== null && row.kind !== "cycle") return null;
    let waiting: number[] | null = null;
    let date: string | null = null;
    if (
      row.dayId !== null &&
      (row.kind === "juz" || row.kind === "reminder" || row.kind === "assigned")
    ) {
      const day = await ctx.db.get(row.dayId);
      if (!day || day.closedAt !== null) return null;
      date = day.date;
      const dayId = day._id;
      const reads = await Promise.all(
        row.juz.map((juz) =>
          ctx.db
            .query("rotaReads")
            .withIndex("by_day_juz", (q) => q.eq("dayId", dayId).eq("juz", juz))
            .first(),
        ),
      );
      // Only reads still waiting on this participant call for the message,
      // and it names those, not the juz' as queued: one may have been
      // reassigned or read since, by either of its readers.
      waiting = row.juz.filter((_, i) => {
        const read = reads[i];
        return (
          read != null &&
          readsFor(read, participant._id) &&
          read.doneAt === null
        );
      });
      if (waiting.length === 0) return null;
    }
    // A warning about a count that has moved on since (read, resumed, or a
    // newer warning) says nothing true any more.
    if (
      row.kind === "missWarning" &&
      (participant.missCount ?? 0) !== row.miss?.count
    ) {
      return null;
    }
    if (row.kind === "complete" && row.dayId !== null) {
      // A juz' marked not done since leaves the day incomplete.
      const day = await ctx.db.get(row.dayId);
      if (!day || day.completedAt === null) return null;
    }
    const now = Date.now();
    const at = await sendableAt(ctx, row.kind, rota.timeZone, now);
    if (at > now) return { retryAt: at };
    const inWindow = await windowOpen(ctx, participant.phone, now);
    // Until Meta approves its template, a miss warning goes inside the window only.
    if (
      row.kind === "missWarning" &&
      !inWindow &&
      !(await getSetting(ctx, "rotaMissWarningTemplateOn"))
    ) {
      return null;
    }
    if (row.kind === "welcome") {
      // No template: outside the window the next juz' message follows anyway.
      if (!inWindow) return null;
      return {
        phone: participant.phone,
        message: await welcomeMessage(ctx, khatma, participant, now),
      };
    }
    const datedJuz =
      row.kind === "juz" &&
      !inWindow &&
      (await getSetting(ctx, "rotaDatedJuzTemplateOn"));
    const sent = waiting === null ? row : { ...row, juz: waiting };
    const khatmaName = { name: khatma.name, createdAt: khatma.createdAt };
    const message = compose(sent, khatmaName, inWindow, isStaging(), {
      date,
      datedJuz,
    });
    if (message === null) return null;
    // Turned on before Meta approved the dated pair, a refused send would lose
    // the day's message: the undated template goes instead.
    const fallback = datedJuz
      ? compose(sent, khatmaName, inWindow, isStaging(), {
          date,
          datedJuz: false,
        })
      : null;
    return fallback !== null && "name" in fallback
      ? { phone: participant.phone, message, fallback }
      : { phone: participant.phone, message };
  },
});

/**
 * Claims a row for sending: marks it sent and returns true. Returns false
 * (so the caller must not send) when it was already sent or skipped, or when
 * the participant is no longer reachable since `plan` (a «إيقاف» may land in
 * between); then the row is marked skipped. What a message changes once it
 * reached the reader waits for `afterSend`.
 */
export const markSent = internalMutation({
  args: { outboxId: v.id("rotaOutbox") },
  handler: async (ctx, args): Promise<boolean> => {
    const row = await ctx.db.get(args.outboxId);
    if (!row || row.sentAt !== null || row.skippedAt !== null) return false;
    const now = Date.now();
    if (!reachable(await ctx.db.get(row.participantId))) {
      await ctx.db.patch(args.outboxId, { skippedAt: now });
      return false;
    }
    await ctx.db.patch(args.outboxId, { sentAt: now });
    return true;
  },
});

/**
 * Marks a row skipped, unless it was already sent or skipped. A miss warning
 * that still holds (the reader is reachable and the count unchanged) couldn't
 * go, outside the window with no template: the organizers hear of it.
 */
export const markSkipped = internalMutation({
  args: { outboxId: v.id("rotaOutbox") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.outboxId);
    if (!row || row.sentAt !== null || row.skippedAt !== null) return;
    await ctx.db.patch(args.outboxId, { skippedAt: Date.now() });
    if (row.kind === "missWarning") await unwarned(ctx, row);
  },
});

/**
 * After the WhatsApp call for a row: whether it reached the reader. A juz',
 * reassignment, reminder or welcome that did tells them of its reads, so
 * they can miss them. A miss warning that did lets the next miss stop the
 * messages (`missWarnedAt`), and the first of a streak tells the organizers;
 * one that failed leaves the streak unwarned, and the organizers hear of it.
 */
export const afterSend = internalMutation({
  args: { outboxId: v.id("rotaOutbox"), delivered: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.outboxId);
    if (!row || row.sentAt === null) return;
    const participant = await ctx.db.get(row.participantId);
    if (!participant) return;
    if (row.kind === "missWarning") {
      if (args.delivered) await warned(ctx, participant, row, Date.now());
      else await unwarned(ctx, row);
      return;
    }
    if (!args.delivered) return;
    await markTold(
      ctx,
      await toldReads(ctx, row, participant),
      participant._id,
    );
  },
});

/** The reads a sent row told its participant about. */
async function toldReads(
  ctx: QueryCtx,
  row: Doc<"rotaOutbox">,
  participant: Participant,
): Promise<Doc<"rotaReads">[]> {
  if (row.kind === "welcome") {
    const khatma = await ctx.db.get(row.khatmaId);
    if (!khatma) return [];
    return (
      (await welcomeReads(ctx, khatma, participant, Date.now()))?.reads ?? []
    );
  }
  if (
    row.dayId === null ||
    (row.kind !== "juz" && row.kind !== "assigned" && row.kind !== "reminder")
  ) {
    return [];
  }
  const dayId = row.dayId;
  const reads = await Promise.all(
    row.juz.map((juz) =>
      ctx.db
        .query("rotaReads")
        .withIndex("by_day_juz", (q) => q.eq("dayId", dayId).eq("juz", juz))
        .first(),
    ),
  );
  return reads.filter(
    (r): r is Doc<"rotaReads"> => r !== null && readsFor(r, participant._id),
  );
}

/** Records that a miss warning reached the reader; the first of a streak tells the organizers. */
async function warned(
  ctx: MutationCtx,
  participant: Participant,
  row: Doc<"rotaOutbox">,
  now: number,
): Promise<void> {
  const first = participant.missWarnedAt == null;
  await ctx.db.patch(participant._id, { missWarnedAt: now });
  if (first) await tellOrganizers(ctx, participant, row, "rotaMissWarned");
}

/**
 * A miss warning that couldn't reach the reader, while it still holds: the
 * organizers hear once a streak (`missUnwarnedAt`), so someone can reach them.
 */
async function unwarned(
  ctx: MutationCtx,
  row: Doc<"rotaOutbox">,
): Promise<void> {
  const participant = await ctx.db.get(row.participantId);
  if (
    !reachable(participant) ||
    participant.missUnwarnedAt != null ||
    (participant.missCount ?? 0) !== row.miss?.count
  ) {
    return;
  }
  const khatma = await ctx.db.get(row.khatmaId);
  if (!khatma?.rota || khatma.rota.archivedAt !== null) return;
  await ctx.db.patch(participant._id, { missUnwarnedAt: Date.now() });
  await tellOrganizers(ctx, participant, row, "rotaMissUnwarned");
}

async function tellOrganizers(
  ctx: MutationCtx,
  participant: Participant,
  row: Doc<"rotaOutbox">,
  kind: "rotaMissWarned" | "rotaMissUnwarned",
): Promise<void> {
  const khatma = await ctx.db.get(row.khatmaId);
  if (!khatma) return;
  for (const r of await organizerRecipients(ctx, khatma, "people")) {
    await notify(ctx, {
      personId: r.personId,
      khatmaId: khatma._id,
      kind,
      name: participant.name,
      count: row.miss?.count ?? participant.missCount ?? 0,
      whatsappOff: r.whatsappOff,
    });
  }
}

/**
 * Sends one queued message, once. Marked sent before sending, so a retried
 * action never sends twice; a failed send isn't retried. During quiet hours
 * it runs again when they end.
 */
export const deliver = internalAction({
  args: { outboxId: v.id("rotaOutbox") },
  handler: async (ctx, args) => {
    const plan = await ctx.runQuery(internal.rotaOutbox.plan, args);
    if (!plan) {
      await ctx.runMutation(internal.rotaOutbox.markSkipped, args);
      return;
    }
    if ("retryAt" in plan) {
      await ctx.scheduler.runAt(
        plan.retryAt,
        internal.rotaOutbox.deliver,
        args,
      );
      return;
    }
    if (!(await ctx.runMutation(internal.rotaOutbox.markSent, args))) return;
    const { phone, message, fallback } = plan;
    let delivered: boolean;
    if ("name" in message) {
      delivered = await sendWhatsAppTemplate(phone, message);
      if (!delivered && fallback) {
        delivered = await sendWhatsAppTemplate(phone, fallback);
      }
    } else if (message.buttons) {
      delivered = await sendWhatsAppButtons(
        phone,
        message.text,
        message.buttons,
      );
    } else {
      delivered = await sendWhatsAppText(phone, message.text);
    }
    await ctx.runMutation(internal.rotaOutbox.afterSend, {
      ...args,
      delivered,
    });
  },
});

/**
 * Staging and dev only: sends each rota template to a phone with sample
 * values, so they can be checked on a handset:
 * `bun run convex run rotaOutbox:sendSample '{"phone":"+9715…"}'`.
 * No opt-in or window checks.
 */
export const sendSample = internalAction({
  args: { phone: v.string() },
  handler: async (_ctx, args): Promise<boolean[]> => {
    if (!isDev() && !isStaging()) {
      throw new Error("sendSample runs only when WIRDAK_ENV is dev or staging");
    }
    const staging = isStaging();
    const khatma = { name: "ختمة العائلة", createdAt: Date.now() };
    const ids = { dayId: "sample", participantId: "sample" };
    const payloads = {
      done: encodePayload({ action: "done", ...ids }, staging),
      notYet: encodePayload({ action: "notYet", ...ids }, staging),
    };
    const messages = [
      juzTemplate(khatma, [5, 6], 3, payloads),
      // Pending at Meta: this fails until approved.
      datedJuzTemplate(khatma, [4, 5], "2026-11-29", payloads),
      reminderTemplate(khatma, [5, 6], payloads),
      assignedTemplate(khatma, [3, 5, 6], 7, payloads),
      coveredTemplate(khatma, [26]),
      completeTemplate(
        khatma,
        30,
        encodePayload({ action: "dua", ...ids }, staging),
      ),
      cycleTemplate(khatma),
      missWarningTemplate(khatma, 3, 5),
    ];
    const results: boolean[] = [];
    for (const message of messages) {
      results.push(await sendWhatsAppTemplate(args.phone, message));
    }
    return results;
  },
});
