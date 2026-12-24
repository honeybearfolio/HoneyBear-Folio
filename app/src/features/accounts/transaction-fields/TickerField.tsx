import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useFixedMenuPosition } from "../../../components/ui/fixedMenuPosition";
import { TEXT_CONTEXT_MENU_OPEN } from "../../../components/ui/contextMenuEvents";
import type { TickerSuggestion } from "../account-details-types";
import { applySuggestionKey } from "../suggestion-keys";
import {
  getInputClassName,
  getLabelClassName,
  type FieldVariant,
} from "./styles";

interface TickerFieldProps {
  value: string;
  onChange: (value: string) => void;
  suggestions: TickerSuggestion[];
  showSuggestions: boolean;
  onShowSuggestionsChange: (show: boolean) => void;
  onSuggestionSelect: (suggestion: TickerSuggestion) => void;
  variant?: FieldVariant;
  className?: string;
  required?: boolean;
}

export default function TickerField({
  value,
  onChange,
  suggestions,
  showSuggestions,
  onShowSuggestionsChange,
  onSuggestionSelect,
  variant = "form",
  className,
  required = false,
}: TickerFieldProps) {
  const { t } = useTranslation();
  const anchorRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [contextHidden, setContextHidden] = useState(false);
  useEffect(() => {
    const closeSuggestions = (event: Event) => {
      if (
        event instanceof CustomEvent &&
        event.detail instanceof Node &&
        anchorRef.current?.contains(event.detail)
      ) {
        setContextHidden(true);
        onShowSuggestionsChange(false);
      }
    };
    window.addEventListener(TEXT_CONTEXT_MENU_OPEN, closeSuggestions);
    return () => {
      window.removeEventListener(TEXT_CONTEXT_MENU_OPEN, closeSuggestions);
    };
  }, [onShowSuggestionsChange]);
  const inputClass =
    `${className ?? getInputClassName(variant)} uppercase`.trim();
  const dropdownVisible =
    showSuggestions && !contextHidden && suggestions.length > 0;
  const suggestionKey = suggestions
    .map((suggestion) => suggestion.symbol)
    .join("\n");
  const suggestionScope = `${String(dropdownVisible)}\n${suggestionKey}`;
  const [highlighted, setHighlighted] = useState(-1);
  const [highlightScope, setHighlightScope] = useState(suggestionScope);
  if (highlightScope !== suggestionScope) {
    setHighlightScope(suggestionScope);
    setHighlighted(-1);
  }
  const menuStyle = useFixedMenuPosition(
    dropdownVisible,
    anchorRef,
    menuRef,
    suggestions.length,
    variant === "inline" ? 256 : 0,
  );

  useEffect(() => {
    if (!dropdownVisible || highlighted < 0) return;
    menuRef.current
      ?.querySelector("[data-highlighted='true']")
      ?.scrollIntoView({ block: "nearest" });
  }, [highlighted, dropdownVisible]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!dropdownVisible) return;
    const action = applySuggestionKey({
      key: event.key,
      highlighted,
      count: suggestions.length,
    });
    if (!action) return;
    if (action.preventDefault) {
      event.preventDefault();
      event.stopPropagation();
    }
    setHighlighted(action.highlighted);
    if (action.selectIndex != null) {
      const suggestion = suggestions[action.selectIndex];
      if (suggestion) onSuggestionSelect(suggestion);
    }
    if (action.close) onShowSuggestionsChange(false);
  };

  const handleInputChange = (nextValue: string) => {
    const normalized = nextValue.toUpperCase();
    setContextHidden(false);
    onChange(normalized);
    onShowSuggestionsChange(true);
  };

  const field = (
    <div ref={anchorRef} className="relative">
      <input
        type="text"
        required={required}
        placeholder="AAPL"
        className={inputClass}
        value={value}
        onChange={(event) => {
          handleInputChange(event.target.value);
        }}
        onKeyDown={handleKeyDown}
        aria-expanded={dropdownVisible}
        aria-autocomplete="list"
        onBlur={() => {
          if (variant === "form") {
            setTimeout(() => {
              onShowSuggestionsChange(false);
            }, 200);
          }
        }}
        onFocus={() => {
          setContextHidden(false);
          if (value.length >= 2) {
            onShowSuggestionsChange(true);
          }
        }}
        onClick={() => {
          setContextHidden(false);
          if (value.length >= 2) onShowSuggestionsChange(true);
        }}
      />
      {dropdownVisible &&
        createPortal(
          <div
            ref={menuRef}
            style={menuStyle}
            className={`bg-white dark:bg-slate-800 rounded-lg shadow-lg border border-slate-200 dark:border-slate-700 max-h-60 overflow-y-auto ${
              variant === "inline" ? "border-2 rounded-xl shadow-xl" : ""
            }`}
          >
            {suggestions.map((suggestion, index) => (
              <SuggestionItem
                key={suggestion.symbol || String(index)}
                suggestion={suggestion}
                variant={variant}
                highlighted={index === highlighted}
                onHighlight={() => {
                  setHighlighted(index);
                }}
                onSelect={() => {
                  onSuggestionSelect(suggestion);
                  onShowSuggestionsChange(false);
                }}
              />
            ))}
          </div>,
          document.body,
        )}
    </div>
  );

  if (variant === "inline") {
    return field;
  }

  return (
    <div>
      <label className={getLabelClassName(variant)}>
        {t("import.field.ticker")}
      </label>
      {field}
    </div>
  );
}

function SuggestionItem({
  suggestion,
  variant,
  highlighted,
  onHighlight,
  onSelect,
}: {
  suggestion: TickerSuggestion;
  variant: FieldVariant;
  highlighted: boolean;
  onHighlight: () => void;
  onSelect: () => void;
}) {
  const content = (
    <>
      <div className="flex items-center justify-between">
        <span
          className={`font-bold text-slate-900 dark:text-slate-100 ${
            variant === "inline" ? "uppercase" : ""
          }`}
        >
          {suggestion.symbol}
        </span>
        {suggestion.currency && (
          <span className="text-[0.7rem] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-600">
            {suggestion.currency}
          </span>
        )}
      </div>
      <div
        className={`text-xs text-slate-500 dark:text-slate-400 truncate ${
          variant === "inline" ? "" : ""
        }`}
      >
        {suggestion.shortname || suggestion.longname}
      </div>
      {variant === "form" && (
        <div className="text-xs text-slate-400 dark:text-slate-500">
          {suggestion.exchange} - {suggestion.typeDisp}
        </div>
      )}
    </>
  );

  const highlightedClass = highlighted
    ? "bg-slate-50 dark:bg-slate-700"
    : "hover:bg-slate-50 dark:hover:bg-slate-700";

  if (variant === "inline") {
    return (
      <button
        type="button"
        tabIndex={-1}
        data-highlighted={highlighted}
        className={`w-full px-4 py-3 text-left flex flex-col gap-0.5 transition-colors border-b border-slate-100 dark:border-slate-700 last:border-0 ${highlightedClass}`}
        onMouseEnter={onHighlight}
        onClick={onSelect}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      data-highlighted={highlighted}
      className={`px-4 py-2 cursor-pointer text-sm ${highlightedClass}`}
      onMouseEnter={onHighlight}
      onClick={onSelect}
    >
      {content}
    </div>
  );
}
