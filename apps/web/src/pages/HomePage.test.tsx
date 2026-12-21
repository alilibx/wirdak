import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../i18n/ar";
import { HomePage } from "./HomePage";

const m = vi.hoisted(() => ({
  me: undefined as unknown,
  mine: undefined as unknown,
  settings: undefined as unknown,
  token: undefined as string | undefined,
  stored: null as string | null,
  clear: vi.fn(),
  openSheet: vi.fn(),
  flowClose: vi.fn(),
  listeners: new Set<() => void>(),
}));

/** Saves a new session as the app does: every page reading the token re-renders. */
function setToken(token: string) {
  m.token = token;
  m.stored = token;
  for (const listener of m.listeners) listener();
}

vi.mock("../lib/session", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useSessionToken: () =>
      useSyncExternalStore(
        (listener) => {
          m.listeners.add(listener);
          return () => m.listeners.delete(listener);
        },
        () => m.token,
      ),
    getSessionToken: () => m.stored,
    clearSessionToken: () => m.clear(),
  };
});
vi.mock("convex/react", async () => {
  const { getFunctionName } = await import("convex/server");
  return {
    useQuery: (ref: never) => {
      const name = getFunctionName(ref);
      if (name === "publicSettings:get") return m.settings;
      return name === "sessions:me" ? m.me : m.mine;
    },
  };
});

vi.mock("../features/help/helpUi", () => ({
  useHelpUi: () => ({ openSheet: m.openSheet }),
}));

// The reply card has its own tests (features/help).
vi.mock("../features/help/HelpReplyCard", () => ({
  HelpReplyCard: () => null,
}));

// The steps themselves have their own tests (features/verify); this stands in for them.
vi.mock("../features/verify/VerifySheet", async () => {
  const { useEffect, useState } = await import("react");
  return {
    useVerifyFlow: (o: {
      intent?: unknown;
      onVerified: () => void;
      startLabel?: string;
      phone?: boolean;
    }) => {
      // Saved progress resumes past the start, as the real hook does.
      const [step, setStep] = useState(() =>
        localStorage.getItem("wirdak.verify") ? "waiting" : "start",
      );
      // As the real flow does: `onVerified` once the step reaches "done", from an effect.
      const { onVerified } = o;
      useEffect(() => {
        if (step === "done") onVerified();
      }, [step, onVerified]);
      return {
        v: { step, reset: () => setStep("start") },
        close: m.flowClose,
        body: (
          <div
            data-testid="flow"
            data-intent={JSON.stringify(o.intent)}
            data-phone={String(o.phone)}
          >
            {step === "start" ? (
              <button onClick={() => setStep("waiting")}>{o.startLabel}</button>
            ) : (
              <>
                <p>step: {step}</p>
                <button
                  onClick={() => {
                    // The new session and the last step land together; the page reloads its data.
                    m.me = undefined;
                    m.mine = undefined;
                    setToken("fresh");
                    setStep("done");
                  }}
                >
                  verified
                </button>
              </>
            )}
          </div>
        ),
      };
    },
  };
});

const saveSignInProgress = () =>
  localStorage.setItem(
    "wirdak.verify",
    JSON.stringify({
      verificationId: "v1",
      secret: "sec",
      displayName: "أبو علي",
      expiresAt: Date.now() + 5 * 60_000,
      intent: { kind: "signin" },
    }),
  );

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

const renderHome = () =>
  render(
    <MemoryRouter>
      <HomePage />
    </MemoryRouter>,
  );

const card = (over: object = {}) => ({
  inviteCode: "AAA",
  name: "ختمة العائلة",
  createdAt: Date.UTC(2026, 9, 20, 12),
  schedule: "weekly",
  done: 12,
  holding: null,
  hasNote: false,
  peopleCount: null,
  ...over,
});

