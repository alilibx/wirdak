# WhatsApp templates for rotating khatmas

The templates for messages Wirdak starts to a rota member or organizer, submitted to the "Wirdak" messaging account of the Manzilo business. Production and staging share them. The code is in `convex/lib/rotaTemplates.ts` (members) and `convex/lib/whatsappTemplates.ts` (`NOTE_TEMPLATES`, organizers).

## Rules for every template

- **Category:** UTILITY. **Language:** `ar`.
- Plain status updates only: no prayers, questions, invitations or footers. Meta read every one of those as MARKETING in the first rounds (see `docs/superpowers/specs/2026-10-29-wirdak-whatsapp-templates-design.md`, section 3.3). If Meta approves one as MARKETING anyway, reword it and submit it under a new name (a deleted template's name stays taken). Don't send it as marketing.
- **Link tracking off** on every URL button, so invite codes don't pass through Meta's tracker.
- The dua is never in a template. It goes out as free-form text inside the 24-hour window, or behind the «دعاء الختم» button of `wirdak_rota_complete`.
- Header: text, `{{1}}` = the khatma's title as the app shows it (at most 60 characters). Sample: `ختمة العائلة`.
- Quick-reply buttons carry a payload per send (`r1|<p or s>|<action>|<dayId>|<participantId>`), so their labels are fixed here and the payloads are not part of the submission.
- A body can't end with a placeholder, even with a full stop after it, so real words follow the last `{{n}}`.
- `wirdak_rota_juz`, `wirdak_rota_assigned` and `wirdak_rota_covered` were moved to MARKETING on review, so their `_v2` templates replace them. Never send the originals.
- Sample values are the examples Meta asks for.
- Numbers are Western digits (`5`, `30`), never Eastern Arabic (`٥`, `٣٠`). The approved `wirdak_rota_summary` still has `٣٠` in its fixed text, so it reads «24 من ٣٠» for good: `wirdak_rota_summary_v2` (the same body with `30`) was approved as MARKETING, so the code stays on the original.
- `wirdak_rota_juz_v3` (one juz') and `wirdak_rota_juz_many` (two or more) are superseded and never sent: the code has no path to them, whether or not Meta approves them.
- Since November 2026, Meta moves every new template on this account from UTILITY to MARKETING within minutes (`previous_category: UTILITY`): `wirdak_rota_juz_v3`, `wirdak_rota_juz_many`, `wirdak_rota_summary_v2`, `wirdak_rota_summary_v3`, `wirdak_rota_juz_dated` and `wirdak_rota_miss_warning`. `wirdak_rota_summary_v2`'s body matches the UTILITY `wirdak_rota_summary` except for one digit, so rewording doesn't help. The way forward is an appeal of the category in WhatsApp Manager. Never send a MARKETING template for these messages.
- `wirdak_rota_juz_dated` (approved as MARKETING on 2026-11-30, so its switch stays off) would replace `wirdak_rota_juz_v2`. It is `_v2`'s status-update wording with the reading day's date, and says «ليوم» rather than «اليوم» because a late-window day's message can go out after midnight: `{{1}}` is the weekday, day and month as the web app writes them (`الأحد 29 نوفمبر`), `{{2}}` the juz' phrase, as in `_v2`, so one template covers any number of ajza'. Inside the 24-hour window the free-form text already names the date. Outside it, `_v2` keeps sending until the admin setting `rotaDatedJuzTemplateOn` (الختمة بالتناوب → قوالب واتساب, off by default) is turned on, which moves the template send to the dated template without a deploy. Turn it on only after Meta approves it as UTILITY. If a dated send is refused anyway, `_v2` goes instead, so the day's message isn't lost.

## Messages to members

All have header `{{1}}` and quick-reply buttons only.

| Name | Body | Body samples | Buttons |
| --- | --- | --- | --- |
| `wirdak_rota_juz_v2` | `تحديث على قراءتك اليوم في الختمة {{1}}: المسجَّل لك {{2}} من هذه الختمة.` | `3`, `الجزآن 5 و6` | «أتممت», «ليس بعد» |
| `wirdak_rota_juz_v3` (MARKETING, never sent) | `السلام عليكم، جزؤكم اليوم هو {{1}}. انقروا «أتممت» بعد القراءة.` | `4` | «أتممت», «ليس بعد» |
| `wirdak_rota_juz_many` (MARKETING, never sent) | `السلام عليكم، أجزاؤكم اليوم هي {{1}}. انقروا «أتممت» بعد القراءة.` | `4 و5` | «أتممت», «ليس بعد» |
| `wirdak_rota_juz_dated` (MARKETING, 2026-11-30; not sent) | `تحديث على قراءتك ليوم {{1}}: المسجَّل لك {{2}} من هذه الختمة.` | `الأحد 29 نوفمبر`, `الجزآن 5 و6` | «أتممت», «ليس بعد» |
| `wirdak_rota_reminder` | `تذكير بقراءتك اليوم: لم تُسجَّل بعد قراءة {{1}} في هذه الختمة.` | `الجزأين 5 و6` | «أتممت», «ليس بعد» |
| `wirdak_rota_assigned_v2` | `تحديث على قراءتك: سُجِّلت لك قراءة {{1}} في الختمة {{2}} لهذا اليوم.` | `الأجزاء 3، 5 و6`, `7` | «أتممت», «ليس بعد» |
| `wirdak_rota_covered_v2` | `تحديث على قراءتك: سُجِّلت اليوم قراءة {{1}} باسم قارئ آخر في هذه الختمة.` | `الجزء 26` | none |
| `wirdak_rota_complete` | `تحديث على الختمة: اكتملت قراءة الأجزاء الثلاثين في الختمة {{1}} لهذا اليوم.` | `30` | «دعاء الختم» |
| `wirdak_rota_cycle` | `تحديث على قراءتك: أكملت ثلاثين جزءاً في ثلاثين ختمة، أي القرآن كاملاً.` | none | none |
| `wirdak_rota_miss_warning` (MARKETING, 2026-11-30; not sent) | `تحديث على قراءتك: لم تُسجَّل لك قراءة آخر {{1}} في هذه الختمة، وتتوقف رسائلها إليك عند {{2}} دون قراءة.` | `3 مرات`, `5 مرات متتالية` | none |

`wirdak_rota_miss_warning` warns a reader whose juz' went unread on several reading days in a row, at two and at one before the khatma's stop count (5 unless the organizer chose another). Its parameters carry their nouns, so the count agrees whatever it is: `{{1}}` is `مرة`, `مرتين`, `3 مرات` or `11 مرة`, and `{{2}}` is `مرتين متتاليتين`, `5 مرات متتالية` or `14 مرة متتالية`. Inside the 24-hour window the warning goes as free-form text with the same body, except the last one, which ends «وتتوقف رسائلها إليك إن لم تُسجَّل قراءتك القادمة.» Until Meta approves the template, a warning outside the window is dropped. Nobody is stopped before a warning of the streak actually reached WhatsApp: past the stop count the warnings go on, each with `{{2}}` one more than `{{1}}` (the next miss stops), and the miss after one that went stops the messages. When a warning can't go (outside the window with the template off, or a failed send), the organizers are told once a streak so they can reach the reader. Only a juz' a message actually told the reader of (the juz' message, a reassignment, the reminder or a welcome) can count as missed. Once it's approved as UTILITY, an admin turns on `rotaMissWarningTemplateOn` (admin settings, «الأجزاء غير المقروءة») and the template sends, with no deploy.

The juz' text is `الجزء 26` for one juz', `الجزآن 5 و6` for two and `الأجزاء 3، 5 و6` for three or more. It is the subject of `wirdak_rota_juz_v2` and `wirdak_rota_juz_dated` only. Everywhere else it follows the noun «قراءة» (the singular feminine subject, so the verb never has to agree with a plural), so it is genitive: the same except `الجزأين 5 و6` for two. This applies to `wirdak_rota_unread` too.

For a juz' two readers share, the juz' phrase may carry a partner note right after its number, such as «الجزء 26 (مشترك مع فلان)»; it is still one parameter, so no template changes. The free-form juz' text inside the window carries it the same way («جزؤكم ليوم الأحد 29 نوفمبر هو 26 (مشترك مع فلان)»), and so does the juz' phrase of `wirdak_rota_juz_dated` (`juzPhrase` with partners).

## Messages to the organizer

Header `{{1}}` and one URL button, «افتح الختمة», to `https://wirdak.app/{{1}}` (button sample: `j/AB12CD`; staging sends `stg/j/<code>`).

| Name | Body | Body samples |
| --- | --- | --- |
| `wirdak_rota_unread` | `تحديث على الختمة التي تنظّمها: لم تُسجَّل بعد قراءة {{1}} في ختمة اليوم.` | `الجزأين 5 و6` |
| `wirdak_rota_summary` | `تحديث على الختمة التي تنظّمها: تمّت قراءة {{1}} من ٣٠ جزءاً اليوم.` | `24` |
| `wirdak_rota_summary_v2` (MARKETING; not sent) | `تحديث على الختمة التي تنظّمها: تمّت قراءة {{1}} من 30 جزءاً اليوم.` | `24` |
| `wirdak_rota_join_request` | `تحديث على الختمة التي تنظّمها: وصل من {{1}} طلب انضمام جديد.` | `أحمد` |

The organizer notes `rotaMissWarned` (a reader's first miss warning that went out: «لم يقرأ فلان جزأه 3 مرات متتالية، وأرسلنا إليه تنبيهاً.»), `rotaMissUnwarned` (one that couldn't: «لم يقرأ فلان جزأه 3 مرات متتالية، ولم نستطع تنبيهه على واتساب. تواصل معه.»), `rotaMissStopped` (their messages stopped: «أوقفنا رسائل الختمة إلى فلان لأنه لم يقرأ جزأه 5 مرات متتالية.»), `rotaStopped`, the old silence rule's `rotaSilent` and `rotaSilenced` (no longer sent; stored ones keep their text), and `rotaEnabled` (the note that tells someone rotating khatmas are on for them, an announcement Meta would read as marketing), have no template: in-app and push only.
