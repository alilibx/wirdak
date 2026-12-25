import { toWesternDigits } from "@convex/lib/digits";
import { DUAS } from "@convex/lib/duas";
import { noteText } from "@convex/lib/noteText";
import type { ReadingDaysKind } from "@convex/lib/rota";
import type { Schedule } from "@convex/lib/schedule";

/** Copy every feature shares for failures it cannot explain more precisely. */
const commonErrors = {
  maintenance: "وِردك في صيانة قصيرة الآن. حاول بعد قليل بإذن الله.",
  network: "تعذّر الاتصال. تأكد من الإنترنت ثم حاول مرة أخرى.",
  generic: "حدث خطأ غير متوقع. حاول مرة أخرى.",
} as const;

/**
 * A count with its noun, agreeing in Arabic: 1 and 2 use the singular and the dual with no digit,
 * 3 to 10 use the plural, 11 and up use the singular again (in the accusative, `many`).
 */
function counted(
  n: number,
  forms: { one: string; two: string; few: string; many: string },
): string {
  if (n === 1) return forms.one;
  if (n === 2) return forms.two;
  const digits = toWesternDigits(n);
  return n >= 3 && n <= 10
    ? `${digits} ${forms.few}`
    : `${digits} ${forms.many}`;
}

/** «ل» before a count of people: `لشخص واحد`, `لشخصين`, `لـ3 أشخاص`, `لـ11 شخصاً`. */
function forPeople(n: number): string {
  const said = counted(n, {
    one: "شخص واحد",
    two: "شخصين",
    few: "أشخاص",
    many: "شخصاً",
  });
  return n <= 2 ? `ل${said}` : `لـ${said}`;
}

/**
 * Where a reader of `juz` in khatma `number` goes next: each khatma moves them up one juz', and
 * after 30 both go back to 1.
 */
