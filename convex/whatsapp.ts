import { v } from "convex/values";
import { internal } from "./_generated/api";
import {
  internalAction,
  internalMutation,
  type ActionCtx,
} from "./_generated/server";
import { hmacSha256Hex, randomPin, sha256Hex } from "./lib/crypto";
import { findJoinCode } from "./lib/rotaJoin";
import { decodePayload } from "./lib/rotaPayload";
import { classifyReply } from "./lib/rotaReplies";
import { unknownJoinText } from "./lib/rotaTemplates";
import { cleanKhatmaName } from "./lib/text";
import { cleanParam, type TemplateMessage } from "./lib/whatsappTemplates";

// ---------------------------------------------------------------------------
// Environment

// Convex provides `process.env` in every runtime; the project doesn't pull in
// @types/node, so declare just what this module reads.
declare const process: { env: Record<string, string | undefined> };

/** Variables every deployment needs to hand out codes and send replies. */
const SEND_ENV = [
  "WHATSAPP_PUBLIC_NUMBER",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_GRAPH_VERSION",
  "SITE_URL",
] as const;

/** What the Meta webhook needs (production, which Meta calls). */
const META_ENV = ["WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN"] as const;

type EnvName =
  | (typeof SEND_ENV)[number]
  | (typeof META_ENV)[number]
  // Where production relays messages it has no code for, and the secret
  // both sides sign and check those relays with.
  | "WHATSAPP_RELAY_URL"
  | "WHATSAPP_RELAY_SECRET"
  // Staging only: the numbers it may message (it shares production's number).
  | "WHATSAPP_ALLOWED_RECIPIENTS"
  // Only the link-preview endpoint reads this.
  | "PREVIEW_SECRET"
  // The admin panel's origin (spec 4.2, 11).
  | "ADMIN_SITE_URL";

/** An environment variable, treating the empty string as unset. */
export function env(name: EnvName): string | undefined {
  const value = process.env[name];
  return value ? value : undefined;
}

/**
 * Only an explicit `WIRDAK_ENV=dev` relaxes anything; an unset or unknown
 * value behaves like prod (strict config, no message bodies in logs).
 */
export function isDev(): boolean {
  return process.env.WIRDAK_ENV === "dev";
}

/** Whether this deployment is staging (`WIRDAK_ENV=staging`), which shares production's number. */
export function isStaging(): boolean {
  return process.env.WIRDAK_ENV === "staging";
}

/** Shorter relay secrets are treated as unset (`openssl rand -hex 32` is 64). */
const MIN_RELAY_SECRET = 32;

/** `WHATSAPP_RELAY_SECRET`, if it is long enough to trust. */
export function relaySecret(): string | undefined {
  const secret = env("WHATSAPP_RELAY_SECRET");
  return secret !== undefined && secret.length >= MIN_RELAY_SECRET
    ? secret
    : undefined;
}

/**
 * Where this deployment's incoming messages come from: Meta's webhook when it
 * holds the app secret (production), else production's relay when it holds
 * only the relay secret (staging, which shares production's number). Never
 * both, so a relay secret can't be used to inject messages into production.
 */
export function inboundSource(): "meta" | "relay" | null {
  if (env("WHATSAPP_APP_SECRET") !== undefined) return "meta";
  if (relaySecret() !== undefined) return "relay";
  return null;
}

export function whatsappConfigured(): boolean {
  if (!SEND_ENV.every((name) => env(name) !== undefined)) return false;
  // Staging can message only listed numbers; with none, no code could be answered.
  if (isStaging() && allowedRecipients().length === 0) return false;
  switch (inboundSource()) {
    case "meta":
      return META_ENV.every((name) => env(name) !== undefined);
    case "relay":
      return true;
    case null:
      return false;
  }
}

/** `SITE_URL` without a trailing slash; dev falls back to the Vite dev server. */
export function siteUrl(): string {
  const url = env("SITE_URL") ?? (isDev() ? "http://localhost:5173" : "");
  return url.replace(/\/+$/, "");
}

