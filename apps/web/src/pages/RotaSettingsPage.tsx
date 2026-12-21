import {
  messageTimesError,
  type ReadingDays,
  type RotaMessages,
} from "@convex/lib/rota";
import type { OrganizerAccess } from "@convex/lib/organizerAuth";
import type { SettingsView } from "@convex/lib/rotaOps";
import { localDate } from "@convex/lib/wakingTime";
import { api } from "@convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import { useState, type ReactNode } from "react";
import { Link, Navigate, useParams } from "react-router";
import { Button } from "../components/Button";
import { Sheet } from "../components/Sheet";
import { SwitchRow } from "../components/SwitchRow";
import {
  ArchivedSection,
  ArchiveSection,
} from "../features/khatma/ArchivedActions";
import { CheerField } from "../features/khatma/CheerField";
import { CoOrganizersSection } from "../features/khatma/CoOrganizersSection";
import { DeletingPage, useDeleting } from "../features/khatma/deleting";
import { useRotaBackend } from "../features/rota/backend";
import { DateLine } from "../features/rota/DateLine";
import { firstReadingDay } from "../features/rota/dates";
import { formatIsoDate, formatTime } from "../features/rota/format";
import { ReadingDaysField } from "../features/rota/ReadingDaysField";
import { LateTapField } from "../features/rota/LateTapField";
import { MissStopField } from "../features/rota/MissStopField";
import { PublicLinkSection } from "../features/rota/PublicLinkSection";
import { TimeField } from "../features/rota/TimeField";
import { TransferSection } from "../features/rota/TransferSection";
import { useRotaCall } from "../features/rota/useRotaCall";
import { t } from "../i18n/ar";
import { useSessionToken } from "../lib/session";
import { timeZoneOptions } from "../lib/timeZones";

type SectionId = "pause" | "messages" | "cheer" | "details";
type Feedback = { section: SectionId; kind: "saved" | "error"; text: string };
type Message = "reminder" | "unread" | "summary";

const rotaErrors: Record<string, string> = t.rota.errors;
const MESSAGES: Message[] = ["reminder", "unread", "summary"];
const fieldClass =
  "mt-1.5 min-h-14 w-full rounded-ui border-2 border-field-line bg-field px-4 text-ink";

const khatmaPath = (inviteCode: string) =>
  `/j/${encodeURIComponent(inviteCode)}`;

const sameDays = (a: ReadingDays, b: ReadingDays) =>
  JSON.stringify(a) === JSON.stringify(b);

function Section({
  id,
  heading,
  feedback,
  children,
}: {
  id: SectionId;
  heading: string;
  feedback: Feedback | null;
  children: ReactNode;
}) {
  const own = feedback?.section === id ? feedback : null;
  return (
    <section aria-label={heading} className="mt-8">
      <h2 className="mb-3 text-xl font-semibold">{heading}</h2>
      {children}
      {own?.kind === "error" && (
        <p role="alert" className="mt-3 font-medium text-danger">
          {own.text}
        </p>
      )}
      <p role="status" className="mt-3 font-medium text-green">
        {own?.kind === "saved" ? own.text : ""}
      </p>
    </section>
  );
}

/** The organizer's page of a rotating khatma's settings. */
export function RotaSettingsPage() {
  const { inviteCode = "" } = useParams();
  const backend = useRotaBackend(inviteCode);
  const settings = useQuery(backend.settings, backend.scope);
  const me = useQuery(api.sessions.me, { sessionToken: useSessionToken() });
  const deleting = useDeleting(inviteCode);

  // Deleted from here: the settings are about to turn null, and this page must not show that.
  if (deleting) return <DeletingPage />;
  // Waits for who is looking too, so the new layout's tab opens without this page flashing.
  if (settings === undefined || me === undefined) {
    return (
      <main aria-busy="true" className="mx-auto max-w-xl p-5">
        <p className="py-16 text-center text-xl text-ink-soft">
          {t.common.loading}
        </p>
      </main>
    );
  }
  // Only the organizer has settings.
  if (settings === null) {
    return <Navigate to={khatmaPath(inviteCode)} replace />;
  }
  // The new layout has the settings as a tab of the khatma's page.
  if (me?.rotaNewLayout) {
    return <Navigate to={`${khatmaPath(inviteCode)}?tab=settings`} replace />;
  }
  return (
    <main className="mx-auto max-w-xl p-5">
      <header className="mb-3.5">
        <Link
          to={khatmaPath(inviteCode)}
          className="inline-flex min-h-11 items-center font-medium text-green underline underline-offset-4"
        >
          {t.organizer.back}
        </Link>
      </header>
      <RotaSettingsContent settings={settings} inviteCode={inviteCode} />
    </main>
  );
}

