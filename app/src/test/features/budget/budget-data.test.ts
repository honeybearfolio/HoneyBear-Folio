import { afterEach, describe, expect, it } from "vitest";
import type { Transaction } from "../../../api/types";
import {
  ORIGINAL_BUDGET_START,
  budgetForMonth,
  defaultBudgetStart,
  getMonthlySpending,
  readBudgetSettings,
  upsertBudgetRevision,
} from "../../../features/budget/budget-data";
import { usePortfolioPreferences } from "../../../stores/portfolio-preferences";

const transactions: Transaction[] = [
  {
    id: 1,
    account_id: 1,
    date: "2025-03-05",
    payee: "Market",
    category: "Groceries",
    amount: -40,
  },
  {
    id: 2,
    account_id: 2,
    date: "2025-03-10",
    payee: "Cafe",
    category: "Food",
    amount: -10,
  },
  {
    id: 3,
    account_id: 1,
    date: "2025-03-12",
    payee: "Transfer",
    category: "Transfer",
    amount: -100,
  },
  {
    id: 4,
    account_id: 1,
    date: "2025-03-14",
    payee: "Brokerage",
    category: "Investment",
    amount: -100,
  },
  {
    id: 5,
    account_id: 1,
    date: "2025-03-16",
    payee: "Stock",
    category: "Stocks",
    amount: -50,
    ticker: "ABC",
  },
  {
    id: 6,
    account_id: 1,
    date: "2025-04-01",
    payee: "Market",
    category: "Groceries",
    amount: -25,
  },
  {
    id: 7,
    account_id: 1,
    date: "2025-03-19",
    payee: "Gift",
    amount: -5,
  },
];

describe("getMonthlySpending", () => {
  it("totals expenses for the selected month using each account's exchange rate", () => {
    expect(
      getMonthlySpending({
        transactions,
        month: "2025-03",
        exchangeRates: { "1": 1.5, "2": 1 },
        uncategorizedLabel: "Uncategorized",
      }),
    ).toEqual([
      { category: "Groceries", amount: 60 },
      { category: "Food", amount: 10 },
      { category: "Uncategorized", amount: 7.5 },
    ]);
  });

  describe("readBudgetSettings", () => {
    afterEach(() => {
      usePortfolioPreferences.setState({ path: null, values: {} });
    });

    it("returns valid positive category limits and ignores invalid entries", () => {
      usePortfolioPreferences.setState({
        values: {
          hb_budget_limits: JSON.stringify({
            currency: "EUR",
            limits: {
              Groceries: 500,
              Rent: 0,
              " ": 200,
              Food: Number.NaN,
            },
          }),
        },
      });

      expect(readBudgetSettings()).toEqual({
        revisions: [
          {
            effectiveFrom: ORIGINAL_BUDGET_START,
            currency: "EUR",
            limits: { Groceries: 500 },
          },
        ],
      });
    });

    it("keeps each dated revision and ignores invalid ones", () => {
      usePortfolioPreferences.setState({
        values: {
          hb_budget_limits: JSON.stringify({
            revisions: [
              {
                effectiveFrom: "2025-06-01",
                currency: "USD",
                limits: { Food: 20 },
              },
              {
                effectiveFrom: "2025-01-15",
                currency: "EUR",
                limits: { Food: 10, Rent: 0 },
              },
              { effectiveFrom: "not-a-date", currency: "EUR", limits: {} },
            ],
          }),
        },
      });

      const settings = readBudgetSettings();
      expect(budgetForMonth(settings, "2025-03", "GBP")).toEqual({
        currency: "EUR",
        limits: { Food: 10 },
      });
      expect(budgetForMonth(settings, "2025-06", "GBP")).toEqual({
        currency: "USD",
        limits: { Food: 20 },
      });
      expect(budgetForMonth(settings, "2024-12", "GBP")).toEqual({
        currency: "GBP",
        limits: {},
      });
      expect(defaultBudgetStart(settings.revisions, "2025-06")).toBe(
        "2025-06-01",
      );
      expect(defaultBudgetStart(settings.revisions, "2025-04")).toBe(
        "2025-04-01",
      );
    });

    it("replaces the revision that starts on the same date", () => {
      expect(
        upsertBudgetRevision(
          [
            {
              effectiveFrom: "2025-01-01",
              currency: "EUR",
              limits: { Food: 10 },
            },
          ],
          {
            effectiveFrom: "2025-03-01",
            currency: "EUR",
            limits: { Food: 30 },
          },
        ),
      ).toEqual([
        {
          effectiveFrom: "2025-01-01",
          currency: "EUR",
          limits: { Food: 10 },
        },
        {
          effectiveFrom: "2025-03-01",
          currency: "EUR",
          limits: { Food: 30 },
        },
      ]);
    });

    it("throws when the saved budget data is not an object", () => {
      usePortfolioPreferences.setState({
        values: { hb_budget_limits: JSON.stringify([]) },
      });
      expect(() => readBudgetSettings()).toThrow(
        "Saved budget limits are not valid.",
      );
    });
  });

  it("returns no spending when the selected month has no expenses", () => {
    expect(
      getMonthlySpending({
        transactions,
        month: "2025-05",
        exchangeRates: {},
        uncategorizedLabel: "Uncategorized",
      }),
    ).toEqual([]);
  });
});