/** `ADMIN_SITE_URL` without a trailing slash; dev falls back to the admin Vite server. */
export function adminSiteUrl(): string {
  const url = env("ADMIN_SITE_URL") ?? (isDev() ? "http://localhost:5174" : "");
  return url.replace(/\/+$/, "");
}

// ---------------------------------------------------------------------------
// Message texts (sent verbatim)

export const verificationMessage = (code: string) =>
  `رمز التحقق في وِردك: ${code}`;
export const NO_MATCH_REPLY =
  "لم نجد رمز تحقق صالحاً. ارجع إلى وِردك واضغط «تحقّق عبر واتساب» ثم أرسل الرسالة الجاهزة كما هي.";
/** Says what the code is for, so a forwarded-link victim knows not to hand it over. */
export const pinReply = (pin: string) =>
  `رمز الدخول إلى وِردك: ${pin}\nهذا الرمز يُدخل جهازاً جديداً إلى حسابك. لا تعطه لأحد، فوِردك لا يطلبه منك أبداً. إن لم تطلبه الآن فتجاهل هذه الرسالة.`;
const VERIFIED = "تمّ التحقق ✅ ارجع إلى وِردك لتكمل.";
/** The code for an admin panel sign-in. No link: the admin page is already waiting for it. */
export const adminPinReply = (pin: string) =>
  `رمز الدخول إلى لوحة إدارة وِردك: ${pin}\nلا تعطه لأحد. إن لم تطلبه الآن فتجاهل هذه الرسالة.`;
const adminSignInAlert = (deviceLabel: string) =>
  `تسجيل دخول إلى لوحة إدارة وِردك من ${deviceLabel}. إن لم تكن أنت، اضغط «لستُ أنا» لإنهاء كل جلسات الإدارة.`;
const signInAlert = (deviceLabel: string) =>
  `تسجيل دخول جديد إلى وِردك من ${deviceLabel}. إن لم تكن أنت، اضغط «لستُ أنا» لتسجيل الخروج من الأجهزة الأخرى.`;
/** Sent instead of `signInAlert` when the sign-in created the account. */
const accountCreatedAlert = (deviceLabel: string) =>
  `تمّ إنشاء حساب في وِردك برقمك من ${deviceLabel}. إن لم تكن أنت، اضغط «لستُ أنا» لتسجيل الخروج من كل الأجهزة.`;

/** Meta's authentication template: the PIN with a copy-code button. */
export const PIN_TEMPLATE = "wirdak_pin";

/**
 * The 6-digit PIN as the authentication template, whose copy-code button
 * takes the PIN too. Falls back to the text reply if Graph refuses the
 * template (paused, or not approved yet), so a sign-in never waits on Meta.
 * Not when the request got no answer: the template may have gone out, and a
 * second PIN message would only confuse. `fallback` words the text reply
 * (the admin panel has its own).
 */
export async function sendPin(
  to: string,
  pin: string,
  fallback: (pin: string) => string = pinReply,
): Promise<boolean> {
  const outcome = await postTemplate(to, {
    name: PIN_TEMPLATE,
    body: [pin],
    buttonParam: pin,
  });
  if (outcome === "refused") return await sendWhatsAppText(to, fallback(pin));
  return outcome === "sent";
}

/**
 * The "verified" reply (spec 5.2 step 5), with a button back to the page the
 * sign-in started on (already cleaned by `cleanReturnPath`) on this
 * deployment's own `SITE_URL`, so staging links stay on staging.
 */
export async function sendVerified(
  to: string,
  returnPath = "/",
): Promise<boolean> {
  const url = siteUrl();
  if (!url) return await sendWhatsAppText(to, VERIFIED);
  const path = returnPath === "/" ? "" : returnPath;
  return await sendWhatsAppLink(to, VERIFIED, {
    label: "ارجع إلى وِردك",
    url: `${url}${path}`,
  });
}

