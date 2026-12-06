/** Session-only open rows for the assets list. Cleared when the app closes. */
export const EXPANDED_ASSET_IDS_KEY = "hb_expanded_asset_ids";

/** Session-only open rows for the liabilities list. Cleared when the app closes. */
export const EXPANDED_LIABILITY_IDS_KEY = "hb_expanded_liability_ids";

export function readExpandedIds(key: string): Set<number> {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter(
        (id): id is number => typeof id === "number" && Number.isInteger(id),
      ),
    );
  } catch {
    return new Set();
  }
}

export function writeExpandedIds(key: string, ids: ReadonlySet<number>): void {
  try {
    sessionStorage.setItem(key, JSON.stringify([...ids]));
  } catch {
    // sessionStorage can be unavailable; the in-memory set still works.
  }
}

/** Drop ids that are gone, and include a row that was just saved. */
export function retainExpandedIds(
  current: ReadonlySet<number>,
  liveIds: ReadonlySet<number>,
  expandId?: number,
): Set<number> {
  const next = new Set<number>();
  for (const id of current) {
    if (liveIds.has(id)) next.add(id);
  }
  if (expandId !== undefined && liveIds.has(expandId)) next.add(expandId);
  return next;
}

export function sameIdSet(
  left: ReadonlySet<number>,
  right: ReadonlySet<number>,
): boolean {
  if (left.size !== right.size) return false;
  for (const id of left) {
    if (!right.has(id)) return false;
  }
  return true;
}
