import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { MouseEvent as ReactMouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { isTauri } from "@tauri-apps/api/core";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import {
  ClipboardPaste,
  Copy,
  Redo2,
  Scissors,
  TextSelect,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { logError } from "../../utils/errors";
import i18n from "../../i18n/i18n";
import { TEXT_CONTEXT_MENU_OPEN } from "./contextMenuEvents";

export interface ContextMenuItem {
  label: string;
  icon: LucideIcon;
  action: () => void;
  disabled?: boolean;
  destructive?: boolean;
}

interface MenuState {
  id: number;
  x: number;
  y: number;
  items: ContextMenuItem[];
  returnFocus: HTMLElement | null;
  preserveFocus?: boolean;
}

let nextMenuId = 0;
const MENU_OPEN_EVENT = "hbf-context-menu-open";

export function LegacyMenuKeyboard({ close }: { close: () => void }) {
  const marker = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const menu = marker.current?.parentElement;
    if (!menu) return;
    const previous = document.activeElement as HTMLElement | null;
    menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        close();
        previous?.focus();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        event.stopImmediatePropagation();
        const buttons = Array.from(
          menu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
        );
        const index = buttons.indexOf(
          document.activeElement as HTMLButtonElement,
        );
        const step = event.key === "ArrowDown" ? 1 : -1;
        buttons[(index + step + buttons.length) % buttons.length]?.focus();
      } else if (event.key === "Tab") {
        close();
      }
    };
    const click = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest("button")) {
        previous?.focus();
      }
    };
    window.addEventListener(MENU_OPEN_EVENT, close);
    document.addEventListener("keydown", keydown, true);
    menu.addEventListener("click", click, true);
    return () => {
      window.removeEventListener(MENU_OPEN_EVENT, close);
      document.removeEventListener("keydown", keydown, true);
      menu.removeEventListener("click", click, true);
    };
  }, [close]);

  return <span ref={marker} hidden />;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useContextMenu() {
  const [menu, setMenu] = useState<MenuState | null>(null);

  function openMenu(
    event: ReactMouseEvent<HTMLElement>,
    items: ContextMenuItem[],
  ) {
    event.preventDefault();
    event.stopPropagation();
    window.dispatchEvent(new Event(MENU_OPEN_EVENT));
    const rect = event.currentTarget.getBoundingClientRect();
    setMenu({
      id: ++nextMenuId,
      x: event.clientX || rect.left,
      y: event.clientY || rect.bottom,
      items,
      returnFocus: document.activeElement as HTMLElement | null,
    });
  }

  return {
    openMenu,
    menu: menu && (
      <ContextMenu
        key={menu.id}
        menu={menu}
        close={() => {
          setMenu(null);
        }}
      />
    ),
  };
}

