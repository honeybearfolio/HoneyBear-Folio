import { useNumberFormat } from "../stores/number-format";
import { usePrivacy } from "../stores/privacy";
import { CURRENCIES } from "./currencies";

export interface NumberFormatOptions extends Intl.NumberFormatOptions {
  ignorePrivacy?: boolean;
}

export function formatNumberWithLocale(
  value: unknown,
  locale: string | undefined,
  options: NumberFormatOptions = {},
): string {
  if (value === undefined || value === null || Number.isNaN(Number(value)))
    return "";

  const opts = {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    ...options,
  };

  const num = Number(value);

  // Custom currency formatting to respect 'position' from CURRENCIES list
  if (opts.style === "currency" && opts.currency) {
    const currencyDef = CURRENCIES.find((c) => c.code === opts.currency);
    if (currencyDef) {
      // Format the number as decimal first (preserving locale separators)
      const { ignorePrivacy: _ip, ...intlOpts } = opts;
      const decimalOptions: Intl.NumberFormatOptions = {
        ...intlOpts,
        style: "decimal" as const,
      };
      delete decimalOptions.currency;
      delete decimalOptions.currencyDisplay;

      let formattedValue;
      try {
        formattedValue = new Intl.NumberFormat(
          locale || undefined,
          decimalOptions,
        ).format(Math.abs(num));
      } catch {
        formattedValue = Math.abs(num).toFixed(opts.maximumFractionDigits);
      }

      const symbol = currencyDef.symbol;
      const isNegative = num < 0;
      const sign = isNegative ? "-" : "";

      if (currencyDef.position === "left") {
        // Left: -$10.00 or $10.00
        return `${sign}${symbol}${formattedValue}`;
      } else {
        // Right: -10.00 € or 10.00 €
        return `${sign}${formattedValue}\u00A0${symbol}`;
      }
    }
  }

  // Try to use the provided locale, but gracefully fallback to the runtime default
  // if the locale is unsupported or an error occurs (e.g., corrupted value in localStorage).
  try {
    const formatter = new Intl.NumberFormat(
      // Use undefined to let the runtime choose the default if locale is falsy
      locale || undefined,
      opts,
    );
    return formatter.format(num);
  } catch {
    try {
      const fallback = new Intl.NumberFormat(undefined, opts);
      return fallback.format(num);
    } catch {
      // As a last resort, return a simple stringified number with fixed decimals
      return num.toFixed(opts.maximumFractionDigits);
    }
  }
}

export function useFormatNumber(): (
  value: unknown,
  options?: NumberFormatOptions,
) => string {
  const { locale, currency } = useNumberFormat();
  const { isPrivacyMode } = usePrivacy();

  return (value: unknown, options: NumberFormatOptions = {}): string => {
    const finalOptions = { ...options };
    if (finalOptions.style === "currency" && !finalOptions.currency) {
      finalOptions.currency = currency || "USD";
    }

    if (isPrivacyMode && !options.ignorePrivacy) {
      if (finalOptions.style === "currency") {
        // Keep currency symbol visible but mask the numeric amount with
        // as many bullets as the localized numeric string length.
        const currencyDef = CURRENCIES.find(
          (c) => c.code === finalOptions.currency,
        ) ||
          CURRENCIES.find((c) => c.code === currency) || {
            symbol: finalOptions.currency || "¤",
            position: "left",
          };
        const symbol = currencyDef.symbol || finalOptions.currency || "¤";
        const isNegative = Number(value) < 0;
        const sign = isNegative ? "-" : "";

        // Build decimal options (same fraction digits as finalOptions)
        const { ignorePrivacy: _ip2, ...intlFinalOpts } = finalOptions;
        const decimalOptions: NumberFormatOptions = {
          ...intlFinalOpts,
          style: "decimal" as const,
        };
        delete decimalOptions.currency;
        delete decimalOptions.currencyDisplay;

        // Use the localized formatter to determine the visible numeric length
        let formattedNumeric = formatNumberWithLocale(
          value,
          locale,
          decimalOptions,
        );
        // Remove any leading sign characters that may be present
        formattedNumeric = formattedNumeric.replace(/^[+-]/, "");
        const len = Math.max(formattedNumeric.length, 1);
        const masked = "•".repeat(len);

        if (currencyDef.position === "left") {
          return `${sign}${symbol}${masked}`;
        } else {
          return `${sign}${masked}\u00A0${symbol}`;
        }
      }

      // Non-currency values: mask with as many bullets as the localized formatted value
      let formatted = formatNumberWithLocale(value, locale, finalOptions);
      formatted = formatted.replace(/^[+-]/, "");
      const length = Math.max(formatted.length, 1);
      return "•".repeat(length);
    }

    return formatNumberWithLocale(value, locale, finalOptions);
  };
}

