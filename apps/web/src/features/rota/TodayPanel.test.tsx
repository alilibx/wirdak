import type { Id } from "@convex/_generated/dataModel";
import type { TodayView } from "@convex/lib/rotaOps";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../../i18n/ar";
import { waLink } from "../../lib/whatsapp";
import { GRID_NAMES_KEY, TodayPanel, type Tile } from "./TodayPanel";

vi.mock("../../lib/session", () => ({
  useSessionToken: () => "tok",
  getSessionToken: () => "tok",
}));
vi.mock("convex/react", () => ({
  useMutation: () => vi.fn().mockResolvedValue({ ok: true }),
}));

const pid = (id: string) => id as Id<"rotaParticipants">;

/** Juz' `juz`, read by Saad alone and not done yet. */
function tile(juz: number, more: Partial<Tile> = {}): Tile {
  return {
    readId: `r${juz}` as Id<"rotaReads">,
    juz,
    state: "unread",
    holderName: "سعد",
    readerName: "سعد",
    readerId: pid("p1"),
    givenAway: false,
    answer: "none",
    partnerId: null,
    partnerName: null,
    partnerAnswer: null,
    doneByName: null,
    notJoined: [],
    names: ["سعد"],
    ...more,
  };
}

const JOIN_LINK = "https://wa.me/971500000000?text=JOIN";

function makeView(tiles: Tile[]): TodayView {
  return {
    day: {
      number: 4,
      cycle: 1,
      date: "2026-11-09",
      doneCount: tiles.filter((x) => x.state === "done").length,
      completedAt: null,
    },
    next: { number: 5, date: "2026-11-10" },
    paused: false,
    archived: false,
    setupDone: true,
    dayAt: 480,
    timeZone: "UTC",
    join: { title: "ختمة العائلة", daysKind: "daily", joinLink: JOIN_LINK },
    tiles,
    participants: [
      { id: pid("p1"), name: "سعد", isMe: false, doneToday: false },
      { id: pid("p9"), name: "ليلى", isMe: false, doneToday: false },
    ],
  };
}

function renderPanel(view: TodayView) {
  return render(
    <TodayPanel
      inviteCode="CODE"
      view={view}
      dayAt={480}
      timeZone="UTC"
      canStart
    />,
  );
}

const shared = { partnerId: pid("p9"), partnerName: "ليلى" };

const saad = {
  id: pid("p1"),
  name: "سعد",
  phone: "+971 50 111 2233",
};
const layla = { id: pid("p9"), name: "ليلى", phone: null };

/** Opens juz' `juz`'s sheet from its not-joined tile. */
async function openNotJoined(juz: number) {
  await userEvent.setup().click(
    screen.getByRole("button", {
      name: t.rota.tileLabel(juz, t.rota.legendNotJoined),
    }),
  );
  return screen.getByRole("dialog", { name: t.rota.unreadTitle(juz) });
}

beforeEach(() => {
  localStorage.clear();
});

