import type { ReadingDaysKind } from "@convex/lib/rota";
import { useMutation } from "convex/react";
import { useEffect, useRef } from "react";
import { buttonClass } from "../../components/Button";
import { WhatsAppIcon } from "../../components/WhatsAppIcon";
import { t } from "../../i18n/ar";
import { waLink, waShareLink } from "../../lib/whatsapp";
import { useRotaBackend } from "./backend";

/** What the People screens know of someone's WhatsApp: the fields the People view adds. */
export type JoinState = {
  /** Null for someone imported from a pool khatma: there is no chat to open. */
  phone: string | null;
  joined: boolean;
  stopped: boolean;
  silenced: boolean;
};

const chip =
  "inline-flex items-center rounded-full px-3 py-0.5 text-base font-semibold";

/**
 * Opens the join link's share in WhatsApp to pick the group, or, with `phone`, a chat with that
 * one person. Nothing to show until the khatma has a join link.
 */
export function ShareJoinLink({
  title,
  daysKind,
  joinLink,
  variant = "whatsapp",
}: {
  title: string;
  /** How often the khatma is read, which the message says. */
  daysKind: ReadingDaysKind;
  joinLink: string | null;
  variant?: "whatsapp" | "ghost";
}) {
  if (joinLink === null) return null;
  return (
    <a
      href={waShareLink(t.rota.shareMessage(title, joinLink, daysKind))}
      target="_blank"
      rel="noopener"
      className={buttonClass(variant, "no-underline")}
    >
      <WhatsAppIcon />
      {t.rota.shareJoin}
    </a>
  );
}

/**
 * Where someone stands with WhatsApp: joined (green), stopped it (neutral), or not joined yet or
 * stopped for silence, which both link to sending them the join message again: any message they
 * send turns their messages back on.
 */
export function JoinChip({
  person,
  isMe,
  title,
  daysKind,
  joinLink,
}: {
  person: JoinState;
  isMe: boolean;
  title: string;
  daysKind: ReadingDaysKind;
  joinLink: string | null;
}) {
  if (person.stopped) {
    return (
      <span className={`${chip} min-h-9 bg-paper-2 text-ink-soft`}>
        {t.rota.stoppedMessages}
      </span>
    );
  }
  const canSend = joinLink !== null && (isMe || person.phone !== null);
  if (person.silenced) {
    if (!canSend) {
      return (
        <span className={`${chip} min-h-9 bg-paper-2 text-ink-soft`}>
          {t.rota.silencedMessages}
        </span>
      );
    }
    return (
      <a
        href={
          isMe
            ? joinLink
            : waLink(
                (person.phone ?? "").replace(/\D/g, ""),
                t.rota.rejoinMessage(title, joinLink),
              )
        }
        target="_blank"
        rel="noopener"
        className={`${chip} min-h-14 bg-paper-2 text-ink-soft no-underline`}
      >
        {isMe ? t.rota.silencedMe : t.rota.silencedResend}
      </a>
    );
  }
  if (person.joined) {
    return (
      <span className={`${chip} min-h-9 bg-green/15 text-green-deep`}>
        {t.rota.joined}
      </span>
    );
  }
  const waiting = `${chip} bg-saffron-soft text-saffron-ink`;
  if (!canSend) {
    return (
      <span className={`${waiting} min-h-9`}>{t.rota.notJoinedShort}</span>
    );
  }
  // The organizer joins by sending the message themselves; anyone else gets the link in a chat.
  const href = isMe
    ? joinLink
    : waLink(
        (person.phone ?? "").replace(/\D/g, ""),
        t.rota.shareMessage(title, joinLink, daysKind),
      );
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener"
      className={`${waiting} min-h-14 no-underline`}
    >
      {isMe ? t.rota.notJoinedMe : t.rota.notJoined}
    </a>
  );
}

/**
 * A khatma made before join links has no code yet, and a query can't draw one: ask for it once,
 * and the screen's own query brings the link. A refusal (an archived khatma) leaves it as it is.
 */
export function useEnsureJoinLink(
  inviteCode: string,
  /** Undefined while the People query loads. */
  joinLink: string | null | undefined,
) {
  const backend = useRotaBackend(inviteCode);
  const ensure = useMutation(backend.ensureJoinLink);
  const asked = useRef(false);
  useEffect(() => {
    if (joinLink !== null || asked.current) return;
    asked.current = true;
    ensure(backend.authArgs()).catch(() => {});
  }, [backend, ensure, joinLink]);
}
