import {
  useLayoutEffect,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";

export interface AnchorCoords {
  x?: number;
  y?: number;
  top?: number;
  left?: number;
  right?: number;
  bottom?: number;
  width?: number;
  height?: number;
}

const GAP = 4;
const VIEWPORT_PAD = 8;
const FALLBACK_MENU_HEIGHT = 240;

export interface ViewportSize {
  width: number;
  height: number;
}

export function actionMenuStyle(
  coords: AnchorCoords,
  menuWidth: number,
  menuHeight: number,
  viewport: ViewportSize = {
    width: window.innerWidth,
    height: window.innerHeight,
  },
): CSSProperties {
  const isPoint = coords.x !== undefined;
  const anchorTop = isPoint ? (coords.y ?? 0) : (coords.top ?? 0);
  const anchorBottom = isPoint
    ? (coords.y ?? 0)
    : (coords.bottom ?? anchorTop + (coords.height ?? 0));
  const gap = isPoint ? 0 : 8;
  const spaceBelow = viewport.height - anchorBottom - gap;
  const spaceAbove = anchorTop - gap;
  const openUp = spaceBelow < menuHeight && spaceAbove > spaceBelow;
  const left = isPoint
    ? Math.min(
        Math.max(coords.x ?? 0, VIEWPORT_PAD),
        viewport.width - menuWidth - VIEWPORT_PAD,
      )
    : Math.min(
        Math.max((coords.right ?? 0) - menuWidth, VIEWPORT_PAD),
        viewport.width - menuWidth - VIEWPORT_PAD,
      );

  if (openUp) {
    return { bottom: viewport.height - anchorTop + gap, left };
  }
  return { top: anchorBottom + gap, left };
}

export function useFixedMenuPosition(
  open: boolean,
  anchorRef: RefObject<HTMLElement | null>,
  menuRef: RefObject<HTMLElement | null>,
  layoutKey: unknown = open,
  minWidth = 0,
): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({
    position: "fixed",
    zIndex: 10003,
  });

  useLayoutEffect(() => {
    if (!open) return;

    const place = () => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const measured = menuRef.current?.offsetHeight ?? 0;
      const menuHeight = measured > 0 ? measured : FALLBACK_MENU_HEIGHT;
      const spaceBelow = window.innerHeight - rect.bottom - VIEWPORT_PAD;
      const spaceAbove = rect.top - VIEWPORT_PAD;
      const openUp = spaceBelow < menuHeight && spaceAbove > spaceBelow;
      const available = Math.max(96, (openUp ? spaceAbove : spaceBelow) - GAP);
      const width = Math.max(rect.width, minWidth);
      const maxWidth = window.innerWidth - VIEWPORT_PAD * 2;
      const usedWidth = Math.min(width, maxWidth);
      const left = Math.min(
        Math.max(rect.left, VIEWPORT_PAD),
        window.innerWidth - usedWidth - VIEWPORT_PAD,
      );

      setStyle({
        position: "fixed",
        zIndex: 10003,
        left,
        ...(rect.width > 0 || minWidth > 0 ? { width: usedWidth } : {}),
        maxHeight: available,
        ...(openUp
          ? { top: "auto", bottom: window.innerHeight - rect.top + GAP }
          : { top: rect.bottom + GAP, bottom: "auto" }),
      });
    };

    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, anchorRef, menuRef, layoutKey, minWidth]);

  return style;
}
