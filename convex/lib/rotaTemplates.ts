import { DUAS } from "./duas";
import { toWesternDigits } from "./digits";
import {
  cheerLead,
  juzList,
  juzPhrase,
  juzPhraseGenitive,
  type JuzPartners,
} from "./noteText";
import { khatmaTitle, type TemplateMessage } from "./whatsappTemplates";

/**
 * What a rota member's WhatsApp sees: the approved templates for messages
 * Wirdak starts, and the free-form texts for replies inside the 24-hour
 * window. The templates are plain UTILITY status updates, because Meta read
 * every prayer, question and invitation as marketing. The dua goes out only
 * behind the «دعاء الختم» button or as free-form text, never in a template.
 */

/** The labels of the quick-reply buttons, which free-form messages repeat as reply buttons. */
export const ROTA_BUTTONS = {
  done: "أتممت",
  notYet: "ليس بعد",
  dua: "دعاء الختم",
} as const;

export const ROTA_JUZ = "wirdak_rota_juz_v2";
/** The juz' message naming its day; pending at Meta (`rotaDatedJuzTemplateOn`). */
export const ROTA_JUZ_DATED = "wirdak_rota_juz_dated";
export const ROTA_REMINDER = "wirdak_rota_reminder";
export const ROTA_ASSIGNED = "wirdak_rota_assigned_v2";
export const ROTA_COVERED = "wirdak_rota_covered_v2";
export const ROTA_COMPLETE = "wirdak_rota_complete";
export const ROTA_CYCLE = "wirdak_rota_cycle";
/** Pending Meta's approval: sent only once `rotaMissWarningTemplateOn` says so. */
export const ROTA_MISS_WARNING = "wirdak_rota_miss_warning";

type Khatma = { name: string | null; createdAt: number };
/** The payloads of the «أتممت» and «ليس بعد» buttons, in button order. */
type DonePayloads = { done: string; notYet: string };

/** The member's juz' of the day, with the done and not-yet buttons. */
export function juzTemplate(
  khatma: Khatma,
  juz: number[],
  number: number,
  payloads: DonePayloads,
  partners?: JuzPartners,
): TemplateMessage {
  return {
    name: ROTA_JUZ,
    header: khatmaTitle(khatma),
    body: [toWesternDigits(number), juzPhrase(juz, partners)],
    quickReplies: [payloads.done, payloads.notYet],
  };
}

/**
 * The juz' message with its day's date (`YYYY-MM-DD`): `_v2`'s status-update
 * wording, which Meta keeps as UTILITY (it moved the greeting wording of `_v3`
 * to MARKETING), with `{{1}}` the date and `{{2}}` the juz' phrase. Sent only
 * once Meta approves it and an admin turns `rotaDatedJuzTemplateOn` on.
 */
export function datedJuzTemplate(
  khatma: Khatma,
  juz: number[],
  date: string,
  payloads: DonePayloads,
  partners?: JuzPartners,
): TemplateMessage {
  return {
    name: ROTA_JUZ_DATED,
    header: khatmaTitle(khatma),
    body: [dayDateText(date), juzPhrase(juz, partners)],
    quickReplies: [payloads.done, payloads.notYet],
  };
}

/** The same day's reminder, when the juz' isn't recorded yet. */
export function reminderTemplate(
  khatma: Khatma,
  juz: number[],
  payloads: DonePayloads,
  partners?: JuzPartners,
): TemplateMessage {
  return {
    name: ROTA_REMINDER,
    header: khatmaTitle(khatma),
    body: [juzPhraseGenitive(juz, partners)],
    quickReplies: [payloads.done, payloads.notYet],
  };
}

/** A juz' handed to the member after the day began (someone else dropped it). */
export function assignedTemplate(
  khatma: Khatma,
  juz: number[],
  number: number,
  payloads: DonePayloads,
  partners?: JuzPartners,
): TemplateMessage {
  return {
    name: ROTA_ASSIGNED,
    header: khatmaTitle(khatma),
    body: [juzPhraseGenitive(juz, partners), toWesternDigits(number)],
    quickReplies: [payloads.done, payloads.notYet],
  };
}

/** The member's juz' was read by someone else, so it's no longer theirs. */
export function coveredTemplate(
  khatma: Khatma,
  juz: number[],
): TemplateMessage {
  return {
    name: ROTA_COVERED,
    header: khatmaTitle(khatma),
    body: [juzPhraseGenitive(juz)],
  };
}

/** All thirty ajza' of khatma `number` are read; the button asks for the dua. */
export function completeTemplate(
  khatma: Khatma,
  number: number,
  duaPayload: string,
): TemplateMessage {
  return {
    name: ROTA_COMPLETE,
    header: khatmaTitle(khatma),
    body: [toWesternDigits(number)],
    quickReplies: [duaPayload],
  };
}

