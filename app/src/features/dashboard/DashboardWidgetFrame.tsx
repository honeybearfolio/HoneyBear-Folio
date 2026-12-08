import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { GripVertical, SlidersHorizontal, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Account } from "../../api/types";
import type { DashboardTimeRange } from "./dashboard-constants";
import {
  DASHBOARD_COLUMNS,
  DASHBOARD_ROW_HEIGHT,
  minWidgetSize,
  WIDGET_TITLE_KEYS,
  type DashboardWidgetInstance,
  type WidgetFilter,
} from "./dashboard-layout";
import DashboardWidgetFilters from "./DashboardWidgetFilters";
import { useContextMenu } from "../../components/ui/ContextMenu";

const FILTER_POPOVER_WIDTH = 352;
const FILTER_POPOVER_GAP = 6;
const FILTER_POPOVER_MARGIN = 8;

interface FilterPopoverPlacement {
  left: number;
  width: number;
  maxHeight: number;
  top?: number;
  bottom?: number;
}

function placeFilterPopover(anchor: HTMLElement): FilterPopoverPlacement {
  const rect = anchor.getBoundingClientRect();
  const width = Math.min(
    FILTER_POPOVER_WIDTH,
    window.innerWidth - FILTER_POPOVER_MARGIN * 2,
  );
  let left = rect.left;
  if (left + width > window.innerWidth - FILTER_POPOVER_MARGIN) {
    left = window.innerWidth - FILTER_POPOVER_MARGIN - width;
  }
  if (left < FILTER_POPOVER_MARGIN) left = FILTER_POPOVER_MARGIN;

  const spaceBelow =
    window.innerHeight -
    rect.bottom -
    FILTER_POPOVER_GAP -
    FILTER_POPOVER_MARGIN;
  const spaceAbove = rect.top - FILTER_POPOVER_GAP - FILTER_POPOVER_MARGIN;
  const openUp = spaceBelow < 240 && spaceAbove > spaceBelow;
  const maxHeight = Math.min(
    480,
    Math.max(0, openUp ? spaceAbove : spaceBelow),
  );

  if (openUp) {
    return {
      left,
      width,
      maxHeight,
      bottom: window.innerHeight - rect.top + FILTER_POPOVER_GAP,
    };
  }
  return {
    left,
    width,
    maxHeight,
    top: rect.bottom + FILTER_POPOVER_GAP,
  };
}

function isPopoverExemptTarget(target: EventTarget | null) {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(".dashboard-filter-popover") ||
    target.closest(".custom-select-portal") ||
    target.closest("#datepicker-portal") ||
    target.closest(".react-datepicker") ||
    target.closest(".react-datepicker-popper"),
  );
}

interface DashboardWidgetFrameProps {
  widget: DashboardWidgetInstance;
  accounts: Account[];
  onMove: (x: number, y: number) => void;
  onResize: (w: number, h: number) => void;
  onRemove: () => void;
  onChangeFilters: (filters: WidgetFilter[]) => void;
  onChangeRange: (
    timeRange: DashboardTimeRange | null,
    customStartDate: string | null,
    customEndDate: string | null,
  ) => void;
  children: ReactNode;
}