/** The admin panel sign-in alert, whose button ends every admin session of this admin. */
export async function sendAdminSignInAlert(
  to: string,
  deviceLabel: string,
  alertToken: string,
): Promise<boolean> {
  return await sendWhatsAppLink(to, adminSignInAlert(deviceLabel), {
    label: "لستُ أنا",
    url: `${adminSiteUrl()}/signout?t=${alertToken}`,
  });
}

/** The new sign-in (or new account) alert, whose button signs the other devices out. */
export async function sendSignInAlert(
  to: string,
  created: boolean,
  deviceLabel: string,
  alertToken: string,
): Promise<boolean> {
  return await sendWhatsAppLink(
    to,
    created ? accountCreatedAlert(deviceLabel) : signInAlert(deviceLabel),
    { label: "لستُ أنا", url: `${siteUrl()}/signout?t=${alertToken}` },
  );
}

// ---------------------------------------------------------------------------
// Inbound parsing

/** WhatsApp `from` / `wa_id`: country code + number, digits only (E.164 without `+`). */
export const WA_PHONE = /^[1-9]\d{6,14}$/;
const MAX_MESSAGE_ID = 256;
/** WhatsApp caps text messages at 4096 characters. */
const MAX_TEXT = 4096;
/** Only this much of an incoming message is scanned for a code (or relayed). */
export const MAX_SCANNED_TEXT = 500;

/** A button payload is at most this long (Meta allows 256). */
const MAX_PAYLOAD = 256;

export type IncomingMessage = {
  waMessageId: string;
  from: string;
  /** The message text; for a button tap, the button's title; empty for media. */
  text: string;
  /** The tapped button's payload (a template quick reply, or an interactive reply). */
  payload?: string;
  /** The sender's WhatsApp profile name. */
  profileName?: string;
  /** A photo, sticker, voice note or other message with no text to read. */
  media?: boolean;
};

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null;
}

/** A message from untrusted fields, or `null` unless all three are well-formed. */
function toMessage(
  id: unknown,
  from: unknown,
  text: unknown,
): IncomingMessage | null {
  if (
    typeof id !== "string" ||
    id.length === 0 ||
    id.length > MAX_MESSAGE_ID ||
    typeof from !== "string" ||
    !WA_PHONE.test(from) ||
    typeof text !== "string"
  ) {
    return null;
  }
  return { waMessageId: id, from, text };
}

/** Messages with nothing to read that still come from the person: they count as a reply. */
const MEDIA_TYPES: ReadonlySet<unknown> = new Set([
  "image",
  "sticker",
  "audio",
  "video",
  "document",
  "location",
  "contacts",
  "reaction",
]);

/** `m`'s text and button payload: a text message, a button tap, or media (no text). */
function textAndPayload(
  m: Record<string, unknown>,
): { text: unknown; payload?: string; media?: true } | null {
  if (m.type === "text" && isObject(m.text)) return { text: m.text.body };
  if (MEDIA_TYPES.has(m.type)) return { text: "", media: true };
  if (m.type === "button" && isObject(m.button)) {
    return payloadOf(m.button.text, m.button.payload);
  }
  if (
    m.type === "interactive" &&
    isObject(m.interactive) &&
    m.interactive.type === "button_reply" &&
    isObject(m.interactive.button_reply)
  ) {
    const reply = m.interactive.button_reply;
    return payloadOf(reply.title, reply.id);
  }
  return null;
}

function payloadOf(
  text: unknown,
  payload: unknown,
): { text: unknown; payload: string } | null {
  return typeof payload === "string" &&
    payload.length > 0 &&
    payload.length <= MAX_PAYLOAD
    ? { text: typeof text === "string" ? text : "", payload }
    : null;
}

/**
 * A profile name as `cleanKhatmaName` cleans it (control and bidi characters
 * out, 60 code points, a letter or digit left), or `undefined` when there is none.
 */
function cleanProfileName(name: unknown): string | undefined {
  if (typeof name !== "string") return undefined;
  return cleanKhatmaName(name) ?? undefined;
}

/** `s` cut to `max` code points, so a cut never leaves half a surrogate pair. */
function cutCodePoints(s: string, max: number): string {
  return Array.from(s).slice(0, max).join("");
}

