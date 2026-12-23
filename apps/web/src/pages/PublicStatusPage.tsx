import type { PublicStatus } from "@convex/lib/publicStatus";
import { useEffect, useState } from "react";
import { useParams } from "react-router";
import { formatIsoDate, formatTime, joinNames } from "../features/rota/format";
import { t } from "../i18n/ar";

/** The page asks again this often while it is in view; the CDN keeps each answer as long. */
export const REFRESH_MS = 60_000;

type Load =
  | { kind: "loading" }
  | { kind: "found"; status: PublicStatus }
  | { kind: "notFound" | "rateLimited" | "unavailable" };

/** The shape `/api/status` answers with, checked before it is shown. */
function isStatus(x: unknown): x is PublicStatus {
  if (typeof x !== "object" || x === null) return false;
  const s = x as Record<string, unknown>;
  return (
    typeof s["name"] === "string" &&
    typeof s["paused"] === "boolean" &&
    typeof s["archived"] === "boolean" &&
    typeof s["setupDone"] === "boolean" &&
    typeof s["dayAt"] === "number" &&
    typeof s["next"] === "object" &&
    s["next"] !== null &&
    (s["day"] === null ||
      (typeof s["day"] === "object" &&
        Array.isArray((s["day"] as Record<string, unknown>)["done"]) &&
        isReaders((s["day"] as Record<string, unknown>)["readers"])))
  );
}

/** A day's names, or none: missing (an answer from before names) or null (names off). */
function isReaders(x: unknown): boolean {
  return (
    x == null ||
    (Array.isArray(x) &&
      x.every(
        (r: unknown) =>
          typeof r === "object" &&
          r !== null &&
          typeof (r as Record<string, unknown>)["juz"] === "number" &&
          Array.isArray((r as Record<string, unknown>)["names"]) &&
          ((r as Record<string, unknown>)["names"] as unknown[]).every(
            (n) => typeof n === "string",
          ),
      ))
  );
}

export async function fetchStatus(token: string): Promise<Load> {
  try {
    const res = await fetch(`/api/status?token=${encodeURIComponent(token)}`);
    if (res.status === 404) return { kind: "notFound" };
    if (res.status === 429) return { kind: "rateLimited" };
    if (!res.ok) return { kind: "unavailable" };
    const body: unknown = await res.json();
    return isStatus(body)
      ? { kind: "found", status: body }
      : { kind: "unavailable" };
  } catch {
    return { kind: "unavailable" };
  }
}

/**
 * A rota khatma's public status (`/s/:token`): read-only, no sign-in, and each
 * juz''s readers named only when the organizer turned names on. It asks the website's own `/api/status` (never Convex directly), once
 * a minute while the tab is in view.
 */
