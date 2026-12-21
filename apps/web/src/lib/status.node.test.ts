import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import status from "../../api/status";

const ENV = {
  WIRDAK_CONVEX_SITE_URL: "https://x.convex.site",
  PREVIEW_SECRET: "s3cret",
};
const TOKEN = "AbCdEfGhIjKlMnOpQrStUv";
const BODY = `{"name":"ختمة","day":null}`;

let fetchMock: ReturnType<typeof vi.fn>;

function stubFetch(answer: () => Promise<Response>) {
  fetchMock = vi.fn(answer);
  vi.stubGlobal("fetch", fetchMock);
}

function req(query = `token=${TOKEN}`, method = "GET") {
  return new Request(`https://wirdak.app/api/status?${query}`, {
    method,
    headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1" },
  });
}

beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("api/status", () => {
  it("passes the status on, cached a minute at the edge and kept out of search", async () => {
    stubFetch(async () => new Response(BODY, { status: 200 }));
    const res = await status.fetch(req(`token=${TOKEN}&bust=1`));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(BODY);
    expect(res.headers.get("Cache-Control")).toBe(
      "public, max-age=0, s-maxage=60, stale-while-revalidate=60",
    );
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    // Only the token goes on, whatever else the visitor added.
    expect(String(url)).toBe(`https://x.convex.site/api/status?token=${TOKEN}`);
    const headers = init.headers as Record<string, string>;
    expect(headers["X-Preview-Secret"]).toBe("s3cret");
    expect(headers["X-Visitor-Ip"]).toBe("203.0.113.9");
  });

  it("answers a malformed token itself, without asking Convex", async () => {
    stubFetch(async () => new Response(BODY));
    for (const q of ["", "token=short", `token=${TOKEN}x`, "token=a%2Fb"]) {
      const res = await status.fetch(req(q));
      expect(res.status).toBe(404);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("caches a not-found, but never a refusal or a failure", async () => {
    stubFetch(async () => new Response("{}", { status: 404 }));
    let res = await status.fetch(req());
    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toBe(
      "public, max-age=0, s-maxage=60",
    );

    stubFetch(async () => new Response("{}", { status: 429 }));
    res = await status.fetch(req());
    expect(res.status).toBe(429);
    expect(res.headers.get("Cache-Control")).toBe("no-store");

    for (const answer of [
      async () => new Response("{}", { status: 401 }),
      async () => {
        throw new DOMException("timeout", "TimeoutError");
      },
    ]) {
      stubFetch(answer);
      res = await status.fetch(req());
      expect(res.status).toBe(502);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
    }
  });

  it("refuses anything but GET, and says unavailable without its settings", async () => {
    stubFetch(async () => new Response(BODY));
    expect((await status.fetch(req(undefined, "POST"))).status).toBe(405);
    vi.stubEnv("PREVIEW_SECRET", "");
    expect((await status.fetch(req())).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
