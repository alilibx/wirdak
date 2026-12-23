import type { Id } from "@convex/_generated/dataModel";
import { addDays } from "@convex/lib/rota";
import type { TodayView } from "@convex/lib/rotaOps";
import { localDate } from "@convex/lib/wakingTime";
import { useMutation } from "convex/react";
import { useState } from "react";
import { Button, buttonClass } from "../../components/Button";
import { Sheet } from "../../components/Sheet";
import { WhatsAppIcon } from "../../components/WhatsAppIcon";
import { t } from "../../i18n/ar";
import { toWesternDigits } from "@convex/lib/digits";
import { useRotaBackend } from "./backend";
import { ErrorLine } from "./ErrorLine";
import { HistoryButton } from "./History";
import { joinMessageHref, useEnsureJoinLink } from "./JoinStatus";
import { useRotaCall } from "./useRotaCall";
import { formatIsoDate, formatTime, joinNames } from "./format";

export type Tile = TodayView["tiles"][number];

const todayErrors: Record<string, string> = t.rota.todayErrors;
const swatch = "me-1.5 inline-block size-3 rounded-full align-[-1px]";

const LOOK: Record<Tile["state"], string> = {
  done: "border-green-fill bg-green-fill text-on-green",
  unread: "border-dashed border-dash bg-card text-ink",
  reassigned: "border-saffron bg-saffron-soft text-ink",
  notJoined: "border-invite bg-invite-soft text-ink",
};

const WORD: Record<Tile["state"], string> = {
  done: t.rota.legendDone,
  unread: t.rota.legendUnread,
  reassigned: t.rota.legendReassigned,
  notJoined: t.rota.legendNotJoined,
};

/** Where this device remembers whether the organizer's grid shows names. */
export const GRID_NAMES_KEY = "wirdak.gridNames";

function storedGridNames(): boolean {
  try {
    return localStorage.getItem(GRID_NAMES_KEY) === "1";
  } catch {
    // Private windows can refuse storage: the grid starts without names.
    return false;
  }
}

/** Whether the grid shows each juz''s readers, remembered on this device. Off at first. */
export function useGridNames(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(storedGridNames);
  const set = (next: boolean) => {
    setOn(next);
    try {
      localStorage.setItem(GRID_NAMES_KEY, next ? "1" : "0");
    } catch {
      // Not remembered, but this screen still follows it.
    }
  };
  return [on, set];
}

/**
 * One juz' of the day: its number, and its state as a border and a word for screen readers. With
 * `showNames`, who reads it today, under the number.
 */
export function GridTile({
  tile,
  disabled,
  showNames = false,
  onPress,
}: {
  tile: Tile;
  disabled: boolean;
  showNames?: boolean;
  onPress: () => void;
}) {
  const names = showNames ? tile.names : [];
  const number = (
    <>
      {tile.state === "done" && (
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m5 12.5 4.5 4.5L19 7.5" />
        </svg>
      )}
      {toWesternDigits(tile.juz)}
    </>
  );
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={
        names.length > 0
          ? t.rota.tileLabelNamed(tile.juz, joinNames(names), WORD[tile.state])
          : t.rota.tileLabel(tile.juz, WORD[tile.state])
      }
      onClick={onPress}
      className={`flex min-h-14 items-center justify-center rounded-xl border-2 disabled:cursor-default ${LOOK[tile.state]} ${
        names.length > 0
          ? "flex-col px-1 py-1.5 text-center"
          : "gap-0.5 text-xl font-bold"
      }`}
    >
      {names.length > 0 ? (
        <>
          <span className="flex items-center gap-0.5 text-xl font-bold">
            {number}
          </span>
          <span
            className={`text-sm leading-snug break-words ${tile.state === "done" ? "" : "text-ink-soft"}`}
          >
            {joinNames(names)}
          </span>
        </>
      ) : (
        number
      )}
    </button>
  );
}

/**
 * Who of a juz''s readers hasn't joined, and for each one a button that opens a WhatsApp chat with
 * the join message. They are never the organizers, who run the khatma from here. With no number
 * (imported from a pool khatma, or hidden from this viewer) or no join link, only the line.
 */