/** The profile names in `value.contacts`, by `wa_id`. */
function profileNames(contacts: unknown): Map<string, string> {
  const names = new Map<string, string>();
  if (!Array.isArray(contacts)) return names;
  for (const c of contacts) {
    if (!isObject(c) || typeof c.wa_id !== "string") continue;
    const name = isObject(c.profile) ? cleanProfileName(c.profile.name) : null;
    if (name) names.set(c.wa_id, name);
  }
  return names;
}

/**
 * Messages from a Cloud API webhook payload: text, template quick-reply taps
 * and interactive reply-button taps (their title as `text`, their payload as
 * `payload`), and media, stickers, voice notes and reactions (`media`, with
 * no text), each with the sender's profile name. Anything else (statuses,
 * malformed entries) is skipped.
 * With `onlyPhoneNumberId`, messages addressed to any other business number
 * (`value.metadata.phone_number_id`), or with no metadata, are skipped too.
 */
export function parseIncoming(
  payload: unknown,
  onlyPhoneNumberId?: string,
): IncomingMessage[] {
  const out: IncomingMessage[] = [];
  if (!isObject(payload) || !Array.isArray(payload.entry)) return out;
  for (const entry of payload.entry) {
    if (!isObject(entry) || !Array.isArray(entry.changes)) continue;
    for (const change of entry.changes) {
      if (!isObject(change) || !isObject(change.value)) continue;
      if (onlyPhoneNumberId !== undefined) {
        const metadata = change.value.metadata;
        if (
          !isObject(metadata) ||
          metadata.phone_number_id !== onlyPhoneNumberId
        ) {
          continue;
        }
      }
      const messages = change.value.messages;
      if (!Array.isArray(messages)) continue;
      const names = profileNames(change.value.contacts);
      for (const m of messages) {
        if (!isObject(m)) continue;
        const content = textAndPayload(m);
        if (content === null) continue;
        const message = toMessage(m.id, m.from, content.text);
        if (message === null) continue;
        const profileName = names.get(message.from);
        out.push({
          ...message,
          text: message.text.slice(0, MAX_TEXT),
          ...(content.payload !== undefined && { payload: content.payload }),
          ...(content.media && { media: true }),
          ...(profileName !== undefined && { profileName }),
        });
      }
    }
  }
  return out;
}

/** The message in a relay call (`relayIncoming` below), or `null` if malformed. */
export function parseRelayed(payload: unknown): IncomingMessage | null {
  if (!isObject(payload)) return null;
  const message = toMessage(payload.waMessageId, payload.from, payload.text);
  if (message === null || message.text.length > MAX_SCANNED_TEXT) return null;
  let relayed: IncomingMessage = message;
  if (payload.payload !== undefined) {
    if (
      typeof payload.payload !== "string" ||
      payload.payload.length === 0 ||
      payload.payload.length > MAX_PAYLOAD
    ) {
      return null;
    }
    relayed = { ...relayed, payload: payload.payload };
  }
  if (payload.media !== undefined) {
    if (payload.media !== true) return null;
    relayed = { ...relayed, media: true };
  }
  const profileName = cleanProfileName(payload.profileName);
  return profileName === undefined ? relayed : { ...relayed, profileName };
}

// ---------------------------------------------------------------------------
// Outbound

const SEND_ATTEMPTS = 2;
const SEND_RETRY_DELAY_MS = 500;

const textParams = (values: string[]) =>
  values.map((text) => ({ type: "text", text: cleanParam(text) }));

/**
 * A message payload as one readable string: the text; the text, then the
 * button as `[label] url`, or each reply button as `[title] id`; or `[template name]` and its parameters joined
 * by ` | `. Dev logs print it, and tests compare it.
 */
