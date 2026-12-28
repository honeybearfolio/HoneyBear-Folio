import type { Transaction } from "../../api/types";
import { STORAGE_KEYS } from "../../constants/app";
import { parseCalendarDate } from "../../utils/format";
import { readPortfolioPreference } from "../../stores/portfolio-preferences";
import { isTrade, isTransfer } from "../../utils/transaction-kind";

export type BudgetLimits = Record<string, number>;

/** Applied to every month until a later revision exists. */
export const ORIGINAL_BUDGET_START = "0001-01-01";

export interface BudgetCategorySpending {
  category: string;
  amount: number;
}

export interface BudgetRevision {
  effectiveFrom: string;
  currency: string;
  limits: BudgetLimits;
}

export interface BudgetSettings {
  revisions: BudgetRevision[];
}

export interface ResolvedBudget {
  currency: string;
  limits: BudgetLimits;
  exact: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function sanitizeLimits(value: unknown): BudgetLimits {
  if (!isRecord(value)) return {};
  const limits: BudgetLimits = {};
  for (const [category, amount] of Object.entries(value)) {
    if (
      category.trim().length > 0 &&
      typeof amount === "number" &&
      Number.isFinite(amount) &&
      amount > 0
    ) {
      limits[category] = amount;
    }
  }
  return limits;
}

function parseRevision(value: unknown): BudgetRevision | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.effectiveFrom !== "string" ||
    !parseCalendarDate(value.effectiveFrom)
  ) {
    return null;
  }
  if (typeof value.currency !== "string" || !value.currency.trim()) return null;
  if (!isRecord(value.limits)) return null;
  return {
    effectiveFrom: value.effectiveFrom,
    currency: value.currency,
    limits: sanitizeLimits(value.limits),
  };
}

function normalizeRevisions(revisions: BudgetRevision[]): BudgetRevision[] {
  const byDate = new Map<string, BudgetRevision>();
  for (const revision of revisions)
    byDate.set(revision.effectiveFrom, revision);
  return [...byDate.values()].sort((a, b) =>
    a.effectiveFrom.localeCompare(b.effectiveFrom),
  );
}

export function readBudgetSettings(): BudgetSettings {
  const stored = readPortfolioPreference(STORAGE_KEYS.BUDGET_LIMITS);
  if (!stored) return { revisions: [] };

  const parsed: unknown = JSON.parse(stored);
  if (!isRecord(parsed)) {
    throw new Error("Saved budget limits are not valid.");
  }

  if (!("revisions" in parsed)) {
    if (
      typeof parsed.currency !== "string" ||
      !parsed.currency ||
      !isRecord(parsed.limits)
    ) {
      throw new Error("Saved budget limits are not valid.");
    }
    return {
      revisions: [
        {
          effectiveFrom: ORIGINAL_BUDGET_START,
          currency: parsed.currency,
          limits: sanitizeLimits(parsed.limits),
        },
      ],
    };
  }

  if (!Array.isArray(parsed.revisions)) {
    throw new Error("Saved budget limits are not valid.");
  }
  const revisions = parsed.revisions.map(parseRevision);
  if (parsed.revisions.length > 0 && revisions.every((item) => item === null)) {
    throw new Error("Saved budget limits are not valid.");
  }
  return {
    revisions: normalizeRevisions(
      revisions.filter((item): item is BudgetRevision => item !== null),
    ),
  };
}

function revisionEffectiveOn(
  revisions: BudgetRevision[],
  date: string,
): BudgetRevision | null {
  let match: BudgetRevision | null = null;
  for (const revision of revisions) {
    if (
      revision.effectiveFrom <= date &&
      (!match || revision.effectiveFrom >= match.effectiveFrom)
    ) {
      match = revision;
    }
  }
  return match;
}

function lastDayOfMonth(month: string): string {
  const [yearText, monthText] = month.split("-");
  const last = new Date(Number(yearText), Number(monthText), 0).getDate();
  return `${yearText ?? ""}-${monthText ?? ""}-${String(last).padStart(2, "0")}`;
}

function revisionForMonth(
  revisions: BudgetRevision[],
  month: string,
): BudgetRevision | null {
  return revisionEffectiveOn(revisions, lastDayOfMonth(month));
}

export function budgetForMonth(
  settings: BudgetSettings,
  month: string,
  fallbackCurrency: string,
): Pick<ResolvedBudget, "currency" | "limits"> {
  const revision = revisionForMonth(settings.revisions, month);
  return {
    currency: revision?.currency || fallbackCurrency,
    limits: revision?.limits ?? {},
  };
}

export function budgetEffectiveOn(
  revisions: BudgetRevision[],
  date: string,
  fallbackCurrency: string,
): ResolvedBudget {
  const exact = revisions.find((revision) => revision.effectiveFrom === date);
  const source = exact ?? revisionEffectiveOn(revisions, date);
  return {
    currency: source?.currency || fallbackCurrency,
    limits: source?.limits ?? {},
    exact: exact !== undefined,
  };
}

export function defaultBudgetStart(
  revisions: BudgetRevision[],
  month: string,
): string {
  let latest: string | null = null;
  const prefix = `${month}-`;
  for (const revision of revisions) {
    if (
      revision.effectiveFrom.startsWith(prefix) &&
      (latest === null || revision.effectiveFrom > latest)
    ) {
      latest = revision.effectiveFrom;
    }
  }
  return latest ?? `${month}-01`;
}

export function upsertBudgetRevision(
  revisions: BudgetRevision[],
  revision: BudgetRevision,
): BudgetRevision[] {
  return normalizeRevisions([
    ...revisions.filter(
      (item) => item.effectiveFrom !== revision.effectiveFrom,
    ),
    revision,
  ]);
}

interface MonthlySpendingArgs {
  transactions: Transaction[];
  month: string;
  exchangeRates: Record<string, number>;
  uncategorizedLabel: string;
}

export function getMonthlySpending({
  transactions,
  month,
  exchangeRates,
  uncategorizedLabel,
}: MonthlySpendingArgs): BudgetCategorySpending[] {
  const totals = new Map<string, number>();

  for (const transaction of transactions) {
    if (
      !transaction.date.startsWith(`${month}-`) ||
      transaction.amount >= 0 ||
      isTransfer(transaction) ||
      transaction.category?.toLowerCase() === "investment" ||
      isTrade(transaction)
    ) {
      continue;
    }

    const category = transaction.category?.trim() || uncategorizedLabel;
    const rate = exchangeRates[String(transaction.account_id)] ?? 1;
    totals.set(
      category,
      (totals.get(category) ?? 0) + Math.abs(transaction.amount) * rate,
    );
  }

  return [...totals].map(([category, amount]) => ({ category, amount }));
}
