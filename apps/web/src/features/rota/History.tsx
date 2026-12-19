import type { Id } from "@convex/_generated/dataModel";
import { toWesternDigits } from "@convex/lib/digits";
import type { HistoryDayView } from "@convex/lib/rotaOps";
import { useMutation, useQuery } from "convex/react";
import { useRef, useState } from "react";
import { Button, buttonClass } from "../../components/Button";
import { Sheet } from "../../components/Sheet";
import { t } from "../../i18n/ar";
import { useRotaBackend } from "./backend";
import { ErrorLine } from "./ErrorLine";
import { formatIsoDate } from "./format";
import { useRotaCall } from "./useRotaCall";

const chip = "shrink-0 rounded-full px-3 py-0.5 text-base font-semibold";
const doneChip = `${chip} bg-chosen text-green-deep`;
const unreadChip = `${chip} border-[1.5px] border-dashed border-dash text-ink-soft`;

/**
 * «الختمات السابقة»: opens the khatma's past days, newest first, and one of them juz' by juz'.
 * Whoever sees the day's readings sees them; `canRemove` adds taking a day off the list (not on an
 * archived khatma, which is only to read).
 */
export function HistoryButton({
  inviteCode,
  canRemove,
}: {
  inviteCode: string;
  canRemove: boolean;
}) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        type="button"
        ref={opener}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={buttonClass(
          "ghost",
          "mt-4 border-green font-semibold text-green",
        )}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
          <path d="M3 3v5h5" />
          <path d="M12 7v5l3 2" />
        </svg>
        {t.rota.historyButton}
      </button>
      {open && (
        <HistorySheet
          inviteCode={inviteCode}
          canRemove={canRemove}
          onClose={() => {
            setOpen(false);
            // After a day's sheet the sheet's own opener is gone: focus goes back to this button.
            requestAnimationFrame(() => opener.current?.focus());
          }}
        />
      )}
    </>
  );
}

