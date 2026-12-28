import type { TransactionListArgs } from "../../api/tauri-client";
import type {
  SortableTransactionKey,
  Transaction,
} from "./account-details-types";

export const TRANSACTION_PAGE_SIZE = 100;
export const SEARCH_DEBOUNCE_MS = 200;

const NUMERIC_SORT_KEYS = new Set<SortableTransactionKey>([
  "amount",
  "shares",
  "price_per_share",
  "fee",
]);

export interface PageCursor {
  cursorDate: string;
  cursorId: number;
  cursorSort: string | null;
}

export function transactionCursor(
  tx: Transaction,
  sortKey: SortableTransactionKey | null,
): PageCursor | null {
  const cursorId = typeof tx.id === "number" ? tx.id : Number(tx.id);
  if (!Number.isFinite(cursorId)) return null;
  if (!sortKey || sortKey === "date") {
    return { cursorDate: tx.date, cursorId, cursorSort: null };
  }
  return {
    cursorDate: tx.date,
    cursorId,
    cursorSort: sortCursorValue(tx, sortKey),
  };
}

function sortCursorValue(tx: Transaction, key: SortableTransactionKey): string {
  if (NUMERIC_SORT_KEYS.has(key)) {
    const raw = tx[key];
    const value = typeof raw === "number" ? raw : Number(raw ?? 0);
    return Number.isFinite(value) ? String(value) : "0";
  }
  if (key === "account_name") return tx.account_name ?? "";
  const raw = tx[key];
  return raw == null ? "" : String(raw);
}

export function withAccountNames(
  rows: Transaction[],
  names: Map<string, string>,
): Transaction[] {
  return rows.map((tx) => ({
    ...tx,
    account_name: names.get(String(tx.account_id)) ?? String(tx.account_id),
  }));
}

export function pageArgs(
  search: string,
  sortKey: SortableTransactionKey | null,
  sortDir: string | null,
  cursor: PageCursor | null,
): TransactionListArgs {
  return {
    limit: TRANSACTION_PAGE_SIZE,
    ...(cursor
      ? {
          cursorDate: cursor.cursorDate,
          cursorId: cursor.cursorId,
          ...(cursor.cursorSort != null
            ? { cursorSort: cursor.cursorSort }
            : {}),
        }
      : {}),
    ...(search ? { search } : {}),
    ...(sortKey ? { sortKey, sortDir } : {}),
  };
}
