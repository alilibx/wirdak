import type { SettingGroup } from "@convex/lib/settingSpecs";
import type { SettingKey } from "@convex/lib/settings";

/** A titled run of settings inside a group, most-used first. */
export type SettingSection =
  | "general"
  | "grace"
  | "pace"
  | "reading"
  | "quiet"
  | "readers"
  | "cheers"
  | "admins"
  | "khatmaUse"
  | "signInAbuse"
  | "links"
  | "signInCodes"
  | "organizer"
  | "notes"
  | "helpLimits"
  | "helpRetention"
  | "rotaTimes"
  | "rotaLimits"
  | "rotaDay"
  | "rotaMiss"
  | "markDone"
  | "coOrganizers"
  | "coOrganizerNotes"
  | "sharedReading"
  | "rotaPage"
  | "rotaTemplates";

/**
 * Where each setting sits on the settings page. A missing group is a type
 * error; a missing or misplaced key fails `settingLayout.test.ts`.
 */
export const SETTING_LAYOUT: Record<
  SettingGroup,
  { section: SettingSection; keys: SettingKey[] }[]
> = {
  switches: [
    {
      section: "general",
      keys: [
        "maintenanceMode",
        "maintenanceMessage",
        "announcement",
        "minClientVersion",
      ],
    },
    { section: "markDone", keys: ["markDoneForOthersOn", "markDoneNameOn"] },
    {
      section: "coOrganizers",
      keys: [
        "coOrganizersOn",
        "coOrganizerDefaultReadings",
        "coOrganizerDefaultPeople",
        "coOrganizerDefaultSettings",
        "handoverToCoOrganizerOn",
        "oldOwnerStaysOn",
      ],
    },
  ],
  pace: [
    { section: "grace", keys: ["graceDefaults", "graceNoticeFraction"] },
    {
      section: "pace",
      keys: [
        "defaultPaceMs",
        "paceMinMs",
        "paceMaxMs",
        "paceSampleSize",
        "paceMinFinishes",
        "paceMinCountedMs",
      ],
    },
    {
      section: "reading",
      keys: ["rotationLookbackRounds", "undoWindowMs", "completionDelayMs"],
    },
  ],
  notifications: [
    { section: "quiet", keys: ["quietStartHour", "quietEndHour"] },
    {
      section: "readers",
      keys: ["reminderPaceMultiple", "nudgeCooldownMs", "openForHelpBatchMs"],
    },
    {
      section: "cheers",
      keys: [
        "cheerOn",
        "cheerEveryone",
        "cheerGapMs",
        "cheerShowName",
        "cheerShowJuz",
      ],
    },
    { section: "admins", keys: ["summaryHour", "milestonePushSpacingMs"] },
    {
      section: "coOrganizerNotes",
      keys: ["coOrganizerNotesOn", "coOrganizerWhatsAppOn"],
    },
  ],
  help: [
    {
      section: "helpLimits",
      keys: [
        "helpRequestsPerPersonPerDay",
        "helpRequestsPerVisitorPerDay",
        "helpRequestsPerIpPerDay",
        "helpMessagesPerHour",
      ],
    },
    {
      section: "helpRetention",
      keys: ["helpAutoCloseMs", "helpAttachmentRetentionMs", "helpRetentionMs"],
    },
  ],
  limits: [
    {
      section: "khatmaUse",
      keys: [
        "maxMembers",
        "createsPerPersonPerDay",
        "newMembersPerKhatmaPerHour",
        "poolActionsPerPersonPerMinute",
        "nameChangesPerPersonPerHour",
        "maxCoOrganizers",
        "coOrganizerNamesPerKhatmaPerDay",
      ],
    },
    {
      section: "signInAbuse",
      keys: [
        "verifyStartPerClientPer10Min",
        "verifyStartPerIpPer10Min",
        "verifyPerPhonePerHour",
        "phoneCodesPerPhonePerHour",
        "verifyGlobalPerMinute",
      ],
    },
    {
      section: "links",
      keys: [
        "previewPerIpPerMinute",
        "handoffRedeemGlobalPerMinute",
        "publicStatusOn",
        "publicStatusPerIpPerMinute",
        "publicStatusGlobalPerMinute",
      ],
    },
  ],
  sessions: [
    {
      section: "signInCodes",
      keys: [
        "verificationTtlMs",
        "pinMaxAttempts",
        "signInAlertOn",
        "phoneSignInOn",
        "handoffTtlMs",
      ],
    },
    {
      section: "organizer",
      keys: ["organizerInactiveMs", "successorActiveMs"],
    },
    { section: "notes", keys: ["notesRetentionMs", "notesUnclearedCapMs"] },
  ],
  rota: [
    {
      section: "rotaTimes",
      keys: [
        "rotaDayAt",
        "rotaReminderAt",
        "rotaReminderOn",
        "rotaUnreadAt",
        "rotaUnreadOn",
        "rotaSummaryAt",
        "rotaSummaryOn",
      ],
    },
    {
      section: "rotaDay",
      keys: ["rotaLateTapMs", "rotaStartNextDay", "rotaAssignDuringQuiet"],
    },
    {
      section: "rotaLimits",
      keys: [
        "rotaOpenToAll",
        "rotaMaxActivePerOrganizer",
        "rotaMaxSlotsPerPerson",
        "rotaReassignsPerKhatmaPerHour",
        "rotaMarksPerKhatmaPerHour",
      ],
    },
    {
      section: "rotaMiss",
      keys: ["rotaMissStopCount", "rotaMissWarningTemplateOn"],
    },
    {
      section: "sharedReading",
      keys: [
        "organizerLateMarkOn",
        "rotaSharedSlotsOn",
        "rotaHalfCountsAsSlot",
      ],
    },
    {
      section: "rotaPage",
      keys: ["rotaNewLayoutOn", "rotaLeftoverBoxOn", "rotaHistoryDays"],
    },
    { section: "rotaTemplates", keys: ["rotaDatedJuzTemplateOn"] },
  ],
};