/** The list of past days; choosing one shows it in place of the list, with a way back. */
function HistorySheet({
  inviteCode,
  canRemove,
  onClose,
}: {
  inviteCode: string;
  canRemove: boolean;
  onClose: () => void;
}) {
  const backend = useRotaBackend(inviteCode);
  const list = useQuery(backend.history, backend.scope);
  const [dayId, setDayId] = useState<Id<"rotaDays"> | null>(null);

  if (dayId !== null) {
    return (
      <PastDaySheet
        inviteCode={inviteCode}
        dayId={dayId}
        canRemove={canRemove}
        onBack={() => setDayId(null)}
        onClose={onClose}
      />
    );
  }

  return (
    <Sheet title={t.rota.historyButton} onClose={onClose}>
      {list === undefined ? (
        <p className="py-6 text-center text-ink-soft">{t.common.loading}</p>
      ) : list === null ? null : (
        <>
          <p className="leading-relaxed text-ink-soft">
            {t.rota.historyKeep(list.keepDays)}
          </p>
          {list.items.length === 0 ? (
            <p className="mt-4 rounded-ui border-2 border-line bg-paper p-4 leading-relaxed">
              {t.rota.historyEmpty}
            </p>
          ) : (
            <ul className="mt-3 grid gap-2">
              {list.items.map((item) => {
                const date = formatIsoDate(item.date);
                const state = item.completed
                  ? t.rota.historyCompleted
                  : t.rota.historyCount(item.doneCount, item.total);
                return (
                  <li key={item.dayId}>
                    <button
                      type="button"
                      aria-label={t.rota.historyItemLabel(
                        item.number,
                        date,
                        state,
                      )}
                      onClick={() => setDayId(item.dayId)}
                      className="flex min-h-14 w-full items-center gap-3 rounded-ui border-2 border-line bg-paper px-4 py-2 text-start"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">
                          {t.rota.viewNumber(item.number)}
                        </span>
                        <span className="block text-base text-ink-soft">
                          {date}
                        </span>
                      </span>
                      <span className={item.completed ? doneChip : unreadChip}>
                        {state}
                      </span>
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                        className="shrink-0 text-green rtl:-scale-x-100"
                      >
                        <path d="m9 18 6-6-6-6" />
                      </svg>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </Sheet>
  );
}

/**
 * One past day: each juz', who read it that day and whether it was read. Taking it off the list
 * asks first, with keeping it as the button that stands out.
 */
function PastDaySheet({
  inviteCode,
  dayId,
  canRemove,
  onBack,
  onClose,
}: {
  inviteCode: string;
  dayId: Id<"rotaDays">;
  canRemove: boolean;
  onBack: () => void;
  onClose: () => void;
}) {
  const backend = useRotaBackend(inviteCode);
  const view = useQuery(backend.historyDay, { ...backend.scope, dayId });
  const hide = useMutation(backend.hideHistoryDay);
  const { busy, error, run } = useRotaCall(t.rota.historyErrors);
  const [confirming, setConfirming] = useState(false);

  if (view === undefined) {
    return (
      <Sheet title={t.rota.historyButton} onClose={onClose}>
        <p className="py-6 text-center text-ink-soft">{t.common.loading}</p>
      </Sheet>
    );
  }
  // Gone while its removal is still settling: the list comes back next, not a not-found.
  if (view === null && busy) {
    return (
      <Sheet title={t.rota.historyButton} onClose={onClose}>
        <p className="py-6 text-center text-ink-soft">{t.common.loading}</p>
      </Sheet>
    );
  }
  // Taken off the list meanwhile, or past `rotaHistoryDays` now.
  if (view === null) {
    return (
      <Sheet title={t.rota.historyButton} onClose={onClose}>
        <p className="leading-relaxed">{t.rota.historyErrors.not_found}</p>
        <div className="mt-5">
          <Button variant="ghost" onClick={onBack}>
            {t.rota.historyBack}
          </Button>
        </div>
      </Sheet>
    );
  }

  // Archived meanwhile: nothing can be removed any more, so back to the day.
  if (confirming && canRemove) {
    return (
      <Sheet
        key="confirm"
        title={t.rota.historyRemoveTitle(view.number)}
        onClose={onClose}
      >
        <p className="leading-relaxed text-ink-soft">
          {t.rota.historyRemoveBody}
        </p>
        <div className="mt-5 grid gap-3">
          {/* Focused first, so Enter keeps the day and focus stays in the sheet. */}
          <Button
            autoFocus
            disabled={busy}
            onClick={() => setConfirming(false)}
          >
            {t.rota.historyKeepIt}
          </Button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(() => hide({ ...backend.authArgs(), dayId }), onBack)
            }
            className="min-h-12 font-semibold text-danger underline underline-offset-4 disabled:opacity-50"
          >
            {t.rota.historyRemoveConfirm}
          </button>
        </div>
        <ErrorLine error={error} />
      </Sheet>
    );
  }

  return (
    // Its own key: back from the confirmation it mounts again, so focus moves into it.
    <Sheet
      key="day"
      title={t.rota.heading(view.number, formatIsoDate(view.date))}
      onClose={onClose}
    >
      <p className="text-ink-soft">
        {t.rota.historyRead(view.doneCount, view.rows.length)}
      </p>
      <ol className="mt-3 grid gap-2">
        {view.rows.map((row) => (
          <PastRow key={row.juz} row={row} />
        ))}
      </ol>
      <div className="mt-5 grid gap-3">
        <Button variant="ghost" onClick={onBack}>
          {t.rota.historyBack}
        </Button>
        {canRemove && (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="min-h-12 font-semibold text-danger"
          >
            {t.rota.historyRemove}
          </button>
        )}
      </div>
    </Sheet>
  );
}

/** One juz' of a past day, read-only. */
function PastRow({ row }: { row: HistoryDayView["rows"][number] }) {
  const name = (reader: { name: string; isMe: boolean }) =>
    reader.isMe ? t.rota.me : reader.name;
  return (
    <li className="flex min-h-14 items-center gap-3 rounded-ui border-2 border-line bg-card px-4 py-2">
      <span className="w-7 shrink-0 text-center font-semibold text-green-deep">
        {toWesternDigits(row.juz)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">
          {row.reader ? name(row.reader) : t.rota.noReader}
        </span>
        {row.holder && (
          <span className="block text-base text-ink-soft">
            {t.rota.givenFor(name(row.holder))}
          </span>
        )}
        {row.partner && (
          <span className="block text-base text-ink-soft">
            {t.rota.sharesWith(name(row.partner))}
          </span>
        )}
      </span>
      <span className={row.done ? doneChip : unreadChip}>
        {row.done ? t.rota.historyDone : t.rota.legendUnread}
      </span>
    </li>
  );
}
