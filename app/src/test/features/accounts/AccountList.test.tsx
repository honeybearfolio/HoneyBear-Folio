import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import type { Account } from "../../../api/types";
import AccountList from "../../../features/accounts/AccountList";

// Mock dependencies
vi.mock("lucide-react", () => ({
  GripVertical: () => <span data-testid="grip-icon">::</span>,
  Banknote: () => <span data-testid="banknote-icon">$</span>,
  Edit: () => <span>Edit</span>,
  Trash2: () => <span>Delete</span>,
  Archive: () => <span />,
  ArchiveRestore: () => <span />,
  Copy: () => <span />,
  FolderOpen: () => <span />,
}));

vi.mock("../../../utils/format", async () => {
  const { createFormatUtilsMock } = await import("../../helpers/format-mocks");
  return createFormatUtilsMock();
});

describe("AccountList", () => {
  const mockAccounts = [
    { id: "1", name: "Account A", balance: 1000, currency: "USD" },
    { id: "2", name: "Account B", balance: 2000, currency: "EUR" },
  ];

  it("renders list of accounts", () => {
    render(
      <AccountList
        accounts={mockAccounts}
        onSelectAccount={vi.fn()}
        Icon={() => <span>Icon</span>}
      />,
    );

    expect(screen.getByText("Account A")).toBeInTheDocument();
    expect(screen.getByText("Account B")).toBeInTheDocument();
  });

  it("opens an account from its context menu without optional actions", () => {
    const onSelectAccount = vi.fn();
    render(
      <AccountList
        accounts={mockAccounts}
        onSelectAccount={onSelectAccount}
        Icon={() => <span>Icon</span>}
      />,
    );
    fireEvent.contextMenu(screen.getByText("Account B"));
    expect(
      screen.getByRole("menuitem", { name: "Copy name" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Open" }));
    expect(onSelectAccount).toHaveBeenCalledWith("2");
  });

  it("handles drag and drop reordering", () => {
    const onReorder = vi.fn<(accounts: Account[]) => void>();
    render(
      <AccountList
        accounts={mockAccounts}
        onReorder={onReorder}
        isDraggable={true}
        onSelectAccount={vi.fn()}
        Icon={() => <span>Icon</span>}
      />,
    );

    // Find the grip icons or the list items
    // The items have draggable={true} (implied by implementation details usually found in map)
    // Wait, let's check AccountList implementation again for where draggable attribute is.
    // Assuming loop generates items.

    const accountA = screen
      .getByText("Account A")
      .closest('div[draggable="true"]');
    const accountB = screen
      .getByText("Account B")
      .closest('div[draggable="true"]');

    // Simulate Drag Start on Account A
    fireEvent.dragStart(accountA!, {
      dataTransfer: {
        setData: vi.fn(),
        effectAllowed: "move",
      },
    });

    // Simulate Drag Enter on Account B
    // We provide a timestamp > 50 to pass the throttle check
    fireEvent.dragEnter(accountB!, {
      dataTransfer: { dropEffect: "move" },
      timeStamp: 100,
    });

    // Check if onReorder was called with swapped array
    // Original: A (id 1), B (id 2)
    // Drag A to B -> B should be first, A second (splice logic)
    expect(onReorder).toHaveBeenCalled();
    const newItems = onReorder.mock.calls[0]?.[0];
    expect(newItems).toBeDefined();
    if (!newItems) throw new Error("Expected reordered items");
    expect(newItems).toHaveLength(2);
    expect(newItems[0]?.id).toBe("2");
    expect(newItems[1]?.id).toBe("1");
  });

  it("calls onSelectAccount when clicked", () => {
    const onSelectAccount = vi.fn();
    render(
      <AccountList
        accounts={mockAccounts}
        onSelectAccount={onSelectAccount}
        selectedId="2"
        Icon={() => <span>Icon</span>}
      />,
    );

    fireEvent.click(screen.getByText("Account A"));
    expect(onSelectAccount).toHaveBeenCalledWith("1");
  });

  it("arrow key navigation works when selectedId is string and account id is numeric", () => {
    const numericAccounts = [
      { id: 1, name: "Checking", balance: 1000, currency: "USD" },
      { id: 2, name: "Savings", balance: 2000, currency: "USD" },
    ];
    const onSelectAccount = vi.fn();
    render(
      <AccountList
        accounts={numericAccounts}
        onSelectAccount={onSelectAccount}
        selectedId="1"
        Icon={() => <span>Icon</span>}
      />,
    );

    fireEvent.keyDown(screen.getByRole("listbox"), { key: "ArrowDown" });
    expect(onSelectAccount).toHaveBeenCalledWith(2);
  });

  it("highlights selected account when selectedId is string and account id is numeric", () => {
    const numericAccounts = [
      { id: 1, name: "Checking", balance: 1000, currency: "USD" },
      { id: 2, name: "Savings", balance: 2000, currency: "USD" },
    ];
    render(
      <AccountList
        accounts={numericAccounts}
        onSelectAccount={vi.fn()}
        selectedId="1"
        Icon={() => <span>Icon</span>}
      />,
    );

    const checkingButton = screen.getByRole("option", { name: /Checking/i });
    expect(checkingButton).toHaveClass("sidebar-nav-item-active");
  });

  it("right-clicking an account shows Rename and Delete in a context menu", async () => {
    const onRenameAccount = vi.fn();
    const onDeleteAccount = vi.fn();
    render(
      <AccountList
        accounts={mockAccounts}
        onSelectAccount={vi.fn()}
        Icon={() => <span>Icon</span>}
        onRenameAccount={onRenameAccount}
        onDeleteAccount={onDeleteAccount}
      />,
    );

    const accountItem = screen
      .getByText("Account A")
      .closest(".account-list-menu-container");
    fireEvent.contextMenu(accountItem!);

    await waitFor(() => {
      expect(
        document.querySelector(".account-list-menu-portal"),
      ).not.toBeNull();
    });
    const portal = document.querySelector(".account-list-menu-portal");
    expect(portal!.textContent).toContain("Rename");
    expect(portal!.textContent).toContain("Delete");
  });

  it("clicking Rename in context menu shows an inline input", async () => {
    const onRenameAccount = vi.fn();
    render(
      <AccountList
        accounts={mockAccounts}
        onSelectAccount={vi.fn()}
        Icon={() => <span>Icon</span>}
        onRenameAccount={onRenameAccount}
        onDeleteAccount={vi.fn()}
      />,
    );

    const accountItem = screen
      .getByText("Account A")
      .closest(".account-list-menu-container");
    fireEvent.contextMenu(accountItem!);

    await waitFor(() => {
      expect(
        document.querySelector(".account-list-menu-portal"),
      ).not.toBeNull();
    });

    const renameBtn = Array.from(
      document
        .querySelector(".account-list-menu-portal")!
        .querySelectorAll("button"),
    ).find((b) => b.textContent.includes("Rename"));
    fireEvent.click(renameBtn!);

    const input = await screen.findByRole("textbox");
    expect((input as HTMLInputElement).value).toBe("Account A");

    fireEvent.change(input, { target: { value: "New Name" } });
    fireEvent.submit(input.closest("form")!);

    expect(onRenameAccount).toHaveBeenCalledWith("1", "New Name");
  });

  it("clicking Delete in context menu calls onDeleteAccount", async () => {
    const onDeleteAccount = vi.fn();
    render(
      <AccountList
        accounts={mockAccounts}
        onSelectAccount={vi.fn()}
        Icon={() => <span>Icon</span>}
        onRenameAccount={vi.fn()}
        onDeleteAccount={onDeleteAccount}
      />,
    );

    const accountItem = screen
      .getByText("Account A")
      .closest(".account-list-menu-container");
    fireEvent.contextMenu(accountItem!);

    await waitFor(() => {
      expect(
        document.querySelector(".account-list-menu-portal"),
      ).not.toBeNull();
    });

    const deleteBtn = Array.from(
      document
        .querySelector(".account-list-menu-portal")!
        .querySelectorAll("button"),
    ).find((b) => b.textContent.includes("Delete"));
    fireEvent.click(deleteBtn!);

    expect(onDeleteAccount).toHaveBeenCalledWith("1");
  });

  it("context menu archives and unarchives accounts", async () => {
    const onArchiveAccount = vi.fn();
    const onUnarchiveAccount = vi.fn();
    const { unmount } = render(
      <AccountList
        accounts={mockAccounts}
        onSelectAccount={vi.fn()}
        Icon={() => <span>Icon</span>}
        onArchiveAccount={onArchiveAccount}
      />,
    );

    fireEvent.contextMenu(
      screen.getByText("Account A").closest(".account-list-menu-container")!,
    );
    const menu = await waitFor(() => {
      const el = document.querySelector(".account-list-menu-portal");
      expect(el).not.toBeNull();
      return el!;
    });
    expect(menu.textContent).not.toContain("Unarchive");
    fireEvent.click(screen.getByRole("menuitem", { name: "Archive" }));
    expect(onArchiveAccount).toHaveBeenCalledWith("1");
    unmount();

    render(
      <AccountList
        accounts={mockAccounts}
        onSelectAccount={vi.fn()}
        Icon={() => <span>Icon</span>}
        onUnarchiveAccount={onUnarchiveAccount}
      />,
    );
    fireEvent.contextMenu(
      screen.getByText("Account B").closest(".account-list-menu-container")!,
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Unarchive" }));
    expect(onUnarchiveAccount).toHaveBeenCalledWith("2");
  });

  it("context menu closes when clicking outside", async () => {
    render(
      <AccountList
        accounts={mockAccounts}
        onSelectAccount={vi.fn()}
        Icon={() => <span>Icon</span>}
        onRenameAccount={vi.fn()}
        onDeleteAccount={vi.fn()}
      />,
    );

    const accountItem = screen
      .getByText("Account A")
      .closest(".account-list-menu-container");
    fireEvent.contextMenu(accountItem!);

    await waitFor(() => {
      expect(
        document.querySelector(".account-list-menu-portal"),
      ).not.toBeNull();
    });

    fireEvent.mouseDown(document.body);

    await waitFor(() => {
      expect(document.querySelector(".account-list-menu-portal")).toBeNull();
    });
  });
});
