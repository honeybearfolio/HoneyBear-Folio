import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import BudgetView from "../../../features/budget/BudgetView";
import { ORIGINAL_BUDGET_START } from "../../../features/budget/budget-data";
import { useNumberFormatStore } from "../../../stores/number-format";
import { usePortfolioPreferences } from "../../../stores/portfolio-preferences";
import { loadAllTransactions, rust } from "../../../api/tauri-client";

vi.mock("../../../components/ui/CustomSelect", () => ({
  default: ({
    value,
    onChange,
    options,
    "aria-label": ariaLabel,
  }: {
    value: string | number;
    onChange: (value: string | number) => void;
    options: { value: string | number; label: string }[];
    "aria-label"?: string;
  }) => (
    <select
      aria-label={ariaLabel}
      value={String(value)}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    >
      {options.map((option) => (
        <option key={String(option.value)} value={String(option.value)}>
          {typeof option.label === "string"
            ? option.label
            : String(option.value)}
        </option>
      ))}
    </select>
  ),
}));

vi.mock("react-datepicker", () => ({
  default: ({
    id,
    selected,
    onChange,
    "aria-label": ariaLabel,
  }: {
    id?: string;
    selected?: Date | null;
    onChange: (date: Date | null) => void;
    "aria-label"?: string;
  }) => (
    <input
      id={id}
      aria-label={ariaLabel}
      value={
        selected
          ? `${String(selected.getFullYear())}-${String(selected.getMonth() + 1).padStart(2, "0")}-${String(selected.getDate()).padStart(2, "0")}`
          : ""
      }
      onChange={(event) => {
        const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(event.target.value);
        onChange(
          match
            ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
            : null,
        );
      }}
    />
  ),
}));

vi.mock("../../../api/tauri-client", () => ({
  loadAllTransactions: vi.fn().mockResolvedValue([]),
  rust: {
    get_accounts: vi.fn().mockResolvedValue([]),
    get_categories: vi.fn().mockResolvedValue(["Groceries", "Dining"]),
    set_portfolio_preference: vi.fn().mockResolvedValue(undefined),
  },
}));

describe("BudgetView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(loadAllTransactions).mockResolvedValue([]);
    localStorage.clear();
    usePortfolioPreferences.setState({ path: "/test.db", values: {} });
    useNumberFormatStore.setState({
      uiLanguage: "en",
      locale: "de-DE",
      currency: "USD",
    });
  });

  it("formats the month name using the application language", async () => {
    render(<BudgetView />);

    const expectedMonth = new Intl.DateTimeFormat("en", {
      month: "long",
      year: "numeric",
    }).format(new Date());
    expect(await screen.findByText(expectedMonth)).toBeInTheDocument();
  });

  it("does not treat spending without budget limits as fully used", async () => {
    const now = new Date();
    vi.mocked(loadAllTransactions).mockResolvedValue([
      {
        id: 1,
        account_id: 1,
        date: `${String(now.getFullYear())}-${String(now.getMonth() + 1).padStart(2, "0")}-05`,
        payee: "Rent",
        category: "Rent",
        amount: -1210.9,
      },
    ]);
    render(<BudgetView />);

    expect(await screen.findByText("No budget set")).toBeInTheDocument();
    expect(screen.queryByText("100%")).not.toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "0",
    );
    expect(screen.getByRole("progressbar").firstElementChild).toHaveClass(
      "bg-brand-500",
    );
  });

  it("offers existing categories and saves the selected budget", async () => {
    render(<BudgetView />);

    await screen.findByText("No category budgets yet");
    const categoryInput = screen.getByPlaceholderText("Category");
    fireEvent.focus(categoryInput);
    fireEvent.mouseDown(screen.getByText("Groceries"));
    expect(categoryInput).toHaveValue("Groceries");
    fireEvent.change(screen.getByPlaceholderText("0,00"), {
      target: { value: "250,50" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add budget" }));

    expect(await screen.findByText("Groceries")).toBeInTheDocument();
    const now = new Date();
    const month = `${String(now.getFullYear())}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    expect(
      JSON.parse(
        usePortfolioPreferences.getState().values.hb_budget_limits ?? "{}",
      ),
    ).toEqual({
      revisions: [
        {
          effectiveFrom: `${month}-01`,
          currency: "USD",
          limits: { Groceries: 250.5 },
        },
      ],
    });
  });

  it("keeps the previous budget when a new one starts on a later date", async () => {
    usePortfolioPreferences.setState({
      values: {
        hb_budget_limits: JSON.stringify({
          currency: "EUR",
          limits: { Food: 25 },
        }),
      },
    });
    render(<BudgetView />);

    expect(await screen.findByLabelText("Currency")).toHaveValue("EUR");
    expect(rust.get_accounts).toHaveBeenCalledWith({ targetCurrency: "EUR" });
    fireEvent.change(screen.getByLabelText("Starts on"), {
      target: { value: "2024-06-15" },
    });
    fireEvent.change(screen.getByPlaceholderText("Category"), {
      target: { value: "Rent" },
    });
    fireEvent.change(screen.getByPlaceholderText("0,00"), {
      target: { value: "40" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add budget" }));

    expect(await screen.findByText("Rent")).toBeInTheDocument();
    expect(
      JSON.parse(
        usePortfolioPreferences.getState().values.hb_budget_limits ?? "{}",
      ),
    ).toEqual({
      revisions: [
        {
          effectiveFrom: ORIGINAL_BUDGET_START,
          currency: "EUR",
          limits: { Food: 25 },
        },
        {
          effectiveFrom: "2024-06-15",
          currency: "EUR",
          limits: { Food: 25, Rent: 40 },
        },
      ],
    });
  });

  it("saves a currency change without dropping earlier limits", async () => {
    usePortfolioPreferences.setState({
      values: {
        hb_budget_limits: JSON.stringify({
          revisions: [
            {
              effectiveFrom: "2020-01-01",
              currency: "EUR",
              limits: { Food: 25 },
            },
          ],
        }),
      },
    });
    render(<BudgetView />);

    const now = new Date();
    const month = `${String(now.getFullYear())}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    fireEvent.change(await screen.findByLabelText("Currency"), {
      target: { value: "USD" },
    });

    expect(await screen.findByLabelText("Currency")).toHaveValue("USD");
    await waitFor(() => {
      expect(rust.get_accounts).toHaveBeenCalledWith({ targetCurrency: "USD" });
    });
    expect(
      JSON.parse(
        usePortfolioPreferences.getState().values.hb_budget_limits ?? "{}",
      ),
    ).toEqual({
      revisions: [
        {
          effectiveFrom: "2020-01-01",
          currency: "EUR",
          limits: { Food: 25 },
        },
        {
          effectiveFrom: `${month}-01`,
          currency: "USD",
          limits: { Food: 25 },
        },
      ],
    });
  });
});
