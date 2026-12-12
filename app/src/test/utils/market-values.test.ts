import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  fetchHoldingValuesForAccounts,
  fetchMarketValuesForAccounts,
} from "../../utils/market-values";

describe("fetchMarketValuesForAccounts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns empty object when there are no holdings", async () => {
    vi.mocked(invoke).mockImplementation((cmd: string) => {
      if (cmd === "get_account_holdings") return Promise.resolve({});
      return Promise.resolve([]);
    });

    const result = await fetchMarketValuesForAccounts([], "USD");
    expect(result).toEqual({});
  });

  it("returns empty object when the holdings map is empty", async () => {
    vi.mocked(invoke).mockImplementation((cmd: string) => {
      if (cmd === "get_account_holdings") return Promise.resolve({});
      return Promise.resolve([]);
    });

    const result = await fetchMarketValuesForAccounts(
      [{ id: 1, currency: "USD" }],
      "USD",
    );
    expect(result).toEqual({});
  });

  it("computes market value for a single holding", async () => {
    vi.mocked(invoke).mockImplementation((cmd: string, args?: unknown) => {
      if (cmd === "get_account_holdings")
        return Promise.resolve({ "1": { AAPL: 10 } });
      if (cmd === "get_stock_quotes") {
        const a = args as { tickers: string[] };
        // Exchange-rate pairs have "=X" suffix; return empty for them
        if (a.tickers.some((t: string) => t.endsWith("=X")))
          return Promise.resolve([]);
        return Promise.resolve([
          { symbol: "AAPL", regularMarketPrice: 150, currency: "USD" },
        ]);
      }
      return Promise.resolve([]);
    });

    const result = await fetchMarketValuesForAccounts(
      [{ id: 1, currency: "USD" }],
      "USD",
    );
    // 10 shares * $150 = $1500
    expect(result["1"]).toBeCloseTo(1500);
  });

  it("applies exchange-rate conversion when quote currency differs from account currency", async () => {
    vi.mocked(invoke).mockImplementation((cmd: string, args?: unknown) => {
      if (cmd === "get_account_holdings")
        return Promise.resolve({ "1": { SAP: 5 } });
      if (cmd === "get_stock_quotes") {
        const a = args as { tickers: string[] };
        if (a.tickers.some((t: string) => t.endsWith("=X")))
          // EURUSD=X rate
          return Promise.resolve([
            { symbol: "EURUSD=X", regularMarketPrice: 1.1 },
          ]);
        return Promise.resolve([
          { symbol: "SAP", regularMarketPrice: 100, currency: "EUR" },
        ]);
      }
      return Promise.resolve([]);
    });

    const result = await fetchMarketValuesForAccounts(
      [{ id: 1, currency: "USD" }],
      "USD",
    );
    // 5 shares * 100 EUR * 1.1 EURUSD = 550 USD
    expect(result["1"]).toBeCloseTo(550);
  });

  it("ignores holdings with negligible share count", async () => {
    vi.mocked(invoke).mockImplementation((cmd: string) => {
      if (cmd === "get_account_holdings")
        return Promise.resolve({ "1": { AAPL: 0.00005 } });
      if (cmd === "get_stock_quotes")
        return Promise.resolve([
          { symbol: "AAPL", regularMarketPrice: 200, currency: "USD" },
        ]);
      return Promise.resolve([]);
    });

    const result = await fetchMarketValuesForAccounts(
      [{ id: 1, currency: "USD" }],
      "USD",
    );
    expect(result["1"]).toBe(0);
  });

  it("uses appCurrency for accounts without an explicit currency", async () => {
    vi.mocked(invoke).mockImplementation((cmd: string, args?: unknown) => {
      if (cmd === "get_account_holdings")
        return Promise.resolve({ "99": { MSFT: 2 } });
      if (cmd === "get_stock_quotes") {
        const a = args as { tickers: string[] };
        if (a.tickers.some((t: string) => t.endsWith("=X")))
          return Promise.resolve([]);
        return Promise.resolve([
          { symbol: "MSFT", regularMarketPrice: 300, currency: "USD" },
        ]);
      }
      return Promise.resolve([]);
    });

    // Account 99 has no currency — should fall back to appCurrency "USD"
    const result = await fetchMarketValuesForAccounts([], "USD");
    // 2 shares * $300 = $600, no conversion needed
    expect(result["99"]).toBeCloseTo(600);
  });

  it("aggregates multiple tickers in the same account", async () => {
    vi.mocked(invoke).mockImplementation((cmd: string, args?: unknown) => {
      if (cmd === "get_account_holdings")
        return Promise.resolve({ "1": { AAPL: 10, GOOG: 2 } });
      if (cmd === "get_stock_quotes") {
        const a = args as { tickers: string[] };
        if (a.tickers.some((t: string) => t.endsWith("=X")))
          return Promise.resolve([]);
        return Promise.resolve([
          { symbol: "AAPL", regularMarketPrice: 100, currency: "USD" },
          { symbol: "GOOG", regularMarketPrice: 200, currency: "USD" },
        ]);
      }
      return Promise.resolve([]);
    });

    const result = await fetchMarketValuesForAccounts(
      [{ id: 1, currency: "USD" }],
      "USD",
    );
    // 10*100 + 2*200 = 1400
    expect(result["1"]).toBeCloseTo(1400);
  });
});

