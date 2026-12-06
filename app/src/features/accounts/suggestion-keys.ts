export interface SuggestionKeyResult {
  highlighted: number;
  preventDefault: boolean;
  selectIndex: number | null;
  close: boolean;
}

/** Keyboard action for an open suggestion list. Highlight starts at -1. */
export function applySuggestionKey(args: {
  key: string;
  highlighted: number;
  count: number;
}): SuggestionKeyResult | null {
  const { key, highlighted, count } = args;
  if (count <= 0) return null;

  if (key === "ArrowDown") {
    const next = highlighted < 0 ? 0 : Math.min(highlighted + 1, count - 1);
    return {
      highlighted: next,
      preventDefault: true,
      selectIndex: null,
      close: false,
    };
  }

  if (key === "ArrowUp") {
    const next = highlighted < 0 ? count - 1 : Math.max(highlighted - 1, 0);
    return {
      highlighted: next,
      preventDefault: true,
      selectIndex: null,
      close: false,
    };
  }

  if (key === "Enter") {
    if (highlighted >= 0 && highlighted < count) {
      return {
        highlighted,
        preventDefault: true,
        selectIndex: highlighted,
        close: true,
      };
    }
    return {
      highlighted: -1,
      preventDefault: true,
      selectIndex: null,
      close: true,
    };
  }

  if (key === "Tab") {
    if (highlighted >= 0 && highlighted < count) {
      return {
        highlighted,
        preventDefault: false,
        selectIndex: highlighted,
        close: true,
      };
    }
    return {
      highlighted: -1,
      preventDefault: false,
      selectIndex: null,
      close: true,
    };
  }

  if (key === "Escape") {
    return {
      highlighted: -1,
      preventDefault: true,
      selectIndex: null,
      close: true,
    };
  }

  return null;
}
