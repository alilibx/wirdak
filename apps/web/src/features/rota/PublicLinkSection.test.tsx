import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../../i18n/ar";
import { PublicLinkSection } from "./PublicLinkSection";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUv";

const m = vi.hoisted(() => ({
  link: undefined as unknown,
  fns: {} as Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("../../lib/session", () => ({
  useSessionToken: () => "tok",
  getSessionToken: () => "tok",
}));
vi.mock("convex/react", async () => {
  const { getFunctionName } = await import("convex/server");
  return {
    useQuery: () => m.link,
    useMutation: (ref: never) => {
      const name = getFunctionName(ref).split(":")[1] ?? "";
      m.fns[name] ??= vi.fn().mockResolvedValue({ ok: true, token: TOKEN });
      return m.fns[name];
    },
  };
});

beforeEach(() => {
  m.fns = {};
  m.link = { token: null, names: false };
});

function renderSection(archived = false) {
  render(<PublicLinkSection inviteCode="CODE" archived={archived} />);
}

describe("PublicLinkSection", () => {
  it("is off until turned on", async () => {
    const user = userEvent.setup();
    renderSection();
    expect(screen.queryByRole("textbox")).toBeNull();
    await user.click(
      screen.getByRole("button", { name: t.publicStatus.turnOn }),
    );
    expect(m.fns["setPublicLink"]).toHaveBeenCalledWith({
      sessionToken: "tok",
      inviteCode: "CODE",
      on: true,
    });
  });

  it("shows the link once on, and replaces or stops it", async () => {
    const user = userEvent.setup();
    m.link = { token: TOKEN, names: false };
    renderSection();
    expect(screen.getByLabelText(t.publicStatus.linkLabel)).toHaveValue(
      `${window.location.origin}/s/${TOKEN}`,
    );
    await user.click(
      screen.getByRole("button", { name: t.publicStatus.renew }),
    );
    expect(await screen.findByText(t.publicStatus.renewed)).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: t.publicStatus.turnOff }),
    );
    expect(m.fns["setPublicLink"]).toHaveBeenLastCalledWith({
      sessionToken: "tok",
      inviteCode: "CODE",
      on: false,
    });
    expect(
      await screen.findByText(t.publicStatus.turnedOff),
    ).toBeInTheDocument();
  });

  it("names the readers only once switched on", async () => {
    const user = userEvent.setup();
    m.link = { token: TOKEN, names: false };
    renderSection();
    expect(screen.getByText(t.publicStatus.hint)).toBeInTheDocument();
    const names = screen.getByRole("switch", { name: t.publicStatus.names });
    expect(names).toHaveAttribute("aria-checked", "false");
    await user.click(names);
    expect(m.fns["setPublicNames"]).toHaveBeenCalledWith({
      sessionToken: "tok",
      inviteCode: "CODE",
      on: true,
    });
    expect(await screen.findByText(t.publicStatus.namesOn)).toBeInTheDocument();
  });

  it("says the page names the readers while it does", () => {
    m.link = { token: TOKEN, names: true };
    renderSection();
    expect(screen.getByText(t.publicStatus.hintNames)).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: t.publicStatus.names }),
    ).toHaveAttribute("aria-checked", "true");
  });

  it("an archived khatma's names can be hidden but not shown", () => {
    m.link = { token: TOKEN, names: false };
    renderSection(true);
    expect(
      screen.getByRole("switch", { name: t.publicStatus.names }),
    ).toBeDisabled();
  });

  it("on an archived khatma only offers to turn the link off", () => {
    m.link = { token: TOKEN, names: false };
    renderSection(true);
    expect(
      screen.getByRole("button", { name: t.publicStatus.turnOff }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: t.publicStatus.renew }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: t.publicStatus.copy }),
    ).toBeNull();
  });

  it("shows nothing to someone without Settings", () => {
    m.link = null;
    const { container } = render(
      <PublicLinkSection inviteCode="CODE" archived={false} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
