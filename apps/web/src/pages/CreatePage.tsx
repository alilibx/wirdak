import { api } from "@convex/_generated/api";
import { isValidGrace, type Grace } from "@convex/lib/grace";
import { SCHEDULES, type Schedule } from "@convex/lib/schedule";
import { useAction, useQuery } from "convex/react";
import posthog from "posthog-js";
import { useRef, useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router";
import { Button } from "../components/Button";
import { GraceField } from "../components/GraceField";
import { t } from "../i18n/ar";
import { captureCreateBlocked } from "../lib/createBlocked";
import { errorCode } from "../lib/errors";
import { formatDate } from "../lib/format";
import { posthogLog } from "../lib/posthogLogs";
import {
  clearSessionToken,
  getSessionToken,
  useSessionToken,
} from "../lib/session";

const DEFAULT_SCHEDULE: Schedule = "weekly";
const createErrors: Record<string, string> = t.create.errors;

type Kind = "rota" | "pool";
const KINDS: Kind[] = ["rota", "pool"];

const kindCopy: Record<Kind, { title: string; body: string }> = {
  rota: { title: t.rota.rotaTitle, body: t.rota.rotaBody },
  pool: { title: t.rota.poolTitle, body: t.rota.poolBody },
};

/** Which kind, asked before anything else. A rota khatma is chosen until the person picks the other. */
function KindChoice({ onNext }: { onNext: (kind: Kind) => void }) {
  const [kind, setKind] = useState<Kind>("rota");
  return (
    <form
      className="mt-4"
      onSubmit={(event) => {
        event.preventDefault();
        onNext(kind);
      }}
    >
      <fieldset>
        <legend className="text-xl font-semibold">{t.rota.typeQuestion}</legend>
        <div className="mt-2 grid gap-2.5">
          {KINDS.map((value) => (
            <label
              key={value}
              className="flex min-h-14 cursor-pointer items-start gap-3 rounded-ui border-2 border-line bg-card px-4 py-3 has-[:checked]:border-green has-[:checked]:bg-chosen has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-green"
            >
              <input
                type="radio"
                name="kind"
                value={value}
                checked={kind === value}
                onChange={() => setKind(value)}
                className="mt-1 size-5 shrink-0 accent-green"
              />
              <span>
                <span className="block font-medium">
                  {kindCopy[value].title}
                </span>
                <span className="block text-base text-ink-soft">
                  {kindCopy[value].body}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="mt-6">
        <Button type="submit">{t.rota.next}</Button>
      </div>
    </form>
  );
}

/**
 * A new khatma, for someone signed in: signing in comes first, on the home page. The kind is asked
 * first, with a rota khatma chosen; when rota khatmas are closed to this person, only the pool form.
 */
export function CreatePage() {
  const sessionToken = useSessionToken();
  const me = useQuery(api.people.me, { sessionToken });
  if (sessionToken === undefined || me === null) {
    return <Navigate to="/" replace />;
  }
  if (me === undefined) {
    return <main aria-busy="true" className="mx-auto max-w-xl p-5" />;
  }
  return <CreateContent rotaAllowed={me.rotaAllowed} />;
}

function CreateContent({ rotaAllowed }: { rotaAllowed: boolean }) {
  const navigate = useNavigate();
  const createKhatma = useAction(api.khatmas.create);
  const [name, setName] = useState("");
  const [schedule, setSchedule] = useState<Schedule>(DEFAULT_SCHEDULE);
  // `null` while the grace follows the schedule's default; only an edit is sent.
  const [grace, setGrace] = useState<Grace | null>(null);
  const [poolChosen, setPoolChosen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const creatingRef = useRef(false);

  async function create() {
    if (creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    setError(null);
    try {
      const { inviteCode } = await createKhatma({
        // Read at call time: right after verification the hook has not re-rendered yet.
        sessionToken: getSessionToken() ?? undefined,
        name: name.trim() === "" ? null : name.trim(),
        schedule,
        ...(grace ? { grace } : {}),
      });
      posthog.capture("khatma_created", {
        schedule,
        has_custom_grace: grace !== null,
      });
      posthogLog.info("khatma creation completed", {
        schedule,
        has_custom_grace: grace !== null,
      });
      void navigate(`/j/${encodeURIComponent(inviteCode)}`, {
        state: { justCreated: true },
      });
    } catch (caught) {
      const code = errorCode(caught);
      creatingRef.current = false;
      setCreating(false);
      if (code === "not_signed_in") {
        // The stored token is dead: forget it, and the home page asks to sign in again.
        clearSessionToken();
        void navigate("/", { replace: true });
        return;
      }
      captureCreateBlocked("pool", code);
      setError(
        code === null
          ? t.create.errors.network
          : (createErrors[code] ?? t.create.errors.generic),
      );
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (grace && !isValidGrace(grace)) return setError(t.create.graceInvalid);
    void create();
  }

  const showChoice = rotaAllowed && !poolChosen;

  return (
    <main className="mx-auto max-w-xl p-5">
      <h1 className="font-display text-4xl leading-tight text-green-deep">
        {t.pages.create}
      </h1>

      {showChoice && (
        <KindChoice
          onNext={(kind) => {
            if (kind === "rota") void navigate("/new/rota");
            else setPoolChosen(true);
          }}
        />
      )}
      {!showChoice && (
        <form onSubmit={onSubmit} noValidate className="mt-4">
          <label htmlFor="khatma-name" className="block font-medium">
            {t.create.nameLabel}{" "}
            <span className="font-normal text-ink-soft">
              {t.create.optional}
            </span>
          </label>
          <input
            id="khatma-name"
            type="text"
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t.create.namePlaceholder(formatDate(Date.now()))}
            className="mt-1.5 min-h-14 w-full rounded-ui border-2 border-field-line bg-field px-4 text-ink"
          />

          <fieldset className="mt-5">
            <legend className="font-medium">{t.create.scheduleLegend}</legend>
            <div className="mt-2 grid gap-2.5">
              {SCHEDULES.map((value) => {
                const subtitle: string | undefined = t.create.subtitles[value];
                return (
                  <label
                    key={value}
                    className="flex min-h-14 cursor-pointer items-center gap-3 rounded-ui border-2 border-line bg-card px-4 py-3 has-[:checked]:border-green has-[:checked]:bg-chosen has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-green"
                  >
                    <input
                      type="radio"
                      name="schedule"
                      value={value}
                      checked={schedule === value}
                      onChange={() => setSchedule(value)}
                      className="size-5 shrink-0 accent-green"
                    />
                    <span>
                      <span className="font-medium">{t.schedules[value]}</span>
                      {subtitle && (
                        <span className="block text-base text-ink-soft">
                          {subtitle}
                        </span>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          <GraceField
            value={grace}
            schedule={schedule}
            onChange={(next) => {
              setGrace(next);
              setError(null);
            }}
          />

          {error && (
            <p role="alert" className="mt-4 font-medium text-danger">
              {error}
            </p>
          )}
          <div className="mt-6">
            <Button type="submit" disabled={creating}>
              {creating ? t.create.submitting : t.create.submit}
            </Button>
          </div>
        </form>
      )}
    </main>
  );
}
