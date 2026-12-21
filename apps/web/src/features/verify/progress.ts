import { JUZ_COUNT } from "@convex/lib/juz";

const KEY = "wirdak.verify";

/**
 * What the person was doing when they went to WhatsApp, so the page they come back to (even a
 * reloaded or discarded tab) can reopen the sheet and carry on. A new khatma no longer signs in on
 * the way: an older tab's saved "create" is read as no intent, and the home page picks it up.
 */
export type VerifyIntent =
  { kind: "take"; inviteCode: string; juz: number } | { kind: "signin" };

/** What a reloaded tab needs to pick the verification back up. Never holds a PIN or session. */
export type Progress = {
  verificationId: string;
  secret: string;
  expiresAt: number;
  /** The prefilled wa.me link (it carries the one-time code only), so a reload can reopen WhatsApp. */
  waUrl?: string;
  intent?: VerifyIntent;
  /** Started by typing a number: the PIN went to it first. Never the number itself. */
  via?: "phone";
};

export function saveProgress(progress: Progress): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(progress));
  } catch {
    // Blocked or full storage: the flow still works, it just can't survive a reload.
  }
}

export function clearProgress(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing else to clear
  }
}

/** A well-formed intent, or `undefined`. */
function parseIntent(raw: unknown): VerifyIntent | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const i = raw as Record<string, unknown>;
  if (i.kind === "signin") return { kind: "signin" };
  if (
    i.kind === "take" &&
    typeof i.inviteCode === "string" &&
    i.inviteCode !== "" &&
    typeof i.juz === "number" &&
    Number.isInteger(i.juz) &&
    i.juz >= 1 &&
    i.juz <= JUZ_COUNT
  ) {
    return { kind: "take", inviteCode: i.inviteCode, juz: i.juz };
  }
  return undefined;
}

/** Saved progress that is well-formed and unexpired; anything else is cleared and ignored. */
export function loadProgress(): Progress | null {
  let raw: string | null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const p = JSON.parse(raw) as Partial<Progress> | null;
    if (
      p !== null &&
      typeof p === "object" &&
      typeof p.verificationId === "string" &&
      typeof p.secret === "string" &&
      typeof p.expiresAt === "number" &&
      p.expiresAt > Date.now()
    ) {
      const intent = parseIntent(p.intent);
      return {
        verificationId: p.verificationId,
        secret: p.secret,
        expiresAt: p.expiresAt,
        ...(typeof p.waUrl === "string" ? { waUrl: p.waUrl } : {}),
        ...(intent ? { intent } : {}),
        ...(p.via === "phone" ? { via: "phone" as const } : {}),
      };
    }
  } catch {
    // fall through to clearing
  }
  clearProgress();
  return null;
}

/** The intent of a verification still in flight in this browser, if any. */
export function pendingIntent(): VerifyIntent | null {
  return loadProgress()?.intent ?? null;
}

/**
 * The page that resumes a verification still in flight, when that is not the home page: a take
 * resumes on its khatma. A sign-in resumes wherever it started.
 */
export function pendingResumePath(): string | null {
  const intent = pendingIntent();
  if (intent?.kind === "take") {
    return `/j/${encodeURIComponent(intent.inviteCode)}`;
  }
  return null;
}
