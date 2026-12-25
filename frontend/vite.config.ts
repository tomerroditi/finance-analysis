import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Restrict loadEnv to VITE_-prefixed variables so a stray secret in `.env`
  // (DB_PASSWORD, API_KEY, etc.) cannot accidentally be pulled into the
  // client bundle or logged via this config.
  const viteEnv = loadEnv(mode, process.cwd(), "VITE_");
  const port = parseInt(process.env.PORT || "", 10) || 5173;
  // /api proxy target: an explicit VITE_BACKEND_URL wins (used by the
  // isolated-e2e orchestrator); otherwise derive it from BACKEND_PORT so
  // `./start.sh` can move both servers with two env vars.
  const backendUrl =
    viteEnv.VITE_BACKEND_URL ||
    `http://127.0.0.1:${process.env.BACKEND_PORT || "8000"}`;

  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        // index.html's CSP allows any ws:/wss: host for Vite's HMR socket;
        // a production bundle opens no websocket, and leaving it would let
        // injected script exfiltrate to any host.
        name: "csp-drop-dev-websockets",
        apply: "build",
        transformIndexHtml: (html: string) =>
          html.replace("connect-src 'self' ws: wss:", "connect-src 'self'"),
      },
      VitePWA({
        // generateSW: Workbox builds the SW from JSON config. We previously
        // ran injectManifest with a hand-written src/sw.ts to use a custom
        // fetchDidFail plugin, but that path consistently failed Vercel's
        // build (works locally + GitHub Actions). The network-failure
        // surface is now reproduced client-side via an axios response
        // interceptor in src/services/api.ts, so we don't need the inline
        // plugin and can stay on the simpler, build-portable generateSW
        // strategy.
        registerType: "prompt",
        injectRegister: false,
        includeAssets: ["favicon.svg", "icons/apple-touch-icon.png"],
        manifest: {
          name: "Finance Analysis",
          short_name: "Finance",
          description: "Personal finance tracking and analysis dashboard.",
          theme_color: "#0f172a",
          background_color: "#0f172a",
          display: "standalone",
          orientation: "portrait",
          start_url: "/",
          scope: "/",
          icons: [
            {
              src: "/icons/icon-192.png",
              sizes: "192x192",
              type: "image/png",
              purpose: "any",
            },
            {
              src: "/icons/icon-512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "any",
            },
            {
              src: "/icons/icon-512-maskable.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
          ],
        },
        workbox: {
          globPatterns: ["**/*.{js,css,html,svg,png,ico,webmanifest,woff2}"],
          navigateFallback: "/index.html",
          // A `/?apiToken=` share link must reach the server, which swaps
          // the token for a cookie; the cached shell would swallow it.
          navigateFallbackDenylist: [
            /^\/api\//,
            /^\/docs/,
            /^\/openapi/,
            /[?&]apiToken=/,
          ],
          cleanupOutdatedCaches: true,
          // Push + notification-click handlers (public/push-sw.js): an
          // automatic sync that needs a one-time code asks for it by push,
          // and tapping the notification opens the code prompt.
          importScripts: ["push-sw.js"],
          runtimeCaching: [
            {
              // Cacheable API GETs. Excluded:
              //   /api/scraping/*    real-time scraper state
              //   /api/sync-schedules next automatic sync moves with
              //                      every scrape
              //   /api/notifications/* push subscription state is the
              //                      browser's own, never a cached copy
              //   /api/credentials*  PII (account metadata)
              //   /api/backups       must reflect server truth
              //   /api/onboarding/*  setup-time signal — stale cache
              //                      would mis-route a fresh user
              //   /api/updates/*     cache lives on the backend; a stale
              //                      browser cache would suppress new
              //                      version notifications for hours
              //   /api/uninstall     destructive, one-shot, never cached
              //   /api/testing/*     demo-mode toggle/status is real-time
              //                      process state; a stale cached
              //                      demo_mode:true resurrects demo mode in
              //                      the UI when the backend is slow to boot
              //   any request carrying X-FAD-Demo — the runtime cache is
              //     keyed by URL, and a header does not vary that key, so
              //     caching demo responses would let one be served to a
              //     real-mode request. Demo Mode is a testing affordance
              //     and has no use for offline support.
              urlPattern: ({ url, request }) =>
                request.method === "GET" &&
                url.pathname.startsWith("/api/") &&
                !url.pathname.startsWith("/api/scraping/") &&
                !url.pathname.startsWith("/api/sync-schedules") &&
                !url.pathname.startsWith("/api/notifications/") &&
                !url.pathname.startsWith("/api/credentials") &&
                !url.pathname.startsWith("/api/backups") &&
                !url.pathname.startsWith("/api/onboarding/") &&
                !url.pathname.startsWith("/api/updates/") &&
                !url.pathname.startsWith("/api/version") &&
                !url.pathname.startsWith("/api/uninstall") &&
                !url.pathname.startsWith("/api/testing/") &&
                !request.headers.get("X-FAD-Demo"),
              handler: "NetworkFirst",
              options: {
                cacheName: "finance-api-get-v2",
                // Only ever trips on a connection that is up but not
                // answering. NetworkFirst already falls back to the cache
                // the instant a request *errors* (offline, refused), so this
                // timeout is not what makes offline work — it only decides
                // how long a live-but-silent connection is given.
                //
                // It used to be 4 s, which quietly reinterpreted "the server
                // is still computing" as "the network is down" and served
                // the previous body instead. On a real database the derived
                // analytics reads (recurring detection, budget overview,
                // forecast, insights) routinely pass 4 s — and *always* do
                // right after a write, because the commit discards the
                // backend's `data_cache` generation and the next read pays
                // the full recompute. The result: confirm a recurring
                // charge, and ~4 s later the pre-confirmation body landed
                // and put it back in "needs review" for good. Any optimistic
                // update on a slow endpoint was exposed the same way.
                //
                // 30 s sits above any plausible recompute and matches the
                // window `prod_server.py` already uses to declare a wedged
                // backend (3 missed 10 s health probes).
                networkTimeoutSeconds: 30,
                expiration: {
                  maxEntries: 200,
                  maxAgeSeconds: 60 * 60 * 24 * 7,
                },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
    ],
    build: {
      // Pages are lazy route chunks (App.tsx). Libraries are grouped so a
      // deploy that only touches app code keeps them cached, and so the
      // charting stack loads only with the first page that draws a chart.
      rolldownOptions: {
        output: {
          codeSplitting: {
            // Higher priority claims a module first. `charts` is lowest so
            // a dependency it shares with an eager library (e.g.
            // use-sync-external-store) is not pulled into the lazy chunk,
            // which would make the entry preload all of recharts.
            groups: [
              {
                name: "react",
                priority: 3,
                test: /[\\/]node_modules[\\/](react|react-dom|scheduler|react-router)[\\/]/,
              },
              {
                name: "vendor",
                priority: 2,
                test: /[\\/]node_modules[\\/](@tanstack|i18next|react-i18next|axios|zustand|use-sync-external-store|idb-keyval|date-fns|lucide-react)[\\/]/,
              },
              {
                name: "charts",
                priority: 1,
                test: /[\\/]node_modules[\\/](recharts|victory-vendor|d3-[^\\/]+)[\\/]/,
              },
            ],
          },
        },
      },
    },
    server: {
      port,
      proxy: {
        "/api": {
          target: backendUrl,
          changeOrigin: true,
        },
      },
    },
  };
});
