import { test as teardown } from "@playwright/test";
import { resetDemoData } from "./helpers";

/**
 * Discards whatever the `mutating` specs wrote, so the next run — or anyone
 * browsing Demo Mode by hand — starts from the frozen snapshot.
 */
teardown("reset the demo database", async () => {
  await resetDemoData();
});
