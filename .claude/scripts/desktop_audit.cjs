#!/usr/bin/env node
/**
 * Desktop screenshot sweep: every page in Demo Mode at desktop widths.
 *
 * Desktop layout bugs (empty margins, a tiny scroll region in a big card, a
 * chart that fills a third of its card, controls that move when a toolbar
 * wraps) pass every functional test, so they are caught by looking. This
 * saves a full-page screenshot of each page at each width to look at.
 *
 * Needs both servers up:
 *
 *   python .claude/scripts/with_server.py -- node .claude/scripts/desktop_audit.cjs <out-dir>
 *
 * Options:
 *   --widths 1440,1920   viewport widths (default 1440,1920)
 *   --only budget,liabilities   pages whose name contains one of these
 *   --base http://localhost:5173   frontend URL (default: FRONTEND_URL or :5173)
 *   --api http://localhost:8000/api   backend API (default: E2E_API_BASE or :8000)
 */
const fs = require("fs");
const path = require("path");
// Playwright is installed under frontend/, which is not on this file's
// module path.
const { chromium } = require(
  require.resolve("playwright", { paths: [path.join(__dirname, "../../frontend")] }),
);

const PAGES = [
  ["dashboard", "/"],
  ["transactions", "/transactions"],
  ["refunds", "/refunds"],
  ["budget-overview", "/budget"],
  ["budget-monthly", "/budget?tab=monthly"],
  ["budget-yearly", "/budget?tab=yearly"],
  ["budget-projects", "/budget?tab=projects"],
  ["categories", "/categories"],
  ["wealth", "/wealth"],
  ["investments", "/investments"],
  ["liabilities", "/liabilities"],
  ["insurances", "/insurances"],
  ["early-retirement", "/early-retirement"],
  ["data-sources", "/data-sources"],
  ["data-flow", "/data-flow"],
  ["settings", "/settings"],
];

function parseArgs(argv) {
  const opts = {
    out: null,
    widths: [1440, 1920],
    only: null,
    base: process.env.FRONTEND_URL || "http://localhost:5173",
    api: process.env.E2E_API_BASE || "http://localhost:8000/api",
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--widths") opts.widths = argv[++i].split(",").map(Number);
    else if (arg === "--only") opts.only = argv[++i].split(",");
    else if (arg === "--base") opts.base = argv[++i];
    else if (arg === "--api") opts.api = argv[++i];
    else if (!opts.out) opts.out = arg;
  }
  if (!opts.out) {
    console.error("usage: desktop_audit.cjs <out-dir> [--widths 1440,1920] [--only a,b]");
    process.exit(2);
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  fs.mkdirSync(opts.out, { recursive: true });
  const pages = opts.only
    ? PAGES.filter(([name]) => opts.only.some((needle) => name.includes(needle)))
    : PAGES;

  const prepared = await fetch(`${opts.api}/testing/demo/prepare`, { method: "POST" });
  if (!prepared.ok) throw new Error(`demo/prepare answered ${prepared.status}`);

  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined;
  const browser = await chromium.launch(executablePath ? { executablePath } : {});
  try {
    for (const width of opts.widths) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      await page.addInitScript(() => localStorage.setItem("fad_demo_mode", "1"));
      for (const [name, route] of pages) {
        await page.goto(opts.base + route);
        await page.waitForLoadState("networkidle").catch(() => {});
        // Cards below the fold mount as they scroll near; walk the page so
        // the screenshot shows them rather than their placeholders.
        await page.evaluate(async () => {
          for (let y = 0; y < document.body.scrollHeight; y += 800) {
            window.scrollTo(0, y);
            await new Promise((r) => setTimeout(r, 300));
          }
          window.scrollTo(0, 0);
        });
        await page.waitForLoadState("networkidle").catch(() => {});
        await page.waitForTimeout(1500);
        const file = path.join(opts.out, `${name}-${width}.png`);
        await page.screenshot({ path: file, fullPage: true });
        console.log(file);
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
