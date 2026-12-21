import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConvexError } from "convex/values";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../i18n/ar";
import { CreatePage } from "./CreatePage";

const m = vi.hoisted(() => ({
  create: vi.fn(),
  capture: vi.fn(),
  token: undefined as string | undefined,
  me: { rotaAllowed: false } as { rotaAllowed: boolean } | null | undefined,
}));

vi.mock("posthog-js", () => ({ default: { capture: m.capture } }));
vi.mock("../lib/session", () => ({
  useSessionToken: () => m.token,
  getSessionToken: () => m.token ?? null,
  clearSessionToken: () => {
    m.token = undefined;
  },
}));
vi.mock("convex/react", () => ({
  useAction: () => m.create,
  useQuery: () => m.me,
}));

function Landing() {
  const location = useLocation();
  return (
    <p>
      {location.pathname} {JSON.stringify(location.state)}
    </p>
  );
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/new"]}>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/new" element={<CreatePage />} />
        <Route path="/j/:inviteCode" element={<Landing />} />
        <Route path="/new/rota" element={<Landing />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("CreatePage", () => {
  beforeEach(() => {
    m.create.mockReset();
    m.create.mockResolvedValue({ inviteCode: "NEWCODE" });
    m.capture.mockReset();
    m.token = "tok";
    m.me = { rotaAllowed: false };
    localStorage.clear();
  });

  it("signed out: goes to the home page, where signing in comes first", () => {
    m.token = undefined;
    renderPage();
    expect(screen.getByText(/^\/ /)).toBeInTheDocument();
    expect(screen.queryByLabelText(/اسم الختمة/)).toBeNull();
  });

  it("a dead token (signed out on the server): goes home to sign in", () => {
    m.me = null;
    renderPage();
    expect(screen.getByText(/^\/ /)).toBeInTheDocument();
  });

  it("offers exactly six schedules and no yearly, weekly by default", () => {
    renderPage();
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(6);
    expect(screen.getByRole("radio", { name: /أسبوعية/ })).toBeChecked();
    expect(screen.queryByText(/سنوية|سنة/)).not.toBeInTheDocument();
    expect(screen.getByText("نختم كل يوم")).toBeInTheDocument();
    expect(screen.getByText("الأكثر شيوعاً")).toBeInTheDocument();
    expect(screen.getByText("نقرأ على راحتنا")).toBeInTheDocument();
  });

  it("create with an empty name sends null, then goes to the new khatma", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText(/اسم الختمة/), "   ");
    await user.click(screen.getByRole("button", { name: "أنشئ الختمة" }));
    expect(m.create).toHaveBeenCalledWith({
      sessionToken: "tok",
      name: null,
      schedule: "weekly",
    });
    expect(await screen.findByText(/\/j\/NEWCODE/)).toHaveTextContent(
      '{"justCreated":true}',
    );
  });

  it("sends the trimmed name and the chosen schedule", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText(/اسم الختمة/), "  ختمة الأصدقاء ");
    await user.click(screen.getByRole("radio", { name: /يومية/ }));
    await user.click(screen.getByRole("button", { name: "أنشئ الختمة" }));
    expect(m.create).toHaveBeenCalledWith({
      sessionToken: "tok",
      name: "ختمة الأصدقاء",
      schedule: "daily",
    });
  });

  it("disables the button while creating and creates only once", async () => {
    let resolve: (v: { inviteCode: string }) => void = () => {};
    m.create.mockReturnValue(new Promise((r) => (resolve = r)));
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "أنشئ الختمة" }));
    const busy = screen.getByRole("button", { name: "جارٍ الإنشاء" });
    expect(busy).toBeDisabled();
    await user.click(busy);
    expect(m.create).toHaveBeenCalledTimes(1);
    resolve({ inviteCode: "X" });
    expect(await screen.findByText(/\/j\/X/)).toBeInTheDocument();
  });

  it("explains a rate limit kindly and stays on the page", async () => {
    m.create.mockRejectedValue(new ConvexError({ code: "rate_limited" }));
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "أنشئ الختمة" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "أنشأتَ ختمات كثيرة اليوم",
    );
    expect(screen.getByRole("button", { name: "أنشئ الختمة" })).toBeEnabled();
    expect(m.capture).toHaveBeenCalledWith("khatma_create_blocked", {
      kind: "pool",
      code: "rate_limited",
    });
    expect(m.capture).not.toHaveBeenCalledWith(
      "khatma_created",
      expect.anything(),
    );
  });

  it("shows the network copy when the call itself fails, and sends no blocked event", async () => {
    m.create.mockRejectedValue(new Error("offline"));
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "أنشئ الختمة" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("تعذّر الاتصال");
    expect(m.capture).not.toHaveBeenCalled();
  });

  it("a token that died meanwhile: clears it and goes home to sign in again", async () => {
    m.create.mockRejectedValueOnce(new ConvexError({ code: "not_signed_in" }));
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "أنشئ الختمة" }));
    expect(await screen.findByText(/^\/ /)).toBeInTheDocument();
    expect(m.token).toBeUndefined();
    expect(m.create).toHaveBeenCalledTimes(1);
    // Signing in again is not a blocked create.
    expect(m.capture).not.toHaveBeenCalledWith(
      "khatma_create_blocked",
      expect.anything(),
    );
  });

  it("shows the grace line under the schedule and follows the schedule", async () => {
    const user = userEvent.setup();
    renderPage();
    expect(
      screen.getByRole("button", { name: "مهلة كل جزء: يومان · تغيير" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /يومية/ }));
    expect(
      screen.getByRole("button", { name: "مهلة كل جزء: 6 ساعات · تغيير" }),
    ).toBeInTheDocument();
  });

  it("create sends grace only when edited", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "أنشئ الختمة" }));
    expect(m.create.mock.calls[0]?.[0]).not.toHaveProperty("grace");

    m.create.mockClear();
    cleanup();
    renderPage();
    await user.click(screen.getByRole("button", { name: /تغيير/ }));
    await user.click(screen.getByRole("button", { name: "أيام" }));
    const input = screen.getByRole("textbox", { name: "المدة" });
    await user.clear(input);
    await user.type(input, "3");
    await user.click(screen.getByRole("button", { name: "تمّ" }));
    await user.click(screen.getByRole("button", { name: "أنشئ الختمة" }));
    expect(m.create).toHaveBeenCalledWith({
      sessionToken: "tok",
      name: null,
      schedule: "weekly",
      grace: { value: 3, unit: "days" },
    });
  });

  it("an out-of-range grace blocks creating and explains why", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: /تغيير/ }));
    await user.click(screen.getByRole("button", { name: "دقائق" }));
    const input = screen.getByRole("textbox", { name: "المدة" });
    await user.clear(input);
    await user.type(input, "10");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "أنشئ الختمة" }));
    expect(m.create).not.toHaveBeenCalled();
  });

  it("the submit-time grace error goes away once the grace is corrected", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: /تغيير/ }));
    await user.click(screen.getByRole("button", { name: "دقائق" }));
    const input = screen.getByRole("textbox", { name: "المدة" });
    await user.clear(input);
    await user.type(input, "10");
    await user.click(screen.getByRole("button", { name: "أنشئ الختمة" }));
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    await user.clear(input);
    await user.type(input, "45");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  describe("the kind question", () => {
    it("is not asked when rota khatmas are closed to this person: the pool form is the page", () => {
      renderPage();
      expect(screen.queryByText(t.rota.rotaTitle)).toBeNull();
      expect(screen.queryByText(t.rota.typeQuestion)).toBeNull();
      expect(screen.getByLabelText(/اسم الختمة/)).toBeInTheDocument();
    });

    it("comes first, with rota chosen, then pool, and no form yet", () => {
      m.me = { rotaAllowed: true };
      renderPage();
      expect(
        screen.getByRole("group", { name: t.rota.typeQuestion }),
      ).toBeInTheDocument();
      const radios = screen.getAllByRole("radio");
      expect(radios).toHaveLength(2);
      expect(radios[0]).toHaveAccessibleName(new RegExp(t.rota.rotaTitle));
      expect(radios[0]).toBeChecked();
      expect(radios[1]).toHaveAccessibleName(new RegExp(t.rota.poolTitle));
      expect(radios[1]).not.toBeChecked();
      expect(screen.queryByLabelText(/اسم الختمة/)).toBeNull();
    });

    it("«التالي» with rota chosen goes to the rota screens", async () => {
      m.me = { rotaAllowed: true };
      const user = userEvent.setup();
      renderPage();
      await user.click(screen.getByRole("button", { name: t.rota.next }));
      expect(await screen.findByText(/\/new\/rota/)).toBeInTheDocument();
    });

    it("«ختمة بالحجز» then «التالي» opens today's pool form unchanged", async () => {
      m.me = { rotaAllowed: true };
      const user = userEvent.setup();
      renderPage();
      await user.click(
        screen.getByRole("radio", { name: new RegExp(t.rota.poolTitle) }),
      );
      await user.click(screen.getByRole("button", { name: t.rota.next }));
      expect(screen.getAllByRole("radio")).toHaveLength(6);
      await user.click(screen.getByRole("button", { name: "أنشئ الختمة" }));
      expect(m.create).toHaveBeenCalledWith({
        sessionToken: "tok",
        name: null,
        schedule: "weekly",
      });
    });

    it("waits for the answer, rather than flashing the form", () => {
      m.me = undefined;
      renderPage();
      expect(screen.queryByLabelText(/اسم الختمة/)).toBeNull();
      expect(screen.queryByText(t.rota.typeQuestion)).toBeNull();
    });
  });
});
