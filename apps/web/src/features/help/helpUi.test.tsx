import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HelpProvider, useHelpUi } from "./helpUi";
import { useHelpDeepLink } from "./useHelpDeepLink";

const m = vi.hoisted(() => ({ sheets: [] as unknown[] }));
vi.mock("./HelpSheet", () => ({
  HelpSheet: (props: { requestId: string | null; screenshot: Blob | null }) => {
    m.sheets.push(props);
    return (
      <div role="dialog" aria-label="help-sheet">
        {props.requestId ?? "new"}
      </div>
    );
  },
}));

beforeEach(() => {
  m.sheets = [];
  window.history.replaceState(null, "", "/");
});

function Opener() {
  const { openSheet } = useHelpUi();
  return (
    <button type="button" onClick={() => openSheet()}>
      open
    </button>
  );
}

function DeepLink() {
  useHelpDeepLink();
  return null;
}

describe("help sheet", () => {
  it("opens a new request with no screenshot", async () => {
    render(
      <MemoryRouter>
        <HelpProvider>
          <Opener />
        </HelpProvider>
      </MemoryRouter>,
    );
    expect(
      screen.queryByRole("dialog", { name: "help-sheet" }),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "open" }));
    expect(
      await screen.findByRole("dialog", { name: "help-sheet" }),
    ).toHaveTextContent("new");
    expect(m.sheets.at(-1)).toMatchObject({
      requestId: null,
      screenshot: null,
    });
  });

  it("opens the conversation from ?help= and drops the query", async () => {
    window.history.replaceState(null, "", "/?help=r42");
    await act(async () => {
      render(
        <MemoryRouter>
          <HelpProvider>
            <DeepLink />
          </HelpProvider>
        </MemoryRouter>,
      );
    });
    expect(
      screen.getByRole("dialog", { name: "help-sheet" }),
    ).toHaveTextContent("r42");
    expect(window.location.search).toBe("");
  });
});