export function describeMessage(payload: unknown): string {
  if (!isObject(payload)) return "";
  if (isObject(payload.text)) return String(payload.text.body);
  const interactive = payload.interactive;
  if (isObject(interactive)) {
    const body = isObject(interactive.body) ? interactive.body.text : "";
    const action = isObject(interactive.action) ? interactive.action : {};
    if (Array.isArray(action.buttons)) {
      const lines = action.buttons.map((b: unknown) => {
        const reply = isObject(b) && isObject(b.reply) ? b.reply : {};
        return `\n[${String(reply.title)}] ${String(reply.id)}`;
      });
      return `${String(body)}${lines.join("")}`;
    }
    const button = isObject(action.parameters) ? action.parameters : {};
    return `${String(body)}\n[${String(button.display_text)}] ${String(button.url)}`;
  }
  const template = payload.template;
  if (isObject(template)) {
    const components = Array.isArray(template.components)
      ? template.components
      : [];
    const params = components.flatMap((c: unknown) =>
      isObject(c) && Array.isArray(c.parameters)
        ? c.parameters.map((p: unknown) =>
            isObject(p)
              ? String(p.type === "payload" ? p.payload : p.text)
              : "",
          )
        : [],
    );
    return `[${String(template.name)}] ${params.join(" | ")}`;
  }
  return "";
}

/**
 * Posts one message payload to the Graph API. Never throws: a failed reply
 * must not undo the state change that triggered it. The message (which may
 * hold a PIN or a sign-out link) is logged only in dev when no access token is
 * set; prod logs keep to the HTTP status and Graph error code.
 */
/**
 * `refused` means nothing was sent: Graph answered with an error status, or
 * this is staging and the number isn't in `WHATSAPP_ALLOWED_RECIPIENTS`;
 * `failed` means no answer came (or nothing could be tried), so it may have been.
 */
type PostOutcome = "sent" | "refused" | "failed";

/**
 * The digits of each number in `WHATSAPP_ALLOWED_RECIPIENTS`: full
 * international numbers in Latin digits, separated by commas. Spaces, `+` and
 * dashes are ignored, so `+971 50 000 0001` and `971500000001` are the same.
 */
function allowedRecipients(): string[] {
  return (env("WHATSAPP_ALLOWED_RECIPIENTS") ?? "")
    .split(",")
    .map((entry) => entry.replace(/\D/g, ""))
    .filter((entry) => entry !== "");
}

/** Staging shares production's number, so it may message only the listed numbers. */
function stagingMayMessage(digits: string): boolean {
  return allowedRecipients().includes(digits);
}

async function postMessage(
  to: string,
  payload: Record<string, unknown>,
): Promise<PostOutcome> {
  const digits = to.replace(/\D/g, "");
  // Checked before anything is logged or sent, and never logs the number.
  if (isStaging() && !stagingMayMessage(digits)) {
    console.error("whatsapp_recipient_not_allowed: message not sent");
    return "refused";
  }
  const token = env("WHATSAPP_ACCESS_TOKEN");
  if (!token) {
    if (isDev()) {
      console.log(`[whatsapp:dev] to +${digits}:\n${describeMessage(payload)}`);
      return "sent";
    }
    console.error("whatsapp_not_configured: reply not sent");
    return "failed";
  }
  const phoneNumberId = env("WHATSAPP_PHONE_NUMBER_ID");
  const version = env("WHATSAPP_GRAPH_VERSION");
  if (!phoneNumberId || !version) {
    console.error("whatsapp_not_configured: reply not sent");
    return "failed";
  }
  const url = `https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(phoneNumberId)}/messages`;
  const init: RequestInit = {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: digits,
      ...payload,
    }),
  };
  for (let attempt = 1; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, init);
    } catch (err) {
      console.error(
        `whatsapp send failed: ${err instanceof Error ? err.name : "error"}`,
      );
      return "failed";
    }
    if (res.ok) return "sent";
    console.error(
      `whatsapp send failed: HTTP ${res.status}${await errorDetail(res)}`,
    );
    // Throttling and server errors are retried once; other 4xx never are.
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= SEND_ATTEMPTS) return "refused";
    await new Promise((resolve) => setTimeout(resolve, SEND_RETRY_DELAY_MS));
  }
}