export default function DashboardWidgetFrame({
  widget,
  accounts,
  onMove,
  onResize,
  onRemove,
  onChangeFilters,
  onChangeRange,
  children,
}: DashboardWidgetFrameProps) {
  const { t } = useTranslation();
  const { openMenu, menu } = useContextMenu();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [placement, setPlacement] = useState<FilterPopoverPlacement | null>(
    null,
  );
  const filtersButtonRef = useRef<HTMLButtonElement>(null);
  const title = t(WIDGET_TITLE_KEYS[widget.type]);
  const min = minWidgetSize(widget.type);
  const hasCustomSettings =
    widget.timeRange !== null || widget.filters.length > 0;

  useLayoutEffect(() => {
    if (!filtersOpen) return;
    const anchor = filtersButtonRef.current;
    if (!anchor) return;
    const place = () => {
      setPlacement(placeFilterPopover(anchor));
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [filtersOpen, widget.x, widget.y, widget.w, widget.h]);

  useEffect(() => {
    if (!filtersOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (filtersButtonRef.current?.contains(event.target as Node)) return;
      if (isPopoverExemptTarget(event.target)) return;
      setFiltersOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setFiltersOpen(false);
      filtersButtonRef.current?.focus();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [filtersOpen]);

  return (
    <div
      className="dashboard-widget-frame"
      tabIndex={0}
      onContextMenu={(event) => {
        openMenu(event, [
          {
            label: t("dashboard.filters"),
            icon: SlidersHorizontal,
            action: () => {
              setFiltersOpen(true);
            },
          },
          {
            label: t("dashboard.remove_widget"),
            icon: Trash2,
            destructive: true,
            action: onRemove,
          },
        ]);
      }}
    >
      {menu}
      <div className="dashboard-widget-toolbar">
        <div
          role="button"
          tabIndex={0}
          aria-label={`${t("dashboard.drag_handle")} ${title}`}
          className="dashboard-widget-handle"
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            const board = event.currentTarget.closest(".dashboard-board");
            if (!(board instanceof HTMLElement)) return;
            const colWidth = board.clientWidth / DASHBOARD_COLUMNS;
            const startX = event.clientX;
            const startY = event.clientY;
            const originX = widget.x;
            const originY = widget.y;
            const move = (pointer: PointerEvent) => {
              const dx = Math.round((pointer.clientX - startX) / colWidth);
              const dy = Math.round(
                (pointer.clientY - startY) / DASHBOARD_ROW_HEIGHT,
              );
              onMove(originX + dx, originY + dy);
            };
            const up = () => {
              window.removeEventListener("pointermove", move);
              window.removeEventListener("pointerup", up);
            };
            window.addEventListener("pointermove", move);
            window.addEventListener("pointerup", up);
          }}
          onKeyDown={(event) => {
            const stepX = event.shiftKey ? 0 : 1;
            const stepY = event.shiftKey ? 0 : 1;
            if (event.key === "ArrowRight") {
              event.preventDefault();
              if (event.shiftKey) onResize(widget.w + 1, widget.h);
              else onMove(widget.x + stepX, widget.y);
            } else if (event.key === "ArrowLeft") {
              event.preventDefault();
              if (event.shiftKey) onResize(widget.w - 1, widget.h);
              else onMove(widget.x - stepX, widget.y);
            } else if (event.key === "ArrowDown") {
              event.preventDefault();
              if (event.shiftKey) onResize(widget.w, widget.h + 1);
              else onMove(widget.x, widget.y + stepY);
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              if (event.shiftKey) onResize(widget.w, widget.h - 1);
              else onMove(widget.x, widget.y - stepY);
            }
          }}
        >
          <GripVertical className="w-4 h-4" aria-hidden="true" />
        </div>
        <button
          ref={filtersButtonRef}
          type="button"
          className={`dashboard-widget-icon-button${
            filtersOpen || hasCustomSettings
              ? " dashboard-widget-icon-button-active"
              : ""
          }`}
          aria-pressed={filtersOpen}
          aria-expanded={filtersOpen}
          aria-label={`${t("dashboard.filters")} ${title}`}
          onClick={() => {
            setFiltersOpen((open) => !open);
          }}
        >
          <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
          {hasCustomSettings && (
            <span className="dashboard-widget-filter-dot" aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          className="dashboard-widget-icon-button"
          aria-label={`${t("dashboard.remove_widget")} ${title}`}
          onClick={onRemove}
        >
          <Trash2 className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
      <div className="dashboard-widget-fill dashboard-widget-editing">
        {children}
      </div>
      {filtersOpen &&
        placement &&
        createPortal(
          <div
            role="dialog"
            aria-label={`${t("dashboard.filters")} ${title}`}
            className="dashboard-filter-popover"
            style={{
              left: placement.left,
              width: placement.width,
              maxHeight: placement.maxHeight,
              top: placement.top,
              bottom: placement.bottom,
            }}
          >
            <div className="dashboard-filter-popover-header">
              <span className="dashboard-filter-popover-title">{title}</span>
            </div>
            <DashboardWidgetFilters
              widget={widget}
              accounts={accounts}
              onChangeFilters={onChangeFilters}
              onChangeRange={onChangeRange}
            />
          </div>,
          document.body,
        )}
      <button
        type="button"
        className="dashboard-resize-handle"
        aria-label={`${t("dashboard.resize_widget")} ${title}`}
        onKeyDown={(event) => {
          if (event.key === "ArrowRight") onResize(widget.w + 1, widget.h);
          if (event.key === "ArrowLeft") {
            onResize(Math.max(min.w, widget.w - 1), widget.h);
          }
          if (event.key === "ArrowDown") onResize(widget.w, widget.h + 1);
          if (event.key === "ArrowUp") {
            onResize(widget.w, Math.max(min.h, widget.h - 1));
          }
        }}
        onPointerDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
          const handle = event.currentTarget;
          const board = handle.closest(".dashboard-board");
          if (!(board instanceof HTMLElement)) return;
          const colWidth = board.clientWidth / DASHBOARD_COLUMNS;
          const startX = event.clientX;
          const startY = event.clientY;
          const originW = widget.w;
          const originH = widget.h;
          const move = (pointer: PointerEvent) => {
            const dw = Math.round((pointer.clientX - startX) / colWidth);
            const dh = Math.round(
              (pointer.clientY - startY) / DASHBOARD_ROW_HEIGHT,
            );
            onResize(originW + dw, originH + dh);
          };
          const up = () => {
            handle.removeEventListener("pointermove", move);
            handle.removeEventListener("pointerup", up);
          };
          handle.setPointerCapture(event.pointerId);
          handle.addEventListener("pointermove", move);
          handle.addEventListener("pointerup", up);
        }}
      >
        <svg viewBox="0 0 16 16" className="w-4 h-4" aria-hidden="true">
          <path
            d="M6 14 L14 6 M9.5 14 L14 9.5 M13 14 L14 13"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </button>
    </div>
  );
}
