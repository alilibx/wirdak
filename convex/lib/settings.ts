import type { QueryCtx } from "../_generated/server";
import { DEFAULT_GRACE } from "./grace";
import type { QuietHours } from "./wakingTime";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const SETTING_DEFAULTS = {
  maxMembers: 60,
  rotationLookbackRounds: 3,
  undoWindowMs: 10_000,
  completionDelayMs: 10_000,
  verificationTtlMs: 600_000,
  pinMaxAttempts: 5,
  verifyStartPerClientPer10Min: 5,
  /** looser than per-client: carrier NAT and shared home Wi-Fi put many people on one IP */
  verifyStartPerIpPer10Min: 30,
  verifyPerPhonePerHour: 10,
  /** sign-in codes sent to a typed number, per number; each is a paid authentication message */
  phoneCodesPerPhonePerHour: 3,
  verifyGlobalPerMinute: 120,
  /** take, finish, undo, release combined */
  poolActionsPerPersonPerMinute: 10,
  createsPerPersonPerDay: 5,
  newMembersPerKhatmaPerHour: 30,
  nameChangesPerPersonPerHour: 10,
  /** per-schedule grace a new khatma starts with (spec 3.1) */
  graceDefaults: DEFAULT_GRACE,
  /** share of the grace, in waking time, still left at the "almost up" note */
  graceNoticeFraction: 0.25,
  quietStartHour: 22,
  quietEndHour: 7,
  defaultPaceMs: 3 * DAY,
  paceMinMs: DAY,
  paceMaxMs: 7 * DAY,
  /** finishes faster than this say nothing about a person's pace */
  paceMinCountedMs: 20 * MINUTE,
  paceSampleSize: 5,
  paceMinFinishes: 3,
  reminderPaceMultiple: 1.5,
  /** one nudge (reminder or behind invite) per member per this window */
  nudgeCooldownMs: DAY,
  openForHelpBatchMs: HOUR,
  /** a new khatma's cheers when someone finishes a juz'; each khatma can choose its own */
  cheerOn: true,
  /** every member, not only those still reading */
  cheerEveryone: false,
  /** the least time between two cheers to one person; 0 is every finish */
  cheerGapMs: DAY,
  /** cheers say who finished */
  cheerShowName: false,
  /** cheers say which juz' */
  cheerShowJuz: false,
  /** the WhatsApp alert to a member on each sign-in; the admin panel's alert stays on */
  signInAlertOn: true,
  /**
   * signing in by typing a number, with the code sent as `wirdak_pin`; off until Meta has
   * approved that template, since a number that never messaged us gets nothing else
   */
  phoneSignInOn: false,
  organizerInactiveMs: 30 * DAY,
  successorActiveMs: 7 * DAY,
  /** how long a cleared note is kept after it was cleared */
  notesRetentionMs: 30 * DAY,
  /** safety cap: an uncleared note this old is deleted anyway */
  notesUnclearedCapMs: 180 * DAY,
  handoffTtlMs: 30 * MINUTE,
  previewPerIpPerMinute: 30,
  handoffRedeemGlobalPerMinute: 60,
  /** a rota khatma's public status page, per visitor IP */
  publicStatusPerIpPerMinute: 30,
  /** the same, for everyone together: the ceiling on what the page can cost */
  publicStatusGlobalPerMinute: 600,
  /** off hides every public status page at once */
  publicStatusOn: true,
  maintenanceMode: false,
  announcement: null as string | null,
  /** Shown in the maintenance banner; null uses the website's own copy. */
  maintenanceMessage: null as string | null,
  /** A release (`x.y.z`); older websites reload once to pick up the new one. */
  minClientVersion: null as string | null,
  // Help requests (plan 3 spec 3.6)
  helpRequestsPerPersonPerDay: 5,
  helpRequestsPerVisitorPerDay: 3,
  helpRequestsPerIpPerDay: 10,
  /** messages and uploads in conversations, per person or visitor */
  helpMessagesPerHour: 20,
  /** an answered request with no word from the person closes after this */
  helpAutoCloseMs: 14 * DAY,
  /** screenshots and voice notes are deleted this long after a request closes */
  helpAttachmentRetentionMs: 30 * DAY,
  /** the whole conversation is deleted this long after it closes */
  helpRetentionMs: 180 * DAY,
  // Admin pushes (plan 3 spec 7)
  /** the morning summary's hour, Dubai time */
  summaryHour: 8,
  /** at most one milestone push per this window */
  milestonePushSpacingMs: MINUTE,
  // Rotating khatmas (ARQ-287). Times are minutes after local midnight.
  rotaDayAt: 480,
  rotaReminderAt: 960,
  rotaReminderOn: true,
  rotaUnreadAt: 1140,
  rotaUnreadOn: true,
  rotaSummaryAt: 1260,
  rotaSummaryOn: false,
  /** how long after midnight a late «أتممت» counts; each khatma can choose its own */
  rotaLateTapMs: 8 * HOUR,
  /** a rotating khatma's first day is tomorrow at the earliest, even if started today */
  rotaStartNextDay: true,
  /** the juz' message, a reassignment and the welcome go during quiet hours */
  rotaAssignDuringQuiet: true,
  /** anyone signed in can create a rota khatma; off leaves it to each person's `rotaAllowed` */
  rotaOpenToAll: true,
  /** active (not archived) rota khatmas one organizer may have */
  rotaMaxActivePerOrganizer: 2,
  rotaMaxSlotsPerPerson: 3,
  /** a juz' given to someone else today, by any organizer of one khatma: each sends WhatsApp messages */
  rotaReassignsPerKhatmaPerHour: 60,
  /** a juz' marked read or unread from the app, by any organizer of one khatma */
  rotaMarksPerKhatmaPerHour: 300,
  /**
   * reading days in a row with a juz' unread that stop a reader's messages, 0 for never;
   * the reader is warned at the two before. Each khatma can choose its own.
   */
  rotaMissStopCount: 5,
  /** Meta approved `wirdak_rota_miss_warning`: warnings go outside the 24-hour window too */
  rotaMissWarningTemplateOn: false,
  /** organizers can mark a pool juz' done for someone else */
  markDoneForOthersOn: true,
  /** the «قرأه:» picker shows; off records every organizer mark as «لا أعرف» */
  markDoneNameOn: true,
  /** organizers can mark done during the late window after midnight */
  organizerLateMarkOn: true,
  /** owners can name co-organizers */
  coOrganizersOn: true,
  /** co-organizers per khatma */
  maxCoOrganizers: 5,
  /** naming someone a co-organizer pushes them a note, so each khatma names only so many a day */
  coOrganizerNamesPerKhatmaPerDay: 10,
  /** starting values of the permission switches when someone is named */
  coOrganizerDefaultReadings: true,
  coOrganizerDefaultPeople: true,
  coOrganizerDefaultSettings: true,
  /** co-organizers get the organizer notes their permissions cover, in the app and by push */
  coOrganizerNotesOn: true,
  /** and on WhatsApp too; off because each copy is a paid message */
  coOrganizerWhatsAppOn: false,
  /** automatic handover tries co-organizers first */
  handoverToCoOrganizerOn: true,
  /** after a transfer the old owner stays as a co-organizer with all permissions */
  oldOwnerStaysOn: true,
  /** organizers can add a second reader to a rota juz' */
  rotaSharedSlotsOn: true,
  /** a shared slot counts toward rotaMaxSlotsPerPerson for each of its readers (the key keeps its old name) */
  rotaHalfCountsAsSlot: true,
  /** every organizer gets the new rota page layout; off leaves it to each person's `rotaNewLayout` */
  rotaNewLayoutOn: false,
  /** the rota People list opens with the box about juz' left without a reader */
  rotaLeftoverBoxOn: true,
  /** the juz' template names its day (`wirdak_rota_juz_dated`); off until Meta approves it */
  rotaDatedJuzTemplateOn: false,
  /** how many days back a rota khatma's history («الختمات السابقة») reaches; older days drop off it */
  rotaHistoryDays: 90,
};

export type SettingKey = keyof typeof SETTING_DEFAULTS;

/** Widen literal defaults (`60`, `false`) to their primitive type (`number`, `boolean`). */
export type SettingValue<K extends SettingKey> = (typeof SETTING_DEFAULTS)[K];

/**
 * Read a setting, falling back to its default when no row exists. The stored
 * value is trusted to have the default's type (the admin panel validates writes).
 */
export async function getSetting<K extends SettingKey>(
  ctx: QueryCtx,
  key: K,
): Promise<SettingValue<K>> {
  const row = await ctx.db
    .query("settings")
    .withIndex("by_key", (q) => q.eq("key", key))
    .first();
  return row === null ? SETTING_DEFAULTS[key] : (row.value as SettingValue<K>);
}

/** The quiet window (no push inside it) as `QuietHours`. */
export async function quietHours(ctx: QueryCtx): Promise<QuietHours> {
  return {
    startHour: await getSetting(ctx, "quietStartHour"),
    endHour: await getSetting(ctx, "quietEndHour"),
  };
}