/**
 * The whole error body in dev; in prod only Graph's numeric error code, which
 * describes the request and never echoes the message.
 */
async function errorDetail(res: Response): Promise<string> {
  const raw = await res.text().catch(() => "");
  if (isDev()) return ` ${raw}`;
  try {
    const parsed: unknown = JSON.parse(raw);
    const code =
      isObject(parsed) && isObject(parsed.error) ? parsed.error.code : null;
    return typeof code === "number" ? ` code ${code}` : "";
  } catch {
    return "";
  }
}

/** A free-form text message (only delivered inside the 24-hour window). */
export async function sendWhatsAppText(
  to: string,
  body: string,
): Promise<boolean> {
  return (await postMessage(to, { type: "text", text: { body } })) === "sent";
}

/** An approved template in Arabic; empty components are left out. */
export async function sendWhatsAppTemplate(
  to: string,
  message: TemplateMessage,
): Promise<boolean> {
  return (await postTemplate(to, message)) === "sent";
}

async function postTemplate(
  to: string,
  message: TemplateMessage,
): Promise<PostOutcome> {
  const components: Record<string, unknown>[] = [];
  if (message.header !== undefined) {
    components.push({
      type: "header",
      parameters: textParams([message.header]),
    });
  }
  if (message.body && message.body.length > 0) {
    components.push({ type: "body", parameters: textParams(message.body) });
  }
  if (message.buttonParam !== undefined) {
    components.push({
      type: "button",
      sub_type: "url",
      index: "0",
      parameters: textParams([message.buttonParam]),
    });
  }
  (message.quickReplies ?? []).forEach((payload, i) => {
    components.push({
      type: "button",
      sub_type: "quick_reply",
      index: String(i),
      parameters: [{ type: "payload", payload }],
    });
  });
  return await postMessage(to, {
    type: "template",
    template: { name: message.name, language: { code: "ar" }, components },
  });
}

/** A text with one link button (inside the 24-hour window, no template needed). */
export async function sendWhatsAppLink(
  to: string,
  body: string,
  button: { label: string; url: string },
): Promise<boolean> {
  const outcome = await postMessage(to, {
    type: "interactive",
    interactive: {
      type: "cta_url",
      body: { text: body },
      action: {
        name: "cta_url",
        parameters: { display_text: button.label, url: button.url },
      },
    },
  });
  return outcome === "sent";
}

/** WhatsApp shows at most three reply buttons, each titled with 20 characters or fewer. */
export const MAX_REPLY_BUTTONS = 3;
export const MAX_BUTTON_TITLE = 20;

/**
 * A text with up to three reply buttons (inside the 24-hour window, no
 * template needed). A tap comes back as an incoming message holding the
 * button's `id` as its payload.
 */
export async function sendWhatsAppButtons(
  to: string,
  body: string,
  buttons: { id: string; title: string }[],
): Promise<boolean> {
  const outcome = await postMessage(to, {
    type: "interactive",
    interactive: {
      type: "button",
      body: { text: body },
      action: {
        buttons: buttons.slice(0, MAX_REPLY_BUTTONS).map((b) => ({
          type: "reply",
          reply: {
            id: cutCodePoints(b.id, MAX_PAYLOAD),
            title: cutCodePoints(b.title, MAX_BUTTON_TITLE),
          },
        })),
      },
    },
  });
  return outcome === "sent";
}

export const sendText = internalAction({
  args: { to: v.string(), body: v.string() },
  handler: async (_ctx, args): Promise<boolean> =>
    await sendWhatsAppText(args.to, args.body),
});

// ---------------------------------------------------------------------------
// Relay (production → staging)
//
// Staging shares production's number, so Meta delivers every message to
// production. A message production can't place is relayed to staging: a
// sign-in code it has no pending code for, a join code no khatma here has, a
// tap on a button staging sent, a rota reply from a phone that is no member
// here, or media from such a phone (so staging records it; nobody answers
// it). Staging answers whether it took it, and then
// sends its own reply (with its own `SITE_URL`); production replies only if
// staging didn't take it, couldn't be reached, or took too long. Staging sends
// before it answers, so its reply is never left waiting in a queue (a PIN
// would be stored there in the clear); the timeout leaves room for that.

