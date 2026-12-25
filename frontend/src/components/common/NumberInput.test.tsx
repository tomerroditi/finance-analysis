import { useState } from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { NumberInput } from "./NumberInput";

function Harness({ initial, allowNegative }: { initial: number; allowNegative?: boolean }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <NumberInput value={value} onValueChange={setValue} allowNegative={allowNegative} />
      <output data-testid="held">{value}</output>
      <button onClick={() => setValue(75)}>set 75</button>
    </>
  );
}

const box = () => screen.getByRole("spinbutton") as HTMLInputElement;
const held = () => screen.getByTestId("held").textContent;

describe("NumberInput", () => {
  it("shows zero as an empty box, so the first digit typed is the first digit shown", async () => {
    render(<Harness initial={0} />);
    expect(box().value).toBe("");
    expect(box().placeholder).toBe("0");

    await userEvent.type(box(), "300");
    expect(box().value).toBe("300");
    expect(held()).toBe("300");
  });

  it("stays empty when cleared instead of springing back to 0", async () => {
    render(<Harness initial={170.72} />);
    expect(box().value).toBe("170.72");

    await userEvent.clear(box());
    expect(box().value).toBe("");
    expect(held()).toBe("0");

    await userEvent.type(box(), "300");
    expect(box().value).toBe("300");
    expect(held()).toBe("300");
  });

  it("keeps a decimal being typed, zeros and all", async () => {
    render(<Harness initial={0} />);
    await userEvent.type(box(), "0.05");
    expect(box().value).toBe("0.05");
    expect(held()).toBe("0.05");
  });

  it("follows a value set from outside the box", async () => {
    render(<Harness initial={0} />);
    await userEvent.type(box(), "12");
    await userEvent.click(screen.getByRole("button", { name: "set 75" }));
    expect(box().value).toBe("75");
  });

  it("tidies what was typed on leaving the box", () => {
    render(<Harness initial={0} />);
    fireEvent.change(box(), { target: { value: "0300" } });
    expect(held()).toBe("300");
    fireEvent.blur(box());
    expect(box().value).toBe("300");
  });

  it("takes a negative number unless told the box is a size", () => {
    render(<Harness initial={0} />);
    fireEvent.change(box(), { target: { value: "-1.5" } });
    expect(box().value).toBe("-1.5");
    expect(held()).toBe("-1.5");
  });

  it("drops a minus sign from a box that holds a size", () => {
    render(<Harness initial={0} allowNegative={false} />);
    fireEvent.change(box(), { target: { value: "-40" } });
    expect(box().value).toBe("40");
    expect(held()).toBe("40");
  });
});
