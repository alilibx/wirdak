import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Connect, type Plugin } from "vite";

/** Serves /privacy from public/privacy.html, as the vercel.json rewrite does in production. */
function privacyPage(): Plugin {
  const rewrite: Connect.NextHandleFunction = (req, _res, next) => {
    if (req.url?.split("?")[0] === "/privacy") req.url = "/privacy.html";
    next();
  };
  return {
    name: "privacy-page",
    configureServer: (server) => void server.middlewares.use(rewrite),
    configurePreviewServer: (server) => void server.middlewares.use(rewrite),
  };
}

/**
 * Runs api/status.ts for /api/status in `vite dev`, as Vercel does in production, so the public
 * status page works locally. It reads WIRDAK_CONVEX_SITE_URL and PREVIEW_SECRET from the shell.
 */
function statusApi(): Plugin {
  return {
    name: "status-api",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split("?")[0] !== "/api/status") return next();
        void (async () => {
          const mod = (await server.ssrLoadModule("/api/status.ts")) as {
            default: { fetch(request: Request): Promise<Response> };
          };
          const ip = req.socket.remoteAddress ?? "";
          const answer = await mod.default.fetch(
            new Request(new URL(req.url ?? "/", "http://localhost"), {
              method: req.method ?? "GET",
              headers: { "x-forwarded-for": ip },
            }),
          );
          res.statusCode = answer.status;
          answer.headers.forEach((value, key) => res.setHeader(key, value));
          res.end(await answer.text());
        })().catch(next);
      });
    },
  };
}

/** The release, from the root package.json that release-please bumps (apps/web stays 0.0.0). */
const appVersion = (
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL("../../package.json", import.meta.url)),
      "utf8",
    ),
  ) as { version: string }
).version;

export default defineConfig({
  plugins: [react(), tailwindcss(), privacyPage(), statusApi()],
  define: { __APP_VERSION__: JSON.stringify(appVersion) },
  resolve: {
    alias: {
      "@convex": fileURLToPath(new URL("../../convex", import.meta.url)),
    },
  },
});
