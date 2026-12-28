import type { Account, Transaction } from "../../api/types";

interface CreateArgs {
  accountId: number;
  date: string;
  payee: string;
  notes?: string | null;
  category?: string | null;
  amount: number;
  currency?: string | null;
}

/** In-memory ledger used by the full-app end-to-end tests. */
export function createLedgerBackend() {
  let nextAccountId = 1;
  let nextTxId = 1;
  const accounts: Account[] = [];
  const transactions: Transaction[] = [];

  function accountById(id: number) {
    return accounts.find((account) => account.id === id);
  }

  function accountByName(name: string) {
    return accounts.find((account) => account.name === name);
  }

  function addAccount(name: string, balance: number, currency = "USD") {
    const account: Account = {
      id: nextAccountId++,
      name,
      balance,
      currency,
      exchange_rate: 1,
      archived: false,
    };
    accounts.push(account);
    if (balance !== 0) {
      transactions.push({
        id: nextTxId++,
        account_id: account.id,
        date: "2024-01-01",
        payee: "Opening Balance",
        notes: "Initial Balance",
        category: "Income",
        amount: balance,
        currency,
        kind: "regular",
      });
    }
    return account;
  }

  function listForAccount(accountId: number) {
    return transactions
      .filter((tx) => tx.account_id === accountId)
      .slice()
      .sort((a, b) => {
        if (a.date === b.date) return Number(b.id) - Number(a.id);
        return a.date < b.date ? 1 : -1;
      });
  }

  function createTransaction(args: CreateArgs) {
    const source = accountById(args.accountId);
    if (!source) throw new Error("account missing");
    const target = args.payee ? accountByName(args.payee) : undefined;
    const isTransfer = Boolean(target && target.id !== source.id);
    const tx: Transaction = {
      id: nextTxId++,
      account_id: source.id,
      date: args.date,
      payee: args.payee,
      amount: args.amount,
      kind: isTransfer ? "transfer" : "regular",
      ...(args.notes ? { notes: args.notes } : {}),
      ...(isTransfer
        ? { category: "Transfer" }
        : args.category
          ? { category: args.category }
          : {}),
      ...((args.currency ?? source.currency)
        ? { currency: args.currency ?? source.currency }
        : {}),
    };
    transactions.push(tx);
    source.balance += args.amount;
    if (isTransfer && target) {
      const counterpart: Transaction = {
        id: nextTxId++,
        account_id: target.id,
        date: args.date,
        payee: source.name,
        category: "Transfer",
        amount: -args.amount,
        kind: "transfer",
        ...(args.notes ? { notes: args.notes } : {}),
        ...((args.currency ?? source.currency)
          ? { currency: args.currency ?? source.currency }
          : {}),
      };
      transactions.push(counterpart);
      target.balance += counterpart.amount;
    }
    return tx;
  }

  function invoke(cmd: string, rawArgs?: Record<string, unknown>) {
    switch (cmd) {
      case "get_active_session":
        return {
          path: "/tmp/e2e.hbf",
          name: "E2E",
          file_exists: true,
        };
      case "get_portfolio_preferences":
        return {};
      case "set_portfolio_preference":
        return undefined;
      case "get_system_theme":
        return "light";
      case "get_accounts": {
        const includeArchived = Boolean(rawArgs?.includeArchived);
        return accounts
          .filter((account) => includeArchived || !account.archived)
          .map((account) => ({ ...account }));
      }
      case "get_total_assets_value":
      case "get_total_liabilities_value":
        return 0;
      case "compute_net_worth": {
        const list = (rawArgs?.accounts as Account[] | undefined) ?? accounts;
        return list.reduce((sum, account) => sum + account.balance, 0);
      }
      case "get_account_holdings":
        return {};
      case "get_transactions": {
        const accountId = Number(rawArgs?.accountId);
        const rows = listForAccount(accountId);
        const limit = rawArgs?.limit;
        return typeof limit === "number" ? rows.slice(0, limit) : rows;
      }
      case "get_all_transactions": {
        const rows = transactions
          .slice()
          .sort((a, b) => (a.date < b.date ? 1 : -1));
        const limit = rawArgs?.limit;
        return typeof limit === "number" ? rows.slice(0, limit) : rows;
      }
      case "create_transaction":
        return createTransaction(
          (rawArgs?.args ?? rawArgs) as unknown as CreateArgs,
        );
      case "get_payees":
        return [...new Set(transactions.map((tx) => tx.payee).filter(Boolean))];
      case "get_categories":
        return [
          ...new Set(
            transactions
              .map((tx) => tx.category)
              .filter((category): category is string => Boolean(category)),
          ),
        ];
      case "get_rules":
      case "get_pending_occurrences":
      case "get_goals":
      case "query_dashboard_transactions":
      case "get_stock_quotes":
      case "get_daily_stock_prices":
        return [];
      case "get_dashboard_chart_series":
        return {
          dates: ["2024-01-01"],
          totals: [accounts.reduce((sum, account) => sum + account.balance, 0)],
          accounts: accounts.map((account) => ({
            accountId: Number(account.id),
            currency: account.currency ?? "USD",
            native: [account.balance],
            converted: [account.balance],
          })),
          incomeExpense: [],
          categories: [],
          tickers: [],
          bucket: "month",
        };
      case "get_transaction_date_bounds":
        return { min_date: "2024-01-01", max_date: "2024-12-31" };
      case "build_holdings_from_transactions":
        return { currentHoldings: [], firstTradeDate: null };
      case "merge_holdings_with_quotes":
        return [];
      case "compute_portfolio_totals":
        return { totalValue: 0, totalCostBasis: 0 };
      case "compute_net_worth_market_values":
        return {};
      case "check_currency_availability":
        return true;
      case "get_all_exchange_rates":
        return {};
      case "update_daily_stock_prices":
        return undefined;
      default:
        return null;
    }
  }

  return { addAccount, invoke, accounts, transactions };
}
