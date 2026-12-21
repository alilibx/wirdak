import type { PublicStatus } from "@convex/lib/publicStatus";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { t } from "../i18n/ar";
import { PublicStatusPage } from "./PublicStatusPage";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUv";

const STATUS: PublicStatus = {
  name: "ختمة العائلة",
  paused: false,
  archived: false,
  setupDone: true,
  day: {
    number: 12,
    cycle: 1,
    date: "2027-01-15",
    done: [1, 2, 7],
    total: 30,
    completed: false,
  },
  next: { number: 13, date: "2027-01-22" },
  dayAt: 0,
  completedDays: 11,
};

function answer(status: number, body: unknown) {
  const fetchMock = vi.fn(async () => Response.json(body, { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function open() {
  render(
    <MemoryRouter initialEntries={[`/s/${TOKEN}`]}>
      <Routes>
        <Route path="/s/:token" element={<PublicStatusPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PublicStatusPage", () => {
  it("asks the website's own endpoint and shows the day, nobody named", async () => {
    const fetchMock = answer(200, STATUS);
    open();
    expect(
      await screen.findByRole("heading", { level: 1, name: "ختمة العائلة" }),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(`/api/status?token=${TOKEN}`);
    expect(screen.getByText(t.rota.progress(3, 30))).toBeInTheDocument();
    const tiles = screen.getByRole("list", { name: t.rota.gridLabel });
    expect(tiles.children).toHaveLength(30);
    expect(
      screen.getByLabelText(t.rota.tileLabel(7, t.rota.legendDone)),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(t.rota.tileLabel(8, t.rota.legendUnread)),
    ).toBeInTheDocument();
    expect(
      screen.getByText(t.publicStatus.completedDays(11)),
    ).toBeInTheDocument();
    // No button, link or field: there is nothing to do here.
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("says a dead link is not working", async () => {
    answer(404, { error: "not_found" });
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      t.publicStatus.notFound,
    );
  });

  it("asks to wait when rate-limited", async () => {
    answer(429, { error: "rate_limited" });
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      t.publicStatus.rateLimited,
    );
  });

  it("treats an answer of the wrong shape as unavailable", async () => {
    answer(200, { name: 3 });
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      t.publicStatus.unavailable,
    );
  });

  it("says when the khatma is paused, or has not started", async () => {
    answer(200, { ...STATUS, paused: true, setupDone: false, day: null });
    open();
    expect(await screen.findByText(t.publicStatus.paused)).toBeInTheDocument();
    expect(screen.getByText(t.publicStatus.notStarted)).toBeInTheDocument();
  });
});
