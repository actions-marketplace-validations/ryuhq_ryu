// Real-browser proof of the workspace "Require two-step sign-in" switch
// (`e2e/harness/workspace-require-two-step-proof.{html,tsx}`): the real row and
// its real control-plane client against a fake server that records its calls.
//
// What it certifies, beyond the pictures: a member sees the server's value but
// cannot change it and sends nothing; an admin is asked to confirm before it
// goes on and the confirmation names how many members it blocks; cancelling
// sends nothing; confirming sends exactly one save with the new value; and on
// a phone the confirmation is a bottom drawer within about half the screen.

import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { proofEvidencePath } from "./proof-evidence-path.ts";

const PAGE_URL = "/workspace-require-two-step-proof.html";
const PROOF_DIR = proofEvidencePath("workspace-require-two-step");
const SWITCH_NAME = "Require two-step sign-in";

const VIEWPORTS = [
	{ height: 900, width: 1440 },
	{ height: 1180, width: 820 },
	{ height: 844, width: 390 },
] as const;

const open = async (page: Page, query: string) => {
	await page.goto(`${PAGE_URL}?${query}`);
	await expect(toggle(page)).toBeVisible();
};

const toggle = (page: Page) =>
	page.getByRole("switch", { exact: true, name: SWITCH_NAME });
const dialog = (page: Page) => page.getByRole("alertdialog");
const saves = (page: Page) =>
	page.evaluate(() =>
		(window.__twoStepProof?.requests() ?? []).filter(
			(request) => request.method === "PUT"
		)
	);

const shot = async (page: Page, name: string) => {
	mkdirSync(PROOF_DIR, { recursive: true });
	await page.screenshot({
		// The dialog fades and zooms in; capture its settled frame, not the
		// first frames of the transition.
		animations: "disabled",
		fullPage: true,
		path: path.join(PROOF_DIR, `${name}.png`),
	});
};

declare global {
	interface Window {
		__twoStepProof?: {
			requests: () => Array<{
				body: string | null;
				method: string;
				path: string;
			}>;
			stored: () => boolean;
		};
	}
}

test.describe("workspace require two-step sign-in", () => {
	for (const viewport of VIEWPORTS) {
		for (const theme of ["light", "dark"]) {
			const suffix = `${viewport.width}-${theme}`;
			const themeQuery = theme === "dark" ? "&theme=dark" : "";

			test(`an admin confirms, then it is on (${suffix})`, async ({ page }) => {
				await page.setViewportSize(viewport);
				await open(page, `role=admin${themeQuery}`);
				await expect(toggle(page)).toHaveAttribute("aria-checked", "false");
				await expect(page.getByText("Only owners and admins")).toHaveCount(0);
				await shot(page, `admin-off-${suffix}`);

				await toggle(page).click();
				await expect(dialog(page)).toBeVisible();
				await expect(dialog(page)).toContainText("Require two-step sign-in?");
				await expect(dialog(page)).toContainText(
					"3 members do not have two-step sign-in yet."
				);
				if (viewport.width < 640) {
					// A phone gets a bottom drawer that stays within about half the
					// screen; the explanation scrolls inside it.
					const box = await dialog(page).boundingBox();
					expect(box).not.toBeNull();
					if (box) {
						expect(Math.round(box.y + box.height)).toBeGreaterThanOrEqual(
							viewport.height - 2
						);
						expect(box.height).toBeLessThanOrEqual(viewport.height * 0.55);
					}
				}
				await shot(page, `admin-confirm-${suffix}`);
				// Looking at the confirmation saves nothing.
				expect(await saves(page)).toEqual([]);

				await dialog(page)
					.getByRole("button", { exact: true, name: SWITCH_NAME })
					.click();
				await expect(dialog(page)).toHaveCount(0);
				await expect(toggle(page)).toHaveAttribute("aria-checked", "true");
				await expect(
					page.getByText(
						"Members need an authenticator app or a passkey to use this workspace."
					)
				).toBeVisible();
				await shot(page, `admin-on-${suffix}`);
				expect(await saves(page)).toEqual([
					{
						body: JSON.stringify({ requireMfa: true }),
						method: "PUT",
						path: "/api/control-plane/orgs/6650aa11bb22cc33dd44ee55/security-settings",
					},
				]);
			});

			test(`a member sees it read-only (${suffix})`, async ({ page }) => {
				await page.setViewportSize(viewport);
				await open(page, `role=member&on=1${themeQuery}`);
				await expect(toggle(page)).toHaveAttribute("aria-checked", "true");
				await expect(toggle(page)).toHaveAttribute("data-disabled", "");
				await expect(
					page.getByText("Only owners and admins can change this.")
				).toBeVisible();
				await shot(page, `member-read-only-${suffix}`);
				await toggle(page).click({ force: true });
				await expect(dialog(page)).toHaveCount(0);
				await expect(toggle(page)).toHaveAttribute("aria-checked", "true");
				expect(await saves(page)).toEqual([]);
			});
		}
	}

	test("cancelling the confirmation sends nothing and leaves it off", async ({
		page,
	}) => {
		await open(page, "role=admin");
		await toggle(page).click();
		await expect(dialog(page)).toBeVisible();
		await dialog(page).getByRole("button", { name: "Cancel" }).click();
		await expect(dialog(page)).toHaveCount(0);
		await expect(toggle(page)).toHaveAttribute("aria-checked", "false");
		expect(await saves(page)).toEqual([]);
	});

	test("turning it off saves at once, without a confirmation", async ({
		page,
	}) => {
		await open(page, "role=admin&on=1");
		await toggle(page).click();
		await expect(toggle(page)).toHaveAttribute("aria-checked", "false");
		await expect(dialog(page)).toHaveCount(0);
		expect(await saves(page)).toEqual([
			{
				body: JSON.stringify({ requireMfa: false }),
				method: "PUT",
				path: "/api/control-plane/orgs/6650aa11bb22cc33dd44ee55/security-settings",
			},
		]);
	});
});
