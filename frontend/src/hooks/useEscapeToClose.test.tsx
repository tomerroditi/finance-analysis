import { useRef, useState } from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEscapeToClose } from "./useEscapeToClose";

/** A dialog on a layer of its own, as an overlay's `z-[…]` class gives it. */
function Dialog({ name, layer, onClose }: { name: string; layer: number; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEscapeToClose(ref, onClose);
  return (
    <div className="modal-overlay" style={{ zIndex: layer }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={name} />
    </div>
  );
}

/** Opens every dialog in `layers`, in document order. */
function Stack({ layers }: { layers: Record<string, number> }) {
  const [open, setOpen] = useState(Object.keys(layers));
  return open.map((name) => (
    <Dialog
      key={name}
      name={name}
      layer={layers[name]}
      onClose={() => setOpen((names) => names.filter((n) => n !== name))}
    />
  ));
}

const openNames = () =>
  screen.queryAllByRole("dialog").map((dialog) => dialog.getAttribute("aria-label"));

describe("useEscapeToClose", () => {
  it("closes only the palette when it is open over a dialog", async () => {
    // The layout renders the palette before the page, so the page's dialog
    // is the later of the two in the document and still the one behind.
    render(<Stack layers={{ palette: 70, "edit transaction": 50 }} />);

    await userEvent.keyboard("{Escape}");
    expect(openNames()).toEqual(["edit transaction"]);

    await userEvent.keyboard("{Escape}");
    expect(openNames()).toEqual([]);
  });

  it("closes the later dialog first when both are on one layer", async () => {
    render(<Stack layers={{ rules: 50, "rule editor": 50 }} />);

    await userEvent.keyboard("{Escape}");

    expect(openNames()).toEqual(["rules"]);
  });

  it("counts a dialog rendered inside another as over it, whatever its layer", async () => {
    function Nested() {
      const [open, setOpen] = useState(true);
      const outer = useRef<HTMLDivElement>(null);
      const inner = useRef<HTMLDivElement>(null);
      const [outerOpen, setOuterOpen] = useState(true);
      useEscapeToClose(outer, () => setOuterOpen(false));
      useEscapeToClose(inner, () => setOpen(false));
      if (!outerOpen) return null;
      return (
        <div className="modal-overlay" style={{ zIndex: 60 }}>
          <div ref={outer} role="dialog" aria-modal="true" aria-label="outer">
            {open && (
              <div className="modal-overlay" style={{ zIndex: 50 }}>
                <div ref={inner} role="dialog" aria-modal="true" aria-label="inner" />
              </div>
            )}
          </div>
        </div>
      );
    }
    render(<Nested />);

    await userEvent.keyboard("{Escape}");

    expect(openNames()).toEqual(["outer"]);
  });
});
