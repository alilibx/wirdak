# Rota: today's khatma on People, and past khatmas, 2026-12-19

Two notes from the organizer of a rotating khatma, agreed with Ali on 2026-12-19 from a mockup. Both ship in one PR.

| Note | Linear |
| --- | --- |
| 1. «المشاركون» shows tomorrow's khatma, not today's | ADA-465 |
| 2. Review yesterday's khatma and earlier ones, and remove them by hand or after a while | ADA-466 |

## 1. Today's khatma on People (ADA-465)

**Why.** The People tab shows the next khatma that hasn't started, because a change there starts from that khatma. Once today's khatma starts, the tab moves on to tomorrow's, and the organizer can't see today's order anywhere but the day's grid.

**What.**

- While today's khatma is open (`currentDay`: the last day, open or dated today), the People tab opens on today's list. A switch at the top, «اليوم · الختمة N» and «القادمة · الختمة N+1», moves to the next khatma, which is the screen as it was.
- Today's list names, for each juz', who reads it today after any reassignment («بدلاً من» its holder), and a shared juz''s second reader on a line of their own. It shows no read state: a co-organizer with People but not Readings doesn't see what was read.
- A reader in today's list opens their person sheet. A note at the top says they read juz' X today, that a change starts from the next khatma, and which ajza' they hold in it. An empty juz' isn't pressed, because its number moves on by tomorrow: adding is on «القادمة». Someone with no juz' in the next khatma isn't pressed either.
- Before khatma 1 and between days there's no switch, only the next khatma.
- The data rides on the People view (`PeopleView.current`), so it has the People permission. Admins get it through the same view.
- The old layout's «اليوم» tab is renamed «القراءة», so «اليوم» isn't both a tab and an option on another tab.

## 2. Past khatmas (ADA-466)

**Why.** Every day and its reads stay in the database, but the Today view only shows the day in progress.

**What.**

- «الختمات السابقة», a button under the day in the Readings tab (old layout) and under the day card (new layout), once setup is done. It lists closed days, newest first, each with its number, date, and «اكتملت» or how many of its ajza' were read. Today's day stays on Today, even after it closes.
- A day opens juz' by juz': who read it, «بدلاً من» its holder when it was given away, a shared juz''s partner (unless it was given away), and «قُرئ» or «لم يُقرأ».
- «احذفها من السجل», a text button under the list, asks first. Keeping it is the main button, and removing is a text link under it. Removing sets `rotaDays.hiddenAt`. The day isn't erased, so the khatma numbers, the miss count and the stats still read it.
- Days older than the admin setting `rotaHistoryDays` (default 90, 1 to 180: the list counts each day's reads, about 30 a day) drop off the list automatically. The list says how long days stay.
- Same permission as Today (Readings). An archived khatma's history is read-only. Admins get it through `adminRota.history`, `historyDay` and `hideHistoryDay`, and an admin removal is audited.

## Approaches considered

- **Erase a removed day.** `rotaDays` numbers the next khatma, and the miss count and stats read past days. Hiding keeps them right with no migration.
- **A cron that deletes old days.** The same problem, for no gain: the list filters by date instead.
- **Today's list read-only, edits only on «القادمة».** Ali asked for today's list to be editable too, with the note that a change starts tomorrow.
