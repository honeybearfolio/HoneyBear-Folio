const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

function isFocusable(element: HTMLElement): boolean {
  if (element.hasAttribute("disabled")) return false;
  if (element.getAttribute("aria-hidden") === "true") return false;
  if (element.tabIndex < 0) return false;
  if (element.closest(".react-datepicker, .custom-select-portal")) return false;
  return true;
}

/** Move focus to the next or previous field after `from`, skipping open menus. */
export function focusAdjacent(from: HTMLElement, backwards: boolean): void {
  const focusable = Array.from(
    document.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter(isFocusable);
  const index = focusable.indexOf(from);
  if (index === -1) return;
  const nextIndex = backwards ? index - 1 : index + 1;
  const next = focusable[nextIndex];
  next?.focus();
}
