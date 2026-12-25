import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils";
import { Modal } from "./Modal";

/** A page button that opens a dialog, which can open a second one over it. */
function Page() {
  const [outer, setOuter] = useState(false);
  const [inner, setInner] = useState(false);
  return (
    <>
      <button onClick={() => setOuter(true)}>Open goal</button>
      <Modal isOpen={outer} onClose={() => setOuter(false)} title="Goal">
        <button onClick={() => setInner(true)}>Pick icon</button>
        <Modal isOpen={inner} onClose={() => setInner(false)} title="Icons">
          <p>icons</p>
        </Modal>
      </Modal>
    </>
  );
}

describe("Modal", () => {
  it("closes on Escape, wherever the focus is", async () => {
    const onClose = vi.fn();
    renderWithProviders(
      <Modal isOpen onClose={onClose} title="Goal">
        <p>body</p>
      </Modal>,
    );

    await userEvent.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Escape closes one dialog at a time, the top one first", async () => {
    renderWithProviders(<Page />);
    await userEvent.click(screen.getByRole("button", { name: "Open goal" }));
    await userEvent.click(screen.getByRole("button", { name: "Pick icon" }));
    expect(screen.getByRole("dialog", { name: "Icons" })).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Icons" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Goal" })).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("takes the focus as it opens and hands it back as it closes", async () => {
    renderWithProviders(<Page />);
    const opener = screen.getByRole("button", { name: "Open goal" });

    await userEvent.click(opener);
    expect(screen.getByRole("dialog", { name: "Goal" })).toHaveFocus();

    await userEvent.keyboard("{Escape}");
    expect(opener).toHaveFocus();
  });

  it("leaves the focus on a field that takes it itself", () => {
    renderWithProviders(
      <Modal isOpen onClose={() => {}} title="Goal">
        <input autoFocus aria-label="Name" />
      </Modal>,
    );

    expect(screen.getByRole("textbox", { name: "Name" })).toHaveFocus();
  });
});