/**
 * A rotating khatma's settings: pausing, the message times, the days and the name. `headingLevel`
 * is for a page that already has its `h1`. The owner (and an admin, whose `access` is the
 * owner's) also gets the owner-only sections: co-organizers, transfer, archive and delete.
 */
export function RotaSettingsContent({
  settings,
  inviteCode,
  headingLevel: Heading = "h1",
  inTab = false,
}: {
  /** `access` says who is looking; an admin's backend gives the owner's (co-organizers spec 4.7). */
  settings: SettingsView & { access: OrganizerAccess };
  inviteCode: string;
  headingLevel?: "h1" | "h2";
  /**
   * Shown as the khatma page's Settings tab: the tab names it, so no heading, and the card of
   * when the khatma starts opens the tab (the page has no Today screen to say it).
   */
  inTab?: boolean;
}) {
  const backend = useRotaBackend(inviteCode);
  const update = useMutation(backend.update);
  const setPaused = useMutation(backend.setPaused);
  const addPauseDate = useMutation(backend.addPauseDate);
  const removePauseDate = useMutation(backend.removePauseDate);
  const [name, setName] = useState(settings.name);
  const [days, setDays] = useState<ReadingDays>(settings.days);
  const [endDate, setEndDate] = useState<string | null>(settings.endDate);
  const [timeZone, setTimeZone] = useState(settings.timeZone);
  // The times and switches are edited here and saved together, so a move that
  // only makes sense with another one (a later reminder and summary) can be made.
  const [messages, setMessages] = useState<RotaMessages>(settings.messages);
  const [lateTapMs, setLateTapMs] = useState(
    settings.lateTap.override ?? settings.lateTap.defaultMs,
  );
  const [missStopCount, setMissStopCount] = useState(
    settings.missStop.override ?? settings.missStop.defaultCount,
  );
  const [addingDate, setAddingDate] = useState(false);
  // Pausing stops everyone's messages, so it asks first; starting again doesn't.
  const [confirmingPause, setConfirmingPause] = useState(false);
  const { busy, error, run: call } = useRotaCall(rotaErrors);
  // Which section the last call was for, and the word of thanks once it went through.
  const [scope, setScope] = useState<{
    section: SectionId;
    saved: string | null;
  } | null>(null);
  const args = backend.authArgs();

  const isOwner = settings.access.owner;
  const paused = settings.pausedAt !== null;
  const { quiet } = settings;
  const earliest = quiet.endHour * 60;
  const latest = quiet.startHour * 60 - 15;

  // A start still ahead moves on to the first reading day of the new days; one behind us stays.
  const start = settings.firstDatePassed
    ? settings.firstDate
    : firstReadingDay(days, settings.firstDate);
  const changes = {
    ...(name.trim() !== settings.name ? { name: name.trim() } : {}),
    ...(!sameDays(days, settings.days)
      ? {
          days,
          ...(start !== settings.firstDate ? { firstDate: start } : {}),
        }
      : {}),
    ...(endDate !== settings.endDate ? { endDate } : {}),
    ...(timeZone !== settings.timeZone ? { timeZone } : {}),
  };
  const changed = Object.keys(changes).length > 0;
  const messagesChanged =
    JSON.stringify(messages) !== JSON.stringify(settings.messages);
  const lateTapChanged =
    lateTapMs !== (settings.lateTap.override ?? settings.lateTap.defaultMs);
  const missStopChanged =
    missStopCount !==
    (settings.missStop.override ?? settings.missStop.defaultCount);
  // An end date behind today would end the khatma for good.
  const today = localDate(Date.now(), settings.timeZone);
  const earliestEnd = start > today ? start : today;

  const feedback: Feedback | null =
    scope === null
      ? null
      : error !== null
        ? { section: scope.section, kind: "error", text: error }
        : scope.saved !== null
          ? { section: scope.section, kind: "saved", text: scope.saved }
          : null;

  /** One call at a time; its result shows under `section`. */
  function run(
    section: SectionId,
    work: () => Promise<{ ok: true } | { error: string }>,
    saved: string | null = null,
  ): Promise<void> {
    setScope({ section, saved: null });
    return call(work, () => setScope({ section, saved }));
  }

  const saveMessages = () =>
    run(
      "messages",
      async () =>
        messageTimesError(messages, quiet.startHour, quiet.endHour)
          ? { error: "invalid_times" }
          : update({
              ...args,
              messages,
              ...(lateTapChanged ? { lateTapMs } : {}),
              ...(missStopChanged ? { missStopCount } : {}),
            }),
      t.organizer.saved,
    );

  const pickPauseDate = (date: string) => {
    setAddingDate(false);
    return run("pause", () => addPauseDate({ ...args, date }));
  };

  // The sheet waits for the answer; a refusal then shows in the pause section.
  const pauseNow = () =>
    run(
      "pause",
      () => setPaused({ ...args, paused: true }),
      t.rota.pausedSaved,
    ).then(() => setConfirmingPause(false));

  const offeredDates = settings.upcoming.filter(
    (date) => !settings.pauseDates.includes(date),
  );

  return (
    <>
      {!inTab && (
        <Heading className="font-display text-4xl leading-tight text-green-deep">
          {t.khatmaSettings.link}
        </Heading>
      )}
      {inTab && !settings.archived && !settings.firstDatePassed && (
        <section
          aria-label={t.rota.startCardHeading}
          className="mt-4 rounded-ui border-2 border-green bg-card p-4"
        >
          <h2 className="text-base font-semibold text-green">
            {t.rota.startCardHeading}
          </h2>
          <p className="mt-1 text-xl leading-relaxed">
            {t.rota.notStarted(
              1,
              formatIsoDate(settings.firstDate),
              formatTime(settings.messages.dayAt),
            )}
          </p>
        </section>
      )}
      {settings.archived && (
        <p
          role="note"
          className="mt-4 rounded-ui border-2 border-line bg-paper-2 p-3 font-medium"
        >
          {t.rota.archivedSettings}
        </p>
      )}

      {/* An archived khatma is read-only: every control below is off. */}
      <fieldset disabled={settings.archived} className="min-w-0">
        <Section id="pause" heading={t.rota.pauseHeading} feedback={feedback}>
          {/* The state in words (and a dot), then the one thing to do about it. */}
          <div className="rounded-ui border-2 border-line bg-card px-4 py-3">
            <p
              aria-live="polite"
              className="flex min-h-11 items-center gap-2.5 font-semibold"
            >
              <span
                aria-hidden="true"
                className={`size-3 shrink-0 rounded-full ${paused ? "bg-saffron" : "bg-green"}`}
              />
              {paused ? t.rota.paused : t.rota.running}
            </p>
            {/* One button for both, so focus comes back to it when the sheet closes. */}
            <Button
              variant={paused ? "primary" : "ghost"}
              className="mt-2"
              disabled={busy}
              onClick={() => {
                if (!paused) return setConfirmingPause(true);
                void run(
                  "pause",
                  () => setPaused({ ...args, paused: false }),
                  t.rota.resumedSaved,
                );
              }}
            >
              {paused ? t.rota.resumeButton : t.rota.pauseButton}
            </Button>
          </div>
          <p className="mt-2 text-ink-soft">{t.rota.pauseHint}</p>

          <h3 className="mt-5 font-medium">{t.rota.pauseDates}</h3>
          <ul className="mt-2 flex flex-wrap gap-2">
            {settings.pauseDates.map((date) => (
              <li key={date}>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={t.rota.removeDate(formatIsoDate(date))}
                  onClick={() =>
                    void run("pause", () => removePauseDate({ ...args, date }))
                  }
                  className="min-h-12 rounded-full border-2 border-saffron bg-saffron-soft px-4 font-medium text-saffron-ink disabled:opacity-50"
                >
                  {formatIsoDate(date)} ×
                </button>
              </li>
            ))}
            <li>
              <button
                type="button"
                disabled={busy}
                onClick={() => setAddingDate(true)}
                className="min-h-12 rounded-full border-2 border-dashed border-green px-4 font-semibold text-green disabled:opacity-50"
              >
                {t.rota.addDate}
              </button>
            </li>
          </ul>
          <p className="mt-2 text-base text-ink-soft">
            {t.rota.pauseDatesHint}
          </p>
        </Section>

        <Section
          id="messages"
          heading={t.rota.messagesHeading}
          feedback={feedback}
        >
          <p className="text-ink-soft">
            {t.rota.messagesHint(formatTime(earliest), formatTime(latest))}
          </p>
          <div className="mt-3 rounded-ui border-2 border-line bg-card px-4 py-3">
            <p className="font-medium">{t.rota.messageNames.dayAt}</p>
            <TimeField
              value={messages.dayAt}
              min={earliest}
              max={latest}
              dayStart
              disabled={busy}
              onChange={(at) => setMessages({ ...messages, dayAt: at })}
            />
            <p className="mt-2 text-base text-ink-soft">{t.rota.locked}</p>
          </div>
          {MESSAGES.map((key) => (
            <div
              key={key}
              className="mt-3 rounded-ui border-2 border-line bg-card px-4 pb-3"
            >
              <SwitchRow
                label={t.rota.messageNames[key]}
                on={messages[key].on}
                disabled={busy}
                onChange={(on) =>
                  setMessages({
                    ...messages,
                    [key]: { ...messages[key], on },
                  })
                }
              />
              <TimeField
                value={messages[key].at}
                min={earliest}
                max={latest}
                disabled={busy}
                onChange={(at) =>
                  setMessages({
                    ...messages,
                    [key]: { ...messages[key], at },
                  })
                }
              />
            </div>
          ))}
          <div className="mt-3 rounded-ui border-2 border-line bg-card px-4 py-3">
            <LateTapField
              value={lateTapMs}
              disabled={busy}
              onChange={setLateTapMs}
            />
            <p className="mt-2 text-base text-ink-soft">{t.rota.lateTapHint}</p>
          </div>
          <div className="mt-3 rounded-ui border-2 border-line bg-card px-4 py-3">
            <MissStopField
              value={missStopCount}
              disabled={busy}
              onChange={setMissStopCount}
            />
            <p className="mt-2 text-base text-ink-soft">
              {t.rota.missStopHint}
            </p>
          </div>
          <div className="mt-4">
            <Button
              disabled={
                busy ||
                (!messagesChanged && !lateTapChanged && !missStopChanged)
              }
              onClick={() => void saveMessages()}
            >
              {t.rota.saveTimes}
            </Button>
          </div>
        </Section>

        <Section id="cheer" heading={t.cheer.heading} feedback={feedback}>
          <CheerField
            setting={settings.cheer}
            disabled={busy}
            hint={t.cheer.rotaHint}
            onSave={(cheer) =>
              void run(
                "cheer",
                () => update({ ...args, cheer }),
                t.organizer.saved,
              )
            }
          />
        </Section>

        <Section
          id="details"
          heading={t.rota.detailsHeading}
          feedback={feedback}
        >
          <label htmlFor="rota-settings-name" className="block font-medium">
            {t.rota.nameLabel}
          </label>
          <input
            id="rota-settings-name"
            type="text"
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
            className={fieldClass}
          />

          <div className="mt-6">
            <ReadingDaysField value={days} onChange={setDays} />
          </div>

          <div className="mt-4 grid gap-2.5">
            <div className="rounded-ui border-2 border-line bg-card px-4 py-3">
              <span className="block text-base text-ink-soft">
                {t.rota.startLabel}
              </span>
              <span className="font-medium">{formatIsoDate(start)}</span>
            </div>
            <DateLine
              label={t.rota.endLabel}
              value={endDate === null ? t.rota.noEnd : formatIsoDate(endDate)}
              inputLabel={t.rota.endDateInput}
              inputValue={endDate ?? ""}
              min={earliestEnd}
              onPick={setEndDate}
              clearLabel={t.rota.noEnd}
            />
          </div>

          <label
            htmlFor="rota-settings-zone"
            className="mt-6 block font-medium"
          >
            {t.rota.timeZoneLabel}
          </label>
          <select
            id="rota-settings-zone"
            value={timeZone}
            onChange={(event) => setTimeZone(event.target.value)}
            className={fieldClass}
          >
            {timeZoneOptions(settings.timeZone).map((zone) => (
              <option key={zone.value} value={zone.value}>
                {zone.label}
              </option>
            ))}
          </select>
          <p className="mt-1 text-base text-ink-soft">{t.rota.timeZoneHint}</p>

          <div className="mt-4">
            <Button
              disabled={busy || !changed || name.trim() === ""}
              onClick={() =>
                void run(
                  "details",
                  () => update({ ...args, ...changes }),
                  t.organizer.saved,
                )
              }
            >
              {t.organizer.save}
            </Button>
          </div>
        </Section>
      </fieldset>

      {/* Outside the fieldset: an archived khatma's link can still be turned off. */}
      <PublicLinkSection inviteCode={inviteCode} archived={settings.archived} />

      {/* Owner only (co-organizers spec 4.4). Each hides itself on a backend without it. */}
      {isOwner && !settings.archived && (
        <>
          <CoOrganizersSection inviteCode={inviteCode} />
          <TransferSection inviteCode={inviteCode} />
        </>
      )}

      {/* Outside the fieldset: an archived khatma can still start again or be deleted. */}
      {isOwner &&
        (settings.archived ? (
          <ArchivedSection
            inviteCode={inviteCode}
            restart={{ days: settings.days, timeZone: settings.timeZone }}
          />
        ) : (
          <ArchiveSection inviteCode={inviteCode} />
        ))}

      {/* Paused meanwhile, by someone else: there is nothing left to confirm. */}
      {confirmingPause && !paused && (
        <Sheet
          title={t.rota.pauseConfirmTitle}
          onClose={() => setConfirmingPause(false)}
        >
          <p className="mt-1 leading-relaxed text-ink-soft">
            {t.rota.pauseConfirmBody}
          </p>
          <div className="mt-5 grid gap-3">
            <Button disabled={busy} onClick={() => void pauseNow()}>
              {t.rota.pauseConfirm}
            </Button>
            <Button variant="ghost" onClick={() => setConfirmingPause(false)}>
              {t.rota.cancel}
            </Button>
          </div>
        </Sheet>
      )}

      {addingDate && (
        <Sheet
          title={t.rota.pickDateTitle}
          onClose={() => setAddingDate(false)}
        >
          {offeredDates.length === 0 ? (
            <p className="text-ink-soft">{t.rota.noUpcoming}</p>
          ) : (
            <ul className="grid gap-2">
              {offeredDates.map((date) => (
                <li key={date}>
                  <button
                    type="button"
                    onClick={() => void pickPauseDate(date)}
                    className="min-h-14 w-full rounded-ui border-2 border-line bg-card px-4 text-start font-medium"
                  >
                    {formatIsoDate(date)}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Sheet>
      )}
    </>
  );
}
