import { invoke } from "@tauri-apps/api/core";
import type {
  Account,
  Asset,
  AssetValuation,
  AssetWithLatestValue,
  Goal,
  GoalUpdate,
  GoalWrite,
  Liability,
  LiabilityValuation,
  LiabilityWithLatestValue,
  ChatContextUsageSnapshot,
  ChatMessage,
  Conversation,
  DailyPrice,
  ExchangeRate,
  Holding,
  HoldingWithQuote,
  HoldingsResult,
  LlmSettings,
  MonteCarloResult,
  NetWorthMarketValues,
  OllamaModel,
  PendingOccurrence,
  PortfolioTotals,
  PdfReportType,
  ProjectionResult,
  ReportComputeInput,
  ReportData,
  RuleRecord,
  ScheduleRecord,
  Session,
  SessionBackup,
  StockQuote,
  TickerSuggestion,
  Transaction,
  TransactionDateBounds,
  XlsxReadResult,
  XlsxSheet,
} from "./types";

type RustArgs = Record<string, unknown>;

/** Keyset page shared by `get_transactions` and `get_all_transactions`. */
export type TransactionListArgs = {
  limit?: number | null;
  /** Last row's date. Together with `cursorId` this is the page cursor. */
  cursorDate?: string | null;
  cursorId?: number | null;
  /** Sort-column value when the order is not date. `id` remains the tie-break. */
  cursorSort?: string | null;
  search?: string | null;
  /** Exact category. Search text still matches category as a substring. */
  category?: string | null;
  /** Limits `get_all_transactions` to one account. */
  accountId?: string | number | null;
  sortKey?: string | null;
  sortDir?: string | null;
};

export function callRust<T = unknown>(
  command: string,
  args?: RustArgs,
): Promise<T> {
  if (args === undefined) {
    return invoke<T>(command);
  }
  return invoke<T>(command, args);
}

/**
 * One full-ledger read, shared until a write drops it.
 * Kept after it settles so navigating back does not refetch. A rejected read
 * is dropped so the next caller can retry. Startup does not call this.
 */
let ledgerRead: Promise<Transaction[]> | null = null;

export function dropLedgerRead(): void {
  ledgerRead = null;
}

function dropLedgerAfter<T>(request: Promise<T>): Promise<T> {
  return request.then((value) => {
    dropLedgerRead();
    return value;
  });
}

export function loadAllTransactions(): Promise<Transaction[]> {
  if (ledgerRead) return ledgerRead;
  const slot: { current: Promise<Transaction[]> | null } = { current: null };
  const pending = callRust<Transaction[]>("get_all_transactions").catch(
    (error: unknown) => {
      if (ledgerRead === slot.current) dropLedgerRead();
      throw error;
    },
  );
  slot.current = pending;
  ledgerRead = pending;
  return pending;
}

