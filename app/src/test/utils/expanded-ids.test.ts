import { describe, expect, it, beforeEach } from "vitest";
import {
  EXPANDED_ASSET_IDS_KEY,
  readExpandedIds,
  retainExpandedIds,
  writeExpandedIds,
} from "../../utils/expanded-ids";

describe("expanded ids", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it("ignores stored values that are not integer ids", () => {
    sessionStorage.setItem(
      EXPANDED_ASSET_IDS_KEY,
      JSON.stringify([1, "2", 3.5, null]),
    );
    expect([...readExpandedIds(EXPANDED_ASSET_IDS_KEY)]).toEqual([1]);
  });

  it("returns an empty set when storage is missing or invalid", () => {
    expect(readExpandedIds(EXPANDED_ASSET_IDS_KEY).size).toBe(0);
    sessionStorage.setItem(EXPANDED_ASSET_IDS_KEY, "{");
    expect(readExpandedIds(EXPANDED_ASSET_IDS_KEY).size).toBe(0);
  });

  it("keeps live ids and adds the row that was just saved", () => {
    const next = retainExpandedIds(new Set([1, 9]), new Set([1, 2]), 2);
    expect([...next]).toEqual([1, 2]);
  });

  it("round-trips the open ids", () => {
    writeExpandedIds(EXPANDED_ASSET_IDS_KEY, new Set([4, 8]));
    expect([...readExpandedIds(EXPANDED_ASSET_IDS_KEY)]).toEqual([4, 8]);
  });
});
