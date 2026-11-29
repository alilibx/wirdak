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
 * Where sending someone the join message goes: the organizer joins by sending it themselves (the
 * join link); anyone else gets it in a WhatsApp chat. Null with no join link, or no number to chat.
 */
export function joinMessageHref({
  phone,
  isMe,
  title,
  daysKind,
  joinLink,
}: {
  phone: string | null;
  isMe: boolean;
  title: string;
  daysKind: ReadingDaysKind;
  joinLink: string | null;
}): string | null {
  if (joinLink === null) return null;
  if (isMe) return joinLink;
  if (phone === null) return null;
  return waLink(
    phone.replace(/\D/g, ""),
    t.rota.shareMessage(title, joinLink, daysKind),
  );
}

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
 * Where someone stands with WhatsApp: joined (green), stopped it, or had it stopped after missed ajza'
 * (neutral), or not joined yet, which links to sending them the join message again.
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
  if (person.silenced) {
    return (
      <span className={`${chip} min-h-9 bg-paper-2 text-ink-soft`}>
        {t.rota.silencedMessages}
      </span>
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
  const href = joinMessageHref({
    phone: person.phone,
    isMe,
    title,
    daysKind,
    joinLink,
  });
  if (href === null) {
    return (
      <span className={`${waiting} min-h-9`}>{t.rota.notJoinedShort}</span>
    );
  }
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
