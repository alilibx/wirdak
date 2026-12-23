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
    readers: null,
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

  it("names each juz''s readers when the organizer turned names on", async () => {
    const readers = Array.from({ length: 30 }, (_, i) => ({
      juz: i + 1,
      names: i === 6 ? ["زينب", "ليلى"] : i === 7 ? [] : ["سعد"],
    }));
    answer(200, { ...STATUS, day: { ...STATUS.day!, readers } });
    open();
    expect(
      await screen.findByLabelText(
        t.rota.tileLabelNamed(7, "زينب وليلى", t.rota.legendDone),
      ),
    ).toHaveTextContent("زينب وليلى");
    // A juz' nobody reads today still shows, without a name.
    expect(
      screen.getByLabelText(t.rota.tileLabel(8, t.rota.legendUnread)),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows no names from an answer cached before names existed", async () => {
    const day: Record<string, unknown> = { ...STATUS.day };
    delete day["readers"];
    answer(200, { ...STATUS, day });
    open();
    expect(
      await screen.findByLabelText(t.rota.tileLabel(7, t.rota.legendDone)),
    ).toBeInTheDocument();
  });

  it("treats names of the wrong shape as unavailable", async () => {
    answer(200, { ...STATUS, day: { ...STATUS.day!, readers: [{ juz: 1 }] } });
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      t.publicStatus.unavailable,
    );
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
