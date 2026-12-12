import { useEffect, useState } from "react";
import { Tooltip } from "./Tooltip";

const TOOLTIP_ID = "app-tooltip";
const ACTIVE_ATTRIBUTE = "data-hbf-tooltip-active";

export function GlobalTooltips() {
  const [tooltip, setTooltip] = useState<{
    text: string;
    anchor: DOMRect;
  } | null>(null);

  useEffect(() => {
    let active: {
      element: HTMLElement;
      title: string;
      addedLabel: boolean;
    } | null = null;
    let hovered: HTMLElement | null = null;
    let focused: HTMLElement | null = null;

    function findAnchor(target: EventTarget | null): HTMLElement | null {
      if (!(target instanceof Element)) return null;
      const element = target.closest(`[title], [${ACTIVE_ATTRIBUTE}]`);
      return element instanceof HTMLElement ? element : null;
    }

    function clear() {
      if (!active) return;
      const { element, title, addedLabel } = active;
      if (!element.hasAttribute("title")) element.setAttribute("title", title);
      if (addedLabel && element.getAttribute("aria-label") === title) {
        element.removeAttribute("aria-label");
      }
      element.removeAttribute(ACTIVE_ATTRIBUTE);
      const describedBy = (element.getAttribute("aria-describedby") ?? "")
        .split(/\s+/)
        .filter((id) => id && id !== TOOLTIP_ID);
      if (describedBy.length)
        element.setAttribute("aria-describedby", describedBy.join(" "));
      else element.removeAttribute("aria-describedby");
      active = null;
      setTooltip(null);
    }

    function show(element: HTMLElement | null) {
      if (active?.element === element) return;
      clear();
      const title = element?.getAttribute("title");
      if (!element || !title) return;
      const addedLabel =
        element.matches("button, a") &&
        !element.textContent?.trim() &&
        !element.hasAttribute("aria-label") &&
        !element.hasAttribute("aria-labelledby");
      active = { element, title, addedLabel };
      if (addedLabel) element.setAttribute("aria-label", title);
      element.removeAttribute("title");
      element.setAttribute(ACTIVE_ATTRIBUTE, "");
      const describedBy = element.getAttribute("aria-describedby");
      element.setAttribute(
        "aria-describedby",
        describedBy ? `${describedBy} ${TOOLTIP_ID}` : TOOLTIP_ID,
      );
      setTooltip({ text: title, anchor: element.getBoundingClientRect() });
    }

    function onMouseOver(event: MouseEvent) {
      hovered = findAnchor(event.target);
      show(hovered ?? focused);
    }
    function onMouseOut(event: MouseEvent) {
      hovered = findAnchor(event.relatedTarget);
      show(hovered ?? focused);
    }
    function onFocusIn(event: FocusEvent) {
      focused = findAnchor(event.target);
      show(focused ?? hovered);
    }
    function onFocusOut(event: FocusEvent) {
      focused = findAnchor(event.relatedTarget);
      show(focused ?? hovered);
    }
    function dismiss() {
      hovered = null;
      focused = null;
      clear();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") dismiss();
    }

    document.addEventListener("mouseover", onMouseOver);
    document.addEventListener("mouseout", onMouseOut);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("click", dismiss);
    document.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("mouseover", onMouseOver);
      document.removeEventListener("mouseout", onMouseOut);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("click", dismiss);
      document.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
      clear();
    };
  }, []);

  return tooltip && <Tooltip id={TOOLTIP_ID} {...tooltip} />;
}