function NotJoinedPart({ view, tile }: { view: TodayView; tile: Tile }) {
  const sends = tile.notJoined.flatMap((person) => {
    const href = joinMessageHref({
      ...view.join,
      phone: person.phone,
      isMe: false,
    });
    return href ? [{ person, href }] : [];
  });
  return (
    <>
      <p className="mt-1 font-medium text-ink">
        {t.rota.notJoinedYet(tile.notJoined.map((person) => person.name))}
      </p>
      {sends.length > 0 && (
        <div className="mt-3 grid gap-3">
          {sends.map(({ person, href }) => (
            <a
              key={person.id}
              href={href}
              target="_blank"
              rel="noopener"
              className={buttonClass("whatsapp", "no-underline")}
            >
              <WhatsAppIcon />
              {t.rota.sendJoinTo(person.name)}
            </a>
          ))}
        </div>
      )}
    </>
  );
}

/** «ليس بعد» or nothing yet, as the sheet says it. */
function answerWord(answer: "notYet" | "none"): string {
  return answer === "notYet" ? t.rota.answerNotYet : t.rota.answerNone;
}

/**
 * What the organizer can do with one juz' of today: who reads it, give it away, or record it. A
 * shared juz' names both readers, with each one's answer, and once done, who finished it first.
 */
