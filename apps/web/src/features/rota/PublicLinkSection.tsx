import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { Button } from "../../components/Button";
import { SwitchRow } from "../../components/SwitchRow";
import { t } from "../../i18n/ar";
import { type RotaBackend, useRotaBackend } from "./backend";
import { ErrorLine } from "./ErrorLine";
import { useRotaCall } from "./useRotaCall";

const rotaErrors: Record<string, string> = t.rota.errors;

/** The address of a public status page. */
export function publicLinkUrl(token: string, origin = window.location.origin) {
  return `${origin}/s/${token}`;
}

/**
 * The khatma's public status link, for the owner and a co-organizer with Settings: on (a new
 * link), copied, replaced by a new one, or off. Shows nothing on a backend without it (an admin's).
 * Turning it off works on an archived khatma too, so an old link can always be taken down.
 */
export function PublicLinkSection({
  inviteCode,
  archived,
}: {
  inviteCode: string;
  archived: boolean;
}) {
  const backend = useRotaBackend(inviteCode);
  const { publicLink, setPublicLink, setPublicNames } = backend;
  if (!publicLink || !setPublicLink || !setPublicNames) return null;
  return (
    <PublicLink
      backend={backend}
      publicLink={publicLink}
      setPublicLink={setPublicLink}
      setPublicNames={setPublicNames}
      archived={archived}
    />
  );
}

function PublicLink({
  backend,
  publicLink,
  setPublicLink,
  setPublicNames,
  archived,
}: {
  backend: RotaBackend;
  publicLink: NonNullable<RotaBackend["publicLink"]>;
  setPublicLink: NonNullable<RotaBackend["setPublicLink"]>;
  setPublicNames: NonNullable<RotaBackend["setPublicNames"]>;
  archived: boolean;
}) {
  const link = useQuery(publicLink, backend.scope);
  const set = useMutation(setPublicLink);
  const setNames = useMutation(setPublicNames);
  const { busy, error, run } = useRotaCall(rotaErrors);
  const [saved, setSaved] = useState<string | null>(null);

  if (!link) return null;
  const url = link.token === null ? null : publicLinkUrl(link.token);

  const change = (on: boolean, done: string | null) => {
    setSaved(null);
    return run(
      () => set({ ...backend.authArgs(), on }),
      () => setSaved(done),
    );
  };

  const copy = async () => {
    if (url === null) return;
    try {
      await navigator.clipboard.writeText(url);
      setSaved(t.publicStatus.copied);
    } catch {
      // No clipboard here: the link is on screen to copy by hand.
    }
  };

  return (
    <section aria-label={t.publicStatus.heading} className="mt-8">
      <h2 className="mb-3 text-xl font-semibold">{t.publicStatus.heading}</h2>
      <p className="text-ink-soft">
        {link.names ? t.publicStatus.hintNames : t.publicStatus.hint}
      </p>
      {url === null ? (
        !archived && (
          <div className="mt-3">
            <Button disabled={busy} onClick={() => void change(true, null)}>
              {t.publicStatus.turnOn}
            </Button>
          </div>
        )
      ) : (
        <>
          <label
            htmlFor="public-status-link"
            className="mt-3 block font-medium"
          >
            {t.publicStatus.linkLabel}
          </label>
          <input
            id="public-status-link"
            type="text"
            readOnly
            dir="ltr"
            value={url}
            onFocus={(event) => event.target.select()}
            className="mt-1.5 min-h-14 w-full rounded-ui border-2 border-field-line bg-field px-4 text-ink"
          />
          <SwitchRow
            label={t.publicStatus.names}
            on={link.names}
            // An archived khatma's names can be hidden, never shown.
            disabled={busy || (archived && !link.names)}
            onChange={(on) => {
              setSaved(null);
              void run(
                () => setNames({ ...backend.authArgs(), on }),
                () =>
                  setSaved(
                    on ? t.publicStatus.namesOn : t.publicStatus.namesOff,
                  ),
              );
            }}
          />
          <p className="mt-2 text-base text-ink-soft">
            {t.publicStatus.namesHint}
          </p>
          <div className="mt-3 grid gap-3">
            {!archived && (
              <Button disabled={busy} onClick={() => void copy()}>
                {t.publicStatus.copy}
              </Button>
            )}
            {!archived && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => void change(true, t.publicStatus.renewed)}
              >
                {t.publicStatus.renew}
              </Button>
            )}
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => void change(false, t.publicStatus.turnedOff)}
            >
              {t.publicStatus.turnOff}
            </Button>
          </div>
          {!archived && (
            <p className="mt-2 text-base text-ink-soft">
              {t.publicStatus.renewHint}
            </p>
          )}
        </>
      )}
      <ErrorLine error={error} />
      <p role="status" className="mt-3 font-medium text-green">
        {saved ?? ""}
      </p>
    </section>
  );
}