describe("TodayPanel", () => {
  it("the grid's switch names each juz''s readers, and the device remembers it", async () => {
    const view = makeView([
      tile(5, { ...shared, names: ["سعد", "ليلى"] }),
      tile(6, { state: "done", answer: null }),
    ]);
    const { unmount } = renderPanel(view);
    const user = userEvent.setup();
    const names = screen.getByRole("switch", { name: t.rota.gridNames });
    expect(names).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByText("سعد وليلى")).toBeNull();

    await user.click(names);
    expect(names).toHaveAttribute("aria-checked", "true");
    expect(
      screen.getByRole("button", {
        name: t.rota.tileLabelNamed(5, "سعد وليلى", t.rota.legendUnread),
      }),
    ).toHaveTextContent("سعد وليلى");
    expect(
      screen.getByRole("button", {
        name: t.rota.tileLabelNamed(6, "سعد", t.rota.legendDone),
      }),
    ).toBeInTheDocument();
    expect(localStorage.getItem(GRID_NAMES_KEY)).toBe("1");

    unmount();
    renderPanel(view);
    expect(
      screen.getByRole("switch", { name: t.rota.gridNames }),
    ).toHaveAttribute("aria-checked", "true");
  });

  it("a shared tile's sheet shows both readers and answers", async () => {
    renderPanel(
      makeView([
        tile(5, { ...shared, answer: "none", partnerAnswer: "notYet" }),
      ]),
    );
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", {
        name: t.rota.tileLabel(5, t.rota.legendUnread),
      }),
    );
    const sheet = screen.getByRole("dialog", { name: t.rota.unreadTitle(5) });
    expect(
      within(sheet).getByText(t.rota.holders("سعد", "ليلى")),
    ).toBeVisible();
    expect(within(sheet).getByText("سعد: لم يردّ")).toBeVisible();
    expect(within(sheet).getByText("ليلى: ليس بعد")).toBeVisible();
  });

  it("a done shared tile says who finished it", async () => {
    renderPanel(
      makeView([
        tile(5, {
          ...shared,
          state: "done",
          answer: null,
          doneByName: "ليلى",
        }),
      ]),
    );
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", {
        name: t.rota.tileLabel(5, t.rota.legendDone),
      }),
    );
    const sheet = screen.getByRole("dialog", { name: t.rota.doneTitle(5) });
    expect(
      within(sheet).getByText(t.rota.holders("سعد", "ليلى")),
    ).toBeVisible();
    expect(within(sheet).getByText(t.rota.doneBy("ليلى"))).toBeVisible();
    // Not Saad's alone, as an unshared juz' would say.
    expect(within(sheet).queryByText(t.rota.readBy("سعد"))).toBeNull();
  });

  it("a done shared juz' an organizer marked names nobody as finishing it", async () => {
    renderPanel(
      makeView([tile(5, { ...shared, state: "done", answer: null })]),
    );
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", {
        name: t.rota.tileLabel(5, t.rota.legendDone),
      }),
    );
    const sheet = screen.getByRole("dialog", { name: t.rota.doneTitle(5) });
    expect(
      within(sheet).getByText(t.rota.holders("سعد", "ليلى")),
    ).toBeVisible();
    expect(within(sheet).queryByText(/أتمّه/)).toBeNull();
  });

  it("an unshared tile's sheet is as before", async () => {
    renderPanel(makeView([tile(5)]));
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", {
        name: t.rota.tileLabel(5, t.rota.legendUnread),
      }),
    );
    const sheet = screen.getByRole("dialog", { name: t.rota.unreadTitle(5) });
    expect(within(sheet).getByText(t.rota.holder("سعد"))).toBeVisible();
    expect(within(sheet).getByText(t.rota.answerNone)).toBeVisible();
  });

  it("the legend has the four states, «لم ينضمّ» among them", () => {
    renderPanel(makeView([tile(5)]));
    const legend = within(
      screen.getByRole("region", { name: t.rota.gridLabel }),
    ).getAllByRole("listitem");
    expect(legend.map((item) => item.textContent)).toEqual([
      t.rota.legendUnread,
      t.rota.legendNotJoined,
      t.rota.legendReassigned,
      t.rota.legendDone,
    ]);
  });

  it("a not-joined tile says so, and its sheet sends the join message in WhatsApp", async () => {
    renderPanel(
      makeView([
        tile(5, { state: "notJoined", answer: null, notJoined: [saad] }),
      ]),
    );
    const sheet = await openNotJoined(5);
    expect(within(sheet).getByText(t.rota.notJoinedYet(["سعد"]))).toBeVisible();
    const send = within(sheet).getByRole("link", {
      name: t.rota.sendJoinTo("سعد"),
    });
    expect(send).toHaveAttribute(
      "href",
      waLink(
        "971501112233",
        t.rota.shareMessage("ختمة العائلة", JOIN_LINK, "daily"),
      ),
    );
    expect(send).toHaveAttribute("target", "_blank");
    // Every other action stays.
    expect(
      within(sheet).getByRole("button", { name: t.rota.assign }),
    ).toBeVisible();
    expect(
      within(sheet).getByRole("button", { name: t.rota.markDone }),
    ).toBeVisible();
  });

  it("a not-joined juz' given to someone else names its reader now", async () => {
    renderPanel(
      makeView([
        tile(5, {
          state: "notJoined",
          answer: null,
          readerName: "ليلى",
          readerId: pid("p9"),
          givenAway: true,
          notJoined: [layla],
        }),
      ]),
    );
    const sheet = await openNotJoined(5);
    expect(within(sheet).getByText(t.rota.holder("سعد"))).toBeVisible();
    expect(within(sheet).getByText(t.rota.readerNow("ليلى"))).toBeVisible();
    expect(
      within(sheet).getByText(t.rota.notJoinedYet(["ليلى"])),
    ).toBeVisible();
  });

  it("a not-joined juz' given to someone of the same name still names its reader now", async () => {
    renderPanel(
      makeView([
        tile(5, {
          state: "notJoined",
          answer: null,
          readerId: pid("p8"),
          givenAway: true,
          notJoined: [{ ...layla, id: pid("p8"), name: "سعد" }],
        }),
      ]),
    );
    const sheet = await openNotJoined(5);
    expect(within(sheet).getByText(t.rota.readerNow("سعد"))).toBeVisible();
  });

  it("names both readers of a shared juz', with a button only for the one with a number", async () => {
    renderPanel(
      makeView([
        tile(5, {
          ...shared,
          state: "notJoined",
          answer: null,
          partnerAnswer: null,
          notJoined: [saad, layla],
        }),
      ]),
    );
    const sheet = await openNotJoined(5);
    expect(
      within(sheet).getByText(t.rota.notJoinedYet(["سعد", "ليلى"])),
    ).toBeVisible();
    expect(within(sheet).getAllByRole("link")).toHaveLength(1);
    expect(
      within(sheet).getByRole("link", { name: t.rota.sendJoinTo("سعد") }),
    ).toBeVisible();
  });

  it("with no join link, the sheet only says who hasn't joined", async () => {
    const view = makeView([
      tile(5, { state: "notJoined", answer: null, notJoined: [saad] }),
    ]);
    renderPanel({ ...view, join: { ...view.join, joinLink: null } });
    const sheet = await openNotJoined(5);
    expect(within(sheet).getByText(t.rota.notJoinedYet(["سعد"]))).toBeVisible();
    expect(within(sheet).queryByRole("link")).toBeNull();
  });
});