export function PublicStatusPage() {
  const { token = "" } = useParams();
  const [load, setLoad] = useState<Load>({ kind: "loading" });

  useEffect(() => {
    let live = true;
    const refresh = () =>
      void fetchStatus(token).then((next) => {
        if (!live) return;
        // A failed refresh keeps what is on screen; only a dead link replaces it.
        setLoad((prev) =>
          prev.kind === "found" &&
          (next.kind === "rateLimited" || next.kind === "unavailable")
            ? prev
            : next,
        );
      });
    refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [token]);

  if (load.kind !== "found") {
    const text =
      load.kind === "loading"
        ? t.publicStatus.loading
        : load.kind === "notFound"
          ? t.publicStatus.notFound
          : load.kind === "rateLimited"
            ? t.publicStatus.rateLimited
            : t.publicStatus.unavailable;
    return (
      <main
        aria-busy={load.kind === "loading"}
        className="mx-auto max-w-xl p-5 pt-16 text-center"
      >
        <p
          role={load.kind === "loading" ? undefined : "alert"}
          className="text-xl leading-relaxed text-ink-soft"
        >
          {text}
        </p>
      </main>
    );
  }
  return <StatusView status={load.status} />;
}

export function StatusView({ status }: { status: PublicStatus }) {
  const { day } = status;
  const done = new Set(day?.done ?? []);
  const tiles = Array.from({ length: day?.total ?? 0 }, (_, i) => i + 1);
  // An answer cached from before names existed has no `readers`: no names.
  const readers = day?.readers
    ? new Map(day.readers.map((r) => [r.juz, r.names]))
    : null;
  const next =
    status.next.date === null
      ? null
      : t.publicStatus.nextOn(
          status.next.number,
          formatIsoDate(status.next.date),
          formatTime(status.dayAt),
        );

  return (
    <main className="mx-auto max-w-xl p-5">
      <p className="text-base text-ink-soft">{t.publicStatus.pageLabel}</p>
      <h1 className="mt-1 font-display text-4xl leading-tight text-green-deep">
        {status.name}
      </h1>

      {status.archived ? (
        <p
          role="note"
          className="mt-4 rounded-ui border-2 border-line bg-paper-2 p-3 font-medium"
        >
          {t.publicStatus.archived}
        </p>
      ) : (
        status.paused && (
          <p
            role="note"
            className="mt-4 rounded-ui border-2 border-saffron bg-saffron-soft p-3 font-medium text-saffron-ink"
          >
            {t.publicStatus.paused}
          </p>
        )
      )}

      {day === null ? (
        <p className="mt-6 text-xl text-ink-soft">
          {status.setupDone
            ? t.publicStatus.noDayToday
            : t.publicStatus.notStarted}
        </p>
      ) : (
        <section
          aria-label={t.rota.heading(day.number, formatIsoDate(day.date))}
          className="mt-6"
        >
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
              {t.rota.progress(day.done.length, day.total)}
            </span>
            <span className="text-ink-soft">{t.rota.readToday}</span>
          </p>
          {day.completed && (
            <p role="status" className="mt-2 font-medium text-green-deep">
              {t.rota.completeBanner(day.number)}
            </p>
          )}
          <ul
            aria-label={t.rota.gridLabel}
            className={`mt-5 grid gap-1.5 ${readers ? "grid-cols-3" : "grid-cols-6"}`}
          >
            {tiles.map((juz) => {
              const isDone = done.has(juz);
              const names = readers?.get(juz) ?? [];
              const state = isDone ? t.rota.legendDone : t.rota.legendUnread;
              return (
                <li
                  key={juz}
                  aria-label={
                    names.length > 0
                      ? t.rota.tileLabelNamed(juz, joinNames(names), state)
                      : t.rota.tileLabel(juz, state)
                  }
                  className={`flex min-h-14 flex-col items-center justify-center rounded-xl border-2 px-1 py-1.5 text-center ${
                    isDone
                      ? "border-green-fill bg-green-fill text-on-green"
                      : "border-dashed border-dash bg-card text-ink"
                  }`}
                >
                  <span aria-hidden="true" className="text-xl font-bold">
                    {juz}
                  </span>
                  {names.length > 0 && (
                    <span
                      aria-hidden="true"
                      className={`text-sm leading-snug break-words ${isDone ? "" : "text-ink-soft"}`}
                    >
                      {joinNames(names)}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          <ul className="mt-3 flex flex-wrap gap-3 px-0.5 text-base text-ink-soft">
            <li>
              <i className="me-1.5 inline-block size-3 rounded-full bg-green-fill align-[-1px]" />
              {t.rota.legendDone}
            </li>
            <li>
              <i className="me-1.5 inline-block size-3 rounded-full border-2 border-dashed border-dash align-[-1px]" />
              {t.rota.legendUnread}
            </li>
          </ul>
        </section>
      )}

      {next && <p className="mt-4 text-ink-soft">{next}</p>}
      {status.completedDays !== null && status.completedDays > 0 && (
        <p className="mt-2 text-ink-soft">
          {t.publicStatus.completedDays(status.completedDays)}
        </p>
      )}
      <p className="mt-8 text-base text-ink-soft">{t.publicStatus.readOnly}</p>
    </main>
  );
}