/** The member read thirty ajza' in thirty khatmas, the whole Quran. */
export function cycleTemplate(khatma: Khatma): TemplateMessage {
  return {
    name: ROTA_CYCLE,
    header: khatmaTitle(khatma),
    body: [],
  };
}

/** «آخر …»: مرة, مرتين, 3 مرات, 11 مرة. */
function times(n: number): string {
  if (n === 1) return "مرة";
  if (n === 2) return "مرتين";
  const rest = n % 100;
  return `${toWesternDigits(n)} ${rest >= 3 && rest <= 10 ? "مرات" : "مرة"}`;
}

/** «عند …»: مرتين متتاليتين, 5 مرات متتالية, 14 مرة متتالية. */
function timesInRow(n: number): string {
  return n === 2 ? "مرتين متتاليتين" : `${times(n)} متتالية`;
}

/**
 * The reader's juz' went unread `count` reading days in a row, and `stopAt`
 * in a row stop their messages. The parameters carry their nouns, so the
 * number agrees whatever it is.
 */
export function missWarningTemplate(
  khatma: Khatma,
  count: number,
  stopAt: number,
): TemplateMessage {
  return {
    name: ROTA_MISS_WARNING,
    header: khatmaTitle(khatma),
    body: [times(count), timesInRow(stopAt)],
  };
}

/**
 * The free-form versions of the templates, for messages inside the 24-hour
 * window. Each repeats its template's body word for word, so a member reads
 * the same message in or out of the window.
 */
export function reminderText(juz: number[], partners?: JuzPartners): string {
  return `تذكير بقراءتك اليوم: لم تُسجَّل بعد قراءة ${juzPhraseGenitive(juz, partners)} في هذه الختمة.`;
}

export function assignedText(
  juz: number[],
  number: number,
  partners?: JuzPartners,
): string {
  return `تحديث على قراءتك: سُجِّلت لك قراءة ${juzPhraseGenitive(juz, partners)} في الختمة ${toWesternDigits(number)} لهذا اليوم.`;
}

export function completeText(number: number): string {
  return `تحديث على الختمة: اكتملت قراءة الأجزاء الثلاثين في الختمة ${toWesternDigits(number)} لهذا اليوم.`;
}

export function coveredText(juz: number[]): string {
  return `تحديث على قراءتك: سُجِّلت اليوم قراءة ${juzPhraseGenitive(juz)} باسم قارئ آخر في هذه الختمة.`;
}

/**
 * The miss warning inside the window. The last one before the stop says the
 * next unread juz' stops the messages, which the template can only imply.
 */
export function missWarningText(count: number, stopAt: number): string {
  const lead = `تحديث على قراءتك: لم تُسجَّل لك قراءة آخر ${times(count)} في هذه الختمة،`;
  return count === stopAt - 1
    ? `${lead} وتتوقف رسائلها إليك إن لم تُسجَّل قراءتك القادمة.`
    : `${lead} وتتوقف رسائلها إليك عند ${timesInRow(stopAt)} دون قراءة.`;
}

export const cycleText =
  "تحديث على قراءتك: أكملت ثلاثين جزءاً في ثلاثين ختمة، أي القرآن كاملاً.";

const WEEKDAYS = [
  "الأحد",
  "الاثنين",
  "الثلاثاء",
  "الأربعاء",
  "الخميس",
  "الجمعة",
  "السبت",
];

/**
 * The Gregorian months as the web app's `Intl` `ar` writes them. Fixed here
 * because the Convex runtime's ICU data isn't guaranteed.
 */
const MONTHS = [
  "يناير",
  "فبراير",
  "مارس",
  "أبريل",
  "مايو",
  "يونيو",
  "يوليو",
  "أغسطس",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
];

/** The weekday of a `YYYY-MM-DD` date: «الأحد». */
export function weekdayText(date: string): string {
  return WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()] ?? "";
}

/** A `YYYY-MM-DD` date as its weekday, day and month, as the web app writes it: «الأحد 29 نوفمبر». */
export function dayDateText(date: string): string {
  const [, month = 1, day = 1] = date.split("-").map(Number);
  return `${weekdayText(date)} ${toWesternDigits(day)} ${MONTHS[month - 1] ?? ""}`;
}

