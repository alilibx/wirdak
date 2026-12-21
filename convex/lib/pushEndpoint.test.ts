import { describe, expect, it } from "vitest";
import { endpointHost, isPushServiceEndpoint } from "./pushEndpoint";

describe("isPushServiceEndpoint", () => {
  it.each([
    // Chrome, Android, Samsung Internet, Opera, Brave
    "https://fcm.googleapis.com/fcm/send/abc:APA91b",
    "https://fcm.googleapis.com/wp/abc",
    "https://android.googleapis.com/gcm/send/abc",
    // Firefox, on both of Mozilla's domains
    "https://updates.push.services.mozilla.com/wpush/v2/gAAAAAB",
    "https://updates-push.services.mozaws.net/wpush/v1/gAAAAAB",
    // Edge on Windows
    "https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB",
    "https://sg2p.notify.windows.com/w/?token=BQYAAAB",
    // Safari on macOS and iOS
    "https://web.push.apple.com/QGuQyavXutnMPC",
    "https://FCM.GOOGLEAPIS.COM/fcm/send/abc",
  ])("allows %s", (endpoint) => {
    expect(isPushServiceEndpoint(endpoint)).toBe(true);
  });

  it.each([
    ["not https", "http://fcm.googleapis.com/fcm/send/abc"],
    ["any other host", "https://attacker.example/collect"],
    ["a lookalike suffix", "https://fcm.googleapis.com.attacker.example/x"],
    ["a lookalike prefix", "https://evilnotify.windows.com/w/"],
    ["another Google host", "https://www.googleapis.com/x"],
    ["an internal address", "https://169.254.169.254/latest/meta-data"],
    ["localhost", "https://localhost/x"],
    ["another port", "https://fcm.googleapis.com:8443/fcm/send/abc"],
    ["credentials", "https://user:pass@fcm.googleapis.com/fcm/send/abc"],
    ["not a URL", "fcm.googleapis.com/fcm/send/abc"],
    ["empty", ""],
  ])("refuses %s", (_why, endpoint) => {
    expect(isPushServiceEndpoint(endpoint)).toBe(false);
  });
});

describe("endpointHost", () => {
  it("logs only the host, never the secret path", () => {
    expect(endpointHost("https://attacker.example/secret-token")).toBe(
      "attacker.example",
    );
    expect(endpointHost("nonsense")).toBe("(not a URL)");
  });
});
