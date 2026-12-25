import { test, expect, type Page } from "@playwright/test";

test.describe("DataFlow diagram", () => {
  test("diagram does not scroll after mouse button is released", async ({ page }) => {
    await page.goto("/data-flow");

    const container = page.locator('[class*="cursor-grab"]').first();
    await expect(container).toBeVisible();

    // The diagram auto-fits itself to the viewport ~120 ms after mount, which
    // both settles the layout and — at the default 1280px window — shrinks the
    // content to exactly the viewport width, leaving nothing to scroll. Two
    // things follow, and this test needs both handled.
    //
    // First, wait the fit out. Dragging before it lands pans the still-oversized
    // diagram, and the fit then clamps that scroll offset back to 0 — which
    // reads as "the diagram scrolled after the button came up" and failed this
    // test under load while passing in a fast isolated run.
    //
    // Second, zoom back in afterwards. Against a diagram that cannot scroll,
    // every reading here is 0 and the assertions hold no matter what the pan
    // handlers do — the test passed vacuously. Zooming in overflows the
    // container again, so a released drag that kept tracking the cursor
    // genuinely moves the scroll offset and genuinely fails.
    // The fit button doubles as the zoom readout, so it says when the auto-fit
    // has landed: it starts at 100% and the fit takes it below.
    await expect(page.getByRole("button", { name: "Fit to screen" })).not.toHaveText(
      "100%",
    );
    const overflow = () =>
      container.evaluate((el) => el.scrollWidth - el.clientWidth);
    for (let i = 0; i < 3; i++) {
      await page.getByRole("button", { name: "Zoom in" }).click();
    }
    await expect.poll(overflow).toBeGreaterThan(100);

    const box = await container.boundingBox();
    if (!box) throw new Error("container not found");

    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;

    // Click and drag to pan
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx - 30, cy - 15);
    await page.mouse.up();

    const scrollAfterDrag = await container.evaluate((el) => ({
      left: el.scrollLeft,
      top: el.scrollTop,
    }));

    // Move mouse further without button held — scroll must stay the same
    await page.mouse.move(cx + 60, cy + 30);
    await page.mouse.move(cx + 120, cy + 60);

    const scrollAfterHover = await container.evaluate((el) => ({
      left: el.scrollLeft,
      top: el.scrollTop,
    }));

    // The drag must actually have panned, or the comparison below is vacuous.
    expect(scrollAfterDrag.left).toBeGreaterThan(0);

    expect(scrollAfterHover.left).toBe(scrollAfterDrag.left);
    expect(scrollAfterHover.top).toBe(scrollAfterDrag.top);
  });

  test("hovering does not scroll the diagram; nodes are visible and clickable", async ({
    page,
  }) => {
    await page.goto("/data-flow");

    // --- Hovering without a button held never scrolls -------------------
    // First on this load, before anything else has moved the diagram.
    const container = page.locator('[class*="cursor-grab"]').first();
    await expect(container).toBeVisible();

    // Record scroll position before any mouse movement
    const hoverStart = await container.evaluate((el) => ({
      left: el.scrollLeft,
      top: el.scrollTop,
    }));

    // Move the mouse across the diagram without clicking
    const box = await container.boundingBox();
    if (!box) throw new Error("container not found");
    await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.5);
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.5);

    const hoverEnd = await container.evaluate((el) => ({
      left: el.scrollLeft,
      top: el.scrollTop,
    }));

    // Diagram must not have scrolled from hover alone
    expect(hoverEnd.left).toBe(hoverStart.left);
    expect(hoverEnd.top).toBe(hoverStart.top);

    // --- Columns and nodes ----------------------------------------------
    // Column headers should render
    await expect(page.getByText(/Data Sources/i).first()).toBeVisible();
    await expect(page.getByText(/Frontend/i).first()).toBeVisible();

    // Clicking a node should open the detail panel. The panel is always in
    // the DOM — closed it is merely translated off-screen — so `toBeVisible`
    // on it passes whether or not the click landed. Assert on its content
    // instead: `details[activeNode] ?? null` means a panel with a heading in
    // it is a panel that genuinely opened.
    const detailPanel = page.locator('.fixed.bottom-0[class*="z-\\[200\\]"]');
    const firstNode = page.locator('[class*="cursor-pointer"]').first();
    await firstNode.click();
    await expect(detailPanel.getByRole("heading").first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(detailPanel).toHaveClass(/translate-y-full/);

    // --- The subsystems the map has to account for ---------------------
    // A node whose content file is missing its entry renders its raw id as
    // the card title, which no type-check or build catches. Assert the
    // human labels of the newer subsystems, one per layer.
    for (const label of [
      "Bank of Israel", // sources
      "Keren Hishtalmut Sync", // processing
      "Savings Goal Tables", // storage
      "Credential Vault", // storage
      "Savings Goals", // management
      "Recurring Review", // management
      "Budget Month Override", // management
      "Cash-Flow Forecast", // analytics
      "Recurring Detection", // analytics
      "Insights", // analytics
      "PWA & Offline", // frontend
    ]) {
      await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
    }

    // --- A newer node's detail panel actually opens ---------------------
    // `details[activeNode] ?? null` leaves the panel closed when a node has
    // no detail entry, so clicking is the only way to know it has one.
    await page.getByText("Goals Ledger", { exact: true }).first().click();
    await expect(detailPanel.getByText("Earmarks You Set")).toBeVisible();
    await expect(detailPanel.getByText("What a Goal Holds")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(detailPanel).toHaveClass(/translate-y-full/);

    // --- Panning still pans, and does not open whatever it ends on ------
    // Drag-to-pan only captures the pointer once the drag threshold is
    // passed, precisely so a plain click keeps reaching the node card. The
    // capture still has to happen, or a pan that leaves the viewport box
    // stops tracking, and it must not turn into a node click.
    const panBox = await container.boundingBox();
    if (!panBox) throw new Error("container not found");
    const scrollBefore = await container.evaluate((el) => el.scrollTop);
    await page.mouse.move(panBox.x + panBox.width * 0.5, panBox.y + panBox.height * 0.8);
    await page.mouse.down();
    await page.mouse.move(panBox.x + panBox.width * 0.5, panBox.y - 150, { steps: 12 });
    await page.mouse.up();
    await expect
      .poll(() => container.evaluate((el) => el.scrollTop))
      .not.toBe(scrollBefore);
    await expect(detailPanel).toHaveClass(/translate-y-full/);

    // --- The same panel from the keyboard ------------------------------
    // Enter opens a node and moves into its panel, which comes last in the
    // page; Escape closes it and puts the reader back on the node.
    const goalsNode = page.getByRole("button", { name: "Goals Ledger" });
    await goalsNode.focus();
    await page.keyboard.press("Enter");
    const goalsPanel = page.getByRole("dialog", { name: "Goals Ledger" });
    await expect(goalsPanel).toBeFocused();
    await expect(goalsNode).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Tab");
    await expect(goalsPanel.getByRole("button", { name: "Close" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(goalsPanel).toHaveCount(0);
    await expect(goalsNode).toBeFocused();
    await expect(goalsNode).toHaveAttribute("aria-expanded", "false");

    // --- Feature cards and callouts render below the diagram ------------
    await expect(page.getByText(/Recurring Charges, Confirmed By You/i)).toBeVisible();
    await expect(page.getByText(/Nothing is decided behind your back/i)).toBeVisible();
  });

  test("the lines run from card to card in both reading directions", async ({ browser }) => {
    /**
     * How far the ends of one line are from the card edges they belong to.
     * Reading order decides the edges: out of the side the next column is on.
     */
    const gaps = (page: Page) =>
      page.evaluate(() => {
        const line = document.querySelector<SVGPathElement>(
          '[data-connection="scraper:adapter"]',
        );
        const from = document.querySelector('[data-node="scraper"]');
        const to = document.querySelector('[data-node="adapter"]');
        if (!line || !from || !to) return null;
        const rtl = document.documentElement.dir === "rtl";
        const toScreen = line.getScreenCTM()!;
        const start = line.getPointAtLength(0).matrixTransform(toScreen);
        const end = line.getPointAtLength(line.getTotalLength()).matrixTransform(toScreen);
        const source = from.getBoundingClientRect();
        const target = to.getBoundingClientRect();
        return {
          rtl,
          start: Math.abs(start.x - (rtl ? source.left : source.right)),
          end: Math.abs(end.x - (rtl ? target.right : target.left)),
        };
      });

    for (const lang of ["en", "he"]) {
      const context = await browser.newContext();
      await context.addInitScript((value) => localStorage.setItem("language", value), lang);
      const page = await context.newPage();
      await page.goto("/data-flow");
      await expect(page.locator('[data-connection="scraper:adapter"]')).toBeAttached();
      // The lines are redrawn when the auto-fit changes the zoom, so ask until
      // they have settled.
      await expect
        .poll(async () => {
          const gap = await gaps(page);
          return gap && gap.rtl === (lang === "he") && Math.max(gap.start, gap.end) < 6;
        }, `${lang}: a line does not meet its cards`)
        .toBe(true);
      await context.close();
    }
  });
});
