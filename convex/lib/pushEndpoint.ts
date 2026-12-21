/**
 * The browsers' push services. The server POSTs to a subscription's endpoint, and the endpoint
 * comes from the client, so without this list anyone signed in could have the server send
 * requests to any https address they chose. A host matches itself and its subdomains.
 *
 * No vendor publishes one list. These are the services browsers use today: FCM for Chrome,
 * Android, Samsung Internet, Opera and other Chromium browsers; Mozilla's autopush for Firefox
 * (served from both its domains); WNS for Edge on Windows; Apple's for Safari on macOS and iOS.
 * A browser on another service is refused and its host logged, so a missing one shows up in the
 * Convex logs.
 */
const PUSH_SERVICE_HOSTS = [
  "fcm.googleapis.com",
  // Chrome's older GCM endpoints; kept for subscriptions made before FCM.
  "android.googleapis.com",
  "push.services.mozilla.com",
  "mozaws.net",
  "notify.windows.com",
  "push.apple.com",
];

/** Whether `endpoint` is a plain https URL on one of the known push services. */
export function isPushServiceEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  // No other port and no credentials: only the service's own https address.
  if (url.port !== "" || url.username !== "" || url.password !== "") {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return PUSH_SERVICE_HOSTS.some(
    (known) => host === known || host.endsWith(`.${known}`),
  );
}

/** The host of a refused endpoint, for the log: never the whole URL, whose path is a secret. */
export function endpointHost(endpoint: string): string {
  try {
    return new URL(endpoint).hostname.slice(0, 100);
  } catch {
    return "(not a URL)";
  }
}
