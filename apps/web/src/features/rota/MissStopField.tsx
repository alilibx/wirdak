import { useId } from "react";
import { t } from "../../i18n/ar";

/** The counts the picker offers, then «لا توقف» (0). */
const COUNTS = [3, 4, 5, 7, 10, 14, 21, 30];

/**
 * How many reading days in a row with a juz' unread stop a reader's messages, or 0 for never.
 * A count that isn't offered (an admin's default of 6) is kept and shown in order.
 */
export function MissStopField({
  value,
  disabled,
  onChange,
}: {
  value: number;
  disabled?: boolean;
  onChange: (count: number) => void;
}) {
  const id = useId();
  const counts =
    value === 0 || COUNTS.includes(value)
      ? COUNTS
      : [...COUNTS, value].sort((a, b) => a - b);
  return (
    <div className="mt-2">
      <label htmlFor={id} className="block text-base text-ink-soft">
        {t.rota.missStopLabel}
      </label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
        className="mt-1 min-h-14 w-full rounded-ui border-2 border-field-line bg-field px-4 text-ink disabled:opacity-50"
      >
        {[...counts, 0].map((count) => (
          <option key={count} value={count}>
            {t.rota.missStopOption(count)}
          </option>
        ))}
      </select>
    </div>
  );
}
