import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import TransactionDateField from "../../../features/accounts/transaction-fields/TransactionDateField";

describe("TransactionDateField keyboard", () => {
  it("submits a changed typed date on Enter after the value is committed", () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => {
      event.preventDefault();
    });

    render(
      <form onSubmit={onSubmit}>
        <TransactionDateField
          value="2024-06-15"
          onChange={onChange}
          dateFormat="YYYY-MM-DD"
          firstDayOfWeek={1}
        />
        <input aria-label="Payee" />
        <button type="submit">Save</button>
      </form>,
    );

    const input = screen.getByDisplayValue("2024-06-15");
    fireEvent.change(input, { target: { value: "2024-07-01" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onChange).toHaveBeenCalledWith("2024-07-01");
    expect(onSubmit).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(onSubmit).toHaveBeenCalled();
    vi.useRealTimers();
  });
});
