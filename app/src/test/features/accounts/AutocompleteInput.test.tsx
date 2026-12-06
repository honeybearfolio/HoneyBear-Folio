import { useState } from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AutocompleteInput from "../../../features/accounts/AutocompleteInput";

const suggestions = [
  { value: "Grocery Store", type: "payee" as const },
  { value: "Salary", type: "payee" as const },
  { value: "Savings", type: "account" as const },
];

describe("AutocompleteInput", () => {
  it("renders with placeholder and current value", () => {
    const onChange = vi.fn();
    render(
      <AutocompleteInput
        value="Gro"
        onChange={onChange}
        suggestions={suggestions}
        placeholder="Payee"
      />,
    );

    expect(screen.getByPlaceholderText("Payee")).toHaveValue("Gro");
  });

  it("filters suggestions as the user types", async () => {
    const user = userEvent.setup();

    function ControlledInput() {
      const [value, setValue] = useState("");
      return (
        <AutocompleteInput
          value={value}
          onChange={setValue}
          suggestions={suggestions}
          placeholder="Payee"
        />
      );
    }

    render(<ControlledInput />);

    const input = screen.getByPlaceholderText("Payee");
    await user.click(input);

    expect(screen.getByText("Grocery Store")).toBeInTheDocument();
    expect(screen.getByText("Salary")).toBeInTheDocument();

    await user.type(input, "sal");

    expect(screen.queryByText("Grocery Store")).not.toBeInTheDocument();
    expect(screen.getByText("Salary")).toBeInTheDocument();
  });

  it("selects a suggestion on click", () => {
    const onChange = vi.fn();
    render(
      <AutocompleteInput
        value=""
        onChange={onChange}
        suggestions={suggestions}
        placeholder="Payee"
      />,
    );

    fireEvent.focus(screen.getByPlaceholderText("Payee"));
    fireEvent.mouseDown(screen.getByText("Grocery Store"));

    expect(onChange).toHaveBeenCalledWith("Grocery Store");
  });

  it("shows transfer badge for account suggestions", () => {
    render(
      <AutocompleteInput
        value=""
        onChange={vi.fn()}
        suggestions={suggestions}
        placeholder="Payee"
      />,
    );

    fireEvent.focus(screen.getByPlaceholderText("Payee"));

    expect(screen.getByText("Transfer")).toBeInTheDocument();
  });

  it("opens upward when the field is near the bottom of the viewport", () => {
    const rect = {
      top: 700,
      bottom: 732,
      left: 16,
      right: 216,
      width: 200,
      height: 32,
      x: 16,
      y: 700,
      toJSON() {
        return {};
      },
    } as DOMRect;
    const spy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(rect);

    render(
      <AutocompleteInput
        value=""
        onChange={vi.fn()}
        suggestions={suggestions}
        placeholder="Payee"
      />,
    );

    fireEvent.focus(screen.getByPlaceholderText("Payee"));

    const list = screen.getByRole("list");
    expect(list.style.position).toBe("fixed");
    expect(list.style.bottom).not.toBe("");
    expect(list.style.top).toBe("auto");

    spy.mockRestore();
  });

  it("selects a suggestion with the arrow keys and Enter", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <AutocompleteInput
        value=""
        onChange={onChange}
        suggestions={suggestions}
        placeholder="Payee"
      />,
    );

    const input = screen.getByPlaceholderText("Payee");
    await user.click(input);
    await user.keyboard("{ArrowDown}{Enter}");

    expect(onChange).toHaveBeenCalledWith("Grocery Store");
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("keeps the typed value when Enter is pressed before a suggestion is highlighted", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => {
      event.preventDefault();
    });
    render(
      <form onSubmit={onSubmit}>
        <AutocompleteInput
          value=""
          onChange={onChange}
          suggestions={suggestions}
          placeholder="Payee"
        />
        <button type="submit">Save</button>
      </form>,
    );

    const input = screen.getByPlaceholderText("Payee");
    await user.click(input);
    await user.keyboard("{Enter}");

    expect(onChange).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("selects the highlighted suggestion on Tab", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <>
        <AutocompleteInput
          value=""
          onChange={onChange}
          suggestions={suggestions}
          placeholder="Payee"
        />
        <input aria-label="Next field" />
      </>,
    );

    await user.click(screen.getByPlaceholderText("Payee"));
    await user.keyboard("{ArrowDown}{Tab}");

    expect(onChange).toHaveBeenCalledWith("Grocery Store");
    expect(screen.getByLabelText("Next field")).toHaveFocus();
  });

  it("closes the suggestion list on Escape", async () => {
    const user = userEvent.setup();
    render(
      <AutocompleteInput
        value=""
        onChange={vi.fn()}
        suggestions={suggestions}
        placeholder="Payee"
      />,
    );

    await user.click(screen.getByPlaceholderText("Payee"));
    expect(screen.getByRole("list")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("respects disabled attribute on input", () => {
    render(
      <AutocompleteInput
        value=""
        onChange={vi.fn()}
        suggestions={suggestions}
        placeholder="Payee"
        disabled
      />,
    );

    expect(screen.getByPlaceholderText("Payee")).toBeDisabled();
  });
});