/** Minutes after local midnight as a 12-hour time with its part of the day: «4 عصراً», «8:30 صباحاً». */
export function clockText(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  const part =
    h < 12 ? "صباحاً" : h < 15 ? "ظهراً" : h < 18 ? "عصراً" : "مساءً";
  const hour = toWesternDigits(h % 12 === 0 ? 12 : h % 12);
  const time =
    m === 0 ? hour : `${hour}:${toWesternDigits(String(m).padStart(2, "0"))}`;
  return `${time} ${part}`;
}

/**
 * The reply to the member's join message. `next` holds the weekday and the
 * time of their next juz' message, already formatted; `notStarted` while the
 * organizer is still setting the khatma up, so no day can be promised yet; or
 * null with no day ahead to promise.
 */
export function welcomeText(
  name: string,
  title: string,
  next: { weekday: string; time: string } | "notStarted" | null,
): string {
  const joined = `أهلاً ${name}، انضممت إلى ${title}.`;
  if (next === null) return joined;
  if (next === "notStarted") {
    return `${joined} تصلك رسالة جزئك حين يبدأ المنظّم الختمة.`;
  }
  return `${joined} تصلك رسالة جزئك يوم ${next.weekday} الساعة ${next.time}.`;
}

/** The name of a member accepted from a join request that came without a profile name. */
export const NEW_MEMBER_NAME = "مشارك جديد";

/**
 * The juz' message as free-form text; the done and not-yet buttons go with it.
 * `date` is the reading day's (`YYYY-MM-DD`), which the text names. `greet` is
 * false after the welcome, which already says hello. A juz' in `partners`
 * names who shares it, right after its number.
 */
export function juzText(
  juz: number[],
  date: string,
  greet = true,
  partners?: JuzPartners,
): string {
  const day = dayDateText(date);
  const today =
    juz.length === 1
      ? `جزؤكم ليوم ${day} هو ${juzList(juz, partners)}`
      : `أجزاؤكم ليوم ${day} هي ${juzList(juz, partners)}`;
  const text = `${today}. انقروا «${ROTA_BUTTONS.done}» بعد القراءة.`;
  return greet ? `السلام عليكم، ${text}` : text;
}

export function thanksText(doneCount: number): string {
  return `تقبّل الله منك. ${toWesternDigits(doneCount)} من 30 جزءاً تمّت اليوم.`;
}

/** The answer to a «أتممت» that counted for the day that just ended, by its khatma number. */
export function lateThanksText(number: number): string {
  return `تقبّل الله منك. سُجّلت قراءتك في الختمة ${toWesternDigits(number)}.`;
}

/** A cheer to the other readers: `name` and `juz` are only what the khatma chose to show. */
export function cheerText(
  doneCount: number,
  name: string | null,
  juz: number[],
): string {
  return `${cheerLead(juz, name)}، وأصبح المقروء ${toWesternDigits(doneCount)} من 30 جزءاً اليوم. بارك الله في قراءتكم.`;
}

/** `reminderTime` is the already formatted time of the day's reminder, or null with none. */
export function notYetText(reminderTime: string | null): string {
  return reminderTime === null
    ? "لا بأس."
    : `لا بأس، نذكّرك الساعة ${reminderTime}.`;
}

export const alreadyText = "سجّلنا قراءتك من قبل.";
export const closedText = "انتهى يوم هذه الختمة.";
export const notOnListText = "أرسلنا طلبك إلى منظّم الختمة، ونخبرك حين يضيفك.";
/** To a number whose join request the organizer declined lately, when it asks again. */
export const askOrganizerText = "تواصل مع منظّم الختمة ليضيفك.";
export const stopText =
  "أوقفنا رسائل الختمة لك. لتعود إليها أرسل رسالة الانضمام مرة أخرى.";
/** Any message from a reader whose messages stopped after missed ajza': only an organizer turns them back on. */
export const silencedText = "رسائل الختمة متوقفة لك. تواصل مع منظّم الختمة.";
export const helpText = "اضغط «أتممت» أو «ليس بعد» في رسالة جزئك.";
export const whichKhatmaText = "لأي ختمة؟";
/** A typed reply with more open khatmas than buttons fit: their titles, already formatted. */
export function manyKhatmasText(titles: string[]): string {
  return `لك قراءة اليوم في أكثر من ختمة: ${titles.join("، ")}. اضغط «أتممت» أو «ليس بعد» في رسالة كل ختمة.`;
}
/** A join message for an archived khatma. */
export const endedText = "انتهت هذه الختمة.";
/** A join message whose code no khatma has, here or on staging. */
export const unknownJoinText =
  "لم نجد هذه الختمة. تأكّد من الرابط مع منظّم الختمة.";

/** Both duas of the khatm, each followed by its reference. */
export function duaText(): string {
  return DUAS.map((d) => `${d.text}\n(${d.ref})`).join("\n\n");
}
