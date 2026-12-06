import { useMemo, useRef, type ReactNode } from "react";
import DatePicker from "react-datepicker";
import { isValid, parse, type Day } from "date-fns";
import { useTranslation } from "react-i18next";
import { focusAdjacent } from "../../../utils/focusAdjacent";
import {
  formatCalendarDate,
  getDatePickerFormat,
  parseCalendarDate,
} from "../../../utils/format";
import {
  getInputClassName,
  getLabelClassName,
  type FieldVariant,
} from "./styles";

interface TransactionDateFieldProps {
  value: string;
  onChange: (value: string) => void;
  dateFormat: string;
  firstDayOfWeek: number;
  variant?: FieldVariant;
  required?: boolean;
  className?: string;
}

export default function TransactionDateField({
  value,
  onChange,
  dateFormat,
  firstDayOfWeek,
  variant = "form",
  required = false,
  className,
}: TransactionDateFieldProps) {
  const { t } = useTranslation();
  const inputClass = className ?? getInputClassName(variant);
  const pickerRef = useRef<DatePicker>(null);
  const openRef = useRef(false);
  const tabbingOut = useRef(false);
  const pickerFormat = getDatePickerFormat(dateFormat);

  const CalendarContainer = useMemo(() => {
    return function TransactionDateCalendar({
      className: calendarClassName,
      children,
    }: {
      className?: string;
      children?: ReactNode;
    }) {
      return (
        <div
          className={calendarClassName}
          onKeyDown={(event) => {
            if (event.key !== "Tab") return;
            event.preventDefault();
            event.stopPropagation();
            tabbingOut.current = true;
            pickerRef.current?.setOpen(false);
            const input = pickerRef.current?.input;
            if (input instanceof HTMLElement) {
              focusAdjacent(input, event.shiftKey);
            }
          }}
        >
          {children}
        </div>
      );
    };
  }, []);

  const commitTypedDate = (raw: string) => {
    const parsed = parse(raw, pickerFormat, new Date());
    if (!isValid(parsed)) return false;
    const next = formatCalendarDate(parsed);
    if (next === value) return false;
    onChange(next);
    return true;
  };

  const picker = (
    <DatePicker
      ref={pickerRef}
      selected={value ? (parseCalendarDate(value) ?? new Date(value)) : null}
      onChange={(date: Date | null) => {
        onChange(date ? formatCalendarDate(date) : "");
      }}
      onCalendarOpen={() => {
        openRef.current = true;
      }}
      onCalendarClose={() => {
        openRef.current = false;
        if (tabbingOut.current) {
          tabbingOut.current = false;
          return;
        }
        window.requestAnimationFrame(() => {
          const active = document.activeElement;
          if (!active || active === document.body) {
            pickerRef.current?.setFocus();
          }
        });
      }}
      onKeyDown={(event) => {
        if (event.key === "Tab" && openRef.current) {
          tabbingOut.current = true;
        }
        if (
          (event.key === "ArrowDown" || event.key === "ArrowUp") &&
          !openRef.current
        ) {
          pickerRef.current?.setOpen(true);
          return;
        }
        if (event.key !== "Enter" || openRef.current) return;
        const input = event.target;
        if (!(input instanceof HTMLInputElement)) return;
        const changed = commitTypedDate(input.value);
        const form = input.form;
        if (changed && form) {
          event.preventDefault();
          window.setTimeout(() => {
            form.requestSubmit();
          }, 0);
        }
      }}
      dateFormat={pickerFormat}
      calendarStartDay={firstDayOfWeek as Day}
      shouldCloseOnSelect
      preventOpenOnFocus
      enableTabLoop={false}
      calendarContainer={CalendarContainer}
      required={required}
      portalId="datepicker-portal"
      popperProps={{ strategy: "fixed" }}
      className={inputClass}
    />
  );

  if (variant === "inline") {
    return picker;
  }

  return (
    <div>
      <label className={getLabelClassName(variant)}>
        {t("account.field.date")}
      </label>
      {picker}
    </div>
  );
}
