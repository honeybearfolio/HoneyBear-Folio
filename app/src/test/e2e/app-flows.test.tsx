import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import App from "../../App";
import { createLedgerBackend } from "./ledger-backend";

vi.mock("../../utils/market-values", () => ({
  fetchMarketValuesForAccounts: vi.fn().mockResolvedValue({}),
}));

vi.mock("../../components/shared/DevTools", () => ({
  default: () => null,
}));

vi.mock("../../components/shared/UpdateNotification", () => ({
  default: () => null,
}));

vi.mock("../../components/shared/ChartNumberFormatSync", () => ({
  default: () => null,
}));

describe("app flows", () => {
  let backend: ReturnType<typeof createLedgerBackend>;

  beforeEach(() => {
    backend = createLedgerBackend();
    backend.addAccount("Checking", 1000);
    backend.addAccount("Savings", 200);
    vi.mocked(invoke).mockImplementation((cmd, args) =>
      Promise.resolve(
        backend.invoke(cmd, args as Record<string, unknown> | undefined),
      ),
    );
    localStorage.clear();
  });

  it(
    "opens the dashboard and lists the seeded accounts",
    { timeout: 15000 },
    async () => {
      render(<App />);

      expect(
        await screen.findByRole(
          "option",
          { name: /Checking/ },
          { timeout: 8000 },
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("option", { name: /Savings/ }),
      ).toBeInTheDocument();
      expect(screen.getByText("Dashboard")).toBeInTheDocument();
    },
  );

  it(
    "records a cash transaction and updates the account register",
    { timeout: 25000 },
    async () => {
      render(<App />);

      fireEvent.click(
        await screen.findByRole(
          "option",
          { name: /Checking/ },
          { timeout: 10000 },
        ),
      );
      expect(
        await screen.findByPlaceholderText(
          "Search transactions...",
          {},
          { timeout: 10000 },
        ),
      ).toBeInTheDocument();
      fireEvent.click(
        await screen.findByRole("button", { name: "Add Transaction" }),
      );

      fireEvent.change(screen.getByPlaceholderText("Who got paid?"), {
        target: { value: "Corner Shop" },
      });
      const amountField = screen
        .getAllByRole("textbox")
        .find((input) => input.getAttribute("inputmode") === "decimal");
      expect(amountField).toBeDefined();
      fireEvent.change(amountField!, { target: { value: "-42.50" } });
      fireEvent.click(screen.getByRole("button", { name: "Save Transaction" }));

      expect(
        (await screen.findAllByText("Corner Shop", {}, { timeout: 5000 }))
          .length,
      ).toBeGreaterThan(0);
      await waitFor(() => {
        expect(
          backend.accounts.find((a) => a.name === "Checking")?.balance,
        ).toBe(957.5);
      });
    },
  );

  it("pairs a transfer across both accounts", { timeout: 15000 }, async () => {
    render(<App />);

    fireEvent.click(
      await screen.findByRole(
        "option",
        { name: /Checking/ },
        { timeout: 8000 },
      ),
    );
    expect(
      await screen.findByPlaceholderText(
        "Search transactions...",
        {},
        { timeout: 8000 },
      ),
    ).toBeInTheDocument();
    fireEvent.click(
      await screen.findByRole("button", { name: "Add Transaction" }),
    );
    fireEvent.change(screen.getByPlaceholderText("Who got paid?"), {
      target: { value: "Savings" },
    });
    const amountField = screen
      .getAllByRole("textbox")
      .find((input) => input.getAttribute("inputmode") === "decimal");
    expect(amountField).toBeDefined();
    fireEvent.change(amountField!, { target: { value: "-75" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Transaction" }));

    await waitFor(() => {
      expect(backend.accounts.find((a) => a.name === "Checking")?.balance).toBe(
        925,
      );
      expect(backend.accounts.find((a) => a.name === "Savings")?.balance).toBe(
        275,
      );
    });

    fireEvent.click(screen.getByRole("option", { name: /Savings/ }));
    expect(
      await screen.findByPlaceholderText(
        "Search transactions...",
        {},
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getAllByText("Checking").length).toBeGreaterThan(1);
    });
  });

  it(
    "shows every account's rows on the all-transactions view",
    { timeout: 15000 },
    async () => {
      backend.invoke("create_transaction", {
        args: {
          accountId: 1,
          date: "2024-06-01",
          payee: "Payroll",
          amount: 250,
        },
      });
      render(<App />);

      fireEvent.click(
        await screen.findByRole("button", { name: "All Transactions" }),
      );
      expect(
        await screen.findByPlaceholderText(
          "Search transactions...",
          {},
          { timeout: 5000 },
        ),
      ).toBeInTheDocument();
      expect(
        await screen.findByText("Payroll", {}, { timeout: 5000 }),
      ).toBeInTheDocument();
      expect(screen.getAllByText("Opening Balance").length).toBeGreaterThan(0);
    },
  );
});
