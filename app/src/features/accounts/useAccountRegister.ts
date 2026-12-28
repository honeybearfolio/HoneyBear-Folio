import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { rust } from "../../api/tauri-client";
import { useTranslation } from "react-i18next";
import { useToast } from "../../stores/toast";
import { handleAsyncError } from "../../utils/errors";
import type {
  SortableTransactionKey,
  Transaction,
} from "./account-details-types";
import {
  pageArgs,
  SEARCH_DEBOUNCE_MS,
  TRANSACTION_PAGE_SIZE,
  transactionCursor,
  withAccountNames,
  type PageCursor,
} from "./account-details-helpers";

export function useAccountRegister(accountId: string | number) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [sortConfig, setSortConfig] = useState<{
    key: SortableTransactionKey | null;
    direction: string | null;
  }>({ key: null, direction: null });

  const listGeneration = useRef(0);
  const pagingRef = useRef(false);
  const transactionsRef = useRef<Transaction[]>([]);
  const hasMoreRef = useRef(false);
  const accountNamesRef = useRef<Map<string, string>>(new Map());
  const queryRef = useRef({
    accountId,
    search: "",
    sortKey: null as SortableTransactionKey | null,
    sortDir: null as string | null,
  });
  const loadedAccountId = useRef(accountId);

  useLayoutEffect(() => {
    transactionsRef.current = transactions;
    hasMoreRef.current = hasMore;
    queryRef.current = {
      accountId,
      search: debouncedSearch,
      sortKey: sortConfig.key,
      sortDir: sortConfig.direction,
    };
  }, [
    transactions,
    hasMore,
    accountId,
    debouncedSearch,
    sortConfig.key,
    sortConfig.direction,
  ]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(handle);
    };
  }, [searchQuery]);

  async function fetchPage(
    cursor: PageCursor | null,
    mode: "replace" | "append",
    generation = listGeneration.current,
  ) {
    if (mode === "replace") pagingRef.current = false;
    const query = queryRef.current;
    const args = pageArgs(query.search, query.sortKey, query.sortDir, cursor);
    try {
      let rows: Transaction[];
      if (query.accountId === "all") {
        const names = accountNamesRef.current;
        if (mode === "replace" || names.size === 0) {
          const [transactionsList, accounts] = await Promise.all([
            rust.get_all_transactions(args),
            rust.get_accounts(),
          ]);
          accountNamesRef.current = new Map(
            accounts.map((item) => [String(item.id), item.name || ""]),
          );
          rows = withAccountNames(transactionsList, accountNamesRef.current);
        } else {
          rows = withAccountNames(await rust.get_all_transactions(args), names);
        }
      } else {
        rows = await rust.get_transactions({
          ...args,
          accountId: query.accountId,
        });
      }
      if (generation !== listGeneration.current) return;
      const more = rows.length === TRANSACTION_PAGE_SIZE;
      hasMoreRef.current = more;
      setHasMore(more);
      setTransactions((prev) =>
        mode === "append" ? [...prev, ...rows] : rows,
      );
    } catch (e) {
      if (generation !== listGeneration.current) return;
      handleAsyncError({
        context: "Failed to fetch transactions",
        error: e,
        userMessage: t("error.failed_to_load"),
        toast: (message) => {
          showToast(message, { type: "error" });
        },
      });
    }
  }

  function fetchTransactions() {
    const generation = ++listGeneration.current;
    return fetchPage(null, "replace", generation);
  }

  function loadMoreTransactions() {
    if (pagingRef.current || !hasMoreRef.current) return;
    const last = transactionsRef.current[transactionsRef.current.length - 1];
    if (!last) return;
    const cursor = transactionCursor(last, queryRef.current.sortKey);
    if (!cursor) return;
    pagingRef.current = true;
    void fetchPage(cursor, "append").finally(() => {
      pagingRef.current = false;
    });
  }

  const handleSort = (key: SortableTransactionKey) => {
    let direction: string | null = "ascending";
    if (sortConfig.key === key) {
      if (sortConfig.direction === "ascending") {
        direction = "descending";
      } else if (sortConfig.direction === "descending") {
        direction = null;
      }
    }
    setSortConfig({
      key: direction ? key : null,
      direction: direction ? direction : null,
    });
  };

  useEffect(() => {
    if (loadedAccountId.current !== accountId) {
      loadedAccountId.current = accountId;
      transactionsRef.current = [];
      hasMoreRef.current = false;
      setTransactions([]);
      setHasMore(false);
    }
    const generation = ++listGeneration.current;
    queueMicrotask(() => {
      void fetchPage(null, "replace", generation);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, debouncedSearch, sortConfig.key, sortConfig.direction]);

  const listKey = `${String(accountId)}|${debouncedSearch}|${sortConfig.key ?? ""}|${sortConfig.direction ?? ""}`;

  return {
    transactions,
    searchQuery,
    setSearchQuery,
    hasMore,
    sortConfig,
    handleSort,
    fetchTransactions,
    loadMoreTransactions,
    listKey,
  };
}
