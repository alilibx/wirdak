import { afterEach, beforeEach, expect, test, vi } from "vitest";

const m = vi.hoisted(() => ({ sent: [] as string[] }));
vi.mock("web-push", () => ({
  sendNotification: vi.fn(async (sub: { endpoint: string }) => {
    m.sent.push(sub.endpoint);
    return {};
  }),
}));

const { sendToSubscriptions } = await import("./pushNode");

const keys = { p256dh: "p", auth: "a" };
const GOOD = "https://fcm.googleapis.com/fcm/send/abc";
// Stored before endpoints were checked: never posted to again.
const OLD_BAD = "https://attacker.example/collect";

beforeEach(() => {
  m.sent = [];
  vi.stubEnv("VAPID_PUBLIC_KEY", "pub");
  vi.stubEnv("VAPID_PRIVATE_KEY", "priv");
  vi.stubEnv("VAPID_SUBJECT", "mailto:x@example.com");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

test("an endpoint off the push services is never posted to, and is dropped", async () => {
  const onGone = vi.fn(async () => undefined);
  await sendToSubscriptions(
    [
      { endpoint: GOOD, ...keys },
      { endpoint: OLD_BAD, ...keys },
    ],
    { title: "x" },
    onGone,
  );
  expect(m.sent).toEqual([GOOD]);
  expect(onGone).toHaveBeenCalledWith([OLD_BAD]);
});

test("without VAPID keys nothing is sent, but a bad endpoint is still dropped", async () => {
  vi.stubEnv("VAPID_PRIVATE_KEY", "");
  const onGone = vi.fn(async () => undefined);
  await sendToSubscriptions([{ endpoint: OLD_BAD, ...keys }], {}, onGone);
  expect(m.sent).toEqual([]);
  expect(onGone).toHaveBeenCalledWith([OLD_BAD]);
});

test("good endpoints alone report nothing gone", async () => {
  const onGone = vi.fn(async () => undefined);
  await sendToSubscriptions([{ endpoint: GOOD, ...keys }], {}, onGone);
  expect(m.sent).toEqual([GOOD]);
  expect(onGone).not.toHaveBeenCalled();
});
