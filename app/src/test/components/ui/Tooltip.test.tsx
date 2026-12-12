import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Tooltip } from "../../../components/ui/Tooltip";

describe("Tooltip", () => {
  afterEach(() => vi.restoreAllMocks());

  it("places the tooltip below an anchor near the top and keeps it in the viewport", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ width: 200, height: 40 }),
    );
    render(
      <Tooltip
        id="test-tooltip"
        text="Help"
        anchor={DOMRect.fromRect({ x: 0, y: 5, width: 20, height: 20 })}
      />,
    );
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveAttribute("data-placement", "below");
    expect(tooltip).toHaveStyle({ left: "12px", top: "35px" });
    expect(tooltip).toHaveClass("app-tooltip");
  });
});
