import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Copy } from "lucide-react";
import AutocompleteInput from "../../../features/accounts/AutocompleteInput";
import TickerField from "../../../features/accounts/transaction-fields/TickerField";
import {
  GlobalTextContextMenu,
  useContextMenu,
} from "../../../components/ui/ContextMenu";

const clipboard = vi.hoisted(() => ({
  readText: vi.fn(),
  writeText: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => clipboard);

function Example() {
  const { openMenu, menu } = useContextMenu();
  return (
    <>
      <div
        data-testid="row"
        tabIndex={0}
        onContextMenu={(event) => {
          openMenu(event, [
            { label: "Row action", icon: Copy, action: () => {} },
          ]);
        }}
      >
        <input aria-label="Text" defaultValue="hello world" />
        <input aria-label="Password" type="password" defaultValue="secret" />
        <input aria-label="Read only" readOnly defaultValue="readonly" />
        <span>Some visible text</span>
      </div>
      {menu}
      <GlobalTextContextMenu />
    </>
  );
}

describe("context menus", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    window.getSelection()?.removeAllRanges();
  });

  it("prioritizes text editing over the row and keeps the input focused", async () => {
    clipboard.writeText.mockResolvedValue(undefined);
    render(<Example />);
    const input = screen.getByLabelText<HTMLInputElement>("Text");
    input.focus();
    input.setSelectionRange(0, 5);
    fireEvent.contextMenu(input, { clientX: 20, clientY: 20 });
    expect(screen.queryByText("Row action")).not.toBeInTheDocument();
    expect(input).toHaveFocus();
    const copy = within(screen.getByRole("menu")).getByRole("menuitem", {
      name: "Copy",
    });
    fireEvent.mouseDown(copy);
    fireEvent.click(copy);
    await waitFor(() => {
      expect(clipboard.writeText).toHaveBeenCalledWith("hello");
    });
    expect(input).toHaveFocus();
  });

  it("does not allow copying or cutting passwords and respects read-only fields", () => {
    render(<Example />);
    const password = screen.getByLabelText<HTMLInputElement>("Password");
    password.focus();
    password.select();
    fireEvent.contextMenu(password);
    expect(screen.getByRole("menuitem", { name: "Copy" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Cut" })).toBeDisabled();
    fireEvent.contextMenu(screen.getByLabelText("Read only"));
    expect(
      screen.queryByRole("menuitem", { name: "Paste" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: "Cut" }),
    ).not.toBeInTheDocument();
  });

  it("pastes through the native clipboard and reports failures", async () => {
    clipboard.readText
      .mockResolvedValueOnce("replacement")
      .mockRejectedValueOnce(new Error("denied"));
    const command = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: command,
    });

    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    render(<Example />);
    const input = screen.getByLabelText<HTMLInputElement>("Text");
    input.focus();
    input.setSelectionRange(0, 5);
    fireEvent.contextMenu(input);
    fireEvent.click(screen.getByRole("menuitem", { name: "Paste" }));
    await waitFor(() => {
      expect(command).toHaveBeenCalledWith("insertText", false, "replacement");
    });
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(5);
    fireEvent.contextMenu(input);
    fireEvent.click(screen.getByRole("menuitem", { name: "Paste" }));
    await waitFor(() => {
      expect(alert).toHaveBeenCalledWith("Could not access the clipboard.");
    });
  });

  it("cuts only the selected text and does not paste into a field after focus moves", async () => {
    clipboard.writeText.mockResolvedValue(undefined);
    let resolveRead: ((text: string) => void) | undefined;
    clipboard.readText.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveRead = resolve;
        }),
    );
    const command = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: command,
    });
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    render(<Example />);
    const input = screen.getByLabelText<HTMLInputElement>("Text");
    input.focus();
    input.setSelectionRange(0, 5);
    fireEvent.contextMenu(input);
    fireEvent.click(screen.getByRole("menuitem", { name: "Cut" }));
    await waitFor(() => {
      expect(command).toHaveBeenCalledWith("insertText", false, "");
    });
    expect(clipboard.writeText).toHaveBeenCalledWith("hello");
    fireEvent.contextMenu(input);
    fireEvent.click(screen.getByRole("menuitem", { name: "Paste" }));
    screen.getByLabelText("Read only").focus();
    resolveRead?.("late");
    await waitFor(() => {
      expect(alert).toHaveBeenCalledWith(
        "Could not complete the editing operation.",
      );
    });
    expect(command).not.toHaveBeenCalledWith("insertText", false, "late");
  });

  it("uses the selection menu instead of the row menu and supports escape", () => {
    render(<Example />);
    const text = screen.getByText("Some visible text");
    const range = document.createRange();
    range.selectNodeContents(text);
    window.getSelection()?.addRange(range);
    fireEvent.contextMenu(text);
    expect(screen.queryByText("Row action")).not.toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Copy" })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("opens row actions and supports keyboard navigation", () => {
    render(<Example />);
    const row = screen.getByTestId("row");
    row.focus();
    fireEvent.contextMenu(row);
    expect(screen.getByRole("menuitem", { name: "Row action" })).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(row).toHaveFocus();
  });

  it("suppresses the native menu even where there is no custom menu", () => {
    render(
      <>
        <div data-testid="empty">
          <svg data-testid="icon" />
        </div>
        <input aria-label="Number" type="number" />
        <input aria-label="Disabled" disabled />
        <GlobalTextContextMenu />
      </>,
    );
    for (const target of [
      screen.getByTestId("empty"),
      screen.getByTestId("icon"),
      screen.getByLabelText("Number"),
      screen.getByLabelText("Disabled"),
    ]) {
      expect(fireEvent.contextMenu(target)).toBe(false);
    }
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("closes autocomplete suggestions on right-click and lets them reopen on left-click", () => {
    const onChange = vi.fn();
    render(
      <>
        <AutocompleteInput
          value=""
          onChange={onChange}
          suggestions={[{ value: "Coffee" }]}
          placeholder="Payee"
        />
        <GlobalTextContextMenu />
      </>,
    );
    const input = screen.getByPlaceholderText("Payee");
    fireEvent.focus(input);
    expect(screen.getByText("Coffee")).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByText("Coffee"), { button: 2 });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.contextMenu(input);
    expect(screen.queryByText("Coffee")).not.toBeInTheDocument();
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.mouseDown(input);
    fireEvent.click(input);
    expect(screen.getByText("Coffee")).toBeInTheDocument();
  });

  it("hides inline ticker suggestions even when the parent controls visibility with a no-op", () => {
    render(
      <>
        <TickerField
          value="AA"
          onChange={() => {}}
          suggestions={[{ symbol: "AAPL" }]}
          showSuggestions
          onShowSuggestionsChange={() => {}}
          onSuggestionSelect={() => {}}
          variant="inline"
        />
        <GlobalTextContextMenu />
      </>,
    );
    const input = screen.getByPlaceholderText("AAPL");
    expect(screen.getByText("AAPL")).toBeInTheDocument();
    fireEvent.contextMenu(input);
    expect(screen.queryByText("AAPL")).not.toBeInTheDocument();
    fireEvent.mouseDown(input);
    fireEvent.click(input);
    expect(screen.getByText("AAPL")).toBeInTheDocument();
  });

  it("shows an icon for every text and row menu option", () => {
    render(<Example />);
    fireEvent.contextMenu(screen.getByLabelText("Text"));
    for (const item of screen.getAllByRole("menuitem")) {
      expect(item.querySelector("svg")).not.toBeNull();
    }
    expect(document.body).toHaveClass("text-context-menu-open");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.body).not.toHaveClass("text-context-menu-open");
    fireEvent.contextMenu(screen.getByTestId("row"));
    for (const item of screen.getAllByRole("menuitem")) {
      expect(item.querySelector("svg")).not.toBeNull();
    }
  });
});
