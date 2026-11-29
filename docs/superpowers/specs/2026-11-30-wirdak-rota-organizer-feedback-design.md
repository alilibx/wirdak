# Rota organizer feedback, 2026-11-29

Four notes from an organizer of a rotating khatma, clarified with Ali on 2026-11-30. Each ships as its own PR.

| Note | Linear | Branch |
| --- | --- | --- |
| 1. Show ajza' whose reader hasn't joined | ADA-387 | `feat/ada-387-not-joined-tiles` |
| 2. Weekday and date in the daily juz' message | ADA-386 | `feat/ada-386-dated-juz-message` |
| 3. A pause control that reads right | ADA-385 | `feat/ada-385-pause-control` |
| 4. Stop messages after N unread ajza' in a row | ADA-388 | `feat/ada-388-missed-ajza-stop` |

The new WhatsApp templates were submitted on 2026-11-30 and approved as MARKETING; appealing the category is Ali's task (ADA-389).

## 1. Not-joined ajza' on the day grid (ADA-387)

**Why.** Someone added to a rota khatma gets no WhatsApp message until they send the join message themselves. Their juz' then goes unread every day, and the organizer can't see that from the day's grid. The organizer read the yellow «أُسند» key as "assigned but not done" and expected these ajza' to stand out.

**What.**

- A fourth tile state, `notJoined`: the juz' isn't done, and the person who reads it today hasn't joined (`joinedAt` is null and they aren't removed). For a shared juz' that wasn't reassigned, it applies when either reader hasn't joined.
- Precedence: `done` > `notJoined` > `reassigned` > `unread`. A juz' reassigned to someone who hasn't joined is `notJoined`, the more useful thing to know.
- Its own colour, distinct from saffron (`reassigned`) and green (`done`), in both themes, and its own legend entry «لم ينضمّ». The day card's strip uses the same colour.
- The tile's sheet names who hasn't joined and offers «أرسل له رسالة الانضمام». It opens WhatsApp with the join message to that person (the same `waLink` + `t.rota.shareMessage` as `JoinChip`). For the organizer themselves, it opens the join link, as `JoinChip` does. With no phone (imported from a pool, `phoneHidden`) or no join link, the sheet says they haven't joined and shows no button.
- The sheet keeps every other action: give it to someone, read it myself, mark done.
- Phones in `TodayView` follow the same rule as the People view: whoever may see the People view's phones sees them here; everyone else gets null.

**Not in scope.** Readers who stopped messages themselves or were stopped by note 4. Their tag stays in the People list.

## 2. Weekday and date in the daily juz' message (ADA-386)

**Why.** Readers asked which day a message is for.

**What.**

- The free-form juz' text names the day: «السلام عليكم، جزؤكم ليوم الأحد 29 نوفمبر هو 4. انقروا «أتممت» بعد القراءة.» It says «ليوم», not «اليوم», because a late-window day's message can go out after midnight. The plural form follows the same pattern. The no-greeting form after the welcome too.
- The date is the reading day's calendar date (`rotaDays.date`), formatted on the server: weekday, day in Western digits, and the Gregorian month name as the web app's `formatIsoDate` writes it (`Intl` `ar`, which gives «نوفمبر»). If the Convex runtime's `Intl` doesn't give that reliably, use fixed arrays like `weekdayText` does.
- A new template, `wirdak_rota_juz_dated`, in `wirdak_rota_juz_v2`'s status-update wording, because Meta moved the greeting wording (`wirdak_rota_juz_v3`) to MARKETING: «تحديث على قراءتك ليوم {{1}}: المسجَّل لك {{2}} من هذه الختمة.», `{{1}}` = the date and `{{2}}` = the juz' phrase, so one template covers any count. Meta approved it as MARKETING too (2026-11-30), so it isn't sent until a category appeal succeeds (ADA-389).
- The template send stays on `wirdak_rota_juz_v2`. An admin setting `rotaDatedJuzTemplateOn` (default off) switches it to the dated template once it's UTILITY, with no deploy. If a dated send is refused, `_v2` goes instead.

## 3. Pause control (ADA-385)

