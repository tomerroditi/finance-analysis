import { describe, it, expect, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils";
import { Modal } from "./Modal";
import { MultiSelect } from "./MultiSelect";

/**
 * The select-all row exists because a budget envelope usually covers its
 * whole category: ticking seven wedding tags one by one is the common path,
 * not an edge case. It is opt-in (`showSelectAll`) — in a filter, selecting
 * every option means the same thing as selecting none, so the control would
 * be a button that changes nothing.
 */
const TAGS = ["Venue", "Catering", "Photography", "Rings"];

function render(props: Partial<React.ComponentProps<typeof MultiSelect>> = {}) {
  const onChange = vi.fn();
  renderWithProviders(
    <MultiSelect
      options={TAGS}
      selected={[]}
      onChange={onChange}
      showSelectAll
      {...props}
    />,
  );
  return { onChange };
}

/** Open the dropdown — it renders into a portal, not inside the trigger. */
async function openDropdown() {
  await userEvent.click(screen.getAllByRole("button")[0]);
  return screen.getByRole("listbox").parentElement as HTMLElement;
}

describe("MultiSelect clear button", () => {
  it("is a button of its own, reached and pressed by keyboard", async () => {
    const { onChange } = render({ selected: ["Venue"] });
    const clear = screen.getByRole("button", { name: "Clear selection" });
    expect(clear.parentElement?.closest("button")).toBeNull();

    await userEvent.tab();
    await userEvent.tab();
    expect(clear).toHaveFocus();
    await userEvent.keyboard("{Enter}");

    expect(onChange).toHaveBeenCalledWith([]);
    // Clearing does not open the list.
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("clears without closing an open list", async () => {
    const { onChange } = render({ selected: ["Venue"] });
    await openDropdown();
    await userEvent.click(screen.getByRole("button", { name: "Clear selection" }));

    expect(onChange).toHaveBeenCalledWith([]);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
  });
});

describe("MultiSelect select-all", () => {
  it("is absent unless the caller asks for it", async () => {
    render({ showSelectAll: false });
    await openDropdown();

    expect(screen.queryByTestId("multiselect-select-all")).toBeNull();
  });

  it("selects every option in one click", async () => {
    const { onChange } = render();
    await openDropdown();

    await userEvent.click(screen.getByTestId("multiselect-select-all"));

    expect(onChange).toHaveBeenCalledWith(TAGS);
  });

  it("keeps options already selected rather than duplicating them", async () => {
    const { onChange } = render({ selected: ["Venue"] });
    await openDropdown();

    await userEvent.click(screen.getByTestId("multiselect-select-all"));

    expect(onChange).toHaveBeenCalledWith([
      "Venue",
      "Catering",
      "Photography",
      "Rings",
    ]);
  });

  it("turns into the undo once everything is selected", async () => {
    const { onChange } = render({ selected: TAGS });
    await openDropdown();

    const row = screen.getByTestId("multiselect-select-all");
    expect(row.textContent).toMatch(/deselect all/i);

    await userEvent.click(row);
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it("covers only what the search box is showing", async () => {
    const { onChange } = render();
    const dropdown = await openDropdown();

    await userEvent.type(
      within(dropdown).getByPlaceholderText(/search/i),
      "ing",
    );
    await userEvent.click(screen.getByTestId("multiselect-select-all"));

    // "Catering" and "Rings" match; the other two are off screen and must
    // not be swept in by a control the user aimed at the matches.
    expect(onChange).toHaveBeenCalledWith(["Catering", "Rings"]);
  });

  it("leaves hidden selections alone when deselecting a filtered set", async () => {
    const { onChange } = render({ selected: ["Venue", "Rings"] });
    const dropdown = await openDropdown();

    await userEvent.type(
      within(dropdown).getByPlaceholderText(/search/i),
      "Rings",
    );
    await userEvent.click(screen.getByTestId("multiselect-select-all"));

    expect(onChange).toHaveBeenCalledWith(["Venue"]);
  });
});

describe("MultiSelect in a dialog", () => {
  it("Escape puts away the panel and leaves the dialog open", async () => {
    const onClose = vi.fn();
    renderWithProviders(
      <Modal isOpen onClose={onClose} title="Edit envelope">
        <MultiSelect options={TAGS} selected={[]} onChange={vi.fn()} placeholder="Pick tags" />
      </Modal>,
    );
    const trigger = screen.getByRole("button", { name: "Pick tags" });
    await userEvent.click(trigger);
    const search = within(screen.getByTestId("multiselect-panel")).getByPlaceholderText(/search/i);
    await waitFor(() => expect(search).toHaveFocus());

    await userEvent.keyboard("{Escape}");
    expect(screen.queryByTestId("multiselect-panel")).toBeNull();
    expect(trigger).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

/**
 * The panel is fixed to the viewport, so it must fit in it. Opened from a
 * trigger near the bottom of a scrolled dialog it used to drop straight down
 * and run off the screen.
 */
describe("MultiSelect placement", () => {
  /** Pin the trigger's box to `top`/`bottom` px in a 800px-tall viewport. */
  function placeTrigger(top: number, bottom: number) {
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      top,
      bottom,
      left: 20,
      right: 320,
      width: 300,
      height: bottom - top,
      x: 20,
      y: top,
      toJSON: () => ({}),
    });
  }

  it("opens below the trigger when there is room", async () => {
    placeTrigger(100, 140);
    render();
    await openDropdown();

    const panel = screen.getByTestId("multiselect-panel");
    expect(panel.style.top).toBe("144px");
    expect(panel.style.bottom).toBe("");
    expect(panel.style.maxHeight).toBe("208px");
  });

  it("opens upward, capped to the room above, near the bottom of the screen", async () => {
    placeTrigger(700, 740);
    render();
    await openDropdown();

    const panel = screen.getByTestId("multiselect-panel");
    expect(panel.style.top).toBe("");
    // Its bottom edge sits just above the trigger.
    expect(panel.style.bottom).toBe("104px");
    expect(panel.style.maxHeight).toBe("208px");
  });

  it("shrinks to the space left rather than running off the screen", async () => {
    placeTrigger(150, 190);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(360);
    render();
    await openDropdown();

    // 360 - 190 - 4 - 8 below beats 150 - 4 - 8 above, and neither fits 208.
    expect(screen.getByTestId("multiselect-panel").style.maxHeight).toBe("158px");
  });
});
