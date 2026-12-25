import { describe, it, expect } from "vitest";
import { serverMessage } from "./serverMessage";

const failure = (detail: unknown) => ({ response: { status: 400, data: { detail } } });

describe("serverMessage", () => {
  it("reads the sentence a refusal carries", () => {
    expect(serverMessage(failure("Category 'Food' is in use"))).toBe("Category 'Food' is in use");
  });

  it("has nothing to say for field errors, an empty detail or a dead connection", () => {
    expect(serverMessage(failure([{ loc: ["body", "name"], msg: "Field required" }]))).toBeUndefined();
    expect(serverMessage(failure(""))).toBeUndefined();
    expect(serverMessage(new Error("Network Error"))).toBeUndefined();
    expect(serverMessage(null)).toBeUndefined();
  });
});
