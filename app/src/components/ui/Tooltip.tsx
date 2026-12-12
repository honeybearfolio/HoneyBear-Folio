import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

interface TooltipProps {
  id: string;
  text: string;
  anchor: DOMRect;
}

export function Tooltip({ id, text, anchor }: TooltipProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
    placement: "above" | "below";
  } | null>(null);

  useLayoutEffect(() => {
    if (!ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const left = Math.round(
      Math.max(
        12,
        Math.min(
          anchor.left + anchor.width / 2 - rect.width / 2,
          window.innerWidth - rect.width - 12,
        ),
      ),
    );
    const spaceAbove = anchor.top - 12;
    const spaceBelow = window.innerHeight - anchor.bottom - 12;
    const placement =
      spaceAbove >= rect.height || spaceAbove >= spaceBelow ? "above" : "below";
    const requestedTop =
      placement === "above"
        ? anchor.top - rect.height - 10
        : anchor.bottom + 10;
    const top = Math.round(
      Math.max(
        12,
        Math.min(requestedTop, window.innerHeight - rect.height - 12),
      ),
    );
    setPosition({ left, top, placement });
  }, [anchor, text]);

  return createPortal(
    <div
      ref={ref}
      id={id}
      className="app-tooltip"
      role="tooltip"
      data-placement={position?.placement}
      style={{
        left: position?.left ?? anchor.left,
        top: position?.top ?? anchor.top,
        visibility: position ? "visible" : "hidden",
      }}
    >
      {text}
    </div>,
    document.body,
  );
}
