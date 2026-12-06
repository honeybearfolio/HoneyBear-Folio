import type { AvailableAccount } from "../account-details-types";

export function isTransferPayee(
  payee: string,
  availableAccounts: AvailableAccount[],
): boolean {
  return availableAccounts.some((account) => account.name === payee);
}

/** Enter in an inline edit field should save, unless a menu already handled the key. */
export function shouldSaveEditOnEnter(event: KeyboardEvent): boolean {
  if (event.key !== "Enter" || event.defaultPrevented || event.isComposing) {
    return false;
  }
  const target = event.target;
  if (!(target instanceof HTMLElement)) return false;
  if (target.closest("button, a")) return false;
  if (target instanceof HTMLInputElement) {
    const type = target.type;
    if (
      type === "radio" ||
      type === "checkbox" ||
      type === "button" ||
      type === "submit" ||
      type === "file"
    ) {
      return false;
    }
    return true;
  }
  return target instanceof HTMLTextAreaElement;
}

export function resolveInlineBuySell(
  payee: string | undefined,
  shares: number | string | undefined,
  parseNumber: (value: unknown) => number,
): boolean {
  if (payee === "Buy") return true;
  if (payee === "Sell") return false;
  return (parseNumber(shares) || 0) > 0;
}
