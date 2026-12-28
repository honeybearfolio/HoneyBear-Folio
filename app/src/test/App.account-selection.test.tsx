import {
  act,
  render,
  screen,
  waitFor,
  fireEvent,
} from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import App from "../App";
import { rust } from "../api/tauri-client";
import { fetchMarketValuesForAccounts } from "../utils/market-values";

vi.mock("../api/tauri-client", () => ({
  dropLedgerRead: vi.fn(),
  rust: {
    get_portfolio_preferences: vi.fn().mockResolvedValue({}),
    get_active_session: vi.fn().mockResolvedValue({
      path: "/test/session.hbf",
      name: "Test Session",
      file_exists: true,
    }),
    get_accounts: vi.fn().mockResolvedValue([
      {
        id: 1,
        name: "Checking",
        balance: 1000,
        kind: "bank",
        currency: "USD",
      },
    ]),
    get_total_assets_value: vi.fn().mockResolvedValue(0),
    get_total_liabilities_value: vi.fn().mockResolvedValue(0),
    compute_net_worth: vi.fn().mockResolvedValue(0),
    get_system_theme: vi.fn().mockResolvedValue("light"),
  },
}));

vi.mock("../utils/market-values", () => ({
  fetchMarketValuesForAccounts: vi.fn().mockResolvedValue({}),
}));

vi.mock("../components/layout/Sidebar", () => ({
  default: ({
    accounts,
    onSelectAccount,
    onUpdate,
  }: {
    accounts: { id: number; name: string }[];
    onSelectAccount: (id: string | number) => void;
    onUpdate: () => void;
  }) => (
    <div data-testid="sidebar">
      <button type="button" onClick={onUpdate}>
        Refresh
      </button>
      <button
        type="button"
        onClick={() => {
          onSelectAccount("chat");
        }}
      >
        Assistant
      </button>
      {accounts.map((account) => (
        <button
          key={account.id}
          type="button"
          onClick={() => {
            onSelectAccount(account.id);
          }}
        >
          {account.name}
        </button>
      ))}
    </div>
  ),
}));

vi.mock("../features/accounts/AccountDetails", () => ({
  default: ({ account }: { account: { name: string } }) => (
    <div data-testid="account-details">{account.name}</div>
  ),
}));

vi.mock("../features/dashboard/Dashboard", () => ({
  default: ({
    totalAssetsValue,
    totalLiabilitiesValue,
  }: {
    totalAssetsValue: number;
    totalLiabilitiesValue: number;
  }) => (
    <div data-testid="dashboard">
      {totalAssetsValue}/{totalLiabilitiesValue}
    </div>
  ),
}));

vi.mock("../features/investments/InvestmentDashboard", () => ({
  default: () => <div data-testid="investment-dashboard" />,
}));

vi.mock("../features/fire/FireCalculator", () => ({
  default: () => <div data-testid="fire-calculator" />,
}));

vi.mock("../features/rules/RulesList", () => ({
  default: () => <div data-testid="rules-list" />,
}));

vi.mock("../features/scheduled/ScheduledList", () => ({
  default: () => <div data-testid="scheduled-list" />,
}));

vi.mock("../features/chat/ChatView", () => ({
  default: () => <div data-testid="chat-view" />,
}));

vi.mock("../features/settings/SettingsView", () => ({
  default: () => <div data-testid="settings-view" />,
}));

vi.mock("../features/assets/AssetTracker", () => ({
  default: () => <div data-testid="asset-tracker" />,
}));

vi.mock("../features/liabilities/LiabilityTracker", () => ({
  default: () => <div data-testid="liability-tracker" />,
}));

vi.mock("../components/shared/DevTools", () => ({
  default: () => null,
}));

vi.mock("../components/shared/UpdateNotification", () => ({
  default: () => null,
}));

vi.mock("../components/shared/ChartNumberFormatSync", () => ({
  default: () => null,
}));