function nextOnWalk(juz: number, number: number) {
  return { juz: (juz % 30) + 1, number: (number % 30) + 1 };
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** How often a cheer reaches one person, for a gap in milliseconds. */
function cheerGap(gapMs: number): string {
  if (gapMs === 0) return "مع كل جزء يتمّ";
  if (gapMs === DAY_MS) return "مرة في اليوم";
  if (gapMs === 7 * DAY_MS) return "مرة في الأسبوع";
  if (gapMs % DAY_MS === 0) {
    const forms = { one: "يوم", two: "يومين", few: "أيام", many: "يوماً" };
    return `مرة كل ${counted(gapMs / DAY_MS, forms)}`;
  }
  if (gapMs % HOUR_MS === 0) {
    const forms = { one: "ساعة", two: "ساعتين", few: "ساعات", many: "ساعة" };
    return `مرة كل ${counted(gapMs / HOUR_MS, forms)}`;
  }
  const forms = { one: "دقيقة", two: "دقيقتين", few: "دقائق", many: "دقيقة" };
  return `مرة كل ${counted(Math.ceil(gapMs / MINUTE_MS), forms)}`;
}

/** A rota khatma as the share message names it, by how often it is read. */
const rotaKindText: Record<ReadingDaysKind, string> = {
  daily: "ختمة يومية بالتناوب",
  weekly: "ختمة أسبوعية بالتناوب",
  biweekly: "ختمة كل أسبوعين بالتناوب",
  monthly: "ختمة شهرية بالتناوب",
};

/** Every UI string lives here. Components never contain Arabic literals. */
export const ar = {
  errors: commonErrors,
  app: {
    name: "وِردك",
  },
  help: {
    open: "محتاج مساعدة؟",
    title: "محتاج مساعدة؟",
    intro: "اكتب أو سجّل رسالة، وسنرد عليك هنا.",
    placeholder: "اكتب ما حدث…",
    message: "رسالتك",
    screenshot: "صورة الشاشة",
    removeScreenshot: "إزالة الصورة",
    enlargeScreenshot: "تكبير الصورة",
    closeScreenshot: "إغلاق الصورة",
    record: "اضغط للتسجيل",
    stop: "إيقاف",
    recording: (s: string) => `جارٍ التسجيل… ${s}`,
    deleteVoice: "حذف التسجيل",
    voiceNote: "تسجيل صوتي",
    send: "أرسل",
    sending: "جارٍ الإرسال…",
    sentTitle: "وصلتنا رسالتك",
    sentBody: "سنرد عليك هنا في وِردك، وسيصلك تنبيه.",
    done: "تم",
    back: "رجوع",
    newRequest: "طلب جديد",
    yourRequests: "طلباتك",
    you: "أنت",
    team: "فريق وِردك",
    reply: "ردّك",
    replyCardTitle: "رد من فريق وِردك",
    openReply: "اقرأ الرد",
    status: {
      open: "بانتظار الرد",
      answered: "تم الرد",
      closed: "مغلق",
    },
    errors: {
      rate_limited: "أرسلت رسائل كثيرة. حاول بعد قليل.",
      empty: "اكتب رسالة أو سجّل صوتك.",
      too_long: "الرسالة أطول من 1000 حرف.",
      bad_file: "تعذّر إرفاق الملف. حاول مرة أخرى.",
      not_found: "لم نجد هذا الطلب.",
      generic: "تعذّر الإرسال. تأكد من الإنترنت ثم حاول مرة أخرى.",
    },
  },
  status: {
    maintenanceDefault: "نعمل على تحسين وِردك. نعود قريبًا بإذن الله.",
    updateNeeded: "يوجد إصدار أحدث من وِردك.",
    updateButton: "حدّث الصفحة",
    dismiss: "إخفاء",
  },
  pages: {
    home: "ختماتي",
    create: "ختمة جديدة",
    khatma: "الختمة",
    signOut: "تسجيل الخروج",
  },
  common: {
    loading: "جارٍ التحميل",
    listSeparator: "، ",
    home: "الصفحة الرئيسية",
  },
  retry: {
    title: "تعذّر تحميل الصفحة",
    retrying: "نحاول مرة أخرى…",
    failed: "لم نستطع تحميلها بعد. حاول مرة أخرى بعد قليل.",
    tryAgain: "حاول مرة أخرى",
  },
  errorBoundary: {
    title: "عذراً، تعثّرت الصفحة",
    body: "لم نستطع عرض هذه الصفحة الآن. أعد تحميلها، وإن تكرر ذلك فحاول بعد قليل بإذن الله.",
    reload: "أعد تحميل الصفحة",
  },
  notFound: {
    dead: "هذا الرابط لم يعد يعمل. اطلب من صاحب الدعوة رابطاً جديداً.",
  },
  schedules: {
    daily: "يومية",
    every3days: "كل 3 أيام",
    weekly: "أسبوعية",
    biweekly: "كل أسبوعين",
    monthly: "شهرية",
    none: "بدون موعد",
  } satisfies Record<Schedule, string>,
  khatma: {
    invited: (inviter: string) => `دعاك ${inviter} إلى هذه الختمة.`,
    invitedAnon: "دُعيتَ إلى هذه الختمة.",
    verifyHint: "تصفّحها بحرية، وعندما تأخذ جزءاً نتحقق من رقمك عبر واتساب.",
    // The invite preview (lib/og.ts) repeats this wording; change both together.
    untitled: (date: string) => `ختمة ${date}`,
    round: (n: string) => `الختمة ${n}`,
    target: (date: string) => `الهدف: ${date}`,
    groupTotal: (n: string) => `ختمتم معاً ${n} ختمة، الحمد لله`,
    poolHeading: "الأجزاء الثلاثون",
    openCount: (n: string) => `${n} متاح`,
  },
  ring: {
    ofThirty: (total: string) => `من ${total} جزءاً تمّت`,
    label: (done: string, total: string) => `تمّ ${done} من ${total} جزءاً`,
  },
  tile: {
    open: "متاح",
    reading: "يُقرأ",
    mine: "أنت تقرؤه",
    done: "تمّ ✓",
    doneWord: "تمّ",
    juz: (n: string) => `الجزء ${n}`,
  },
  legend: {
    open: "متاح",
    reading: "يُقرأ",
    done: "تمّ",
  },
  card: {
    held: "جزؤك الآن",
    startsFrom: (surah: string) => `يبدأ من سورة ${surah}`,
    finish: "أتممتُ القراءة",
    release: "لا أستطيع إكماله",
    take: "خذ جزءاً",
    suggest: (n: string, name: string) => `نقترح عليك الجزء ${n} «${name}»`,
    pickYourself: "أو اختر جزءاً بنفسك",
    allTaken: "كل الأجزاء مأخوذة الآن",
    allTakenHint: "ننتظر أحبابنا يُتمّون قراءتهم.",
    stillReading: "ما زلت أقرأ",
    openForHelp: "يمكن لغيرك أن يساعد فيه الآن، ويمكنك إتمامه إن شئت.",
    /** Whole days, 1 to 7: `يوم`, `يومين`, `3 أيام`. */
    pace: (days: number) =>
      `عادةً تُتمّ الجزء في نحو ${counted(days, {
        one: "يوم",
        two: "يومين",
        few: "أيام",
        many: "يوماً",
      })}`,
  },
  notes: {
    heading: "رسائل لك",
    /** The only door to the note texts: components never import them directly. */
    text: noteText,
    stillReading: "ما زلت أقرأ",
    finished: "أتممت القراءة",
    cantFinish: "لا أستطيع إكماله",
    takeJuz: "خذ الجزء",
    sendInvite: "أرسل الدعوة",
    takeOne: "خذ جزءاً",
    ok: "حسناً",
    /** The label beside the dot on the home page's khatma card. */
    newMessage: "رسالة جديدة",
  },
  grace: {
    label: "مهلة كل جزء",
    summary: (amount: string) => `مهلة كل جزء: ${amount}`,
    change: "تغيير",
    done: "تمّ",
    amountLabel: "المدة",
    unitsLabel: "الوحدة",
    units: { minutes: "دقائق", hours: "ساعات", days: "أيام" },
    range: "المهلة بين 30 دقيقة و30 يوماً.",
    amount: {
      minutes: (n: number) =>
        counted(n, {
          one: "دقيقة",
          two: "دقيقتان",
          few: "دقائق",
          many: "دقيقة",
        }),
      hours: (n: number) =>
        counted(n, {
          one: "ساعة",
          two: "ساعتان",
          few: "ساعات",
          many: "ساعة",
        }),
      days: (n: number) =>
        counted(n, { one: "يوم", two: "يومان", few: "أيام", many: "يوماً" }),
    },
  },
  cheer: {
    heading: "رسائل التشجيع",
    explain:
      "حين يتمّ أحد القرّاء جزءاً، تصل غيره رسالة تشجيع. لا تذكر اسمه ولا رقم جزئه إلا إن اخترت ذلك.",
    rotaHint: "تصل على واتساب، لمن راسلنا خلال آخر 24 ساعة فقط.",
    switchLabel: "أرسل رسائل التشجيع",
    showNameLabel: "اذكر اسم القارئ",
    showJuzLabel: "اذكر رقم الجزء",
    audienceLabel: "من تصله",
    audience: { reading: "من ما زال يقرأ", everyone: "الجميع" },
    gapLabel: "كم مرة تصل الشخص الواحد",
    gapEvery: cheerGap,
    followsDefault: "هذه هي الإعدادات العامة، ويمكنك تغييرها لهذه الختمة.",
    useDefault: "ارجع إلى الإعدادات العامة",
  },
  khatmaSettings: {
    link: "إعدادات الختمة",
    notifications: "إشعارات هذه الختمة",
    on: "مفعّلة",
    off: "متوقفة",
  },
  organizer: {
    back: "العودة إلى الختمة",
    nameHeading: "الاسم",
    save: "حفظ",
    saved: "تمّ الحفظ",
    cancel: "تراجع",
    scheduleNote: "يبدأ التغيير من الختمة القادمة",
    graceNote:
      "إن احتاج القارئ وقتاً أطول يستطيع طلبه مرة واحدة، وبعدها يمكن لغيرك أن يساعد.",
    suggested: (amount: string) => `المقترح لهذا الموعد: ${amount}`,
    membersHeading: "الأعضاء",
    organizerBadge: "المنظّم",
    coOrganizerBadge: "منظّم مساعد",
    transfer: "انقل ملكية الختمة",
    transferHint: "اختر من يصبح صاحب الختمة بدلاً منك.",
    transferTitle: (name: string) => `انقل ملكية الختمة إلى ${name}؟`,
    transferBody:
      "يصبح صاحب الختمة بدلاً منك، ويقرّر هو ما تستطيع فعله فيها بعد ذلك.",
    transferConfirm: "انقل الملكية",
    remove: "إزالة",
    removeTitle: (name: string) => `إزالة ${name}؟`,
    removeBody:
      "سيعود جزؤه إلى الختمة، ولن يستطيع الانضمام مرة أخرى حتى تسمح له.",
    blockedHeading: "من أُزيلوا",
    allow: "السماح بالعودة",
    resetHeading: "رابط الدعوة",
    reset: "غيّر رابط الدعوة",
    resetTitle: "تغيير رابط الدعوة؟",
    resetBody:
      "الروابط القديمة ستتوقف عن العمل. أرسل الرابط الجديد إلى المجموعة.",
    resetConfirm: "غيّر الرابط",
    errors: {
      maintenance: commonErrors.maintenance,
      network: commonErrors.network,
      generic: commonErrors.generic,
      archived: "هذه الختمة مؤرشفة، فلا يمكن تغييرها.",
      is_organizer: "هذا الشخص يدير الختمة، ولا يزيله منها إلا صاحبها.",
      no_account:
        "لم يسجّل هذا المشارك الدخول إلى وِردك بعد، فلا يمكن نقل الملكية إليه.",
    },
  },
  coOrganizers: {
    heading: "المنظّمون المساعدون",
    hint: "يساعدونك في إدارة الختمة بالصلاحيات التي تختارها لكلٍّ منهم.",
    none: "لا يوجد منظّمون مساعدون بعد.",
    add: "أضف منظّماً مساعداً",
    pick: "اختر الشخص",
    noCandidates: "لا يوجد في الختمة الآن من يمكن إضافته.",
    full: "وصلتَ إلى العدد الأقصى من المنظّمين المساعدين.",
    switchesLegend: "الصلاحيات",
    switches: {
      readings: "القراءة",
      people: "المشاركون",
      settings: "الإعدادات",
    },
    /** The switches a co-organizer has, in words: «القراءة والمشاركون». */
    permissions: (names: string[]) =>
      names.length === 0 ? "بلا صلاحيات" : names.join(" و"),
    pending: "لم يسجّل الدخول بعد",
    save: "حفظ",
    remove: "أزل من المنظّمين المساعدين",
    errors: {
      disabled: "إضافة المنظّمين المساعدين متوقفة الآن.",
      full: "وصلتَ إلى العدد الأقصى من المنظّمين المساعدين.",
      not_member: "لم يعد هذا الشخص في الختمة. أعد تحميل الصفحة.",
      self: "أنت صاحب الختمة.",
      not_found: "لم نجد هذا المنظّم المساعد. أعد تحميل الصفحة.",
      rate_limited:
        "سمّيتَ منظّمين مساعدين كثيرين في هذه الختمة اليوم. حاول غداً بإذن الله.",
    } as Record<string, string>,
  },
  archive: {
    banner: "هذه الختمة مؤرشفة",
    bannerHint: "للقراءة فقط، ولا تصل منها رسائل.",
    heading: "أرشفة الختمة",
    hint: "عندما تنتهون منها، تتوقف الرسائل وتبقى الختمة للقراءة فقط.",
    button: "أرشف الختمة",
    title: "أرشفة الختمة؟",
    body: "تتوقف الرسائل، ولا يضيع شيء: تبقى الختمة وأسماء من فيها للقراءة، وتجدها في «المؤرشفة».",
    confirm: "نعم، أرشف الختمة",
    archiving: "جارٍ الأرشفة",
    restart: "ابدأ من جديد بالأشخاص أنفسهم",
    restartTitle: "ابدأ ختمة جديدة؟",
    restartBody:
      "تبدأ ختمة جديدة بالأشخاص أنفسهم وأجزائهم. كلٌّ منهم يرسل رسالة الانضمام من جديد، ولا تصل الرسائل إلى من لم يرسلها.",
    restartDate: "تبدأ الختمة الأولى",
    restartConfirm: "ابدأ الختمة الجديدة",
    starting: "جارٍ البدء",
    delete: "احذف الختمة",
    deleteTitle: "حذف الختمة نهائيًا؟",
    deleteBody:
      "الختمة مؤرشفة الآن ولا تصل منها رسائل، فلا داعي لحذفها إلا إن أردت أن تختفي تمامًا. لا يمكن التراجع عن الحذف.",
    deleteLosesHeading: "يضيع بالحذف، عند الجميع:",
    deleteLoses: [
      "رابط الختمة، فلا يفتحها أحد بعدها",
      "مكانها في قائمة كل من فيها",
      "جولاتها وأدوارها وملاحظاتها",
    ],
    deleteKeeps: "ويبقى المشاركون المحفوظون عندك.",
    deleteWord: "احذف",
    deleteTypeLabel: "للتأكيد، اكتب كلمة «احذف»",
    deleteConfirm: "احذف الختمة نهائيًا",
    deleting: "جارٍ الحذف",
    deleteBusy: "نحذف ختمة أخرى الآن. حاول بعد ثوانٍ.",
    cancel: "تراجع",
  },
  nav: {
    label: "التنقل",
    home: "ختماتي",
    create: "ختمة جديدة",
    settings: "إعداداتي",
    back: "ختماتي",
    switchKhatma: "تبديل الختمة",
    switchTitle: "اختر ختمة",
    tabs: {
      label: "أقسام الختمة",
      mine: "جزئي",
      pool: "الأجزاء",
      group: "المجموعة",
    },
  },
  device: {
    unknownDevice: "جهاز",
    unknownBrowser: "متصفح",
  },
  sheet: {
    close: "إغلاق",
  },
  verify: {
    beforeTake: "قبل أن تأخذ جزءاً",
    intro:
      "نتحقق من رقمك مرة واحدة فقط، ليعرفك أحبابك وتعود إلى ختماتك من أي هاتف.",
    nameLabel: "ما اسمك؟",
    namePlaceholder: "مثلاً: أبو علي",
    start: "تحقّق عبر واتساب",
    starting: "جارٍ التحضير",
    startHint:
      "سيفتح واتساب ومعه رسالة جاهزة. اضغط «إرسال» فقط، ثم ارجع إلى هنا.",
    privacy: "كيف نحفظ رقمك واسمك",
    waitingTitle: "بانتظار رسالتك على واتساب",
    waitingHint: "اضغط «إرسال» في واتساب ثم ارجع إلى هنا. سنكمل تلقائياً.",
    openWhatsApp: "افتح واتساب",
    reopenWhatsApp: "افتح واتساب مرة أخرى",
    confirmTitle: "تمّ التحقق، أهلاً بك في وِردك",
    yourNumber: "رقمك:",
    yes: "نعم، هذا رقمي",
    notMe: "ليس رقمي",
    pinTitle: "أرسلنا لك رمزاً على واتساب",
    pinHint:
      "هذا الرقم مسجّل عندنا. اضغط «نسخ الرمز» في رسالة واتساب، ثم «الصق الرمز» هنا، أو اكتب الأرقام الستة.",
    pinHintPhone:
      "اضغط «نسخ الرمز» في رسالة واتساب، ثم «الصق الرمز» هنا، أو اكتب الأرقام الستة. أرسلناه إلى",
    pinPaste: "الصق الرمز",
    pinPasteEmpty:
      "لم نجد رمزاً من ستة أرقام. اضغط «نسخ الرمز» في رسالة واتساب، ثم عُد إلى هنا.",
    pinLabel: "رمز الدخول",
    pinSubmit: "تأكيد",
    devicesTitle: "أنت مسجّل الدخول على أجهزة أخرى",
    devicesHint: "تستطيع تسجيل الخروج منها الآن، أو المتابعة وتركها كما هي.",
    lastUsed: (date: string) => `آخر استخدام: ${date}`,
    signOutOthers: "تسجيل الخروج من كل الأجهزة الأخرى",
    keep: "متابعة",
    retry: "حاول مرة أخرى",
    or: "أو",
    phoneLabel: "ادخل برقم هاتفك",
    countryLabel: "الدولة",
    phoneInputLabel: "رقم الهاتف",
    phoneSubmit: "أرسل لي رمزاً على واتساب",
    phoneSending: "جارٍ الإرسال",
    resend: "لم يصلك؟ أرسله مرة أخرى",
    resendIn: (time: string) => `تستطيع طلبه مرة أخرى بعد ${time}`,
    errors: {
      invalid_phone: "تأكد من الرقم ومن الدولة، ثم حاول مرة أخرى.",
      send_failed:
        "لم نستطع إرسال الرمز إلى هذا الرقم الآن. ادخل عبر واتساب بالزر في الأعلى.",
      phone_signin_off:
        "الدخول بكتابة الرقم غير متاح الآن. ادخل عبر واتساب بالزر في الأعلى.",
      nameRequired: "اكتب اسمك ليعرفك أحبابك.",
      invalid_name: "لم نستطع قبول هذا الاسم. اكتب اسماً قصيراً بحروف عادية.",
      rate_limited: "حاولتَ مرات كثيرة. انتظر قليلاً ثم حاول مرة أخرى.",
      maintenance: commonErrors.maintenance,
      whatsapp_not_configured:
        "التحقق عبر واتساب غير متاح الآن. نعمل على إصلاحه.",
      network: commonErrors.network,
      generic: commonErrors.generic,
      expired: "انتهت مهلة الرمز. ابدأ من جديد، ولن يستغرق ذلك دقيقة.",
      rejected: "حسناً، لم نربط هذا الرقم. جرّب مرة أخرى بالرقم الذي تقصده.",
      wrong_pin:
        "الرمز غير صحيح. راجعه في رسالة واتساب وحاول مرة أخرى. عدد المحاولات محدود.",
      too_many_attempts:
        "تجاوزتَ عدد المحاولات المسموح. ابدأ من جديد لتحصل على رمز جديد.",
    },
  },
  signIn: {
    button: "عندك ختمات؟ ادخل برقمك",
    title: "ادخل برقمك",
  },
  toast: {
    taken: (n: string) => `الجزء ${n} لك الآن. يسّر الله لك`,
    finished: "تقبّل الله منك 🤍",
    undo: "تراجع",
    undone: "أعدنا الجزء إليك. أتمّه متى تيسّر.",
    released: "أعدناه إلى الختمة. جزاك الله خيراً",
    stillReading: "أعطيناك وقتاً إضافياً. يسّر الله لك.",
    /** Someone else took the reader's juz' as they tapped finish. */
    takenOver: (n: string) => `أحدهم يُكمل الجزء ${n} الآن. جزاكما الله خيراً.`,
  },
  take: {
    confirm: "نعم، هذا جزئي",
    notNow: "ليس الآن",
    as: (name: string) => `تأخذه باسم ${name}`,
    notYou: (name: string) => `لستَ ${name}؟`,
  },
  release: {
    title: "لا بأس، جزاك الله خيراً",
    body: (n: string) => `سنعيد الجزء ${n} ليقرأه غيرك. لن يعرف أحد أنك أعدته.`,
    confirm: "أعِده إلى الختمة",
    keep: "سأكمله إن شاء الله",
  },
  push: {
    title: "تذكير لطيف",
    body: "نرسل لك تذكيراً لطيفاً، ونخبرك حين نختم معاً.",
    enable: "فعّل الإشعارات",
    notNow: "ليس الآن",
  },
  /** Shown inside an app's own browser (WhatsApp, Facebook), which has its own sign-in. */
  openInBrowser: {
    body: "هذه الصفحة مفتوحة داخل التطبيق، لا في متصفحك. افتحها في متصفحك لتجد حسابك.",
    open: "افتح في المتصفح",
    iosHint:
      "اضغط ⋯ أو زر المشاركة، ثم اختر الفتح في Safari. أو انسخ الرابط والصقه في Safari.",
    copy: "انسخ الرابط",
    copied: "تمّ نسخ الرابط",
    dismiss: "ليس الآن",
  },
  /** Notifications on WhatsApp, off until the person turns them on. */
  whatsappNotes: {
    heading: "رسائل واتساب",
    label: "تنبيهات الختمات على واتساب",
    explain: "نرسل لك تنبيهات ختماتك على واتساب، على رقمك المسجّل.",
    offer: "أرسلها لي على واتساب",
    sheetTitle: "التنبيهات على واتساب",
    sheetBody:
      "هذا المتصفح لا يدعم الإشعارات. نستطيع أن نرسل لك تنبيهات ختماتك على واتساب، على رقمك المسجّل.",
    notNow: "ليس الآن",
  },
  install: {
    title: "أضف وِردك إلى الشاشة الرئيسية",
    intro:
      "لتصلك الإشعارات على الآيفون، أضف وِردك إلى الشاشة الرئيسية الآن، ونافذة الخطوات هذه مفتوحة. ثم افتحه من هناك، وستجده مفتوحاً بحسابك.",
    steps: {
      share: "اضغط زر المشاركة",
      add: "اختر «إضافة إلى الشاشة الرئيسية»",
      confirm: "اضغط «أضف»",
    },
    added: "أضفتُه",
    notNow: "ليس الآن",
  },
  /** Why an action did not go through. Every reason the server can give has kind copy. */
  actions: {
    errors: {
      notHolding: "ليس معك جزء الآن.",
      archived: "هذه الختمة مؤرشفة، فلا يمكن تغييرها.",
      /** The session ended on another device (signed out from there, say). */
      signedOut: "خرجتَ من حسابك على هذا الجهاز. سجّل دخولك من جديد لتكمل.",
      shared: {
        blocked:
          "لا نستطيع تنفيذ ذلك الآن. تواصل مع صاحب الختمة إن احتجت مساعدة.",
        maintenance: commonErrors.maintenance,
        rate_limited: "ضغطتَ مرات كثيرة. انتظر قليلاً ثم حاول مرة أخرى.",
      },
      take: {
        taken: "سبقك أحدهم إليه. اخترنا لك غيره.",
        already_holding: "معك جزء الآن. أتمّه أو أعِده أولاً، ثم خذ غيره.",
        khatma_full: "اكتمل عدد المشاركين في هذه الختمة.",
      },
      stillReading: {
        already_extended: "أعطيناك وقتاً إضافياً من قبل لهذا الجزء.",
        opened: "لم يعد الوقت الإضافي متاحاً. يمكنك إتمام الجزء متى شئت.",
      },
      undo: {
        window_closed: "انتهت مهلة التراجع. الجزء محسوب لك، تقبّل الله منك.",
        holding_another: "معك جزء آخر الآن، فلا نستطيع إرجاع هذا إليك.",
        round_completed: "اكتملت الختمة، فلا يمكن التراجع الآن.",
        nothing_to_undo: "لا يوجد ما نتراجع عنه الآن.",
      },
    },
  },
  home: {
    hello: (name: string) => `السلام عليكم، ${name}`,
    helloAnon: "السلام عليكم",
    signedOutIntro:
      "وِردك يجمع أحبابك على ختمة القرآن، ويصل كل واحد جزؤه على واتساب. ادخل برقمك لتبدأ ختمتك أو تعود إلى ختماتك.",
    signInWhatsApp: "ادخل عبر واتساب",
    signInAgain: "ابدأ من جديد",
    empty: "لا توجد ختمات بعد. ابدأ ختمة وادعُ أحبابك إليها.",
    startNewPlain: "ابدأ ختمة جديدة",
    settings: "إعداداتي",
    /** The people in a khatma the viewer runs: `شخص واحد`, `شخصان`, `3 أشخاص`, `11 شخصاً`. */
    peopleCount: (n: number) =>
      counted(n, {
        one: "شخص واحد",
        two: "شخصان",
        few: "أشخاص",
        many: "شخصاً",
      }),
    doneOf: (done: string, total: string) => `${done} من ${total} تمّت`,
    yours: (n: string, name: string) => `جزؤك: الجزء ${n} «${name}»`,
    archived: "المؤرشفة",
    loadError: commonErrors.network,
  },
  create: {
    nameLabel: "اسم الختمة",
    optional: "(اختياري)",
    namePlaceholder: (date: string) => `ختمة ${date}`,
    scheduleLegend: "كل كم تختمون؟",
    subtitles: {
      daily: "نختم كل يوم",
      weekly: "الأكثر شيوعاً",
      none: "نقرأ على راحتنا",
    } as Partial<Record<Schedule, string>>,
    graceInvalid: "عدّل مهلة كل جزء لتكون بين 30 دقيقة و30 يوماً.",
    submit: "أنشئ الختمة",
    submitting: "جارٍ الإنشاء",
    errors: {
      rate_limited:
        "أنشأتَ ختمات كثيرة اليوم. جرّب غداً بإذن الله، أو استخدم إحدى ختماتك.",
      maintenance: commonErrors.maintenance,
      network: commonErrors.network,
      generic: commonErrors.generic,
    },
  },
  rota: {
    typeQuestion: "أي ختمة تريد؟",
    poolTitle: "ختمة بالحجز",
    poolBody: "كل شخص يختار جزءاً متاحاً، ونختم عندما تكتمل الأجزاء الثلاثون.",
    rotaTitle: "ختمة بالتناوب",
    rotaBody: "لكل شخص جزء ثابت يتقدّم مع كل ختمة، ويصله على واتساب مع زرّين.",
    step: (n: number, of: number) =>
      `${toWesternDigits(n)} من ${toWesternDigits(of)}`,
    nameQuestion: "ما اسم الختمة؟",
    namePlaceholder: "مثلاً: ختمة العائلة",
    whenQuestion: "متى تقرؤون؟",
    daily: "كل يوم",
    weekly: "كل أسبوع",
    monthly: "كل شهر",
    onDays: "في يوم:",
    ofMonth: "في أيام الشهر:",
    everyWeek: "كل أسبوع",
    everyTwoWeeks: "كل أسبوعين",
    /** Saturday first, the week the way readers count it. */
    weekdays: {
      0: "الأحد",
      1: "الاثنين",
      2: "الثلاثاء",
      3: "الأربعاء",
      4: "الخميس",
      5: "الجمعة",
      6: "السبت",
    } as Record<number, string>,
    am: "ص",
    pm: "م",
    startLabel: "نبدأ",
    endLabel: "ننتهي",
    tomorrow: (date: string) => `غداً، ${date}`,
    today: (date: string) => `اليوم، ${date}`,
    noEnd: "تستمر دائماً",
    change: "تغيير",
    startDateInput: "تاريخ البداية",
    endDateInput: "تاريخ النهاية",
    next: "التالي",
    creating: "جارٍ الإنشاء",
    errors: {
      not_signed_in: "سجّل دخولك أولاً ثم حاول مرة أخرى.",
      rota_not_allowed: "الختمة بالتناوب غير متاحة لحسابك بعد.",
      rota_cap: "لديك العدد الأقصى من الختمات بالتناوب.",
      invalid_name: "اكتب اسماً للختمة",
      invalid_days: "اختر يوماً واحداً على الأقل.",
      invalid_dates: "تاريخ البداية أو النهاية غير صحيح. عدّله وحاول مرة أخرى.",
      rate_limited: "أنشأتَ ختمات كثيرة اليوم. جرّب غداً بإذن الله.",
      maintenance: commonErrors.maintenance,
      forbidden: "هذا للمنظّم فقط.",
      first_date_passed: "لا يمكن تغيير يوم البداية بعد أن بدأت الختمة.",
      invalid_times:
        "رتّب الأوقات: رسالة الجزء أولاً، ثم التذكير، ثم الأجزاء غير المقروءة، ثم الملخّص.",
      invalid_zone: "التوقيت غير صحيح.",
      invalid_cheer: "المدة بين رسائل التشجيع غير صحيحة.",
      invalid_miss_stop: "اختر عدد الأجزاء من القائمة.",
      not_reading_date: "هذا اليوم ليس يوم قراءة.",
      past: "هذا اليوم مضى.",
      archived: "هذه الختمة مؤرشفة، فلا يمكن تغييرها.",
      not_archived: "أرشِف الختمة أولاً، ثم ابدأ منها من جديد أو احذفها.",
      too_many_changes:
        "تغييرات كثيرة في أجزاء هذه الختمة خلال الساعة الأخيرة. انتظر قليلاً ثم حاول مرة أخرى.",
      // A second reader on a juz': refused by any of the add screens.
      not_full: "لا تُشارَك الأجزاء إلا بعد أن يكون لكل جزء قارئ.",
      sharing_off: "مشاركة الجزء غير متاحة الآن.",
      already_shared: "لهذا الجزء قارئان.",
      is_organizer:
        "يقرأ هذا الجزءَ من يدير الختمة، ولا يضيف إليه قارئاً إلا صاحبها.",
    } as Record<string, string>,
    setupTitle: "من سيقرأ معك؟",
    personName: "الاسم",
    personPhone: "الرقم",
    // The example is isolated left-to-right so its digit groups keep their order.
    phoneHint: (example: string | null) =>
      example === null
        ? "مع رمز الدولة، مثل \u200E+971"
        : `مثل \u2066${example}\u2069، أو مع رمز الدولة إن كان من بلد آخر`,
    add: "أضف",
    adding: "جارٍ الإضافة",
    me: "أنا",
    peopleList: "المشاركون",
    todayQuestion: "متى يبدأ القراءة؟",
    todayHint:
      "بقيت ساعات قليلة من اليوم. إن بدأ اليوم، يكون له جزء اليوم ما دام منضماً قبل منتصف الليل.",
    readsToday: "يبدأ اليوم",
    readsNextDay: "يبدأ من يوم القراءة التالي",
    addErrors: {
      bad_name: "اكتب اسم الشخص.",
      bad_phone: "الرقم غير صحيح. تأكد من أرقامه، أو اكتبه مع رمز الدولة.",
      no_free_juz: "الأجزاء الثلاثون كلها لها قرّاء.",
      juz_taken: "هذا الجزء له قارئ. حاول مرة أخرى.",
      already_added: "هذا الرقم مضاف في الختمة.",
    } as Record<string, string>,
    /** «الجزء 4», «الأجزاء 1 و4»; each of `shared` reads «4 (مشترك)». */
    juzOf: (juz: number[], shared: number[] = []) => {
      const one = (j: number) =>
        `${toWesternDigits(j)}${shared.includes(j) ? " (مشترك)" : ""}`;
      return juz.length === 1
        ? `الجزء ${one(juz[0] ?? 0)}`
        : `الأجزاء ${juz.map(one).join(" و")}`;
    },
    /** The banner when ajza' have no reader; the numbers are named only while they are few. */
    leftover: (juz: number[]) => {
      const n = juz.length;
      const named =
        juz.length <= 4
          ? ` (${juz.map((j) => toWesternDigits(j)).join(" و")})`
          : "";
      if (n === 1) return `بقي جزء بلا قارئ${named}`;
      if (n === 2) return `بقي جزءان بلا قارئ${named}`;
      if (n <= 10) return `بقيت ${toWesternDigits(n)} أجزاء بلا قارئ${named}`;
      return `بقي ${toWesternDigits(n)} جزءاً بلا قارئ`;
    },
    leftoverHint: "أعطِها لمن يحب أن يقرأ أكثر، أو أضف أشخاصاً.",
    spread: "وزّعها على المشاركين",
    spreadHint:
      "يأخذ كل مشارك جزءاً آخر بالترتيب، من معه أقل أولاً، حتى الحدّ لكل شخص.",
    spreadResult: (left: number) =>
      left === 0
        ? "وُزّعت الأجزاء، ولكل جزء قارئ الآن."
        : "وُزّعت الأجزاء حتى بلغ كل مشارك الحدّ. أضف أشخاصاً لما بقي.",
    spreadErrors: {
      no_free_juz: "الأجزاء كلها لها قرّاء الآن.",
      no_room: "كل مشارك معه أكثر ما يمكن من الأجزاء. أضف أشخاصاً.",
    } as Record<string, string>,
    giveTitle: (juz: number) => `من يقرأ الجزء ${toWesternDigits(juz)} أيضاً؟`,
    giveHint: "يقرأ أكثر من جزء كل يوم، ويتقدّمان معاً.",
    giveErrors: {
      juz_taken: "هذا الجزء له قارئ الآن.",
      too_many: "لا يمكنه أن يقرأ أكثر من هذا.",
      not_found: "لم نجد هذا الشخص.",
    } as Record<string, string>,
    done: "تمّ",
    tabs: { today: "القراءة", people: "المشاركون", settings: "الإعدادات" },
    whatsappOnly: "هذه الختمة تعمل على واتساب. يصلك جزؤك كل يوم مع زرّين.",
    imOrganizer: "أنت المنظّم؟ سجّل الدخول",
    joinOnWhatsApp: "انضمّ عبر واتساب",
    // Joining
    shareJoin: "أرسل رابط الانضمام إلى مجموعتكم",
    shareMessage: (title: string, link: string, days: ReadingDaysKind) =>
      `السلام عليكم، بدأنا ${title}، ${rotaKindText[days]}. اضغطوا الرابط وأرسلوا الرسالة كما هي: ${link}`,
    joined: "انضمّ",
    notJoined: "لم ينضمّ · أعد الإرسال",
    notJoinedShort: "لم ينضمّ",
    notJoinedMe: "لم تنضمّ بعد · انضمّ الآن",
    stoppedMessages: "أوقف الرسائل",
    silencedMessages: "أوقفنا الرسائل",
    // Messages stopped after missed ajza': only an organizer turns them back on.
    resumeMessages: "أعد الرسائل إليه",
    resumeMessagesMe: "أعد الرسائل إليّ",
    resumeHint:
      "توقفت رسائل الختمة إليه لأنه لم يقرأ جزأه مرات متتالية. يبدأ العدّ بعدها من جديد.",
    resumeHintMe:
      "توقفت رسائل الختمة إليك لأنك لم تقرأ جزأك مرات متتالية. يبدأ العدّ بعدها من جديد.",
    // Stopped by the old silence rule (days without a reply): any message of theirs brings them back too.
    resumeHintNoReply:
      "توقفت رسائل الختمة إليه لأنه لم يردّ مدة طويلة. تعود إن أرسل أي رسالة، أو تعيدها له من هنا.",
    resumeHintNoReplyMe:
      "توقفت رسائل الختمة إليك لأنك لم تردّ مدة طويلة. تعود إن أرسلت أي رسالة، أو تعيدها من هنا.",
    resumed: (name: string) => `عادت رسائل الختمة إلى ${name}.`,
    resumedMe: "عادت رسائل الختمة إليك.",
    // They sent «إيقاف» too: the count starts again, but nothing reaches them until they rejoin.
    resumedStillStopped: (name: string) =>
      `بدأ عدّ أجزاء ${name} من جديد، لكنه أوقف رسائل الختمة بنفسه، فلن تصله حتى يرسل رسالة الانضمام مرة أخرى.`,
    resumedStillStoppedMe:
      "بدأ عدّ أجزائك من جديد، لكنك أوقفت رسائل الختمة بنفسك، فلن تصلك حتى ترسل رسالة الانضمام مرة أخرى.",
    requestsHeading: "طلبات الانضمام",
    /** The number is null when it stays hidden from the organizer. */
    requestLine: (name: string | null, phone: string | null) =>
      name && phone ? `${name} · ${phone}` : (name ?? phone ?? "طلب انضمام"),
    requestJuz: "جزؤه",
    acceptRequest: "أضفه واختر جزأه",
    /** Every juz' has a reader: the request joins one as its second reader. */
    shareRequest: "شارِك جزءاً",
    shareJuzOption: (juz: number, name: string) =>
      `${toWesternDigits(juz)} · مع ${name}`,
    declineRequest: "لا",
    joinRequestErrors: {
      not_found: "لم نجد هذا الطلب. أعد تحميل الصفحة.",
      juz_taken: "هذا الجزء له قارئ الآن. اختر جزءاً آخر.",
      already_added: "هذا الرقم مضاف في الختمة.",
      no_free_juz: "الأجزاء الثلاثون كلها لها قرّاء.",
      bad_name: "اكتب اسم الشخص.",
    } as Record<string, string>,
    answerNone: "لم يردّ",
    answerNotYet: "ردّ: ليس بعد",
    cardLine: (done: string, total: string) =>
      `ختمة بالتناوب، ${done} من ${total} اليوم`,
    // Today
    heading: (number: number, date: string) =>
      `الختمة ${toWesternDigits(number)} · ${date}`,
    cycle: (cycle: number) => `الدورة ${toWesternDigits(cycle)}`,
    progress: (done: number, total: number) =>
      `${toWesternDigits(done)} / ${toWesternDigits(total)}`,
    readToday: "تمّت قراءتها اليوم",
    nextDay: (number: number, when: string) =>
      `التالي: الختمة ${toWesternDigits(number)} · ${when}`,
    nextTomorrow: (time: string) => `غداً ${time}`,
    nextOn: (date: string, time: string) => `${date} ${time}`,
    notStarted: (number: number, date: string, time: string) =>
      `تبدأ الختمة ${toWesternDigits(number)} يوم ${date} الساعة ${time}`,
    ended: "انتهت أيام القراءة المحددة.",
    pausedBanner:
      "الختمة موقوفة الآن. لا رسائل ولا يتقدّم رقم الختمة حتى تعيد تشغيلها.",
    archivedSettings: "هذه الختمة مؤرشفة، فلا يمكن تغيير إعداداتها.",
    setupNotDone: "أضف من سيقرأ معك، ثم اضغط «ابدأ الختمة».",
    setupNotDoneViewer:
      "لم تبدأ الختمة بعد. يبدؤها صاحبها أو من لديه صلاحية الإعدادات.",
    startKhatma: "ابدأ الختمة",
    completeBanner: (number: number) =>
      `اكتملت الختمة ${toWesternDigits(number)}. تقبّل الله منكم.`,
    gridLabel: "أجزاء اليوم",
    /** The day card's button, read out in full: the visible card is a summary. */
    dayCardOpen: (number: number, done: number, total: number) =>
      `الختمة ${toWesternDigits(number)}: ${toWesternDigits(done)} من ${toWesternDigits(total)} تمّت قراءتها. افتح الأجزاء`,
    dayCardMore: "الأجزاء",
    startCardHeading: "موعد البداية",
    legendDone: "تمّ",
    legendUnread: "لم يُقرأ",
    legendReassigned: "أُسند",
    /** Today's reader (or a shared juz''s second reader) hasn't sent the join message. */
    legendNotJoined: "لم ينضمّ",
    /** One or both of a juz''s readers, as the not-joined tile's sheet names them. */
    notJoinedYet: (names: string[]) => `لم ينضمّ بعد: ${names.join(" و")}`,
    sendJoinTo: (name: string) => `أرسل رسالة الانضمام إلى ${name}`,
    tileLabel: (juz: number, state: string) =>
      `الجزء ${toWesternDigits(juz)}، ${state}`,
    /** A tile that names its readers: «الجزء 7، زينب وليلى، تمّ». */
    tileLabelNamed: (juz: number, names: string, state: string) =>
      `الجزء ${toWesternDigits(juz)}، ${names}، ${state}`,
    /** The switch on the organizer's grid that shows each juz''s readers. */
    gridNames: "الأسماء",
    unreadTitle: (juz: number) => `الجزء ${toWesternDigits(juz)} لم يُقرأ بعد`,
    doneTitle: (juz: number) => `الجزء ${toWesternDigits(juz)} تمّت قراءته`,
    holder: (name: string) => `صاحبه اليوم: ${name}`,
    readerNow: (name: string) => `يقرؤه الآن: ${name}`,
    readBy: (name: string) => `قرأه: ${name}`,
    /** A shared juz': both readers, and what each answered. */
    holders: (a: string, b: string) => `صاحباه اليوم: ${a} و${b}`,
    answerOf: (name: string, answer: "notYet" | "none") =>
      `${name}: ${answer === "notYet" ? "ليس بعد" : "لم يردّ"}`,
    /** Who of a shared juz''s readers said they finished it first. */
    doneBy: (name: string) => `أتمّه: ${name}`,
    assign: "أسنده إلى مشارك",
    readMyself: "سأقرؤه أنا",
    markDone: "سجّله تامّاً",
    undoDone: "ليس بعد؟ ألغِ التسجيل",
    pickTitle: (juz: number) => `من يقرأ الجزء ${toWesternDigits(juz)} اليوم؟`,
    finishedToday: "أتمّ جزأه اليوم",
    readingIt: "يقرؤه الآن",
    back: "رجوع",
    saving: "جارٍ الحفظ",
    todayErrors: {
      not_found: "لم نجد هذا الجزء أو هذا الشخص. أعد تحميل الصفحة.",
      closed: "انتهى هذا اليوم، فلا يمكن تغييره.",
      done: "هذا الجزء مسجّل تامّاً.",
    } as Record<string, string>,
    // People
    firstBanner: (date: string | null) =>
      `جزء كل مشارك في الختمة 1${date ? `، يوم ${date}` : ""}`,
    nextBanner: (number: number, date: string | null) =>
      `الختمة ${toWesternDigits(number)}${date ? ` يوم ${date}` : ""}. هذا جزء كل مشارك فيها، ويتقدّم كلٌّ منهم جزءاً في كل ختمة.`,
    addReader: (juz: number) => `+ أضف قارئاً للجزء ${toWesternDigits(juz)}`,
    secondJuz: "جزء ثانٍ",
    // Today's khatma on the People screen
    peopleViews: "أي ختمة تعرض",
    viewToday: "اليوم",
    viewNext: "القادمة",
    viewNumber: (number: number) => `الختمة ${toWesternDigits(number)}`,
    /** Where each reader on today's list stands: read, not yet, or not joined (the join chip). */
    statusRead: "قرأ",
    statusUnread: "لم يقرأ",
    /** The filters above today's list; each shows its count. */
    filterLabel: "من تعرض",
    filters: {
      all: "الكل",
      read: "قرأ",
      unread: "لم يقرأ",
      notJoined: "لم ينضمّ",
    },
    filterCount: (label: string, n: number) => `${label} ${toWesternDigits(n)}`,
    filterEmpty: "لا أحد في هذه القائمة الآن.",
    requestsWaiting: (n: number) =>
      n === 1
        ? "طلب انضمام واحد ينتظر ردّك."
        : n === 2
          ? "طلبا انضمام ينتظران ردّك."
          : `${toWesternDigits(n)} ${n % 100 >= 3 && n % 100 <= 10 ? "طلبات انضمام" : "طلب انضمام"} تنتظر ردّك.`,
    requestsOpenNext: "عرض طلبات الانضمام في «القادمة»",
    todayBanner: (number: number, date: string, next: number) =>
      `الختمة ${toWesternDigits(number)} يوم ${date}. هذا من يقرأ كل جزء اليوم. أي تغيير تجريه هنا يبدأ من الختمة ${toWesternDigits(next)}، وقراءة اليوم تبقى كما هي.`,
    givenFor: (name: string) => `بدلاً من \u200E${name}\u200E`,
    sharesWith: (name: string) => `يشاركه \u200E${name}\u200E`,
    /** On a person's sheet opened from today's list: today stays, the change starts next time. */
    fromToday: (todayJuz: number, next: number, nextJuz: number[]) =>
      `يقرأ اليوم الجزء ${toWesternDigits(todayJuz)}. أي تغيير هنا يبدأ من الختمة ${toWesternDigits(next)}${
        nextJuz.length === 0
          ? "، ولا جزء له فيها."
          : `، وجزؤه فيها ${nextJuz.map(toWesternDigits).join(" و")}.`
      }`,
    // Past khatmas
    historyButton: "الختمات السابقة",
    historyKeep: (days: number) => {
      const rest = days % 100;
      const span =
        days === 1
          ? "يوماً واحداً"
          : days === 2
            ? "يومين"
            : `${toWesternDigits(days)} ${rest >= 3 && rest <= 10 ? "أيام" : rest >= 11 ? "يوماً" : "يوم"}`;
      return `تبقى هنا ${span} ثم تختفي تلقائياً.`;
    },
    historyEmpty: "لا ختمات سابقة بعد. تظهر هنا كل ختمة بعد انتهاء يومها.",
    historyCompleted: "اكتملت",
    historyCount: (done: number, total: number) =>
      `${toWesternDigits(done)} من ${toWesternDigits(total)}`,
    historyItemLabel: (number: number, date: string, state: string) =>
      `الختمة ${toWesternDigits(number)}، ${date}، ${state}`,
    historyRead: (done: number, total: number) =>
      `قُرئ ${toWesternDigits(done)} من ${toWesternDigits(total)}.`,
    historyDone: "قُرئ",
    historyBack: "الختمات السابقة",
    historyRemove: "احذفها من السجل",
    historyRemoveTitle: (number: number) =>
      `حذف الختمة ${toWesternDigits(number)} من السجل؟`,
    historyRemoveBody:
      "لن تظهر بعد الآن في «الختمات السابقة». لا يتغيّر ترقيم الختمات ولا ما يُحسب لكل قارئ.",
    historyKeepIt: "إبقاؤها",
    historyRemoveConfirm: "نعم، احذفها",
    historyErrors: {
      not_found: "لم نجد هذه الختمة في السجل. ربما حُذفت من قبل.",
    } as Record<string, string>,
    // A second reader on a juz'
    shareAction: "أضف قارئاً يشاركه الجزء",
    /** What follows a share: both read the juz' and move on together, and one «أتممت» is enough. */
    shareExplain: (a: string, b: string, juz: number, number: number) => {
      const next = nextOnWalk(juz, number);
      return `يقرأ \u200E${a}\u200E و\u200E${b}\u200E الجزء ${toWesternDigits(juz)} في الختمة ${toWesternDigits(number)}، ثم الجزء ${toWesternDigits(next.juz)} في الختمة ${toWesternDigits(next.number)}. أيّهما سجّل أنه أتمّه يُحسب الجزء مقروءاً`;
    },
    /** Said before one reader of a shared juz' leaves it. */
    leavesAlone: (name: string) => `سيقرأ ${name} الجزء وحده`,
    /** After `leavesAlone`, what else a change to one reader of a shared juz' does. */
    freeThisStaysShared: "يبقى في الختمة.",
    freeThisStaysSharedMe: "تبقى في الختمة.",
    removeBodyShared: "تبقى قراءته اليوم كما هي.",
    stopReadingHintShared: "تبقى منظّم الختمة.",
    /** Above the list once a juz' is shared: «42 قارئاً، 12 جزءاً مشتركاً». */
    sharedCount: (readers: number, shared: number) =>
      `${counted(readers, {
        one: "قارئ واحد",
        two: "قارئان",
        few: "قرّاء",
        many: "قارئاً",
      })}، ${counted(shared, {
        one: "جزء واحد مشترك",
        two: "جزءان مشتركان",
        few: "أجزاء مشتركة",
        many: "جزءاً مشتركاً",
      })}`,
    noReader: "بلا قارئ",
    readerTitle: (juz: number) => `قارئ الجزء ${toWesternDigits(juz)}`,
    walk: (juz: number, number: number) => {
      const next = nextOnWalk(juz, number);
      return `يقرأ الجزء ${toWesternDigits(juz)} في الختمة ${toWesternDigits(number)}، ثم ${toWesternDigits(next.juz)} في الختمة ${toWesternDigits(next.number)}، وهكذا.`;
    },
    moveLabel: "انقله إلى الجزء",
    moveOption: (juz: number, other: string | null) =>
      `الجزء ${toWesternDigits(juz)}${other ? ` · سيتبادل مع ${other}` : ""}`,
    swapsWith: (name: string) => `سيتبادل مع ${name}`,
    swapsWithMe: "سيتبادل معي",
    move: "انقله",
    giveMore: "أعطه جزءاً آخر",
    giveMoreHint: (juz: number) =>
      `يقرأ معه الجزء ${toWesternDigits(juz)} كل يوم`,
    rename: "غيّر الاسم",
    renameOf: (name: string) => `غيّر اسم ${name}`,
    renameTitle: "غيّر الاسم",
    renameSave: "احفظ الاسم",
    remove: "أزله من الختمة",
    freeThis: (juz: number) => `أخلِ الجزء ${toWesternDigits(juz)}`,
    freeThisHint: "يبقى في الختمة، ويصبح هذا الجزء بلا قارئ.",
    freeThisHintMe: "تبقى في الختمة، ويصبح هذا الجزء بلا قارئ.",
    stopReading: "لن أقرأ جزءاً",
    stopReadingHint: "تبقى منظّم الختمة، ويصبح جزؤك بلا قارئ.",
    orGiveTo: "أو أعطه لمن في الختمة",
    removeTitle: (name: string) => `أزل ${name} من الختمة؟`,
    removeBody: "يصبح جزؤه بلا قارئ، وتبقى قراءته اليوم كما هي.",
    removeConfirm: "نعم، أزله",
    cancel: "تراجع",
    peopleErrors: {
      not_found: "لم نجد هذا الشخص أو هذا الجزء. أعد تحميل الصفحة.",
      is_me: "لا يمكن إزالة منظّم الختمة منها.",
      is_organizer: "هذا الشخص يدير الختمة، ولا يغيّر مكانه فيها إلا صاحبها.",
      juz_taken: "هذا الجزء له قارئ الآن.",
      too_many: "لا يمكنه أن يقرأ أكثر من هذا.",
      bad_name: "اكتب اسم الشخص.",
      shared: "انقل القارئ إلى جزء بلا قارئ.",
    } as Record<string, string>,
    // Saved participants and pool members
    savedFrom: "من ختمات سابقة",
    savedTitle: "من ختمات سابقة",
    savedHint: "اختر من أضفتَهم من قبل.",
    savedInKhatma: "في الختمة",
    savedErrors: {
      no_free_juz: "الأجزاء الثلاثون كلها لها قرّاء.",
      juz_taken: "هذا الجزء له قارئ. حاول مرة أخرى.",
      already_added: "هذا الشخص مضاف في الختمة.",
      not_found: "لم نجد هذا الشخص. أعد تحميل الصفحة.",
    } as Record<string, string>,
    savedManyHint: "حدّد من تريد إضافتهم، ويأخذ كلٌّ منهم أول جزء بلا قارئ.",
    /** Every juz' has a reader and sharing is open: the ones added share ajza'. */
    savedShareHint:
      "لكل جزء قارئ الآن. حدّد من تريد إضافتهم، ويشارك كلٌّ منهم قارئاً جزأه، بدءاً من الجزء الأصغر رقماً.",
    savedActive: "يقرأ معك الآن",
    savedPickActive: "حدّد من يقرأ معك الآن",
    /** How many more can be ticked: the ajza' with no reader left. */
    savedRoom: (n: number) =>
      n === 0 ? "لم يبقَ جزء بلا قارئ." : `يتّسع ${forPeople(n)}.`,
    savedAddMany: (n: number) => `أضِف (${toWesternDigits(n)})`,
    savedManyResult: ({
      added,
      noRoom,
      skipped,
    }: {
      added: number;
      noRoom: number;
      /** Already in the khatma, or no longer on the caller's list. */
      skipped: number;
    }) => {
      const people = (n: number) =>
        counted(n, {
          one: "شخصاً واحداً",
          two: "شخصين",
          few: "أشخاص",
          many: "شخصاً",
        });
      const parts = [added > 0 ? `أضفنا ${people(added)}.` : "لم نضف أحداً."];
      if (noRoom > 0) {
        parts.push(`لم يتّسع ${forPeople(noRoom)} لأن الأجزاء اكتملت.`);
      }
      if (skipped > 0) {
        parts.push(
          skipped === 1
            ? `تركنا ${people(1)} لأنه في الختمة أو لم يعد في قائمتك.`
            : `تركنا ${people(skipped)} لأنهم في الختمة أو لم يعودوا في قائمتك.`,
        );
      }
      if (added > 0) {
        parts.push(
          "لتصلهم رسائل الختمة يرسل كلٌّ منهم رسالة الانضمام من رابط المجموعة.",
        );
      }
      return parts.join(" ");
    },
    importTitle: (title: string) => `أضف أعضاء ${title}`,
    importCount: (n: number) =>
      `${counted(n, { one: "عضو واحد", two: "عضوان", few: "أعضاء", many: "عضواً" })}، بالأسماء فقط`,
    importHint: "لا ترى أرقامهم، وكلٌّ منهم ينضمّ بنفسه من رابط الانضمام.",
    /** `shared`: how many of those added share a juz', once every juz' had a reader. */
    importResult: (added: number, skipped: number, shared = 0) => {
      const people = (n: number) =>
        counted(n, {
          one: "شخصاً واحداً",
          two: "شخصين",
          few: "أشخاص",
          many: "شخصاً",
        });
      const parts = [added > 0 ? `أضفنا ${people(added)}.` : "لم نضف أحداً."];
      if (shared > 0) {
        const who = counted(shared, {
          one: "شخص واحد",
          two: "شخصان",
          few: "أشخاص",
          many: "شخصاً",
        });
        parts.push(`يشترك ${who} منهم في جزء مع قارئ آخر، لأن لكل جزء قارئاً.`);
      }
      if (skipped > 0) {
        parts.push(
          `تركنا ${people(skipped)}، لأنهم في الختمة أو لأن الأجزاء اكتملت.`,
        );
      }
      return parts.join(" ");
    },
    importErrors: {
      not_found: "لم نجد تلك الختمة. أعد تحميل الصفحة.",
    } as Record<string, string>,
    // Settings
    pauseHeading: "الإيقاف",
    running: "الختمة تعمل الآن",
    paused: "الختمة موقوفة",
    pauseButton: "أوقف الختمة",
    resumeButton: "أعد تشغيل الختمة",
    pauseConfirmTitle: "أوقف الختمة؟",
    pauseConfirmBody:
      "تتوقف الرسائل عن الجميع، ولا يتقدّم رقم الختمة حتى تعيد تشغيلها.",
    pauseConfirm: "نعم، أوقفها",
    pausedSaved: "أوقفنا الختمة.",
    resumedSaved: "عادت الختمة تعمل.",
    pauseHint: "لا رسائل حتى تعيد تشغيلها، ولا يتقدّم رقم الختمة.",
    pauseDates: "أوقف في أيام محددة",
    pauseDatesHint: "يوم الإيقاف بلا رسائل، ولا يتقدّم رقم الختمة.",
    addDate: "+ تاريخ",
    removeDate: (date: string) => `احذف ${date}`,
    pickDateTitle: "اختر يوماً للإيقاف",
    noUpcoming: "لا توجد أيام قراءة قادمة.",
    messagesHeading: "الرسائل",
    messagesHint: (from: string, to: string) =>
      `بتوقيت الختمة، بين ${from} و${to}.`,
    messageNames: {
      dayAt: "رسالة الجزء مع الأزرار",
      reminder: "تذكير لمن لم يُتمّ",
      unread: "الأجزاء غير المقروءة (لي)",
      summary: "ملخّص اليوم (لي)",
    },
    timeLabel: "الوقت",
    atDayStart: "عند بداية اليوم (12 ص)",
    lateTapLabel: "احتساب «أتممت» بعد منتصف الليل",
    lateTapHint:
      "من أتمّ جزء الأمس خلال هذه المدة يُحتسب له، ولا يؤثر ذلك في جزء اليوم.",
    lateTapMinutes: (minutes: number) => `${toWesternDigits(minutes)} دقيقة`,
    lateTapHours: (hours: number) =>
      hours === 0
        ? "لا يُحتسب"
        : hours === 1
          ? "ساعة واحدة"
          : hours === 2
            ? "ساعتان"
            : `${toWesternDigits(hours)} ${hours <= 10 ? "ساعات" : "ساعة"}`,
    missStopLabel: "إيقاف رسائل من لم يقرأ جزأه مرات متتالية",
    missStopHint:
      "إذا لم يقرأ أحدٌ جزأه هذا العدد من المرات متتالية، توقفت رسائل الختمة إليه، ونرسل إليه تنبيهاً في كلٍّ من المرتين اللتين قبلها. لا نوقفها قبل أن نرسل إليه تنبيهاً، وإن تعذّر ذلك أخبرناك. تعيد رسائله من «المشاركون»، ومن له أكثر من جزء يُعدّ له كل يوم قراءة مرة واحدة.",
    missStopOption: (n: number) =>
      n === 0
        ? "لا توقف"
        : counted(n, {
            one: "مرة واحدة",
            two: "مرتين",
            few: "مرات",
            many: "مرة",
          }),
    locked: "هذه الرسالة لا يمكن إيقافها.",
    saveTimes: "احفظ",
    detailsHeading: "الختمة",
    nameLabel: "اسم الختمة",
    timeZoneLabel: "التوقيت",
    timeZoneHint: "كل الأوقات بهذا التوقيت.",
  },
  publicStatus: {
    // The organizer's settings
    heading: "رابط المتابعة العام",
    hint: "صفحة يفتحها أي أحد معه الرابط دون تسجيل دخول، فيرى كم جزءاً قُرئ اليوم. لا تُظهر أسماء القرّاء ولا أرقامهم.",
    hintNames:
      "صفحة يفتحها أي أحد معه الرابط دون تسجيل دخول، فيرى كم جزءاً قُرئ اليوم ومن يقرأ كل جزء. لا تُظهر أرقام القرّاء.",
    names: "أظهر أسماء القرّاء",
    namesHint:
      "يرى كل من معه الرابط اسم قارئ كل جزء كما كتبته أنت، ولا يرى رقمه.",
    namesOn: "تظهر الأسماء الآن في الرابط خلال دقيقتين.",
    namesOff: "أخفينا الأسماء. تختفي من الرابط خلال دقيقتين.",
    turnOn: "أنشئ الرابط",
    linkLabel: "رابط المتابعة",
    copy: "انسخ الرابط",
    copied: "نسخنا الرابط.",
    renew: "رابط جديد",
    renewHint:
      "إن وصل الرابط إلى من لا تريد، أنشئ رابطاً جديداً: يتوقف القديم خلال دقيقتين.",
    renewed: "أنشأنا رابطاً جديداً. يتوقف القديم خلال دقيقتين.",
    turnOff: "أوقف الرابط",
    turnedOff: "أوقفنا الرابط. يتوقف خلال دقيقتين.",
    // The public page
    pageLabel: "متابعة الختمة",
    readOnly: "صفحة للمتابعة فقط، تُحدَّث كل دقيقة.",
    loading: "نحمّل حالة الختمة…",
    notFound:
      "هذا الرابط لا يعمل. ربما أوقفه منظّم الختمة أو استبدله برابط جديد.",
    rateLimited: "طلبات كثيرة في وقت قصير. حاول بعد دقيقة.",
    unavailable: "تعذّر عرض الختمة الآن. حاول بعد قليل.",
    notStarted: "لم تبدأ الختمة بعد.",
    noDayToday: "لا قراءة اليوم.",
    paused: "الختمة موقوفة الآن.",
    archived: "انتهت هذه الختمة.",
    nextOn: (number: number, date: string, time: string) =>
      `التالي: الختمة ${toWesternDigits(number)} · ${date} ${time}`,
    completedDays: (n: number) =>
      `الختمات المكتملة حتى الآن: ${toWesternDigits(n)}`,
  },
  share: {
    inviteButton: "ادعُ أحبابك",
    remindButton: "ذكّر المجموعة",
    inviteTitle: "ادعُ أحبابك",
    createdTitle: "تمّ إنشاء الختمة. ادعُ أحبابك",
    remindTitle: "ذكّر المجموعة",
    previewHint: "هذه الرسالة التي ستُرسل:",
    remindNote: "الرسالة لا تذكر أسماء أحد",
    send: "أرسل على واتساب",
    done: "تمّ",
    preparing: "جارٍ تجهيز رابطك",
    error: commonErrors.network,
  },
  messages: {
    invite: (name: string, url: string) =>
      `السلام عليكم 🤍\nانضم إلينا في «${name}». نختم القرآن معاً، وكل واحد يأخذ جزءاً واحداً في كل مرة.\nاضغط هنا: ${url}`,
    remindCount: (n: number, digits: string) =>
      n === 1
        ? "بقي جزء واحد"
        : n === 2
          ? "بقي جزءان"
          : n <= 10
            ? `بقي ${digits} أجزاء`
            : `بقي ${digits} جزءاً`,
    remind: (name: string, remaining: string, until: string | null) =>
      `السلام عليكم 🤍\n«${name}»: ${remaining}${until ? ` حتى ${until}` : ""}.`,
    remindOpen: (list: string) => `الأجزاء المتاحة: ${list}`,
    remindLink: (url: string) => `خذ جزءاً من هنا: ${url}`,
  },
  signOut: {
    confirmTitle: "تسجيل دخول لم تقم به؟",
    confirmBody:
      "سنسجّل الخروج من كل الأجهزة المسجّلة برقمك، فلا يبقى لأحد غيرك دخول إلى حسابك. تستطيع الدخول من جديد متى شئت.",
    confirm: "نعم، سجّل الخروج",
    kept: "سجّلنا خروج الأجهزة الأخرى. هذا الجهاز ما زال مسجّلاً.",
    all: "سجّلنا خروجك من كل الأجهزة.",
    owner: "سجّلنا خروج كل أجهزة صاحب الرقم.",
    invalid: "هذا الرابط لم يعد صالحاً.",
    error: commonErrors.network,
    retry: "حاول مرة أخرى",
  },
  settings: {
    themeHeading: "المظهر",
    themeHint: "يُحفظ على هذا الجهاز فقط.",
    helpHeading: "المساعدة",
    helpHint: "اكتب لنا أو سجّل رسالة صوتية، وسنرد عليك هنا في وِردك.",
    helpButton: "راسل فريق وِردك",
    themes: {
      system: "تلقائي",
      light: "فاتح",
      dark: "داكن",
    },
    themeSubtitles: {
      system: "يتبع إعداد جهازك",
    } as Record<string, string>,
    nameLabel: "اسمك",
    save: "احفظ الاسم",
    saving: "جارٍ الحفظ",
    saved: "تمّ حفظ الاسم",
    numberLabel: "رقمك",
    devicesHeading: "الأجهزة المسجّلة",
    thisDevice: "هذا الجهاز",
    lastUsed: (date: string) => `آخر استخدام: ${date}`,
    signOut: "تسجيل خروج",
    signOutOthers: "تسجيل الخروج من كل الأجهزة الأخرى",
    signedOutOthers: "سجّلنا خروج الأجهزة الأخرى.",
    signedOutOne: "سجّلنا خروج ذلك الجهاز.",
    numbers: "أرقامي",
    savedHeading: "مشاركوني",
    savedHint: "من أضفتَهم إلى ختماتك بالتناوب. تجدهم عند إضافة قارئ جديد.",
    savedHidden: "مخفي",
    savedRemove: "احذف",
    savedRemoveLabel: (name: string) => `احذف ${name}`,
    savedRemoveTitle: (name: string) => `احذف ${name} من مشاركيك؟`,
    savedRemoveBody:
      "يبقى في الختمات التي هو فيها الآن. فقط لا يظهر في قائمتك بعد اليوم.",
    savedRemoveConfirm: "نعم، احذفه",
    savedRemoveCancel: "تراجع",
    savedErrors: {
      not_found: "لم نجد هذا الشخص. أعد تحميل الصفحة.",
    } as Record<string, string>,
    /** Whole juz' read: `جزءاً واحداً`, `جزأين`, `4 أجزاء`, `12 جزءاً`. */
    juzRead: (n: number) =>
      `قرأتَ ${counted(n, {
        one: "جزءاً واحداً",
        two: "جزأين",
        few: "أجزاء",
        many: "جزءاً",
      })}`,
    noJuzYet: "لم تُتمّ جزءاً بعد",
    /** Consecutive weeks with a finish, 2 or more. */
    weekStreak: (n: number) => {
      const digits = toWesternDigits(n);
      if (n === 1) return "أسبوع واحد تقرأ فيه";
      if (n === 2) return "أسبوعين متتاليين تقرأ فيهما";
      return n <= 10
        ? `${digits} أسابيع متتالية تقرأ فيها`
        : `${digits} أسبوعاً متتالياً تقرأ فيه`;
    },
    pushHeading: "الإشعارات على هذا الجهاز",
    pushLabel: "إشعارات هذا الجهاز",
    pushInstallHint:
      "على الآيفون تصلك الإشعارات بعد إضافة وِردك إلى الشاشة الرئيسية.",
    pushInstall: "أرني خطوات الإضافة",
    pushUnsupported: "هذا المتصفح لا يدعم الإشعارات.",
    pushBlocked:
      "الإشعارات محظورة لوِردك في إعدادات المتصفح. اسمح بها من هناك لتصلك.",
    signedOutPrompt:
      "لا يوجد حساب مسجّل على هذا الجهاز. ابدأ ختمة أو انضم إلى ختمة، وسنتحقق من رقمك عبر واتساب.",
    errors: {
      invalid_name: "لم نستطع قبول هذا الاسم. اكتب اسماً قصيراً بحروف عادية.",
      maintenance: "وِردك في صيانة قصيرة الآن. احفظ اسمك بعد قليل بإذن الله.",
      rate_limited:
        "غيّرتَ اسمك مرات كثيرة في وقت قصير. انتظر قليلاً ثم حاول مرة أخرى.",
      network: commonErrors.network,
    },
  },
  celebration: {
    title: "ختمنا القرآن معاً",
    subtitle: (name: string, round: string) =>
      `الحمد لله، ${name}، الختمة ${round}`,
    participants: (n: string) => `شارك فيها ${n} من أحبابك`,
    share: "شارك الفرحة على واتساب",
    shareMessage: (round: string) =>
      `الحمد لله، ختمنا القرآن معاً للمرة ${round} 🤍\nتقبّل الله منا ومنكم.`,
    continue: "تابع إلى الختمة",
    duas: DUAS,
  },
} as const;

export const t = ar;