// Parse a localized number string into a JS number.
export function parseNumberWithLocale(
  str: unknown,
  locale: string | undefined,
): number {
  if (str === undefined || str === null) return NaN;
  if (typeof str === "number") return str;
  if (typeof str !== "string") return NaN;

  const s = str.trim();
  if (s === "") return NaN;

  // Normalize common whitespace characters used as group separators
  let normalized = s.replace(/\u00A0|\u202F|\s/g, "");

  try {
    const parts = new Intl.NumberFormat(locale || undefined).formatToParts(
      12345.6,
    );
    const group = parts.find((p) => p.type === "group")?.value || ",";
    const decimal = parts.find((p) => p.type === "decimal")?.value || ".";

    // Remove group separators
    if (group) {
      const escapedGroup = group.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&");
      normalized = normalized.replace(new RegExp(escapedGroup, "g"), "");
    }

    // Replace locale decimal separator with dot
    if (decimal && decimal !== ".") {
      const escapedDecimal = decimal.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&");
      normalized = normalized.replace(new RegExp(escapedDecimal, "g"), ".");
    }
  } catch {
    // If Intl fails, fall back to a conservative clean-up:
    normalized = normalized.replace(/,/g, "");
  }

  // Keep only digits, dot, minus and plus
  normalized = normalized.replace(/[^0-9.+-]/g, "");

  const num = parseFloat(normalized);
  return Number.isNaN(num) ? NaN : num;
}

export function useParseNumber(): (str: unknown) => number {
  const { locale } = useNumberFormat();
  return (str: unknown): number => parseNumberWithLocale(str, locale);
}