export const RELAY_TIMESTAMP_HEADER = "X-Wirdak-Relay-Timestamp";
export const RELAY_SIGNATURE_HEADER = "X-Wirdak-Relay-Signature";
/** Relays older or newer than this are refused (replays are deduped anyway). */
export const RELAY_MAX_SKEW_MS = 5 * 60_000;
const RELAY_TIMEOUT_MS = 10_000;

/** `sha256=<hex>` of HMAC-SHA256(secret, `<timestamp>.<body>`). */
export async function relaySignature(
  secret: string,
  timestamp: string,
  body: string,
): Promise<string> {
  return `sha256=${await hmacSha256Hex(secret, `${timestamp}.${body}`)}`;
}

/**
 * Relays a message, with its button payload and profile name, to
 * `WHATSAPP_RELAY_URL` and returns `true` only if the other deployment took
 * it (and so sends the reply). Never throws: any
 * failure returns `false`, so production still answers the person.
 */
export async function relayIncoming(
  message: IncomingMessage,
): Promise<boolean> {
  const url = env("WHATSAPP_RELAY_URL");
  const secret = relaySecret();
  if (url === undefined || secret === undefined) return false;
  // Only a deployment that Meta calls relays, so two can't relay in a loop.
  if (inboundSource() !== "meta") return false;
  if (!url.startsWith("https://") && !isDev()) {
    console.error("whatsapp relay: WHATSAPP_RELAY_URL is not https");
    return false;
  }
  // Staging scans no further than this, so nothing more leaves production.
  const body = JSON.stringify({
    ...message,
    text: message.text.slice(0, MAX_SCANNED_TEXT),
  });
  const timestamp = String(Date.now());
  const signature = await relaySignature(secret, timestamp, body);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RELAY_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [RELAY_TIMESTAMP_HEADER]: timestamp,
        [RELAY_SIGNATURE_HEADER]: signature,
      },
      body,
      signal: controller.signal,
    });
    if (!res.ok) {
      console.error(`whatsapp relay failed: HTTP ${res.status}`);
      return false;
    }
    const out: unknown = await res.json();
    return isObject(out) && out.handled === true;
  } catch (err) {
    console.error(
      `whatsapp relay failed: ${err instanceof Error ? err.name : "error"}`,
    );
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Inbound handling

/**
 * Dedupe for webhook redeliveries: inserts the ID and returns `true` only if it
 * wasn't already there. One mutation, so concurrent redeliveries can't both pass.
 */
export const recordInbound = internalMutation({
  args: { waMessageId: v.string() },
  handler: async (ctx, { waMessageId }): Promise<boolean> => {
    const seen = await ctx.db
      .query("inboundMessages")
      .withIndex("by_waMessageId", (q) => q.eq("waMessageId", waMessageId))
      .first();
    if (seen) return false;
    await ctx.db.insert("inboundMessages", {
      waMessageId,
      receivedAt: Date.now(),
    });
    return true;
  },
});

/**
 * The rota's answer to a message, sent at once since it replies to the
 * member's own message. Returns whether anything was sent. `mayBeSignIn`: the
 * text could hold another deployment's sign-in code, so it gets no help reply.
 */
async function answerRota(
  ctx: ActionCtx,
  phone: string,
  message: IncomingMessage,
  mayBeSignIn = false,
): Promise<boolean> {
  const result = await ctx.runMutation(internal.rotaInbound.handle, {
    phone,
    text: message.text,
    ...(message.payload !== undefined && { payload: message.payload }),
    ...(message.profileName !== undefined && {
      profileName: message.profileName,
    }),
    mayBeSignIn,
    now: Date.now(),
  });
  if (!Array.isArray(result)) return false;
  for (const reply of result) {
    if (reply.buttons) {
      await sendWhatsAppButtons(phone, reply.text, reply.buttons);
    } else {
      await sendWhatsAppText(phone, reply.text);
    }
  }
  return true;
}

/**
 * Dedupes one message, routes it and sends the reply. Media only counts as a
 * rota reply and is never answered. A button tap, a join message, and a rota
 * word from a phone with a rota participant go to the rota and never to
 * sign-in matching (or its rate limit); anything else is matched against
 * sign-in codes first, then left to the rota. Returns
 * `"taken"` when nothing more should be sent (an answer, a duplicate, a bad
 * sender, or a rate-limited phone), `"unknown_code"` when another deployment
 * may place it (a sign-in code, a join code or a button tap this one doesn't
 * have, or a rota word from a phone with no participant here), else
 * `"no_code"`.
 */
export async function takeIncoming(
  ctx: ActionCtx,
  message: IncomingMessage,
): Promise<"taken" | "no_code" | "unknown_code"> {
  if (!WA_PHONE.test(message.from)) return "taken";
  const fresh = await ctx.runMutation(internal.whatsapp.recordInbound, {
    waMessageId: message.waMessageId,
  });
  if (!fresh) return "taken";

  const phone = `+${message.from}`;
  // Media has nothing to read: from a rota phone it counts as a reply, and it
  // is never answered or matched against sign-in codes. From a phone with no
  // rota participant here it goes to the other deployment (staging shares
  // production's number), which records it the same way and answers nothing.
  if (message.media) {
    const listed = await ctx.runMutation(internal.rotaInbound.recordMedia, {
      phone,
      now: Date.now(),
    });
    if (!listed) await relayIncoming(message);
    return "taken";
  }
  // A button tap is never a sign-in message, however its title reads.
  if (message.payload !== undefined) {
    if (await answerRota(ctx, phone, message)) return "taken";
    return decodePayload(message.payload) !== null ? "unknown_code" : "taken";
  }
  // A sign-in message never says «انضمام», so a join text never reaches
  // sign-in matching, even when its title holds a code. A member's «إيقاف» or
  // «تم» skips it too, so the sign-in rate limit never silences them.
  const word = classifyReply(message.text);
  if (
    findJoinCode(message.text) !== null ||
    (word !== null &&
      (await ctx.runQuery(internal.rotaInbound.hasParticipant, { phone })))
  ) {
    return (await answerRota(ctx, phone, message)) ? "taken" : "unknown_code";
  }

  // Generated here (never in a mutation); used only if the number already
  // has an account.
  const pin = randomPin();
  const result = await ctx.runMutation(internal.verification.matchIncoming, {
    phone,
    text: message.text,
    pinHash: await sha256Hex(pin),
  });
  switch (result.kind) {
    case "rate_limited":
      // A text that can't be a sign-in still gets the rota's answer.
      if (!result.codeShaped) await answerRota(ctx, phone, message);
      return "taken";
    case "no_match":
      if (await answerRota(ctx, phone, message, result.codeShaped)) {
        return "taken";
      }
      return result.codeShaped || word !== null ? "unknown_code" : "no_code";
    case "matched":
      await sendVerified(phone, result.returnPath);
      return "taken";
    case "needs_pin":
      // The same template for both; only the fallback text differs.
      await sendPin(phone, pin, result.admin ? adminPinReply : pinReply);
      return "taken";
  }
}

/** A message from Meta's webhook. */
export const handleIncoming = internalAction({
  args: {
    waMessageId: v.string(),
    from: v.string(),
    text: v.string(),
    payload: v.optional(v.string()),
    profileName: v.optional(v.string()),
    media: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<void> => {
    const outcome = await takeIncoming(ctx, args);
    if (outcome === "taken") return;
    // A code, a tap or a rota reply we can't place may be staging's.
    if (outcome === "unknown_code" && (await relayIncoming(args))) return;
    // A tap never gets the sign-in reply.
    if (args.payload !== undefined) return;
    // A join code neither deployment has is a khatma we can't find.
    const reply =
      findJoinCode(args.text) !== null ? unknownJoinText : NO_MATCH_REPLY;
    await sendWhatsAppText(`+${args.from}`, reply);
  },
});