describe("App account selection", () => {
  beforeEach(() => {
    vi.mocked(rust.get_total_assets_value).mockReset().mockResolvedValue(0);
    vi.mocked(rust.get_total_liabilities_value)
      .mockReset()
      .mockResolvedValue(0);
    vi.mocked(fetchMarketValuesForAccounts).mockReset().mockResolvedValue({});
    localStorage.setItem(
      "hb_sidebar_visibility",
      JSON.stringify({
        dashboard: true,
        investments: true,
        fire: true,
        rules: true,
        scheduled: true,
        all: true,
        chat: true,
        assets: true,
      }),
    );
  });

  it("renders AccountDetails when a numeric account id is selected", async () => {
    render(<App />);

    await waitFor(
      () => {
        expect(
          screen.getByRole("button", { name: "Checking" }),
        ).toBeInTheDocument();
      },
      { timeout: 5000 },
    );

    fireEvent.click(screen.getByRole("button", { name: "Checking" }));

    await waitFor(() => {
      expect(screen.getByTestId("account-details")).toHaveTextContent(
        "Checking",
      );
    });

    expect(
      screen.queryByText(
        "Select an account from the sidebar to view details, or create a new one to get started.",
      ),
    ).not.toBeInTheDocument();
  });

  it("shows asset and liability totals without waiting for market prices", async () => {
    let resolveMarket!: (values: Record<string, number>) => void;
    vi.mocked(fetchMarketValuesForAccounts).mockReturnValue(
      new Promise((resolve) => {
        resolveMarket = resolve;
      }),
    );
    vi.mocked(rust.get_total_assets_value).mockResolvedValue(500);
    vi.mocked(rust.get_total_liabilities_value).mockResolvedValue(200);

    render(<App />);

    await waitFor(() => {
      expect(fetchMarketValuesForAccounts).toHaveBeenCalled();
      expect(screen.getByTestId("dashboard")).toHaveTextContent("500/200");
    });
    await act(async () => {
      resolveMarket({});
      await Promise.resolve();
    });
  });

  it("starts loading totals while accounts are still loading", async () => {
    let resolveAccounts!: (
      accounts: Awaited<ReturnType<typeof rust.get_accounts>>,
    ) => void;
    vi.mocked(rust.get_accounts).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveAccounts = resolve;
      }),
    );
    vi.mocked(rust.get_total_assets_value).mockResolvedValue(500);
    vi.mocked(rust.get_total_liabilities_value).mockResolvedValue(200);

    render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId("dashboard")).toHaveTextContent("500/200");
    });
    await act(async () => {
      resolveAccounts([]);
      await Promise.resolve();
    });
  });

  it("ignores totals from an earlier refresh", async () => {
    let resolveAssets!: (value: number) => void;
    let resolveLiabilities!: (value: number) => void;
    vi.mocked(rust.get_total_assets_value)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveAssets = resolve;
        }),
      )
      .mockResolvedValue(500);
    vi.mocked(rust.get_total_liabilities_value)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveLiabilities = resolve;
        }),
      )
      .mockResolvedValue(200);

    render(<App />);
    await screen.findByRole("button", { name: "Refresh" });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => {
      expect(screen.getByTestId("dashboard")).toHaveTextContent("500/200");
    });
    await act(async () => {
      resolveAssets(10);
      resolveLiabilities(20);
      await Promise.resolve();
    });
    expect(screen.getByTestId("dashboard")).toHaveTextContent("500/200");
  });

  it("keeps the assistant alive after switching to another view", async () => {
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "Assistant" }));

    await waitFor(() => {
      expect(screen.getByTestId("chat-view")).toBeVisible();
    });

    fireEvent.click(screen.getByRole("button", { name: "Checking" }));

    await waitFor(() => {
      expect(screen.getByTestId("account-details")).toBeInTheDocument();
    });

    const chat = screen.getByTestId("chat-view");
    expect(chat).toBeInTheDocument();
    expect(chat.closest("[hidden]")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Assistant" }));

    await waitFor(() => {
      expect(screen.getByTestId("chat-view")).toBeVisible();
    });
  });
});
