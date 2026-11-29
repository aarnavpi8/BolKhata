import { afterEach, describe, expect, it, vi } from "vitest";

const native = { on: false };
vi.mock("./native", () => ({ isNativeApp: () => native.on }));

const { getMicPref, setMicPref } = await import("./micPref");

afterEach(() => {
  localStorage.removeItem("galla.mic");
  native.on = false;
});

describe("which mic the speak box uses", () => {
  it("defaults to Wispr in the Android app and to the phone mic on the website", () => {
    native.on = true;
    expect(getMicPref()).toBe("wispr");
    native.on = false;
    expect(getMicPref()).toBe("phone"); // judges' path: the built-in mic must work
  });

  it("a choice made with the chip always wins", () => {
    native.on = true;
    setMicPref("phone");
    expect(getMicPref()).toBe("phone");
  });
});
