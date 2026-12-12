import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GlobalTooltips } from "../../../components/ui/GlobalTooltips";

describe("GlobalTooltips", () => {
  it("shows a themed tooltip for a nested hover and restores the native title", () => {
    render(
      <>
        <button title="Edit" aria-describedby="existing">
          <span>Edit item</span>
        </button>
        <GlobalTooltips />
      </>,
    );
    const button = screen.getByRole("button");
    const child = screen.getByText("Edit item");
    fireEvent.mouseOver(child);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Edit");
    expect(button).toHaveAttribute("aria-describedby", "existing app-tooltip");
    expect(button).not.toHaveAttribute("title");
    fireEvent.mouseOut(child, { relatedTarget: button });
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.mouseOut(button, { relatedTarget: document.body });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(button).toHaveAttribute("title", "Edit");
    expect(button).toHaveAttribute("aria-describedby", "existing");
  });

  it("supports keyboard focus, escape, and title-only accessible names", () => {
    render(
      <>
        <button title="Delete">
          <svg aria-hidden="true" />
        </button>
        <GlobalTooltips />
      </>,
    );
    const button = screen.getByRole("button", { name: "Delete" });
    fireEvent.focusIn(button);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Delete");
    expect(button).toHaveAccessibleName("Delete");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(button).toHaveAttribute("title", "Delete");
    expect(button).not.toHaveAttribute("aria-label");
  });

  it("keeps the tooltip visible while the trigger remains focused or hovered", () => {
    render(
      <>
        <button title="Edit">Action</button>
        <GlobalTooltips />
      </>,
    );
    const button = screen.getByRole("button");
    fireEvent.focusIn(button);
    fireEvent.mouseOver(button);
    fireEvent.mouseOut(button, { relatedTarget: document.body });
    expect(screen.getByRole("tooltip")).toHaveTextContent("Edit");
    fireEvent.focusOut(button, { relatedTarget: document.body });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("does not restore a stale title when the title changes while open", () => {
    const { rerender } = render(
      <>
        <button title="Before">Action</button>
        <GlobalTooltips />
      </>,
    );
    const button = screen.getByRole("button");
    fireEvent.mouseOver(button);
    rerender(
      <>
        <button title="After">Action</button>
        <GlobalTooltips />
      </>,
    );
    fireEvent.mouseOut(button, { relatedTarget: document.body });
    expect(button).toHaveAttribute("title", "After");
  });
});