export const rust = {
  get_portfolio_preferences: (args: {
    path: string;
  }): Promise<Record<string, string>> =>
    callRust("get_portfolio_preferences", args),

  set_portfolio_preference: (args: {
    path: string;
    key: string;
    value: string;
  }): Promise<void> => callRust("set_portfolio_preference", args),

  // ---------------------------------------------------------------------------
  // Scheduled occurrences
  // ---------------------------------------------------------------------------

  apply_scheduled_occurrence: (args: {
    scheduledTxId: string | number;
    applyDate: string;
  }): Promise<void> =>
    dropLedgerAfter(callRust("apply_scheduled_occurrence", args)),

  skip_scheduled_occurrence: (args: {
    scheduledTxId: string | number;
    skipDate: string;
  }): Promise<void> => callRust("skip_scheduled_occurrence", args),

  get_pending_occurrences: (args: {
    accountId: string | number | null;
    lookaheadDays?: number;
  }): Promise<PendingOccurrence[]> => callRust("get_pending_occurrences", args),

  // ---------------------------------------------------------------------------
  // Currency & exchange rates
  // ---------------------------------------------------------------------------

  check_currency_availability: (args: { currency: string }): Promise<boolean> =>
    callRust("check_currency_availability", args),

  get_all_exchange_rates: (args: {
    appCurrency: string;
  }): Promise<ExchangeRate[]> => callRust("get_all_exchange_rates", args),

  get_custom_exchange_rate: (args: {
    currency: string;
  }): Promise<number | null> => callRust("get_custom_exchange_rate", args),

  set_custom_exchange_rate: (args: {
    currency: string;
    rate: number;
  }): Promise<void> => callRust("set_custom_exchange_rate", args),

  delete_custom_exchange_rate: (args: { currency: string }): Promise<void> =>
    callRust("delete_custom_exchange_rate", args),

  // ---------------------------------------------------------------------------
  // Rust-side compute helpers
  // ---------------------------------------------------------------------------

  compute_net_worth: (args: {
    accounts: Account[];
    marketValues: Record<string, number | string>;
    totalAssetsValue?: number;
    totalLiabilitiesValue?: number;
  }): Promise<number> => callRust("compute_net_worth", args),

  build_holdings_from_transactions: (args: {
    transactions: Transaction[];
  }): Promise<HoldingsResult> =>
    callRust("build_holdings_from_transactions", args),

  merge_holdings_with_quotes: (args: {
    holdings: Holding[];
    quotes: StockQuote[];
  }): Promise<HoldingWithQuote[]> =>
    callRust("merge_holdings_with_quotes", args),

  compute_portfolio_totals: (args: {
    holdings: HoldingWithQuote[];
  }): Promise<PortfolioTotals> => callRust("compute_portfolio_totals", args),

  compute_net_worth_market_values: (args: {
    transactions: Transaction[];
    quotes: StockQuote[];
  }): Promise<NetWorthMarketValues> =>
    callRust("compute_net_worth_market_values", args),

  // ---------------------------------------------------------------------------
  // FIRE projections
  // ---------------------------------------------------------------------------

  calculate_deterministic_projection: (args: {
    input: Record<string, unknown>;
  }): Promise<ProjectionResult> =>
    callRust("calculate_deterministic_projection", args),

  run_monte_carlo_simulation: (args: {
    input: Record<string, unknown>;
  }): Promise<MonteCarloResult> => callRust("run_monte_carlo_simulation", args),

  // ---------------------------------------------------------------------------
  // Reports
  // ---------------------------------------------------------------------------

  compute_report_data: (args: {
    input: ReportComputeInput;
  }): Promise<ReportData> => callRust("compute_report_data", args),

  generate_pdf_report: (args: {
    filePath: string;
    data: ReportData;
    reportType: PdfReportType;
  }): Promise<void> => callRust("generate_pdf_report", args),

  // ---------------------------------------------------------------------------
  // Accounts
  // ---------------------------------------------------------------------------

  create_account: (args: {
    name: string;
    balance?: number;
    kind?: string;
    currency?: string | null;
    initialTransaction?: {
      payee: string;
      notes: string;
      category: string;
    };
  }): Promise<Account> => dropLedgerAfter(callRust("create_account", args)),

  get_accounts: (args?: {
    targetCurrency?: string;
    includeArchived?: boolean;
  }): Promise<Account[]> => callRust("get_accounts", args),

  reconcile_account_balances: (): Promise<void> =>
    dropLedgerAfter(callRust("reconcile_account_balances")),

  set_account_archived: (args: {
    id: string | number;
    archived: boolean;
  }): Promise<void> => dropLedgerAfter(callRust("set_account_archived", args)),

  rename_account: (args: {
    id: string | number;
    newName: string;
  }): Promise<void> => dropLedgerAfter(callRust("rename_account", args)),

  update_account: (args: {
    id: string | number;
    name: string;
    currency?: string | null;
  }): Promise<void> => dropLedgerAfter(callRust("update_account", args)),

  delete_account: (args: { id: string | number }): Promise<void> =>
    dropLedgerAfter(callRust("delete_account", args)),

  // ---------------------------------------------------------------------------
  // Sessions
  // ---------------------------------------------------------------------------

  create_session: (args: { path: string }): Promise<Session> =>
    dropLedgerAfter(callRust("create_session", args)),

  open_session: (args: { path: string }): Promise<Session> =>
    dropLedgerAfter(callRust("open_session", args)),

  get_active_session: (): Promise<Session | null> =>
    callRust("get_active_session"),

  get_recent_sessions: (): Promise<Session[]> =>
    callRust("get_recent_sessions"),

  remove_recent_session: (args: { path: string }): Promise<void> =>
    callRust("remove_recent_session", args),

  rename_session: (args: { path: string; newName: string }): Promise<void> =>
    callRust("rename_session", args),

  get_session_backups: (args: {
    databasePath: string;
  }): Promise<SessionBackup[]> => callRust("get_session_backups", args),

  get_backup_retention: (): Promise<number> => callRust("get_backup_retention"),

  set_backup_retention: (args: { retention: number }): Promise<void> =>
    callRust("set_backup_retention", args),

  restore_session_backup: (args: {
    databasePath: string;
    backupPath: string;
  }): Promise<Session> =>
    dropLedgerAfter(callRust("restore_session_backup", args)),

  // ---------------------------------------------------------------------------
  // Transactions
  // ---------------------------------------------------------------------------

  create_transaction: (args: {
    args: Record<string, unknown>;
  }): Promise<void> => dropLedgerAfter(callRust("create_transaction", args)),

  create_investment_transaction: (args: {
    args: Record<string, unknown>;
  }): Promise<void> =>
    dropLedgerAfter(callRust("create_investment_transaction", args)),

  get_transactions: (
    args: TransactionListArgs & { accountId: string | number },
  ): Promise<Transaction[]> => callRust("get_transactions", args),

  get_all_transactions: (args?: TransactionListArgs): Promise<Transaction[]> =>
    args === undefined
      ? loadAllTransactions()
      : callRust("get_all_transactions", args),

  get_transaction_date_bounds: (): Promise<TransactionDateBounds> =>
    callRust("get_transaction_date_bounds"),

  get_dashboard_chart_series: (args: {
    query: {
      accountIds: Array<string | number>;
      startDate: string;
      endDate: string;
      appCurrency: string;
      bucket: "day" | "month";
      clampStart: boolean;
    };
  }): Promise<{
    dates: string[];
    totals: number[];
    accounts: Array<{
      accountId: number;
      currency: string;
      native: number[];
      converted: number[];
    }>;
    incomeExpense: Array<{ key: string; income: number; expenses: number }>;
    categories: Array<{ category: string; amount: number }>;
    tickers: string[];
    bucket: string;
  }> => callRust("get_dashboard_chart_series", args),

  query_dashboard_transactions: (args: {
    accountIds: Array<string | number>;
    filters: Array<{ field: string; operator: string; value: string }>;
  }): Promise<Transaction[]> => callRust("query_dashboard_transactions", args),

  get_account_holdings: (): Promise<Record<string, Record<string, number>>> =>
    callRust("get_account_holdings"),

  update_transaction: (args: {
    args: Record<string, unknown>;
  }): Promise<void> => dropLedgerAfter(callRust("update_transaction", args)),

  update_investment_transaction: (args: {
    args: Record<string, unknown>;
  }): Promise<void> =>
    dropLedgerAfter(callRust("update_investment_transaction", args)),

  delete_transaction: (args: { id: string | number }): Promise<void> =>
    dropLedgerAfter(callRust("delete_transaction", args)),

  // ---------------------------------------------------------------------------
  // Rules
  // ---------------------------------------------------------------------------

  create_rule: (args: { args: Record<string, unknown> }): Promise<void> =>
    callRust("create_rule", args),

  get_rules: (): Promise<RuleRecord[]> => callRust("get_rules"),

  update_rule: (args: { args: Record<string, unknown> }): Promise<void> =>
    callRust("update_rule", args),

  update_rules_order: (args: { ruleIds: number[] }): Promise<void> =>
    callRust("update_rules_order", args),

  delete_rule: (args: { id: number }): Promise<void> =>
    callRust("delete_rule", args),

  // ---------------------------------------------------------------------------
  // Scheduled transactions
  // ---------------------------------------------------------------------------

  create_scheduled_transaction: (args: {
    args: Record<string, unknown>;
  }): Promise<void> => callRust("create_scheduled_transaction", args),

  get_scheduled_transactions: (): Promise<ScheduleRecord[]> =>
    callRust("get_scheduled_transactions"),

  update_scheduled_transaction: (args: {
    args: Record<string, unknown>;
  }): Promise<void> => callRust("update_scheduled_transaction", args),

  delete_scheduled_transaction: (args: { id: number }): Promise<void> =>
    callRust("delete_scheduled_transaction", args),

  // ---------------------------------------------------------------------------
  // Stock quotes & daily prices
  // ---------------------------------------------------------------------------

  get_stock_quotes: (args: { tickers: string[] }): Promise<StockQuote[]> =>
    callRust("get_stock_quotes", args),

  get_daily_stock_prices: (args: { ticker: string }): Promise<DailyPrice[]> =>
    callRust("get_daily_stock_prices", args),

  update_daily_stock_prices: (args: { tickers: unknown[] }): Promise<void> =>
    callRust("update_daily_stock_prices", args),

  search_ticker: (args: { query: string }): Promise<TickerSuggestion[]> =>
    callRust("search_ticker", args),

  // ---------------------------------------------------------------------------
  // Lookups
  // ---------------------------------------------------------------------------

  get_categories: (): Promise<string[]> => callRust("get_categories"),

  get_payees: (): Promise<string[]> => callRust("get_payees"),

  get_system_theme: (): Promise<string> => callRust("get_system_theme"),

  // ---------------------------------------------------------------------------
  // Database path
  // ---------------------------------------------------------------------------

  get_db_path_command: (): Promise<string> => callRust("get_db_path_command"),

  set_db_path: (args: { path: string }): Promise<void> =>
    dropLedgerAfter(callRust("set_db_path", args)),

  reset_db_path: (): Promise<void> =>
    dropLedgerAfter(callRust("reset_db_path")),

  // ---------------------------------------------------------------------------
  // XLSX import/export
  // ---------------------------------------------------------------------------

  read_xlsx: (args: { data: number[] }): Promise<XlsxReadResult> =>
    callRust("read_xlsx", args),

  write_xlsx: (args: {
    filePath: string;
    sheets: XlsxSheet[];
  }): Promise<void> => callRust("write_xlsx", args),

  // ---------------------------------------------------------------------------
  // LLM / Chat
  // ---------------------------------------------------------------------------

  llm_chat: (args: {
    conversationId: string;
    userMessage: string;
    think?: boolean;
  }): Promise<void> => callRust("llm_chat", args),

  cancel_llm_chat: (args: { conversationId: string }): Promise<void> =>
    callRust("cancel_llm_chat", args),

  get_llm_settings: (): Promise<LlmSettings> => callRust("get_llm_settings"),

  set_llm_settings: (args: {
    url?: string;
    model?: string;
    apiKey?: string;
    contextWindow?: number;
    contextWindowAuto?: boolean;
  }): Promise<void> => callRust("set_llm_settings", args),

  detect_llm_context_window: (): Promise<number> =>
    callRust("detect_llm_context_window"),

  get_chat_context_usage: (args: {
    conversationId: string | number;
  }): Promise<ChatContextUsageSnapshot> =>
    callRust("get_chat_context_usage", args),

  list_ollama_models: (): Promise<OllamaModel[]> =>
    callRust("list_ollama_models"),

  check_ollama_connection: (): Promise<boolean> =>
    callRust("check_ollama_connection"),

  list_llm_models: (): Promise<OllamaModel[]> => callRust("list_llm_models"),

  check_llm_connection: (): Promise<boolean> =>
    callRust("check_llm_connection"),

  get_conversations: (): Promise<Conversation[]> =>
    callRust("get_conversations"),

  get_conversation_messages: (args: {
    conversationId: string;
  }): Promise<ChatMessage[]> => callRust("get_conversation_messages", args),

  create_conversation: (args: { title: string }): Promise<Conversation> =>
    callRust("create_conversation", args),

  delete_conversation: (args: { conversationId: string }): Promise<void> =>
    callRust("delete_conversation", args),

  rename_conversation: (args: {
    conversationId: string;
    title: string;
  }): Promise<void> => callRust("rename_conversation", args),

  delete_all_conversations: (): Promise<void> =>
    callRust("delete_all_conversations"),

  // ---------------------------------------------------------------------------
  // Assets
  // ---------------------------------------------------------------------------

  create_asset: (args: {
    name: string;
    category: string;
    currency?: string;
    notes?: string;
  }): Promise<Asset> => dropLedgerAfter(callRust("create_asset", args)),

  get_assets: (args?: {
    targetCurrency?: string;
    includeArchived?: boolean;
  }): Promise<AssetWithLatestValue[]> => callRust("get_assets", args),

  set_asset_archived: (args: {
    id: number;
    archived: boolean;
  }): Promise<void> => dropLedgerAfter(callRust("set_asset_archived", args)),

  update_asset: (args: {
    id: number;
    name: string;
    category: string;
    currency?: string;
    notes?: string;
  }): Promise<void> => dropLedgerAfter(callRust("update_asset", args)),

  delete_asset: (args: { id: number }): Promise<void> =>
    dropLedgerAfter(callRust("delete_asset", args)),

  create_valuation: (args: {
    assetId: number;
    date: string;
    value: number;
  }): Promise<AssetValuation> =>
    dropLedgerAfter(callRust("create_valuation", args)),

  get_valuations: (args: { assetId: number }): Promise<AssetValuation[]> =>
    callRust("get_valuations", args),

  update_valuation: (args: {
    id: number;
    date: string;
    value: number;
  }): Promise<void> => dropLedgerAfter(callRust("update_valuation", args)),

  delete_valuation: (args: { id: number }): Promise<void> =>
    dropLedgerAfter(callRust("delete_valuation", args)),

  get_total_assets_value: (args?: {
    targetCurrency?: string;
  }): Promise<number> => callRust("get_total_assets_value", args),

  // ---------------------------------------------------------------------------
  // Goals
  // ---------------------------------------------------------------------------

  get_goals: (args?: { targetCurrency?: string }): Promise<Goal[]> =>
    callRust("get_goals", args),

  create_goal: (args: GoalWrite): Promise<number> =>
    callRust("create_goal", { args }),

  update_goal: (args: GoalUpdate): Promise<void> =>
    callRust("update_goal", { args }),

  delete_goal: (args: { id: number }): Promise<void> =>
    callRust("delete_goal", args),

  // ---------------------------------------------------------------------------
  // Liabilities
  // ---------------------------------------------------------------------------

  create_liability: (args: {
    name: string;
    category: string;
    currency?: string;
    notes?: string;
  }): Promise<Liability> => dropLedgerAfter(callRust("create_liability", args)),

  get_liabilities: (args?: {
    targetCurrency?: string;
    includeArchived?: boolean;
  }): Promise<LiabilityWithLatestValue[]> => callRust("get_liabilities", args),

  set_liability_archived: (args: {
    id: number;
    archived: boolean;
  }): Promise<void> =>
    dropLedgerAfter(callRust("set_liability_archived", args)),

  update_liability: (args: {
    id: number;
    name: string;
    category: string;
    currency?: string;
    notes?: string;
  }): Promise<void> => dropLedgerAfter(callRust("update_liability", args)),

  delete_liability: (args: { id: number }): Promise<void> =>
    dropLedgerAfter(callRust("delete_liability", args)),

  create_liability_valuation: (args: {
    liabilityId: number;
    date: string;
    value: number;
  }): Promise<LiabilityValuation> =>
    dropLedgerAfter(callRust("create_liability_valuation", args)),

  get_liability_valuations: (args: {
    liabilityId: number;
  }): Promise<LiabilityValuation[]> =>
    callRust("get_liability_valuations", args),

  update_liability_valuation: (args: {
    id: number;
    date: string;
    value: number;
  }): Promise<void> =>
    dropLedgerAfter(callRust("update_liability_valuation", args)),

  delete_liability_valuation: (args: { id: number }): Promise<void> =>
    dropLedgerAfter(callRust("delete_liability_valuation", args)),

  get_total_liabilities_value: (args?: {
    targetCurrency?: string;
  }): Promise<number> => callRust("get_total_liabilities_value", args),
};
