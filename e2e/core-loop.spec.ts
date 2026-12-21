import { expect } from "@playwright/test";
import { t } from "../apps/web/src/i18n/ar";
import {
  blockExternal,
  dismissPushPrompt,
  newPerson,
  randomPhone,
  test,
  verifyInSheet,
  choosePool,
  signInOnHome,
} from "./support";

const KHATMA_NAME = "ختمة الأسرة";
const SECOND_NAME = "ختمة الأصدقاء";

// The core loop on every project's device: A starts a khatma, takes and finishes a juz', takes another;
// B follows A's invite, verifies (surviving a tab reload mid-way), and takes one. B must see
// A's name on a "reading" tile only. Then A starts a second khatma from the bottom bar and
// switches back to the first with the switch-khatma sheet.
test("core loop: create, take, finish, invite, join, switch", async ({
  page,
  browser,
}) => {
  const aName = `علي ${Math.floor(Math.random() * 1e6)}`;
  const bName = `سارة ${Math.floor(Math.random() * 1e6)}`;
  await blockExternal(page.context());

  // --- Person A: sign in, create a weekly khatma --------------------------------------------
  await signInOnHome(page, aName, randomPhone());
  await page.getByRole("link", { name: t.home.startNewPlain }).click();
  await choosePool(page);
  await expect(
    page.getByRole("heading", { level: 1, name: t.pages.create }),
  ).toBeVisible();
  await page.getByLabel(new RegExp(t.create.nameLabel)).fill(KHATMA_NAME);
  await expect(
    page.getByRole("radio", { name: new RegExp(t.schedules.weekly) }),
  ).toBeChecked();
  await page.getByRole("button", { name: t.create.submit }).click();

  // Created: the invite sheet opens with A's own link.
  const invite = page.getByRole("dialog", { name: t.share.createdTitle });
  await expect(invite).toBeVisible();
  const inviteText = await invite.getByText(/\/j\//).innerText();
  const inviteUrl = inviteText.match(/https?:\/\/\S+/)?.[0];
  expect(inviteUrl).toBeDefined();
  await invite.getByRole("button", { name: t.share.done }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: KHATMA_NAME }),
  ).toBeVisible();

  // --- Person A: take the suggested juz', finish it ------------------------------------------
  await page.getByRole("button", { name: t.card.take }).click();
  const takeSheet = page.getByRole("dialog");
  // On a shared phone the sheet says whose account takes the juz'.
  await expect(takeSheet).toContainText(t.take.as(aName));
  await expect(
    takeSheet.getByRole("button", { name: t.take.notYou(aName) }),
  ).toBeVisible();
  await takeSheet.getByRole("button", { name: t.take.confirm }).click();
  await expect(page.getByText(t.card.held)).toBeVisible();
  // The first juz' in a browser offers push once; the answer is "not now".
  await dismissPushPrompt(page);
  // The grid lives on its own tab.
  await page.getByRole("tab", { name: t.nav.tabs.pool }).click();
  const mine = page.getByRole("button", { name: new RegExp(t.tile.mine) });
  await expect(mine).toHaveCount(1);
  const firstJuzLabel = (await mine.getAttribute("aria-label")) ?? "";

  await page.getByRole("tab", { name: t.nav.tabs.mine }).click();
  await page.getByRole("button", { name: t.card.finish }).click();
  await expect(page.getByText(t.toast.finished)).toBeVisible();
  await expect(page.getByText(t.card.held)).toBeHidden();
  const doneName = firstJuzLabel.replace(t.tile.mine, t.tile.doneWord);
  await page.getByRole("tab", { name: t.nav.tabs.pool }).click();
  await expect(
    page.getByRole("button", { name: doneName, exact: true }),
  ).toBeDisabled();
  // A done tile never shows a name, A's own included.
  expect(doneName).not.toContain(aName);

  // Take a second juz' so a "reading" tile with A's name exists when B looks.
  await page.getByRole("tab", { name: t.nav.tabs.mine }).click();
  await page.getByRole("button", { name: t.card.take }).click();
  await takeSheet.getByRole("button", { name: t.take.confirm }).click();
  await expect(page.getByText(t.card.held)).toBeVisible();

  // --- Person B: a second, clean browser context ---------------------------------------------
  const { context: bContext, page: b } = await newPerson(browser);
  try {
    // B is on the same kind of device as A.
    expect(b.viewportSize()).toEqual(page.viewportSize());
    await b.goto(inviteUrl ?? "");

    // "دعاك <A's name>": the invitation names its sender.
    await expect(b.getByRole("note")).toContainText(t.khatma.invited(aName));

    // Signed out: tapping take opens verification, then the take sheet for the same juz'.
    // The tab reloads while B is in WhatsApp (phones discard background tabs); the sheet
    // comes back on its own and carries on.
    await b.getByRole("button", { name: t.card.take }).click();
    await verifyInSheet(b, bName, randomPhone(), async () => {
      await b.reload();
      await expect(
        b.getByRole("dialog", { name: t.verify.beforeTake }),
      ).toBeVisible();
      await expect(
        b.getByRole("heading", { name: t.verify.waitingTitle }),
      ).toBeVisible();
    });
    await b
      .getByRole("dialog")
      .getByRole("button", { name: t.take.confirm })
      .click();
    await expect(b.getByText(t.card.held)).toBeVisible();
    await dismissPushPrompt(b);
    // B is a member now: the page has tabs, and the grid is on its own.
    await b.getByRole("tab", { name: t.nav.tabs.pool }).click();

    // B sees A's name on exactly one tile: the one A is reading. Never on a done tile.
    const tiles = b.getByRole("button", {
      name: new RegExp(`^${t.tile.juz("")}`),
    });
    await expect(tiles).toHaveCount(30);
    const withA = tiles.filter({ hasText: aName });
    await expect(withA).toHaveCount(1);
    await expect(withA).toHaveAccessibleName(
      new RegExp(`${t.tile.reading}.*${aName}`),
    );
    await expect(withA).toBeDisabled();

    const done = tiles.filter({ has: b.getByText(t.tile.done) });
    await expect(done).toHaveCount(1);
    await expect(done).not.toContainText(aName);
    await expect(done).toHaveAccessibleName(doneName);

    // Nobody sees their own name on their own tile: B's tile says "you are reading it".
    await expect(
      b.getByRole("button", { name: new RegExp(t.tile.mine) }),
    ).toHaveCount(1);
  } finally {
    await bContext.close();
  }

  // --- Person A: the bottom bar, a second khatma, and switching back -------------------------
  const bar = page.getByRole("navigation", { name: t.nav.label });
  await expect(bar).toBeVisible();
  await bar.getByRole("link", { name: t.nav.create }).click();
  await choosePool(page);
  await page.getByLabel(new RegExp(t.create.nameLabel)).fill(SECOND_NAME);
  await page.getByRole("button", { name: t.create.submit }).click();
  await page
    .getByRole("dialog", { name: t.share.createdTitle })
    .getByRole("button", { name: t.share.done })
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: SECOND_NAME }),
  ).toBeVisible();

  await page.getByRole("button", { name: t.nav.switchKhatma }).click();
  await page
    .getByRole("dialog", { name: t.nav.switchTitle })
    .getByRole("link", { name: new RegExp(KHATMA_NAME) })
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: KHATMA_NAME }),
  ).toBeVisible();

  // At a very large phone text size nothing runs off the screen: the page never scrolls
  // sideways, and no tab, bar label or the switch button is cut off. Measured in the real
  // font: a system fallback has other widths, so first make sure Readex Pro is in use.
  await page.addStyleTag({ content: "html { font-size: 225% !important; }" });
  await expect
    .poll(() =>
      page.evaluate(async () => {
        await document.fonts.ready;
        return [...document.fonts].some(
          (face) =>
            face.family.includes("Readex Pro") && face.status === "loaded",
        );
      }),
    )
    .toBe(true);
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    const clipped = [
      ...document.querySelectorAll('[role="tab"], nav a, main h1 + button'),
    ]
      .filter((el) => {
        const box = el.getBoundingClientRect();
        return (
          box.left < -1 ||
          box.right > root.clientWidth + 1 ||
          el.scrollWidth > el.clientWidth + 1
        );
      })
      .map((el) => el.textContent);
    return { page: root.scrollWidth - root.clientWidth, clipped };
  });
  expect(overflow).toEqual({ page: 0, clipped: [] });
  await page.addStyleTag({ content: "html { font-size: 112.5% !important; }" });

  // Signed out, there is no bottom bar.
  const { context: visitor, page: v } = await newPerson(browser);
  try {
    await v.goto("/");
    await expect(
      v.getByRole("button", { name: t.home.signInWhatsApp }),
    ).toBeVisible();
    await expect(v.getByRole("navigation", { name: t.nav.label })).toHaveCount(
      0,
    );
  } finally {
    await visitor.close();
  }
});
