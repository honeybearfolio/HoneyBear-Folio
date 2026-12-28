import type { Account } from "../../api/types";

export interface SortConfig {
  field: string;
  direction: "asc" | "desc";
}

export function parseSortConfig(savedSort: string | undefined): SortConfig {
  try {
    return savedSort
      ? (JSON.parse(savedSort) as SortConfig)
      : { field: "name", direction: "asc" };
  } catch {
    return { field: "name", direction: "asc" };
  }
}

export function parseManualOrder(
  savedOrder: string | undefined,
): (string | number)[] {
  try {
    return savedOrder ? (JSON.parse(savedOrder) as (string | number)[]) : [];
  } catch {
    return [];
  }
}

export function sortAccounts(
  accounts: Account[],
  sortConfig: SortConfig,
  manualOrder: (string | number)[],
  marketValues: Record<string | number, number>,
): Account[] {
  const list = [...accounts];

  if (sortConfig.field === "manual") {
    list.sort((a, b) => {
      const indexA = manualOrder.indexOf(a.id);
      const indexB = manualOrder.indexOf(b.id);

      if (indexA !== -1 && indexB !== -1) return indexA - indexB;
      if (indexA === -1 && indexB !== -1) return 1;
      if (indexA !== -1 && indexB === -1) return -1;
      return a.name.localeCompare(b.name);
    });
    return list;
  }

  list.sort((a, b) => {
    let valA: string | number = 0,
      valB: string | number = 0;

    if (sortConfig.field === "name") {
      valA = a.name.toLowerCase();
      valB = b.name.toLowerCase();
    } else if (sortConfig.field === "balance") {
      valA = a.balance;
      valB = b.balance;
    } else if (sortConfig.field === "value") {
      valA = a.balance + (marketValues[a.id] ?? 0);
      valB = b.balance + (marketValues[b.id] ?? 0);
    }

    if (valA < valB) return sortConfig.direction === "asc" ? -1 : 1;
    if (valA > valB) return sortConfig.direction === "asc" ? 1 : -1;
    return 0;
  });
  return list;
}
