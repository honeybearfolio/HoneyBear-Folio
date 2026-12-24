import { useEffect, useState, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { ArrowRightLeft } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useFixedMenuPosition } from "../../components/ui/fixedMenuPosition";
import { TEXT_CONTEXT_MENU_OPEN } from "../../components/ui/contextMenuEvents";
import type { AutocompleteInputProps } from "./account-details-types";
import { applySuggestionKey } from "./suggestion-keys";

export default function AutocompleteInput({
  value,
  onChange,
  suggestions,
  placeholder,
  className,
  disabled,
  ...props
}: AutocompleteInputProps) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const closeSuggestions = (event: Event) => {
      if (
        event instanceof CustomEvent &&
        event.detail instanceof Node &&
        anchorRef.current?.contains(event.detail)
      ) {
        setIsOpen(false);
      }
    };
    window.addEventListener(TEXT_CONTEXT_MENU_OPEN, closeSuggestions);
    return () => {
      window.removeEventListener(TEXT_CONTEXT_MENU_OPEN, closeSuggestions);
    };
  }, []);

  const filtered = useMemo(() => {
    if (!value) {
      return suggestions;
    } else {
      const query = value.toLowerCase();
      return suggestions.filter((s) => s.value.toLowerCase().includes(query));
    }
  }, [value, suggestions]);

  const menuOpen = isOpen && filtered.length > 0;
  const suggestionKey = filtered
    .map((suggestion) => suggestion.value)
    .join("\n");
  const suggestionScope = `${String(menuOpen)}\n${suggestionKey}`;
  const [highlighted, setHighlighted] = useState(-1);
  const [highlightScope, setHighlightScope] = useState(suggestionScope);
  if (highlightScope !== suggestionScope) {
    setHighlightScope(suggestionScope);
    setHighlighted(-1);
  }
  const menuStyle = useFixedMenuPosition(
    menuOpen,
    anchorRef,
    menuRef,
    filtered.length,
  );

  useEffect(() => {
    if (!menuOpen || highlighted < 0) return;
    menuRef.current
      ?.querySelector("[data-highlighted='true']")
      ?.scrollIntoView({ block: "nearest" });
  }, [highlighted, menuOpen]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!menuOpen) return;
    const action = applySuggestionKey({
      key: event.key,
      highlighted,
      count: filtered.length,
    });
    if (!action) return;
    if (action.preventDefault) {
      event.preventDefault();
      event.stopPropagation();
    }
    setHighlighted(action.highlighted);
    if (action.selectIndex != null) {
      const suggestion = filtered[action.selectIndex];
      if (suggestion) onChange(suggestion.value);
    }
    if (action.close) setIsOpen(false);
  };

  return (
    <div ref={anchorRef} className="relative w-full">
      <input
        {...props}
        type="text"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setIsOpen(true);
        }}
        onFocus={() => {
          setIsOpen(true);
        }}
        onClick={() => {
          setIsOpen(true);
        }}
        onKeyDown={handleKeyDown}
        aria-expanded={menuOpen}
        aria-autocomplete="list"
        onBlur={() =>
          setTimeout(() => {
            setIsOpen(false);
          }, 200)
        }
        className={className}
        placeholder={placeholder}
        disabled={disabled}
      />
      {menuOpen &&
        createPortal(
          <ul
            ref={menuRef}
            style={menuStyle}
            className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg shadow-xl max-h-60 overflow-auto text-left py-1"
          >
            {filtered.map((s, i) => (
              <li
                key={i}
                data-highlighted={i === highlighted}
                className={`px-3 py-2 cursor-pointer flex justify-between items-center text-sm text-slate-700 dark:text-slate-200 ${
                  i === highlighted
                    ? "bg-brand-50 dark:bg-slate-700"
                    : "hover:bg-brand-50 dark:hover:bg-slate-700"
                }`}
                onMouseEnter={() => {
                  setHighlighted(i);
                }}
                onMouseDown={(e) => {
                  if (e.button !== 0) return;
                  e.preventDefault();
                  onChange(s.value);
                  setIsOpen(false);
                }}
              >
                <span className="font-medium">{s.value}</span>
                {s.type === "account" && (
                  <span className="text-xs bg-purple-100 dark:bg-purple-900/30 text-purple-800 dark:text-purple-300 px-2 py-0.5 rounded-full border border-purple-200 dark:border-purple-800 flex items-center gap-1">
                    <ArrowRightLeft className="w-3 h-3" />
                    {t("account.tag.transfer")}
                  </span>
                )}
              </li>
            ))}
          </ul>,
          document.body,
        )}
    </div>
  );
}