// Date format helpers used for UI-only date formatting. These do NOT affect
// import/export formats which continue to use ISO dates.
export const DATE_FORMATS: Record<string, { datePicker: string }> = {
  "YYYY-MM-DD": { datePicker: "yyyy-MM-dd" },
  "YYYY/MM/DD": { datePicker: "yyyy/MM/dd" },
  "MM/DD/YYYY": { datePicker: "MM/dd/yyyy" },
  "DD/MM/YYYY": { datePicker: "dd/MM/yyyy" },
  "DD-MM-YYYY": { datePicker: "dd-MM-yyyy" },
  "DD.MM.YYYY": { datePicker: "dd.MM.yyyy" },
  "DD MMM YYYY": { datePicker: "dd MMM yyyy" },
  "MMM DD, YYYY": { datePicker: "MMM dd, yyyy" },
  "MMMM D, YYYY": { datePicker: "MMMM d, yyyy" },
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** A `YYYY-MM-DD` value as a local calendar day, not a UTC instant. */
export function parseCalendarDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

/** Local calendar day as `YYYY-MM-DD`. */
export function formatCalendarDate(date: Date): string {
  return `${String(date.getFullYear())}-${pad2(date.getMonth() + 1)}-${pad2(
    date.getDate(),
  )}`;
}

export function todayCalendarDate(): string {
  return formatCalendarDate(new Date());
}

/**
 * Store a date as `YYYY-MM-DD` on the same calendar day the rest of the app uses.
 * Date-only strings stay as written. Timestamps with a timezone keep their UTC day.
 * Local datetimes and slash dates use the local calendar day.
 */
export function normalizeStoredDate(raw: unknown): string | null {
  if (raw == null || raw === "") return null;
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : formatCalendarDate(raw);
  }
  if (
    typeof raw !== "string" &&
    typeof raw !== "number" &&
    typeof raw !== "boolean"
  ) {
    return null;
  }
  const text = String(raw).trim();
  if (!text) return null;
  if (parseCalendarDate(text)) return text;

  if (/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(text)) {
    const instant = new Date(text);
    if (!Number.isNaN(instant.getTime())) {
      return instant.toISOString().slice(0, 10);
    }
  }

  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) {
    return formatCalendarDate(parsed);
  }

  const normalized = text.replace(/\./g, "/").replace(/-/g, "/");
  const parts = normalized.split("/");
  if (parts.length !== 3) return null;
  const [p0, p1, p2] = parts;
  if (!p0 || !p1 || !p2) return null;
  const year = p0.length === 4 ? p0 : p2;
  const month = p1;
  const day = p0.length === 4 ? p2 : p0;
  const iso = `${year.padStart(4, "0")}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  return parseCalendarDate(iso) ? iso : null;
}

function toUiDate(value: string | Date): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  const calendar = parseCalendarDate(value);
  if (calendar) return calendar;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDateForUI(
  value: string | Date | null | undefined,
  formatKey: string,
  _locale?: string,
): string {
  if (!value) return "";
  const date = toUiDate(value);
  if (!date) return "";

  switch (formatKey) {
    case "YYYY-MM-DD":
      return `${String(date.getFullYear())}-${pad2(date.getMonth() + 1)}-${pad2(
        date.getDate(),
      )}`;
    case "YYYY/MM/DD":
      return `${String(date.getFullYear())}/${pad2(date.getMonth() + 1)}/${pad2(
        date.getDate(),
      )}`;
    case "MM/DD/YYYY":
      return `${pad2(date.getMonth() + 1)}/${pad2(date.getDate())}/${String(
        date.getFullYear(),
      )}`;
    case "DD/MM/YYYY":
      return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${String(
        date.getFullYear(),
      )}`;
    case "DD-MM-YYYY":
      return `${pad2(date.getDate())}-${pad2(date.getMonth() + 1)}-${String(
        date.getFullYear(),
      )}`;
    case "DD.MM.YYYY":
      return `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}.${String(
        date.getFullYear(),
      )}`;
    case "DD MMM YYYY":
      // Use current locale month names for UI display
      return date.toLocaleDateString(_locale || "en-US", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    case "MMM DD, YYYY":
      // short month name format
      return date.toLocaleDateString(_locale || "en-US", {
        month: "short",
        day: "2-digit",
        year: "numeric",
      });
    case "MMMM D, YYYY":
      // full month name (e.g. "January 3, 2026")
      return date.toLocaleDateString(_locale || "en-US", {
        month: "long",
        day: "numeric",
        year: "numeric",
      });
    default:
      return formatCalendarDate(date);
  }
}

export function getDatePickerFormat(formatKey: string): string {
  return DATE_FORMATS[formatKey]?.datePicker || "yyyy-MM-dd";
}

export function useFormatDate(
  language?: string,
): (value: string | Date | null | undefined) => string {
  const { dateFormat, locale } = useNumberFormat();
  return (value: string | Date | null | undefined): string =>
    formatDateForUI(value, dateFormat, language ?? locale);
}

export function formatNumberForExport(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "number") return String(value);
  if (typeof value !== "string") return "";
  const s = value.trim();
  if (s === "") return "";

  // Remove common non-breaking/grouping spaces
  let normalized = s.replace(/\u00A0|\u202F|\s/g, "");

  // If contains comma and no dot, treat comma as decimal separator (e.g. "1234,56").
  // If contains both comma and dot, assume commas are thousand separators and remove them (e.g. "1,234.56").
  if (normalized.includes(",") && !normalized.includes(".")) {
    normalized = normalized.replace(/,/g, ".");
  } else if (normalized.includes(",") && normalized.includes(".")) {
    normalized = normalized.replace(/,/g, "");
  }

  // Keep only digits, decimal point, sign characters
  normalized = normalized.replace(/[^0-9.+-]/g, "");
  const num = parseFloat(normalized);
  return Number.isNaN(num) ? s : String(num);
}
