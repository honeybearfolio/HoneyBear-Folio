import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import Dashboard from "../../../features/dashboard/Dashboard";
import { invoke } from "@tauri-apps/api/core";
import { useNumberFormatStore } from "../../../stores/number-format";
import { useConfirmStore } from "../../../stores/confirm";
import { useDashboardPreferencesStore } from "../../../stores/dashboard-preferences";
import { dropLedgerRead } from "../../../api/tauri-client";

const emptyHoldings = { currentHoldings: [], firstTradeDate: null };

const sampleAccounts = [
  { id: 1, name: "Checking", balance: 1000, currency: "USD" },
  { id: 2, name: "Savings", balance: 5000, currency: "USD" },
];

function recentDate(daysAgo: number) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(0, 0, 0, 0);
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const sampleTransactions = [
  {
    id: 1,
    date: recentDate(5),
    amount: -50,
    payee: "Grocery",
    category: "Food",
    account_id: 1,
    currency: "USD",
  },
  {
    id: 2,
    date: recentDate(3),
    amount: 2000,
    payee: "Employer",
    category: "Salary",
    account_id: 2,
    currency: "USD",
  },
];

function getTransactionCount() {
  const card = screen.getByText("Total Transactions").closest(".summary-card");
  return card?.querySelector(".summary-card-value")?.textContent;
}

const sampleSeries = {
  dates: ["2024-06-01"],
  totals: [6000],
  accounts: [
    {
      accountId: 1,
      currency: "USD",
      native: [1000],
      converted: [1000],
    },
    {
      accountId: 2,
      currency: "USD",
      native: [5000],
      converted: [5000],
    },
  ],
  incomeExpense: [{ key: "2024-06", income: 2000, expenses: 50 }],
  categories: [{ category: "Food", amount: 50 }],
  tickers: [] as string[],
  bucket: "month",
};

const emptySeries = {
  dates: [],
  totals: [],
  accounts: [],
  incomeExpense: [],
  categories: [],
  tickers: [],
  bucket: "month",
};

function mockDashboardInvoke(
  handler: (cmd: string) => Promise<unknown> | undefined,
) {
  return vi.mocked(invoke).mockImplementation((cmd: string) => {
    const result = handler(cmd);
    if (result !== undefined) return result;
    if (cmd === "get_dashboard_chart_series")
      return Promise.resolve(sampleSeries);
    if (cmd === "query_dashboard_transactions")
      return Promise.resolve(sampleTransactions);
    if (cmd === "build_holdings_from_transactions")
      return Promise.resolve(emptyHoldings);
    if (cmd === "compute_net_worth") return Promise.resolve(6000);
    if (
      cmd === "get_goals" ||
      cmd === "get_pending_occurrences" ||
      cmd === "get_all_transactions"
    ) {
      return Promise.resolve([]);
    }
    if (cmd === "get_account_holdings") return Promise.resolve({});
    return Promise.resolve(null);
  });
}

vi.mock("../../../hooks/useIsDark", () => ({ default: () => false }));

vi.mock("react-chartjs-2", () => ({
  Line: () => <div data-testid="line-chart">Line Chart</div>,
  Doughnut: () => <div data-testid="doughnut-chart">Doughnut Chart</div>,
  Bar: () => <div data-testid="bar-chart">Bar Chart</div>,
}));

vi.mock("chart.js", () => ({
  Chart: { register: vi.fn() },
  CategoryScale: {},
  LinearScale: {},
  PointElement: {},
  LineElement: {},
  Title: {},
  Tooltip: {},
  Legend: {},
  Filler: {},
  ArcElement: {},
  BarElement: {},
}));

