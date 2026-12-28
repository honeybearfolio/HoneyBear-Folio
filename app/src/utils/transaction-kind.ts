interface KindFields {
  kind?: string;
  category?: string | null;
  ticker?: string | null;
}

/** Transfers are identified by the ledger `kind`, with the legacy category as a fallback. */
export function isTransfer(tx: KindFields): boolean {
  if (tx.kind) return tx.kind === "transfer";
  return tx.category === "Transfer";
}

/** Buys and sells are identified by the ledger `kind`, with a ticker as a fallback. */
export function isTrade(tx: KindFields): boolean {
  if (tx.kind) return tx.kind === "buy" || tx.kind === "sell";
  return Boolean(tx.ticker);
}