**Why.** The switch is labelled «أوقف الختمة الآن» and shows its own state as «مفعّلة» or «متوقفة». While the khatma runs, the row reads «أوقف الختمة الآن · متوقفة», which looks like "the khatma is stopped".

**What.**

- In Settings → «الإيقاف», replace the `SwitchRow` with a status line and one button.
- Running: «الختمة تعمل الآن» and the button «أوقف الختمة». Pressing it asks to confirm in a sheet, because it stops everyone's messages, then calls `setPaused({ paused: true })`.
- Paused: «الختمة موقوفة» and the button «أعد تشغيل الختمة», with no confirmation.
- The hint under it and «أوقف في أيام محددة» stay.

## 4. Stop messages after N unread ajza' in a row (ADA-388)

**Why.** Organizers don't want WhatsApp messages going on and on to someone who stopped reading. They want the reader warned first, and they want to decide when that person comes back, after hearing their excuse.

**What.** This replaces the silence rule in `countSilentDay` (`convex/rotaDays.ts`), where 7 days with no reply stop messages and any reply turns them back on.

- **A miss.** It's counted once per closed day, after the late window, where the silence count runs today. A joined, active, not-stopped reader misses when they had a read that day and it isn't done. These don't count as a miss:
  - a juz' the organizer gave to someone else that day (the holder isn't the reader any more);
  - a shared juz' the partner finished;
  - a juz' the organizer marked done;
  - paused days (no day exists);
  - days that started before they joined.
- **Reset.** A day where all of their reads are done sets the count to 0. A reply alone no longer resets anything.
- **Warnings.** When the count reaches N−2 and N−1 (each only if ≥ 1), the reader gets a warning: free-form text inside the 24-hour window, or the new template `wirdak_rota_miss_warning` outside it. The template only sends when the admin setting `rotaMissWarningTemplateOn` is on (default off until Meta approves it). At the first warning, the organizer recipients for "people" also get a note (reuse `rotaSilent`, reworded to missed ajza').
- **Stop.** At N, `silencedAt` is set. The reader gets nothing more, and the organizers get the `rotaSilenced` note, reworded: «أوقفنا رسائل الختمة إلى فلان لأنه لم يقرأ N أجزاء متتالية.»
- **Back on.** A new organizer action on a person in the People list, «أعد الرسائل إليه», shown when they're silenced. It clears `silencedAt` and the count, and is audited like other organizer people actions. It needs the same permission as other People actions. A message from a silenced reader no longer clears `silencedAt` (`recordReply` in `convex/rotaInbound.ts`). They get «رسائل الختمة متوقفة لك. تواصل مع منظّم الختمة.» instead of the normal reply.
- **Setting.** `missStopCount` per khatma in the rota config, following the `lateTapMs` pattern: an optional override on the khatma, and an admin default `rotaMissStopCount` = 5. Valid values are 2 to 30, or 0 for off (never stop, never warn). The organizer sets it in Settings with a picker. Admins can set it on any khatma through `adminRota`, and change the default in admin settings.
- **Old settings.** `rotaSilenceNoticeDays` and `rotaSilenceStopDays` go away. Existing silenced participants stay silenced and come back through the new button. The `silentDays` field is reused as the miss count, or replaced by a new one with a migration-free default of 0.
- **«إيقاف».** A reader who sends «إيقاف» (`stoppedAt`) still comes back by sending the join message again. That's unchanged.

**Side effect.** A reader who taps «ليس بعد» every day but never reads is now stopped. Under the old rule they never were.

## Approaches considered

- **Note 4, keep both rules.** Running the silence rule beside the miss rule gives two ways to be stopped and two ways back. Every silent day is also a missed day, so the miss rule covers it. Replaced.
- **Note 4, auto-resume on reply.** That keeps today's behaviour but defeats "the organizer decides after hearing the excuse". Dropped.
- **Note 2, change `_v2`'s wording in place.** An approved template can't change its body without review, and a pending edit stops sends. New names instead.
- **Note 1, make the legend chips filters.** It doesn't answer "who hasn't joined" and adds a mode to the grid. A tile state does both.