vi.mock("../../../utils/format", () => ({
  useFormatNumber: () => (val: number) => `fmt-${String(val)}`,
  useFormatDate: () => (_date: unknown) => "formatted-date",
  getDatePickerFormat: () => "yyyy-MM-dd",
  parseCalendarDate: (value: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return null;
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  },
  formatCalendarDate: (date: Date) => {
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${String(date.getFullYear())}-${month}-${day}`;
  },
}));

vi.mock("../../../features/dashboard/SankeyDiagram", () => ({
  default: () => <div data-testid="sankey">Sankey Diagram</div>,
}));

vi.mock("react-datepicker", () => ({
  default: (props: {
    selected?: Date;
    onChange: (date: Date | null) => void;
    "aria-label"?: string;
  }) => (
    <input
      data-testid="datepicker"
      aria-label={props["aria-label"]}
      value={props.selected ? props.selected.toISOString().split("T")[0] : ""}
      onChange={(e) => {
        props.onChange(new Date(e.target.value));
      }}
    />
  ),
}));

describe("Dashboard extended", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dropLedgerRead();
    useNumberFormatStore.setState({
      dateFormat: "MM/dd/yyyy",
      firstDayOfWeek: 0,
      currency: "USD",
      locale: "en-US",
    });
    localStorage.clear();
    useDashboardPreferencesStore.getState().resetAll();
    useConfirmStore.setState({ isOpen: false, resolve: null });
  });

  it("shows empty state when there are no transactions", async () => {
    mockDashboardInvoke((cmd) => {
      if (cmd === "get_dashboard_chart_series")
        return Promise.resolve(emptySeries);
      if (cmd === "query_dashboard_transactions") return Promise.resolve([]);
      if (cmd === "get_accounts") return Promise.resolve(sampleAccounts);
    });

    render(<Dashboard accounts={sampleAccounts} />);

    await waitFor(() => {
      expect(
        screen.getAllByText("No transactions found").length,
      ).toBeGreaterThan(0);
      expect(
        screen.getAllByText(
          "Add transactions to start tracking your finances and populate charts.",
        ).length,
      ).toBeGreaterThan(0);
    });

    expect(screen.queryByTestId("line-chart")).not.toBeInTheDocument();
    expect(screen.queryByTestId("sankey")).not.toBeInTheDocument();
  });

  it("renders charts and sankey when transactions exist", async () => {
    mockDashboardInvoke((cmd) => {
      if (cmd === "get_all_transactions")
        return Promise.resolve(sampleTransactions);
    });

    render(<Dashboard accounts={sampleAccounts} />);

    await waitFor(() => {
      expect(screen.getByTestId("line-chart")).toBeInTheDocument();
      expect(screen.getByTestId("bar-chart")).toBeInTheDocument();
      expect(screen.getByTestId("sankey")).toBeInTheDocument();
    });
  });

  it("changes time range when a preset button is clicked", async () => {
    const user = userEvent.setup();
    mockDashboardInvoke((cmd) => {
      if (cmd === "get_all_transactions")
        return Promise.resolve(sampleTransactions);
    });

    render(<Dashboard accounts={sampleAccounts} />);

    await waitFor(() => screen.getByTestId("line-chart"));

    const threeMonthBtn = screen.getByRole("button", { name: "3M" });
    expect(threeMonthBtn.className).not.toContain("time-range-button-active");

    await user.click(threeMonthBtn);

    expect(threeMonthBtn.className).toContain("time-range-button-active");
    expect(screen.getByRole("button", { name: "1Y" }).className).not.toContain(
      "time-range-button-active",
    );
  });

  it("shows custom date pickers when CUSTOM time range is selected", async () => {
    const user = userEvent.setup();
    mockDashboardInvoke((cmd) => {
      if (cmd === "get_all_transactions")
        return Promise.resolve(sampleTransactions);
    });

    render(<Dashboard accounts={sampleAccounts} />);

    await waitFor(() => screen.getByTestId("line-chart"));

    await user.click(screen.getByRole("button", { name: "Custom" }));

    expect(screen.getAllByTestId("datepicker")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Custom" }).className).toContain(
      "time-range-button-active",
    );
  });

  it("filters transactions when an account is deselected", async () => {
    const user = userEvent.setup();
    mockDashboardInvoke((cmd) => {
      if (cmd === "get_all_transactions")
        return Promise.resolve(sampleTransactions);
    });

    render(<Dashboard accounts={sampleAccounts} />);

    await waitFor(() => {
      expect(getTransactionCount()).toBe("2");
    });

    await user.click(screen.getByRole("button", { name: /accounts/i }));
    await user.click(screen.getByLabelText("Savings"));

    await waitFor(() => {
      expect(getTransactionCount()).toBe("1");
    });
  });

  it("shows account filter badge when not all accounts are selected", async () => {
    const user = userEvent.setup();
    mockDashboardInvoke((cmd) => {
      if (cmd === "get_all_transactions")
        return Promise.resolve(sampleTransactions);
    });

    render(<Dashboard accounts={sampleAccounts} />);

    await waitFor(() => screen.getByTestId("line-chart"));

    await user.click(screen.getByRole("button", { name: /accounts/i }));
    await user.click(screen.getByLabelText("Checking"));

    await waitFor(() => {
      expect(screen.getByText("1/2")).toBeInTheDocument();
    });
  });

  it("removes a card until the layout is reset and keeps the time range", async () => {
    const user = userEvent.setup();
    mockDashboardInvoke((cmd) => {
      if (cmd === "get_all_transactions")
        return Promise.resolve(sampleTransactions);
    });

    render(<Dashboard accounts={sampleAccounts} />);

    await waitFor(() => screen.getByText("Current Net Worth"));

    await user.click(screen.getByRole("button", { name: "3M" }));
    await user.click(screen.getByRole("button", { name: "Customize" }));
    expect(
      document.querySelectorAll(".dashboard-grid-dot").length,
    ).toBeGreaterThan(0);
    await user.click(
      screen.getByRole("button", { name: "Remove card Current Net Worth" }),
    );
    await user.click(screen.getByRole("button", { name: "Done" }));

    expect(screen.queryByText("Current Net Worth")).not.toBeInTheDocument();
    expect(
      document.querySelector(".dashboard-grid-dot"),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "3M" }).className).toContain(
      "time-range-button-active",
    );

    await user.click(screen.getByRole("button", { name: "Customize" }));
    await user.click(screen.getByRole("button", { name: "Reset layout" }));

    await waitFor(() => {
      expect(useConfirmStore.getState().isOpen).toBe(true);
    });
    act(() => {
      useConfirmStore.getState().handleClose(true);
    });

    await waitFor(() => {
      expect(screen.getByText("Current Net Worth")).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "3M" }).className).toContain(
      "time-range-button-active",
    );
  }, 15_000);

  it("adds a card, moves it on the grid, and filters it", async () => {
    const user = userEvent.setup();
    mockDashboardInvoke((cmd) => {
      if (cmd === "get_all_transactions")
        return Promise.resolve(sampleTransactions);
    });

    render(<Dashboard accounts={sampleAccounts} />);

    await waitFor(() => screen.getByText("Current Net Worth"));
    await user.click(screen.getByRole("button", { name: "Customize" }));
    await user.click(screen.getByRole("button", { name: "Add card" }));
    await user.click(
      screen.getByRole("menuitem", { name: "Current Net Worth" }),
    );

    expect(screen.getAllByText("Current Net Worth")).toHaveLength(2);

    const handles = screen.getAllByRole("button", {
      name: "Drag to reorder Current Net Worth",
    });
    const handle = handles[handles.length - 1]!;
    handle.focus();
    await user.keyboard("{ArrowRight}");

    const moved = handle.closest(".dashboard-board-item");
    expect(moved).toHaveStyle({ gridColumn: "2 / span 4" });

    await user.click(
      screen.getAllByRole("button", { name: "Filters Current Net Worth" })[0]!,
    );
    expect(
      screen.getAllByRole("heading", { name: "Current Net Worth" }),
    ).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Add filter" }));
    expect(screen.getByLabelText("Filter field")).toBeInTheDocument();
    expect(
      screen.getByLabelText("Date range Current Net Worth"),
    ).toHaveTextContent("Follow dashboard");
  }, 15_000);

  it("resizes a card from the keyboard", async () => {
    const user = userEvent.setup();
    mockDashboardInvoke((cmd) => {
      if (cmd === "get_all_transactions")
        return Promise.resolve(sampleTransactions);
    });
    const assetAllocation = useDashboardPreferencesStore
      .getState()
      .layout.find((widget) => widget.type === "assetAllocation");
    if (assetAllocation) {
      useDashboardPreferencesStore
        .getState()
        .moveWidget(assetAllocation.instanceId, 0, 60);
    }

    render(<Dashboard accounts={sampleAccounts} />);

    await waitFor(() => screen.getByText("Asset Allocation"));
    await user.click(screen.getByRole("button", { name: "Customize" }));
    const handle = screen.getByRole("button", {
      name: "Resize card Asset Allocation",
    });
    handle.focus();
    await user.keyboard("{ArrowDown}");

    expect(handle.closest(".dashboard-board-item")).toHaveStyle({
      gridRow: "61 / span 9",
    });
  });
});
