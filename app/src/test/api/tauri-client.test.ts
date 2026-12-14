import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  callRust,
  dropLedgerRead,
  loadAllTransactions,
  rust,
} from "../../api/tauri-client";
import type {
  HoldingWithQuote,
  ReportComputeInput,
  ReportData,
  StockQuote,
  Transaction,
} from "../../api/types";

describe("tauri-client", () => {
  beforeEach(() => {
    dropLedgerRead();
    vi.mocked(invoke).mockResolvedValue(null);
  });

  it("callRust invokes without args", async () => {
    await callRust("get_accounts");
    expect(invoke).toHaveBeenCalledWith("get_accounts");
  });

  it("callRust invokes with args", async () => {
    await callRust("get_transactions", { accountId: "acc1" });
    expect(invoke).toHaveBeenCalledWith("get_transactions", {
      accountId: "acc1",
    });
  });

  describe("scheduled occurrences", () => {
    it("forwards all occurrence commands", async () => {
      await rust.apply_scheduled_occurrence({
        scheduledTxId: 1,
        applyDate: "2024-01-01",
      });
      expect(invoke).toHaveBeenCalledWith("apply_scheduled_occurrence", {
        scheduledTxId: 1,
        applyDate: "2024-01-01",
      });

      await rust.skip_scheduled_occurrence({
        scheduledTxId: 2,
        skipDate: "2024-01-02",
      });
      expect(invoke).toHaveBeenCalledWith("skip_scheduled_occurrence", {
        scheduledTxId: 2,
        skipDate: "2024-01-02",
      });

      await rust.get_pending_occurrences({ accountId: "acc1" });
      expect(invoke).toHaveBeenCalledWith("get_pending_occurrences", {
        accountId: "acc1",
      });

      await rust.get_pending_occurrences({
        accountId: null,
        lookaheadDays: 30,
      });
      expect(invoke).toHaveBeenCalledWith("get_pending_occurrences", {
        accountId: null,
        lookaheadDays: 30,
      });
    });
  });

  describe("currency and exchange rates", () => {
    it("forwards all currency commands", async () => {
      await rust.check_currency_availability({ currency: "EUR" });
      expect(invoke).toHaveBeenCalledWith("check_currency_availability", {
        currency: "EUR",
      });

      await rust.get_all_exchange_rates({ appCurrency: "USD" });
      expect(invoke).toHaveBeenCalledWith("get_all_exchange_rates", {
        appCurrency: "USD",
      });

      await rust.get_custom_exchange_rate({ currency: "GBP" });
      expect(invoke).toHaveBeenCalledWith("get_custom_exchange_rate", {
        currency: "GBP",
      });

      await rust.set_custom_exchange_rate({ currency: "GBP", rate: 1.25 });
      expect(invoke).toHaveBeenCalledWith("set_custom_exchange_rate", {
        currency: "GBP",
        rate: 1.25,
      });

      await rust.delete_custom_exchange_rate({ currency: "GBP" });
      expect(invoke).toHaveBeenCalledWith("delete_custom_exchange_rate", {
        currency: "GBP",
      });
    });
  });

  describe("rust-side compute helpers", () => {
    it("forwards all compute commands", async () => {
      const accounts = [{ id: 1, name: "A", balance: 0 }];
      await rust.compute_net_worth({
        accounts,
        marketValues: { AAPL: 100 },
      });
      expect(invoke).toHaveBeenCalledWith("compute_net_worth", {
        accounts,
        marketValues: { AAPL: 100 },
      });

      const transactions: Transaction[] = [
        {
          id: 1,
          account_id: 1,
          amount: 10,
          date: "2024-01-01",
          payee: "Store",
        },
      ];
      await rust.build_holdings_from_transactions({ transactions });
      expect(invoke).toHaveBeenCalledWith("build_holdings_from_transactions", {
        transactions,
      });

      const holdings = [{ ticker: "AAPL", shares: 1, costBasis: 100 }];
      const quotes: StockQuote[] = [
        { symbol: "AAPL", regularMarketPrice: 150 },
      ];
      await rust.merge_holdings_with_quotes({ holdings, quotes });
      expect(invoke).toHaveBeenCalledWith("merge_holdings_with_quotes", {
        holdings,
        quotes,
      });

      const merged: HoldingWithQuote[] = [
        {
          ticker: "AAPL",
          shares: 1,
          costBasis: 100,
          price: 150,
          currentValue: 150,
          roi: 50,
          changePercent: 50,
        },
      ];
      await rust.compute_portfolio_totals({ holdings: merged });
      expect(invoke).toHaveBeenCalledWith("compute_portfolio_totals", {
        holdings: merged,
      });

      await rust.compute_net_worth_market_values({ transactions, quotes });
      expect(invoke).toHaveBeenCalledWith("compute_net_worth_market_values", {
        transactions,
        quotes,
      });
    });
  });

  describe("FIRE projections", () => {
    it("forwards projection commands", async () => {
      const input = { currentAge: 30 };
      await rust.calculate_deterministic_projection({ input });
      expect(invoke).toHaveBeenCalledWith(
        "calculate_deterministic_projection",
        {
          input,
        },
      );

      await rust.run_monte_carlo_simulation({ input });
      expect(invoke).toHaveBeenCalledWith("run_monte_carlo_simulation", {
        input,
      });
    });
  });

  describe("reports", () => {
    it("forwards report commands", async () => {
      const input = {
        accounts: [],
        transactions: [],
        startDate: "2024-01-01",
        endDate: "2024-12-31",
        appCurrency: "USD",
        exchangeRates: {},
        quotes: [],
        labels: {},
      } as unknown as ReportComputeInput;
      await rust.compute_report_data({ input });
      expect(invoke).toHaveBeenCalledWith("compute_report_data", { input });

      const data = {
        date_range_start: "2024-01-01",
        date_range_end: "2024-12-31",
      } as unknown as ReportData;
      await rust.generate_pdf_report({
        filePath: "/tmp/report.pdf",
        data,
        reportType: "overview",
      });
      expect(invoke).toHaveBeenCalledWith("generate_pdf_report", {
        filePath: "/tmp/report.pdf",
        data,
        reportType: "overview",
      });
    });
  });

  describe("accounts", () => {
    it("forwards all account commands", async () => {
      await rust.create_account({ name: "Checking" });
      expect(invoke).toHaveBeenCalledWith("create_account", {
        name: "Checking",
      });

      await rust.get_accounts({ targetCurrency: "EUR" });
      expect(invoke).toHaveBeenCalledWith("get_accounts", {
        targetCurrency: "EUR",
      });

      await rust.rename_account({ id: 1, newName: "Savings" });
      expect(invoke).toHaveBeenCalledWith("rename_account", {
        id: 1,
        newName: "Savings",
      });

      await rust.update_account({ id: 1, name: "Savings", currency: "USD" });
      expect(invoke).toHaveBeenCalledWith("update_account", {
        id: 1,
        name: "Savings",
        currency: "USD",
      });

      await rust.delete_account({ id: 1 });
      expect(invoke).toHaveBeenCalledWith("delete_account", { id: 1 });
    });
  });

  describe("sessions", () => {
    it("forwards all session commands", async () => {
      await rust.create_session({ path: "/data/session" });
      expect(invoke).toHaveBeenCalledWith("create_session", {
        path: "/data/session",
      });

      await rust.open_session({ path: "/data/session" });
      expect(invoke).toHaveBeenCalledWith("open_session", {
        path: "/data/session",
      });

      await rust.get_active_session();
      expect(invoke).toHaveBeenCalledWith("get_active_session");

      await rust.get_recent_sessions();
      expect(invoke).toHaveBeenCalledWith("get_recent_sessions");

      await rust.remove_recent_session({ path: "/old" });
      expect(invoke).toHaveBeenCalledWith("remove_recent_session", {
        path: "/old",
      });

      await rust.rename_session({ path: "/data/session", newName: "Main" });
      expect(invoke).toHaveBeenCalledWith("rename_session", {
        path: "/data/session",
        newName: "Main",
      });
    });
  });

  describe("transactions", () => {
    it("forwards all transaction commands", async () => {
      const txArgs = { args: { accountId: 1, amount: 10 } };
      await rust.create_transaction(txArgs);
      expect(invoke).toHaveBeenCalledWith("create_transaction", txArgs);

      await rust.create_investment_transaction(txArgs);
      expect(invoke).toHaveBeenCalledWith(
        "create_investment_transaction",
        txArgs,
      );

      await rust.get_transactions({ accountId: 1 });
      expect(invoke).toHaveBeenCalledWith("get_transactions", { accountId: 1 });

      await rust.get_transactions({
        accountId: 1,
        limit: 50,
        cursorDate: "2024-01-01",
        cursorId: 4,
        search: "rent",
        category: "Housing",
        sortKey: "amount",
        sortDir: "ascending",
      });
      expect(invoke).toHaveBeenCalledWith("get_transactions", {
        accountId: 1,
        limit: 50,
        cursorDate: "2024-01-01",
        cursorId: 4,
        search: "rent",
        category: "Housing",
        sortKey: "amount",
        sortDir: "ascending",
      });

      await rust.get_all_transactions();
      expect(invoke).toHaveBeenCalledWith("get_all_transactions");

      await rust.get_dashboard_chart_series({
        query: {
          accountIds: [1],
          startDate: "2024-01-01",
          endDate: "2024-01-31",
          appCurrency: "USD",
          bucket: "day",
          clampStart: true,
        },
      });
      expect(invoke).toHaveBeenCalledWith("get_dashboard_chart_series", {
        query: {
          accountIds: [1],
          startDate: "2024-01-01",
          endDate: "2024-01-31",
          appCurrency: "USD",
          bucket: "day",
          clampStart: true,
        },
      });

      await rust.query_dashboard_transactions({
        accountIds: [1],
        filters: [{ field: "category", operator: "contains", value: "food" }],
      });
      expect(invoke).toHaveBeenCalledWith("query_dashboard_transactions", {
        accountIds: [1],
        filters: [{ field: "category", operator: "contains", value: "food" }],
      });

      await rust.get_all_transactions({
        limit: 50,
        accountId: 2,
        search: "rent",
        category: "Housing",
      });
      expect(invoke).toHaveBeenCalledWith("get_all_transactions", {
        limit: 50,
        accountId: 2,
        search: "rent",
        category: "Housing",
      });

      await rust.get_account_holdings();
      expect(invoke).toHaveBeenCalledWith("get_account_holdings");

      await rust.update_transaction(txArgs);
      expect(invoke).toHaveBeenCalledWith("update_transaction", txArgs);

      await rust.update_investment_transaction(txArgs);
      expect(invoke).toHaveBeenCalledWith(
        "update_investment_transaction",
        txArgs,
      );

      await rust.delete_transaction({ id: 5 });
      expect(invoke).toHaveBeenCalledWith("delete_transaction", { id: 5 });
    });
  });

  describe("rules", () => {
    it("forwards all rule commands", async () => {
      const ruleArgs = { args: { name: "Rule 1" } };
      await rust.create_rule(ruleArgs);
      expect(invoke).toHaveBeenCalledWith("create_rule", ruleArgs);

      await rust.get_rules();
      expect(invoke).toHaveBeenCalledWith("get_rules");

      await rust.update_rule(ruleArgs);
      expect(invoke).toHaveBeenCalledWith("update_rule", ruleArgs);

      await rust.update_rules_order({ ruleIds: [2, 1] });
      expect(invoke).toHaveBeenCalledWith("update_rules_order", {
        ruleIds: [2, 1],
      });

      await rust.delete_rule({ id: 1 });
      expect(invoke).toHaveBeenCalledWith("delete_rule", { id: 1 });
    });
  });

  describe("scheduled transactions", () => {
    it("forwards all scheduled transaction commands", async () => {
      const schedArgs = { args: { payee: "Rent" } };
      await rust.create_scheduled_transaction(schedArgs);
      expect(invoke).toHaveBeenCalledWith(
        "create_scheduled_transaction",
        schedArgs,
      );

      await rust.get_scheduled_transactions();
      expect(invoke).toHaveBeenCalledWith("get_scheduled_transactions");

      await rust.update_scheduled_transaction(schedArgs);
      expect(invoke).toHaveBeenCalledWith(
        "update_scheduled_transaction",
        schedArgs,
      );

      await rust.delete_scheduled_transaction({ id: 3 });
      expect(invoke).toHaveBeenCalledWith("delete_scheduled_transaction", {
        id: 3,
      });
    });
  });

  describe("stock quotes and daily prices", () => {
    it("forwards all market data commands", async () => {
      await rust.get_stock_quotes({ tickers: ["AAPL", "MSFT"] });
      expect(invoke).toHaveBeenCalledWith("get_stock_quotes", {
        tickers: ["AAPL", "MSFT"],
      });

      await rust.get_daily_stock_prices({ ticker: "AAPL" });
      expect(invoke).toHaveBeenCalledWith("get_daily_stock_prices", {
        ticker: "AAPL",
      });

      await rust.update_daily_stock_prices({ tickers: ["AAPL"] });
      expect(invoke).toHaveBeenCalledWith("update_daily_stock_prices", {
        tickers: ["AAPL"],
      });

      await rust.search_ticker({ query: "app" });
      expect(invoke).toHaveBeenCalledWith("search_ticker", { query: "app" });
    });
  });

  describe("lookups", () => {
    it("forwards lookup commands", async () => {
      await rust.get_categories();
      expect(invoke).toHaveBeenCalledWith("get_categories");

      await rust.get_payees();
      expect(invoke).toHaveBeenCalledWith("get_payees");

      await rust.get_system_theme();
      expect(invoke).toHaveBeenCalledWith("get_system_theme");
    });
  });

  describe("database path", () => {
    it("forwards database path commands", async () => {
      await rust.get_db_path_command();
      expect(invoke).toHaveBeenCalledWith("get_db_path_command");

      await rust.set_db_path({ path: "/custom/db.sqlite" });
      expect(invoke).toHaveBeenCalledWith("set_db_path", {
        path: "/custom/db.sqlite",
      });

      await rust.reset_db_path();
      expect(invoke).toHaveBeenCalledWith("reset_db_path");
    });
  });

  describe("xlsx import/export", () => {
    it("forwards xlsx commands", async () => {
      await rust.read_xlsx({ data: [1, 2, 3] });
      expect(invoke).toHaveBeenCalledWith("read_xlsx", { data: [1, 2, 3] });

      const sheets = [{ name: "Sheet1", data: [{ a: 1 }] }];
      await rust.write_xlsx({ filePath: "/tmp/out.xlsx", sheets });
      expect(invoke).toHaveBeenCalledWith("write_xlsx", {
        filePath: "/tmp/out.xlsx",
        sheets,
      });
    });
  });

  describe("LLM and chat", () => {
    it("forwards all LLM commands", async () => {
      await rust.llm_chat({
        conversationId: "c1",
        userMessage: "Hello",
        think: true,
      });
      expect(invoke).toHaveBeenCalledWith("llm_chat", {
        conversationId: "c1",
        userMessage: "Hello",
        think: true,
      });

      await rust.cancel_llm_chat({ conversationId: "c1" });
      expect(invoke).toHaveBeenCalledWith("cancel_llm_chat", {
        conversationId: "c1",
      });

      await rust.get_llm_settings();
      expect(invoke).toHaveBeenCalledWith("get_llm_settings");

      await rust.set_llm_settings({
        url: "http://localhost:11434/v1",
        model: "llama3",
      });
      expect(invoke).toHaveBeenCalledWith("set_llm_settings", {
        url: "http://localhost:11434/v1",
        model: "llama3",
      });

      await rust.list_ollama_models();
      expect(invoke).toHaveBeenCalledWith("list_ollama_models");

      await rust.check_ollama_connection();
      expect(invoke).toHaveBeenCalledWith("check_ollama_connection");

      await rust.list_llm_models();
      expect(invoke).toHaveBeenCalledWith("list_llm_models");

      await rust.check_llm_connection();
      expect(invoke).toHaveBeenCalledWith("check_llm_connection");

      await rust.get_conversations();
      expect(invoke).toHaveBeenCalledWith("get_conversations");

      await rust.get_conversation_messages({ conversationId: "c1" });
      expect(invoke).toHaveBeenCalledWith("get_conversation_messages", {
        conversationId: "c1",
      });

      await rust.create_conversation({ title: "New chat" });
      expect(invoke).toHaveBeenCalledWith("create_conversation", {
        title: "New chat",
      });

      await rust.delete_conversation({ conversationId: "c1" });
      expect(invoke).toHaveBeenCalledWith("delete_conversation", {
        conversationId: "c1",
      });

      await rust.rename_conversation({
        conversationId: "c1",
        title: "Renamed",
      });
      expect(invoke).toHaveBeenCalledWith("rename_conversation", {
        conversationId: "c1",
        title: "Renamed",
      });

      await rust.delete_all_conversations();
      expect(invoke).toHaveBeenCalledWith("delete_all_conversations");
    });
  });

  describe("assets", () => {
    it("forwards all asset commands", async () => {
      await rust.create_asset({
        name: "House",
        category: "real_estate",
        currency: "USD",
      });
      expect(invoke).toHaveBeenCalledWith("create_asset", {
        name: "House",
        category: "real_estate",
        currency: "USD",
      });

      await rust.get_assets({ targetCurrency: "EUR" });
      expect(invoke).toHaveBeenCalledWith("get_assets", {
        targetCurrency: "EUR",
      });

      await rust.update_asset({
        id: 1,
        name: "House",
        category: "real_estate",
      });
      expect(invoke).toHaveBeenCalledWith("update_asset", {
        id: 1,
        name: "House",
        category: "real_estate",
      });

      await rust.delete_asset({ id: 1 });
      expect(invoke).toHaveBeenCalledWith("delete_asset", { id: 1 });

      await rust.create_valuation({
        assetId: 1,
        date: "2024-01-01",
        value: 100,
      });
      expect(invoke).toHaveBeenCalledWith("create_valuation", {
        assetId: 1,
        date: "2024-01-01",
        value: 100,
      });

      await rust.get_valuations({ assetId: 1 });
      expect(invoke).toHaveBeenCalledWith("get_valuations", { assetId: 1 });

      await rust.update_valuation({ id: 1, date: "2024-06-01", value: 120 });
      expect(invoke).toHaveBeenCalledWith("update_valuation", {
        id: 1,
        date: "2024-06-01",
        value: 120,
      });

      await rust.delete_valuation({ id: 1 });
      expect(invoke).toHaveBeenCalledWith("delete_valuation", { id: 1 });

      await rust.get_total_assets_value({ targetCurrency: "USD" });
      expect(invoke).toHaveBeenCalledWith("get_total_assets_value", {
        targetCurrency: "USD",
      });

      await rust.create_liability({
        name: "Mortgage",
        category: "mortgage",
      });
      expect(invoke).toHaveBeenCalledWith("create_liability", {
        name: "Mortgage",
        category: "mortgage",
      });

      await rust.get_liabilities({ targetCurrency: "USD" });
      expect(invoke).toHaveBeenCalledWith("get_liabilities", {
        targetCurrency: "USD",
      });

      await rust.update_liability({
        id: 1,
        name: "Home Loan",
        category: "mortgage",
      });
      expect(invoke).toHaveBeenCalledWith("update_liability", {
        id: 1,
        name: "Home Loan",
        category: "mortgage",
      });

      await rust.delete_liability({ id: 1 });
      expect(invoke).toHaveBeenCalledWith("delete_liability", { id: 1 });

      await rust.create_liability_valuation({
        liabilityId: 1,
        date: "2024-01-01",
        value: 100,
      });
      expect(invoke).toHaveBeenCalledWith("create_liability_valuation", {
        liabilityId: 1,
        date: "2024-01-01",
        value: 100,
      });

      await rust.get_liability_valuations({ liabilityId: 1 });
      expect(invoke).toHaveBeenCalledWith("get_liability_valuations", {
        liabilityId: 1,
      });

      await rust.update_liability_valuation({
        id: 1,
        date: "2024-06-01",
        value: 120,
      });
      expect(invoke).toHaveBeenCalledWith("update_liability_valuation", {
        id: 1,
        date: "2024-06-01",
        value: 120,
      });

      await rust.delete_liability_valuation({ id: 1 });
      expect(invoke).toHaveBeenCalledWith("delete_liability_valuation", {
        id: 1,
      });

      await rust.get_total_liabilities_value({ targetCurrency: "USD" });
      expect(invoke).toHaveBeenCalledWith("get_total_liabilities_value", {
        targetCurrency: "USD",
      });
    });
  });

  describe("goals", () => {
    it("forwards goal commands", async () => {
      await rust.get_goals({ targetCurrency: "USD" });
      expect(invoke).toHaveBeenCalledWith("get_goals", {
        targetCurrency: "USD",
      });

      await rust.create_goal({
        name: "House",
        targetAmount: 1000,
        links: [],
      });
      expect(invoke).toHaveBeenCalledWith("create_goal", {
        args: { name: "House", targetAmount: 1000, links: [] },
      });

      await rust.update_goal({
        id: 1,
        archived: false,
        name: "House",
        targetAmount: 1000,
        links: [],
      });
      expect(invoke).toHaveBeenCalledWith("update_goal", {
        args: {
          id: 1,
          archived: false,
          name: "House",
          targetAmount: 1000,
          links: [],
        },
      });

      await rust.delete_goal({ id: 1 });
      expect(invoke).toHaveBeenCalledWith("delete_goal", { id: 1 });
    });
  });

  describe("shared ledger read", () => {
    it("shares one in-flight full-ledger read", async () => {
      let resolveRead: (rows: { id: number }[]) => void = () => {};
      vi.mocked(invoke).mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveRead = resolve;
          }),
      );

      const first = loadAllTransactions();
      const second = rust.get_all_transactions();
      expect(first).toBe(second);
      expect(invoke).toHaveBeenCalledTimes(1);
      expect(invoke).toHaveBeenCalledWith("get_all_transactions");

      resolveRead([{ id: 1 }]);
      await expect(first).resolves.toEqual([{ id: 1 }]);
      await expect(second).resolves.toEqual([{ id: 1 }]);
    });

    it("does not share a filtered page with the full ledger", async () => {
      vi.mocked(invoke).mockResolvedValue([{ id: 1 }]);
      await loadAllTransactions();
      vi.mocked(invoke).mockClear();

      await rust.get_all_transactions({ accountId: 2, limit: 50 });
      expect(invoke).toHaveBeenCalledWith("get_all_transactions", {
        accountId: 2,
        limit: 50,
      });

      vi.mocked(invoke).mockClear();
      await loadAllTransactions();
      expect(invoke).not.toHaveBeenCalled();
    });

    it("retries the full ledger after a failed read", async () => {
      vi.mocked(invoke).mockRejectedValueOnce(new Error("locked"));
      await expect(loadAllTransactions()).rejects.toThrow("locked");

      vi.mocked(invoke).mockResolvedValueOnce([{ id: 4 }]);
      await expect(loadAllTransactions()).resolves.toEqual([{ id: 4 }]);
      expect(invoke).toHaveBeenCalledTimes(2);
    });

    it("drops the shared read after a transaction write succeeds", async () => {
      vi.mocked(invoke).mockResolvedValue([{ id: 1 }]);
      await loadAllTransactions();
      await rust.create_transaction({ args: { accountId: 1 } });

      vi.mocked(invoke).mockClear();
      await loadAllTransactions();
      expect(invoke).toHaveBeenCalledTimes(1);
      expect(invoke).toHaveBeenCalledWith("get_all_transactions");
    });

    it("keeps the shared read when a write fails", async () => {
      vi.mocked(invoke).mockResolvedValueOnce([{ id: 1 }]);
      await loadAllTransactions();
      vi.mocked(invoke).mockRejectedValueOnce(new Error("no"));
      await expect(rust.delete_transaction({ id: 1 })).rejects.toThrow("no");

      vi.mocked(invoke).mockClear();
      await loadAllTransactions();
      expect(invoke).not.toHaveBeenCalled();
    });

    it("drops the shared read after account, asset, liability, and session writes", async () => {
      vi.mocked(invoke).mockResolvedValue([]);
      const writes = [
        () => rust.create_account({ name: "Checking" }),
        () => rust.create_asset({ name: "House", category: "real_estate" }),
        () => rust.create_liability({ name: "Loan", category: "loan" }),
        () => rust.open_session({ path: "/tmp/book.sqlite" }),
        () => rust.set_db_path({ path: "/tmp/other.sqlite" }),
      ];

      for (const write of writes) {
        await loadAllTransactions();
        await write();
        vi.mocked(invoke).mockClear();
        await loadAllTransactions();
        expect(invoke).toHaveBeenCalledWith("get_all_transactions");
        vi.mocked(invoke).mockClear();
      }
    });

    it("keeps the shared read across a goal write", async () => {
      vi.mocked(invoke).mockResolvedValue([]);
      await loadAllTransactions();
      await rust.create_goal({
        name: "House",
        targetAmount: 1000,
        links: [],
      });

      vi.mocked(invoke).mockClear();
      await loadAllTransactions();
      expect(invoke).not.toHaveBeenCalled();
    });
  });
});