function ContextMenu({ menu, close }: { menu: MenuState; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(() =>
    menu.items.findIndex((item) => !item.disabled),
  );

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    element.style.left = `${String(Math.max(8, Math.min(menu.x, window.innerWidth - rect.width - 8)))}px`;
    element.style.top = `${String(Math.max(8, Math.min(menu.y, window.innerHeight - rect.height - 8)))}px`;
    if (!menu.preserveFocus) {
      element
        .querySelector<HTMLButtonElement>("button:not(:disabled)")
        ?.focus();
    }
    if (menu.preserveFocus) {
      document.body.classList.add("text-context-menu-open");
      return () => {
        document.body.classList.remove("text-context-menu-open");
      };
    }
  }, [menu]);

  useEffect(() => {
    const onMouseDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        close();
        menu.returnFocus?.focus();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (menu.preserveFocus) {
          const step = event.key === "ArrowDown" ? 1 : -1;
          let index = activeIndex;
          for (let i = 0; i < menu.items.length; i += 1) {
            index = (index + step + menu.items.length) % menu.items.length;
            if (!menu.items[index]?.disabled) {
              setActiveIndex(index);
              break;
            }
          }
          return;
        }
        const buttons = Array.from(
          ref.current?.querySelectorAll<HTMLButtonElement>(
            "button:not(:disabled)",
          ) ?? [],
        );
        const index = buttons.indexOf(
          document.activeElement as HTMLButtonElement,
        );
        const step = event.key === "ArrowDown" ? 1 : -1;
        buttons[(index + step + buttons.length) % buttons.length]?.focus();
      } else if (menu.preserveFocus && event.key === "Enter") {
        event.preventDefault();
        event.stopImmediatePropagation();
        const item = menu.items[activeIndex];
        if (item && !item.disabled) {
          close();
          item.action();
        }
      } else if (event.key === "Tab") {
        close();
      }
    };
    const dismiss = () => {
      close();
    };
    window.addEventListener(MENU_OPEN_EVENT, dismiss);
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("scroll", dismiss, true);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener(MENU_OPEN_EVENT, dismiss);
    };
  }, [activeIndex, close, menu]);

  return createPortal(
    <div
      ref={ref}
      role="menu"
      className="context-menu-portal fixed z-[10050] min-w-44 max-h-[calc(100vh-16px)] overflow-y-auto bg-white dark:bg-slate-800 rounded-xl shadow-2xl border-2 border-slate-200 dark:border-slate-700 py-1.5"
      style={{ left: menu.x, top: menu.y }}
    >
      {menu.preserveFocus && (
        <span className="sr-only" aria-live="polite">
          {menu.items[activeIndex]?.label}
        </span>
      )}
      {menu.items.map((item, index) => (
        <button
          key={index}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          className={`w-full text-left px-4 py-2.5 text-sm font-medium flex items-center gap-3 disabled:opacity-40 ${menu.preserveFocus && activeIndex === index ? "bg-slate-100 dark:bg-slate-700 " : ""}${item.destructive ? "text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-900/30" : "text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"}`}
          onMouseDown={(event) => {
            if (menu.preserveFocus) event.preventDefault();
          }}
          onClick={() => {
            close();
            menu.returnFocus?.focus();
            item.action();
          }}
        >
          <span aria-hidden="true">
            <item.icon className="w-4 h-4 shrink-0" />
          </span>
          {item.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export async function copyText(text: string) {
  try {
    await writeClipboard(text);
  } catch (error) {
    logError("Failed to copy to clipboard", error);
    window.alert(i18n.t("context_menu.clipboard_failed"));
  }
}

async function writeClipboard(text: string) {
  if (isTauri()) await writeText(text);
  else await navigator.clipboard.writeText(text);
}

async function readClipboard() {
  return isTauri() ? readText() : navigator.clipboard.readText();
}

export function GlobalTextContextMenu() {
  const { t } = useTranslation();
  const [menu, setMenu] = useState<MenuState | null>(null);

  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      const target = event.target;
      if (!(target instanceof Element)) return;
      window.dispatchEvent(new Event(MENU_OPEN_EVENT));
      const input = target.closest("input, textarea");
      const textInput =
        input instanceof HTMLTextAreaElement ||
        (input instanceof HTMLInputElement &&
          ["text", "search", "url", "tel", "password"].includes(input.type))
          ? input
          : null;
      if (input && !textInput) {
        event.stopPropagation();
        return;
      }
      if (textInput?.disabled) {
        event.stopPropagation();
        return;
      }
      const selection = window.getSelection();
      const selectedText = selection?.toString() ?? "";
      const selectionInTarget =
        selectedText &&
        selection?.rangeCount &&
        selection.getRangeAt(0).intersectsNode(target);
      if (!textInput && !selectionInTarget) return;

      event.stopImmediatePropagation();
      const items: ContextMenuItem[] = [];
      if (textInput) {
        textInput.focus();
        window.dispatchEvent(
          new CustomEvent(TEXT_CONTEXT_MENU_OPEN, { detail: textInput }),
        );
        const start = textInput.selectionStart ?? 0;
        const end = textInput.selectionEnd ?? 0;
        const originalValue = textInput.value;
        const password =
          textInput instanceof HTMLInputElement &&
          textInput.type === "password";
        const restore = () => {
          textInput.focus();
          textInput.setSelectionRange(start, end);
        };
        const command = (name: string, value?: string) => {
          try {
            restore();
            // Preserve the browser's undo history for text editing.
            // eslint-disable-next-line @typescript-eslint/no-deprecated
            if (document.execCommand(name, false, value)) return;
          } catch (error) {
            logError("Failed to edit text", error);
          }
          window.alert(t("context_menu.operation_failed"));
        };
        const stillTargeted = () =>
          textInput.isConnected &&
          document.activeElement === textInput &&
          textInput.value === originalValue &&
          textInput.selectionStart === start &&
          textInput.selectionEnd === end;
        if (!textInput.readOnly) {
          items.push(
            {
              label: t("context_menu.undo"),
              icon: Undo2,
              action: () => {
                command("undo");
              },
            },
            {
              label: t("context_menu.redo"),
              icon: Redo2,
              action: () => {
                command("redo");
              },
            },
            {
              label: t("context_menu.cut"),
              icon: Scissors,
              disabled: password || start === end,
              action: () => {
                void (async () => {
                  try {
                    await writeClipboard(originalValue.slice(start, end));
                    if (!stillTargeted()) {
                      window.alert(t("context_menu.operation_failed"));
                      return;
                    }
                    command("insertText", "");
                  } catch (error) {
                    logError("Failed to cut to clipboard", error);
                    window.alert(t("context_menu.clipboard_failed"));
                  }
                })();
              },
            },
          );
        }
        items.push({
          label: t("context_menu.copy"),
          icon: Copy,
          disabled: password || start === end,
          action: () => {
            void copyText(originalValue.slice(start, end));
          },
        });
        if (!textInput.readOnly) {
          items.push({
            label: t("context_menu.paste"),
            icon: ClipboardPaste,
            action: () => {
              restore();
              void (async () => {
                try {
                  const text = await readClipboard();
                  if (!stillTargeted()) {
                    window.alert(t("context_menu.operation_failed"));
                    return;
                  }
                  command("insertText", text);
                } catch (error) {
                  logError("Failed to paste from clipboard", error);
                  window.alert(t("context_menu.clipboard_failed"));
                }
              })();
            },
          });
        }
        items.push({
          label: t("context_menu.select_all"),
          icon: TextSelect,
          action: () => {
            textInput.focus();
            textInput.select();
          },
        });
      } else {
        items.push({
          label: t("context_menu.copy"),
          icon: Copy,
          action: () => {
            void copyText(selectedText);
          },
        });
        items.push({
          label: t("context_menu.select_all"),
          icon: TextSelect,
          action: () => {
            const range = document.createRange();
            range.selectNodeContents(target);
            selection?.removeAllRanges();
            selection?.addRange(range);
          },
        });
      }
      const rect = target.getBoundingClientRect();
      setMenu({
        id: ++nextMenuId,
        x: event.clientX || rect.left,
        y: event.clientY || rect.bottom,
        items,
        returnFocus: document.activeElement as HTMLElement | null,
        preserveFocus: Boolean(textInput),
      });
    };
    window.addEventListener("contextmenu", onContextMenu, true);
    return () => {
      window.removeEventListener("contextmenu", onContextMenu, true);
    };
  }, [t]);

  return (
    menu && (
      <ContextMenu
        key={menu.id}
        menu={menu}
        close={() => {
          setMenu(null);
        }}
      />
    )
  );
}