describe("HomePage", () => {
  beforeEach(() => {
    m.token = "tok";
    m.stored = "tok";
    m.clear.mockReset();
    m.me = { displayName: "أبو علي", maskedPhone: "x" };
    m.mine = [];
    m.settings = undefined;
    localStorage.clear();
  });

  it("is not blank while loading", () => {
    m.me = undefined;
    m.mine = undefined;
    renderHome();
    expect(screen.getByText("جارٍ التحميل")).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveAttribute("aria-busy", "true");
  });

  it("greets the person and shows a card per khatma", () => {
    m.mine = [
      card({ holding: 14 }),
      card({ inviteCode: "BBB", name: null, done: 0, schedule: "none" }),
    ];
    renderHome();
    expect(screen.getByText("السلام عليكم، أبو علي")).toBeInTheDocument();
    const links = screen.getAllByRole("link", { name: /ختمة/ });
    const first = links.find((l) => l.getAttribute("href") === "/j/AAA")!;
    expect(first).toHaveTextContent("ختمة العائلة");
    expect(first).toHaveTextContent("12 من 30 تمّت");
    expect(first).toHaveTextContent("أسبوعية");
    expect(first).toHaveTextContent("جزؤك: الجزء 14 «ربما»");
    expect(first).not.toHaveTextContent("·");
    const bar = within(first).getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "12");
    expect(bar).toHaveAttribute("aria-valuemax", "30");
    expect(bar).toHaveAccessibleName("تمّ 12 من 30 جزءاً");
    const second = links.find((l) => l.getAttribute("href") === "/j/BBB")!;
    expect(second).not.toHaveTextContent("جزؤك");
    expect(second).toHaveTextContent(/^ختمة .*أكتوبر/);
  });

  it("a rotating khatma's card says so, with today's count and no schedule", () => {
    m.mine = [card({ kind: "rota", done: 26, schedule: "none" })];
    renderHome();
    const link = screen
      .getAllByRole("link")
      .find((l) => l.getAttribute("href") === "/j/AAA")!;
    expect(link).toHaveTextContent("ختمة بالتناوب، 26 من 30 اليوم");
    expect(link).not.toHaveTextContent("تمّت");
    expect(link).not.toHaveTextContent("جزؤك");
    expect(within(link).getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "26",
    );
  });

  it("an organizer's card shows how many people are in it; a member's shows none", () => {
    m.mine = [
      card({ peopleCount: 3 }),
      card({ inviteCode: "BBB", peopleCount: null }),
      card({ inviteCode: "CCC", peopleCount: 1 }),
      card({ inviteCode: "DDD", peopleCount: 2 }),
      card({ inviteCode: "EEE", peopleCount: 11 }),
    ];
    renderHome();
    const cardOf = (code: string) =>
      screen
        .getAllByRole("link")
        .find((l) => l.getAttribute("href") === `/j/${code}`)!;
    expect(cardOf("AAA")).toHaveTextContent(t.home.peopleCount(3));
    expect(t.home.peopleCount(3)).toBe("3 أشخاص");
    expect(t.home.peopleCount(1)).toBe("شخص واحد");
    expect(t.home.peopleCount(2)).toBe("شخصان");
    expect(t.home.peopleCount(11)).toBe("11 شخصاً");
    expect(cardOf("BBB")).not.toHaveTextContent(/شخص|أشخاص/);
    expect(cardOf("CCC")).toHaveTextContent("شخص واحد");
    expect(cardOf("EEE")).toHaveTextContent("11 شخصاً");
  });

  it("home shows the new-message label", () => {
    m.mine = [
      card({ hasNote: true }),
      card({ inviteCode: "BBB", name: "ختمة الأصدقاء" }),
    ];
    renderHome();
    const withNote = screen
      .getAllByRole("link")
      .find((l) => l.getAttribute("href") === "/j/AAA")!;
    const without = screen
      .getAllByRole("link")
      .find((l) => l.getAttribute("href") === "/j/BBB")!;
    expect(withNote).toHaveTextContent("رسالة جديدة");
    expect(without).not.toHaveTextContent("رسالة جديدة");
  });

  describe("archived khatmas", () => {
    const archivedSection = () =>
      screen.getByText(t.home.archived).closest("details") as HTMLElement;

    it("lists them below the active ones in a collapsed «المؤرشفة» section", () => {
      m.mine = [
        card({ archived: true, inviteCode: "OLD", name: "ختمة قديمة" }),
        card(),
      ];
      renderHome();
      const section = archivedSection();
      expect(section).not.toHaveAttribute("open");
      const old = within(section)
        .getAllByRole("link", { hidden: true })
        .find((l) => l.getAttribute("href") === "/j/OLD");
      expect(old).toHaveTextContent("ختمة قديمة");
      // The active khatma is outside it, and comes first.
      const active = screen
        .getAllByRole("link")
        .find((l) => l.getAttribute("href") === "/j/AAA")!;
      expect(section).not.toContainElement(active);
      expect(
        active.compareDocumentPosition(section) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it("an archived card shows no note dot and no held juz'", () => {
      m.mine = [
        card({ archived: true, inviteCode: "OLD", hasNote: true, holding: 4 }),
      ];
      renderHome();
      const old = within(archivedSection())
        .getAllByRole("link", { hidden: true })
        .find((l) => l.getAttribute("href") === "/j/OLD")!;
      expect(old).not.toHaveTextContent("رسالة جديدة");
      expect(old).not.toHaveTextContent("جزؤك");
    });

    it("has no section when nothing is archived", () => {
      m.mine = [card()];
      renderHome();
      expect(screen.queryByText(t.home.archived)).toBeNull();
    });

    it("only archived khatmas: still the empty state", () => {
      m.mine = [card({ archived: true })];
      renderHome();
      expect(screen.getByText(/لا توجد ختمات بعد/)).toBeInTheDocument();
      expect(archivedSection()).toBeInTheDocument();
    });
  });

  it("signed in: leaves create, settings, and help to the bottom bar", () => {
    m.mine = [card()];
    renderHome();
    expect(screen.queryByRole("link", { name: /ابدأ ختمة جديدة/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "إعداداتي" })).toBeNull();
    expect(screen.queryByRole("button", { name: t.help.open })).toBeNull();
  });

  it("signed in with no khatmas: a kind empty state with the way to start one", () => {
    renderHome();
    expect(screen.getByText(/لا توجد ختمات بعد/)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: t.home.startNewPlain }),
    ).toHaveAttribute("href", "/new");
  });

  it("signed out: a short explanation and the WhatsApp sign-in, no create and no settings", () => {
    m.token = undefined;
    m.me = null;
    m.mine = [];
    renderHome();
    expect(screen.getByText(/وِردك يجمع أحبابك/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: t.home.signInWhatsApp }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /ابدأ ختمة جديدة/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "إعداداتي" })).toBeNull();
    expect(screen.queryByText(/السلام عليكم، /)).toBeNull();
  });

  it("signed out: opens the help sheet, with no screenshot", async () => {
    m.token = undefined;
    m.me = null;
    m.mine = [];
    renderHome();
    await userEvent.click(screen.getByRole("button", { name: t.help.open }));
    expect(m.openSheet).toHaveBeenCalledWith();
  });

  it("clears a stored token the server no longer knows, and shows signed out", () => {
    m.me = null;
    renderHome();
    expect(m.clear).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/وِردك يجمع أحبابك/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "إعداداتي" })).toBeNull();
  });

  it("does not clear a token that was replaced meanwhile", () => {
    m.me = null;
    m.stored = "newer";
    renderHome();
    expect(m.clear).not.toHaveBeenCalled();
  });

  it("does not clear anything while loading or when signed in", () => {
    m.me = undefined;
    m.mine = undefined;
    renderHome();
    expect(m.clear).not.toHaveBeenCalled();
  });

  describe("signing in, first", () => {
    beforeEach(() => {
      m.token = undefined;
      m.stored = null;
      m.me = null;
      m.mine = [];
      m.flowClose.mockReset();
    });

    it("signs in on the page itself, for any number, and stays here after", async () => {
      const user = userEvent.setup();
      const view = renderHome();
      expect(
        JSON.parse(screen.getByTestId("flow").dataset.intent ?? "null"),
      ).toEqual({ kind: "signin" });
      await user.click(
        screen.getByRole("button", { name: t.home.signInWhatsApp }),
      );
      // Past the start, the greeting makes way for the step.
      expect(screen.queryByText(/وِردك يجمع أحبابك/)).toBeNull();
      await user.click(screen.getByRole("button", { name: "verified" }));
      expect(screen.getByText("جارٍ التحميل")).toBeInTheDocument();
      m.me = { displayName: "أبو علي", maskedPhone: "+971 50 ••• 4567" };
      m.mine = [card()];
      view.rerender(
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>,
      );
      expect(screen.queryByTestId("flow")).toBeNull();
      expect(screen.getByText("السلام عليكم، أبو علي")).toBeInTheDocument();
      expect(screen.getByText("ختمة العائلة")).toBeInTheDocument();
    });

    it("keeps the steps on screen while the page reloads for the new session", async () => {
      const user = userEvent.setup();
      const view = renderHome();
      await user.click(
        screen.getByRole("button", { name: t.home.signInWhatsApp }),
      );
      m.token = "fresh";
      m.me = undefined;
      m.mine = undefined;
      view.rerender(
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>,
      );
      expect(screen.getByText("step: waiting")).toBeInTheDocument();
      expect(screen.queryByText("جارٍ التحميل")).toBeNull();
    });

    it("picks a sign-in back up after the tab reloads mid-verification", () => {
      saveSignInProgress();
      renderHome();
      expect(screen.getByText("step: waiting")).toBeInTheDocument();
    });

    it("«ابدأ من جديد» drops the attempt and goes back to the start", async () => {
      const user = userEvent.setup();
      renderHome();
      await user.click(
        screen.getByRole("button", { name: t.home.signInWhatsApp }),
      );
      await user.click(
        screen.getByRole("button", { name: t.home.signInAgain }),
      );
      expect(m.flowClose).toHaveBeenCalledTimes(1);
      expect(
        screen.getByRole("button", { name: t.home.signInWhatsApp }),
      ).toBeInTheDocument();
    });

    it("sends an unfinished take back to its khatma; an older tab's create stays here", () => {
      const landedOn = (intent: unknown, entries = ["/"]) => {
        localStorage.setItem(
          "wirdak.verify",
          JSON.stringify({
            verificationId: "v1",
            secret: "sec",
            displayName: "أبو علي",
            expiresAt: Date.now() + 5 * 60_000,
            intent,
          }),
        );
        const view = render(
          <MemoryRouter
            initialEntries={entries}
            initialIndex={entries.length - 1}
          >
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="*" element={<Where />} />
            </Routes>
          </MemoryRouter>,
        );
        const path =
          screen.queryByTestId("where")?.textContent ?? "stayed home";
        view.unmount();
        return path;
      };
      const take = { kind: "take", inviteCode: "Ab-1_z", juz: 3 };
      // Choosing home inside the app (not its first page) stays home.
      expect(landedOn(take, ["/j/Ab-1_z", "/"])).toBe("stayed home");
      expect(landedOn(take)).toBe("/j/Ab-1_z");
      expect(
        landedOn({ kind: "create", name: "ختمة", schedule: "daily" }),
      ).toBe("stayed home");
    });

    it("offers a typed number only while the admin setting is on", () => {
      const phoneOffered = () => {
        const view = renderHome();
        const offered = screen.getByTestId("flow").dataset.phone;
        view.unmount();
        return offered;
      };
      m.settings = undefined;
      expect(phoneOffered()).toBe("false");
      m.settings = { phoneSignInOn: false };
      expect(phoneOffered()).toBe("false");
      m.settings = { phoneSignInOn: true };
      expect(phoneOffered()).toBe("true");
    });

    it("is not offered when signed in", () => {
      m.token = "tok";
      m.me = { displayName: "أبو علي", maskedPhone: "x" };
      renderHome();
      expect(screen.queryByTestId("flow")).toBeNull();
    });
  });
});
