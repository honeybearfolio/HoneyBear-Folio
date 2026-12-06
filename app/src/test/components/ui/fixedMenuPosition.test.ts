import { describe, expect, it } from "vitest";
import { actionMenuStyle } from "../../../components/ui/fixedMenuPosition";

const viewport = { width: 1000, height: 800 };

describe("actionMenuStyle", () => {
  it("places the menu below the anchor when there is room", () => {
    const style = actionMenuStyle(
      { top: 100, bottom: 128, right: 400, height: 28 },
      176,
      112,
      viewport,
    );

    expect(style.top).toBe(136);
    expect(style.bottom).toBeUndefined();
    expect(style.left).toBe(224);
  });

  it("places the menu above the anchor when the row is at the bottom", () => {
    const style = actionMenuStyle(
      { top: 740, bottom: 768, right: 400, height: 28 },
      176,
      112,
      viewport,
    );

    expect(style.bottom).toBe(800 - 740 + 8);
    expect(style.top).toBeUndefined();
  });

  it("places a cursor menu above the click when it would leave the viewport", () => {
    const style = actionMenuStyle({ x: 900, y: 780 }, 176, 112, viewport);

    expect(style.bottom).toBe(800 - 780);
    expect(style.left).toBe(1000 - 176 - 8);
  });
});