export function TileSheet({
  inviteCode,
  view,
  tile,
  onClose,
}: {
  inviteCode: string;
  view: TodayView;
  tile: Tile;
  onClose: () => void;
}) {
  const backend = useRotaBackend(inviteCode);
  const reassign = useMutation(backend.reassign);
  const markDone = useMutation(backend.markDone);
  const markNotDone = useMutation(backend.markNotDone);
  const [picking, setPicking] = useState(false);
  const { busy, error, run } = useRotaCall(todayErrors);
  const me = view.participants.find((p) => p.isMe);
  const args = backend.authArgs();
  // A khatma made before join links has none until it is drawn: only People may draw it, and
  // only they get phones, so a tile with no number to send to never asks.
  useEnsureJoinLink(
    inviteCode,
    tile.state === "notJoined" &&
      !view.archived &&
      tile.notJoined.some((p) => p.phone !== null)
      ? view.join.joinLink
      : undefined,
  );

  const give = (participantId: Id<"rotaParticipants">) =>
    run(
      () => reassign({ ...args, readId: tile.readId, participantId }),
      onClose,
    );

  if (tile.state === "done") {
    return (
      <Sheet title={t.rota.doneTitle(tile.juz)} onClose={onClose}>
        {tile.partnerName !== null ? (
          <>
            <p className="text-ink-soft">
              {t.rota.holders(tile.holderName ?? "", tile.partnerName)}
            </p>
            {tile.doneByName !== null ? (
              <p className="mt-1 text-ink-soft">
                {t.rota.doneBy(tile.doneByName)}
              </p>
            ) : (
              // Handed to someone else for the day, who read it alone.
              tile.readerName !== null &&
              tile.readerName !== tile.holderName && (
                <p className="mt-1 text-ink-soft">
                  {t.rota.readBy(tile.readerName)}
                </p>
              )
            )}
          </>
        ) : (
          tile.readerName && (
            <p className="text-ink-soft">{t.rota.readBy(tile.readerName)}</p>
          )
        )}
        <div className="mt-4">
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() =>
              void run(
                () => markNotDone({ ...args, readId: tile.readId }),
                onClose,
              )
            }
          >
            {t.rota.undoDone}
          </Button>
        </div>
        <ErrorLine error={error} />
      </Sheet>
    );
  }

  if (picking) {
    return (
      <Sheet title={t.rota.pickTitle(tile.juz)} onClose={onClose}>
        <ul className="grid gap-2">
          {view.participants.map((person) => (
            <li key={person.id}>
              <button
                type="button"
                disabled={busy || person.id === tile.readerId}
                onClick={() => void give(person.id)}
                className="flex min-h-14 w-full items-center justify-between gap-3 rounded-ui border-2 border-line bg-card px-4 text-start disabled:opacity-60"
              >
                <span className="font-medium">
                  {person.isMe ? t.rota.me : person.name}
                </span>
                <span className="text-base text-ink-soft">
                  {person.id === tile.readerId
                    ? t.rota.readingIt
                    : person.doneToday
                      ? t.rota.finishedToday
                      : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <ErrorLine error={error} />
        <div className="mt-4">
          <Button variant="ghost" onClick={() => setPicking(false)}>
            {t.rota.back}
          </Button>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet title={t.rota.unreadTitle(tile.juz)} onClose={onClose}>
      {tile.partnerName !== null ? (
        <p className="text-ink-soft">
          {t.rota.holders(tile.holderName ?? "", tile.partnerName)}
        </p>
      ) : (
        tile.holderName && (
          <p className="text-ink-soft">{t.rota.holder(tile.holderName)}</p>
        )
      )}
      {/* A not-joined juz' may have been given away too: it then names its reader now. */}
      {(tile.state === "reassigned" ||
        (tile.state === "notJoined" && tile.givenAway)) &&
        tile.readerName && (
          <p className="mt-1 text-ink-soft">
            {t.rota.readerNow(tile.readerName)}
          </p>
        )}
      {tile.partnerName !== null ? (
        <>
          {tile.answer !== null && tile.readerName && (
            <p className="mt-1 text-ink-soft">
              {t.rota.answerOf(tile.readerName, tile.answer)}
            </p>
          )}
          {tile.partnerAnswer !== null && (
            <p className="mt-1 text-ink-soft">
              {t.rota.answerOf(tile.partnerName, tile.partnerAnswer)}
            </p>
          )}
        </>
      ) : (
        tile.answer !== null && (
          <p className="mt-1 text-ink-soft">{answerWord(tile.answer)}</p>
        )
      )}
      {tile.state === "notJoined" && <NotJoinedPart view={view} tile={tile} />}
      <div className="mt-4 grid gap-3">
        <Button disabled={busy} onClick={() => setPicking(true)}>
          {t.rota.assign}
        </Button>
        {me && me.id !== tile.readerId && (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => void give(me.id)}
          >
            {t.rota.readMyself}
          </Button>
        )}
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() =>
            void run(() => markDone({ ...args, readId: tile.readId }), onClose)
          }
        >
          {t.rota.markDone}
        </Button>
      </div>
      <ErrorLine error={error} />
    </Sheet>
  );
}

/** The line about the next reading day: «التالي: الختمة 13 · غداً 8:00 ص». */
export function nextLine(view: TodayView, dayAt: number, timeZone: string) {
  if (view.next.date === null) return null;
  const tomorrow = addDays(localDate(Date.now(), timeZone), 1);
  const time = formatTime(dayAt);
  return t.rota.nextDay(
    view.next.number,
    view.next.date === tomorrow
      ? t.rota.nextTomorrow(time)
      : t.rota.nextOn(formatIsoDate(view.next.date), time),
  );
}

/**
 * Setup was left unfinished: no day starts until the organizer starts the khatma here. Only
 * someone with Settings may start it; anyone else is only told.
 */
export function StartKhatma({
  inviteCode,
  canStart,
}: {
  inviteCode: string;
  canStart: boolean;
}) {
  const backend = useRotaBackend(inviteCode);
  const finishSetup = useMutation(backend.finishSetup);
  const { busy, error, run } = useRotaCall(t.rota.errors);
  return (
    <div className="rounded-ui border-2 border-line bg-card p-4">
      <p className="text-xl leading-relaxed">
        {canStart ? t.rota.setupNotDone : t.rota.setupNotDoneViewer}
      </p>
      {canStart && (
        <div className="mt-4">
          <Button
            disabled={busy}
            onClick={() => void run(() => finishSetup(backend.authArgs()))}
          >
            {t.rota.startKhatma}
          </Button>
        </div>
      )}
      <ErrorLine error={error} />
    </div>
  );
}

/** The note that the khatma is paused: no messages, and the khatma number stays. */
export function PausedBanner({ className = "" }: { className?: string }) {
  return (
    <p
      role="note"
      className={`rounded-ui border-2 border-gold bg-notice p-3 font-medium ${className}`}
    >
      {t.rota.pausedBanner}
    </p>
  );
}

/**
 * With no open day: when the first or next one starts, or that the dates have run out. Null
 * while paused, which has its own banner.
 */
export function noDayLine(view: TodayView, dayAt: number): string | null {
  if (view.next.date !== null) {
    return t.rota.notStarted(
      view.next.number,
      formatIsoDate(view.next.date),
      formatTime(dayAt),
    );
  }
  return view.paused && !view.archived ? null : t.rota.ended;
}

/**
 * The day's 30 ajza' as tiles to press, under a legend of their four states and a switch that
 * names each juz''s readers on the tiles (three to a row, to fit them).
 */
export function DayGrid({
  view,
  className = "",
  onPress,
}: {
  view: TodayView;
  className?: string;
  onPress: (tile: Tile) => void;
}) {
  const [showNames, setShowNames] = useGridNames();
  return (
    <section aria-label={t.rota.gridLabel} className={className}>
      <div className="mb-3 flex justify-end">
        <button
          type="button"
          role="switch"
          aria-checked={showNames}
          onClick={() => setShowNames(!showNames)}
          className={`flex min-h-11 items-center gap-2.5 rounded-full border-2 px-3 text-base font-medium ${
            showNames
              ? "border-green-fill text-green-deep"
              : "border-line text-ink-soft"
          }`}
        >
          {t.rota.gridNames}
          <span
            aria-hidden="true"
            className={`flex h-6 w-10 items-center rounded-full p-0.5 transition-colors ${showNames ? "bg-green-fill" : "bg-line"}`}
          >
            <span
              className={`size-5 rounded-full bg-white transition-[margin] ${showNames ? "ms-auto" : "me-auto"}`}
            />
          </span>
        </button>
      </div>
      <ul className="mb-3 flex flex-wrap gap-3 px-0.5 text-base text-ink-soft">
        <li>
          <i className={`${swatch} border-2 border-dashed border-dash`} />
          {t.rota.legendUnread}
        </li>
        <li>
          <i className={`${swatch} bg-invite`} />
          {t.rota.legendNotJoined}
        </li>
        <li>
          <i className={`${swatch} bg-saffron`} />
          {t.rota.legendReassigned}
        </li>
        <li>
          <i className={`${swatch} bg-green-fill`} />
          {t.rota.legendDone}
        </li>
      </ul>
      <div
        className={`grid gap-1.5 ${showNames ? "grid-cols-3" : "grid-cols-6"}`}
      >
        {view.tiles.map((tile) => (
          <GridTile
            key={tile.readId}
            tile={tile}
            disabled={view.archived}
            showNames={showNames}
            onPress={() => onPress(tile)}
          />
        ))}
      </div>
    </section>
  );
}

/** The organizer's Today screen: the day, how many are done, and the 30 ajza' to tap. */
export function TodayPanel({
  inviteCode,
  view,
  dayAt,
  timeZone,
  canStart,
}: {
  inviteCode: string;
  view: TodayView;
  /** When the next day's message goes out, minutes after midnight. */
  dayAt: number;
  timeZone: string;
  /** Whether the viewer may start an unfinished khatma: the owner, Settings, or an admin. */
  canStart: boolean;
}) {
  const [openRead, setOpenRead] = useState<Id<"rotaReads"> | null>(null);
  const { day } = view;
  const open = view.tiles.find((tile) => tile.readId === openRead) ?? null;
  const next = nextLine(view, dayAt, timeZone);
  const before = noDayLine(view, dayAt);
  const noDay =
    !view.setupDone && !view.archived ? (
      <StartKhatma inviteCode={inviteCode} canStart={canStart} />
    ) : (
      before && (
        <p className="rounded-ui border-2 border-line bg-card p-4 text-xl leading-relaxed">
          {before}
        </p>
      )
    );

  return (
    <div className="mt-4">
      {view.paused && !view.archived && <PausedBanner className="mb-3" />}

      {day === null ? (
        noDay
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="text-xl font-semibold">
              {t.rota.heading(day.number, formatIsoDate(day.date))}
            </h2>
            {day.cycle > 1 && (
              <span className="rounded-full border border-line bg-paper-2 px-3 py-1 text-base text-ink-soft">
                {t.rota.cycle(day.cycle)}
              </span>
            )}
          </div>
          <p className="mt-2 flex items-baseline gap-3">
            <span className="font-display text-5xl text-green-deep">
              {t.rota.progress(day.doneCount, view.tiles.length)}
            </span>
            <span className="text-ink-soft">{t.rota.readToday}</span>
          </p>
          {day.completedAt !== null && (
            <p role="status" className="mt-2 font-medium text-green-deep">
              {t.rota.completeBanner(day.number)}
            </p>
          )}
        </>
      )}
      {day !== null && next && <p className="mt-2 text-ink-soft">{next}</p>}

      {day !== null && (
        <DayGrid
          view={view}
          className="mt-5"
          onPress={(tile) => setOpenRead(tile.readId)}
        />
      )}

      {view.setupDone && (
        <HistoryButton inviteCode={inviteCode} canRemove={!view.archived} />
      )}

      {open && (
        <TileSheet
          // A tile that changes state (marked done) is a different sheet.
          key={`${open.readId}-${open.state}`}
          inviteCode={inviteCode}
          view={view}
          tile={open}
          onClose={() => setOpenRead(null)}
        />
      )}
    </div>
  );
}
