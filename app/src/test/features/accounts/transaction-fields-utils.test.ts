import { describe, it, expect } from "vitest";
import {
  isTransferPayee,
  resolveInlineBuySell,
  shouldSaveEditOnEnter,
} from "../../../features/accounts/transaction-fields/utils";

describe("transaction-fields utils", () => {
  const accounts = [
    { id: "1", name: "Savings", kind: "cash", balance: 0, currency: "USD" },
  ];

  it("detects transfer payee by account name", () => {
    expect(isTransferPayee("Savings", accounts)).toBe(true);
    expect(isTransferPayee("Grocery", accounts)).toBe(false);
  });

  it("resolves buy/sell from payee label", () => {
    const parse = (v: unknown) => Number(v);
    expect(resolveInlineBuySell("Buy", "-10", parse)).toBe(true);
    expect(resolveInlineBuySell("Sell", "10", parse)).toBe(false);
  });

  it("saves on Enter in text fields and ignores menus, radios, and buttons", () => {
    const input = document.createElement("input");
    document.body.append(input);
    const enter = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(enter);
    expect(shouldSaveEditOnEnter(enter)).toBe(true);

    const radio = document.createElement("input");
    radio.type = "radio";
    const radioEnter = new KeyboardEvent("keydown", { key: "Enter" });
    radio.dispatchEvent(radioEnter);
    expect(shouldSaveEditOnEnter(radioEnter)).toBe(false);

    const button = document.createElement("button");
    const nested = document.createElement("input");
    button.append(nested);
    const buttonEnter = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
    });
    nested.dispatchEvent(buttonEnter);
    expect(shouldSaveEditOnEnter(buttonEnter)).toBe(false);

    enter.preventDefault();
    expect(shouldSaveEditOnEnter(enter)).toBe(false);
    input.remove();
  });

  it("falls back to shares sign when payee is not Buy/Sell", () => {
    const parse = (v: unknown) => Number(v);
    expect(resolveInlineBuySell("AAPL", "5", parse)).toBe(true);
    expect(resolveInlineBuySell("AAPL", "-5", parse)).toBe(false);
    expect(resolveInlineBuySell("AAPL", "0", parse)).toBe(false);
  });
});
