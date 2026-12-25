import { resetDemoData } from "./helpers";

/**
 * Rebuild the demo database after every run, pass or fail: an interrupted run
 * skips `demo.teardown.ts` and would leave its writes behind. Errors are
 * swallowed — with the backend already gone there is nothing to clean up.
 */
export default async function globalTeardown() {
  await resetDemoData().catch(() => {});
}
