import { test as setup } from "@playwright/test";
import { enableDemoMode } from "./helpers";

/**
 * Builds the demo database file once, before the `read-only` project fans its
 * specs across workers, so several workers can't race to create it. It does not
 * switch Demo Mode on for the suite: each spec does that for its own browser.
 */
setup("prepare the demo database", async ({ page }) => {
  await enableDemoMode(page);
});
