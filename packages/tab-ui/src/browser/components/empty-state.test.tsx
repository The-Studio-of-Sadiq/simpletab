import { fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { EmptyState } from "./empty-state";

describe("EmptyState", () => {
  it("renders status message without a button when action props are omitted", () => {
    render(<EmptyState message="Nothing here yet." />);

    const status = screen.getByRole("status");
    expect(status.textContent).toBe("Nothing here yet.");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders a primary button and invokes onAction when clicked", () => {
    const onAction = vi.fn();
    render(
      <EmptyState
        message="Generate a draw first."
        actionLabel="Go to Draw"
        actionId="simpletab.draw.open"
        onAction={onAction}
      />,
    );

    expect(screen.getByRole("status").textContent).toBe("Generate a draw first.");
    const button = screen.getByRole("button", { name: "Go to Draw" });
    expect(button.getAttribute("data-action")).toBe("simpletab.draw.open");
    fireEvent.click(button);
    expect(onAction).toHaveBeenCalledTimes(1);
  });
});