describe("fetchHoldingValuesForAccounts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns an empty map when nothing is held", async () => {
    vi.mocked(invoke).mockImplementation((cmd: string) => {
      if (cmd === "get_account_holdings") return Promise.resolve({});
      return Promise.resolve([]);
    });

    await expect(fetchHoldingValuesForAccounts()).resolves.toEqual({});
  });

  it("returns each ticker value instead of an account total", async () => {
    vi.mocked(invoke).mockImplementation((cmd: string, args?: unknown) => {
      if (cmd === "get_account_holdings")
        return Promise.resolve({ "1": { AAPL: 10 } });
      if (cmd === "get_stock_quotes") {
        const quoted = args as { tickers: string[] };
        if (quoted.tickers.some((ticker) => ticker.endsWith("=X")))
          return Promise.resolve([]);
        return Promise.resolve([
          { symbol: "AAPL", regularMarketPrice: 150, currency: "USD" },
        ]);
      }
      return Promise.resolve([]);
    });

    const result = await fetchHoldingValuesForAccounts(
      [{ id: 1, currency: "USD" }],
      "USD",
    );
    expect(result["1"]?.AAPL).toBeCloseTo(1500);
  });

  it("matches quote symbols case-insensitively and reuses the first matching symbol", async () => {
    vi.mocked(invoke).mockImplementation((cmd: string, args?: unknown) => {
      if (cmd === "get_account_holdings")
        return Promise.resolve({
          "1": { aApL: 2, MISSING: 1 },
          "2": { AAPL: 3 },
        });
      if (cmd === "get_stock_quotes") {
        const { tickers } = args as { tickers: string[] };
        if (tickers.includes("EURUSD=X"))
          return Promise.resolve([
            { symbol: "EURUSD=X", regularMarketPrice: 2 },
          ]);
        return Promise.resolve([
          { symbol: "AAPL", regularMarketPrice: 10, currency: "EUR" },
          { symbol: "aapl", regularMarketPrice: 99, currency: "USD" },
          { symbol: "AAPL", regularMarketPrice: 20, currency: "EUR" },
        ]);
      }
      return Promise.resolve([]);
    });

    await expect(
      fetchHoldingValuesForAccounts(
        [
          { id: 1, currency: "USD" },
          { id: 2, currency: "USD" },
        ],
        "USD",
      ),
    ).resolves.toEqual({
      "1": { aApL: 80, MISSING: null },
      "2": { AAPL: 120 },
    });
    expect(invoke).toHaveBeenCalledWith("get_stock_quotes", {
      tickers: ["EURUSD=X"],
    });
  });
});
