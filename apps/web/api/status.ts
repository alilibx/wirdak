/**
 * Serves `/api/status?token=`: the data behind a rota khatma's public status
 * page (`/s/:token`). It asks Convex with the website's secret and the
 * visitor's IP, and lets Vercel's CDN keep each answer for a minute, so a link
 * shared in a big group costs Convex about one call a minute, not one a visit.
 * Convex rate-limits whatever gets past the cache.
 */

const LOOKUP_TIMEOUT_MS = 3000;
/** The browser always asks again; the CDN keeps the answer a minute, then serves it stale while it refreshes. */
const CACHE_FOUND = "public, max-age=0, s-maxage=60, stale-while-revalidate=60";
/** An unknown or turned-off link: cached too, so guessing costs Convex nothing more. */
const CACHE_NOT_FOUND = "public, max-age=0, s-maxage=60";
const NO_STORE = "no-store";
const TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;

function json(status: number, body: string, cache: string): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cache,
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== "GET") {
      return json(405, `{"error":"method"}`, NO_STORE);
    }
    const token = new URL(request.url).searchParams.get("token") ?? "";
    if (!TOKEN_RE.test(token)) {
      return json(404, `{"error":"not_found"}`, CACHE_NOT_FOUND);
    }
    const site = process.env["WIRDAK_CONVEX_SITE_URL"];
    const secret = process.env["PREVIEW_SECRET"];
    if (!site || !secret) return json(503, `{"error":"unavailable"}`, NO_STORE);

    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
    try {
      // Only the token goes on: any other parameter a visitor adds is dropped.
      const url = new URL("/api/status", site);
      url.searchParams.set("token", token);
      const res = await fetch(url, {
        headers: { "X-Preview-Secret": secret, "X-Visitor-Ip": ip },
        signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
      });
      if (res.status === 200) return json(200, await res.text(), CACHE_FOUND);
      if (res.status === 404) {
        return json(404, `{"error":"not_found"}`, CACHE_NOT_FOUND);
      }
      if (res.status === 429) {
        return json(429, `{"error":"rate_limited"}`, NO_STORE);
      }
      return json(502, `{"error":"unavailable"}`, NO_STORE);
    } catch {
      return json(502, `{"error":"unavailable"}`, NO_STORE);
    }
  },
};
