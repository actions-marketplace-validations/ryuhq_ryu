// Real-browser proof of the engine list of the bot editor
// (`e2e/harness/agent-provider-list-proof.{html,tsx}`): the real desktop hook
// and the real shared section against a fake node that counts its calls.
//
// What it certifies, beyond the pictures: ready and found providers lead and
// everything else waits in one closed section; a blocked or unavailable row
// cannot be chosen; opening the editor installs nothing; one pick makes
// exactly one install call, however often the row is pressed; saving waits
// for Ready; a failure shows the node's reason with a Retry that makes one
// more call; and a user who may not install starts none.

import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { proofEvidencePath } from "./proof-evidence-path.ts";

const PAGE_URL = "/agent-provider-list-proof.html";
const PROOF_DIR = proofEvidencePath("agent-provider-list");

const open = async (page: Page, query = "") => {
	await page.goto(`${PAGE_URL}${query}`);
	await expect(page.locator('[data-slot="provider-field"]')).toBeVisible();
	// The list is complete once the catalog and the permission have answered.
	await expect(
		page.locator('[data-slot="found-first-others-trigger"]')
	).toBeVisible();
};

const row = (page: Page, id: string) =>
	page.locator(`button[data-provider-id="${id}"]`);
const others = (page: Page) =>
	page.locator('[data-slot="found-first-others-trigger"]');
const status = (page: Page) => page.locator('[data-slot="provider-status"]');
const installCalls = (page: Page) =>
	page.evaluate(() => window.__providerProof?.installCalls() ?? []);
const release = (page: Page) =>
	page.evaluate(() => window.__providerProof?.release());

// The luminance (0 to 255) of the settings card behind the list, as painted:
// every background from the page down to the list, composited in order. Null
// when the browser rejects one of the colours, so a check never passes on an
// unpainted pixel.
const cardLuminance = (page: Page) =>
	page.evaluate(() => {
		const ctx = document.createElement("canvas").getContext("2d");
		const field = document.querySelector('[data-slot="provider-field"]');
		if (!(ctx && field)) {
			return null;
		}
		const fills: string[] = [];
		for (let el: Element | null = field; el; el = el.parentElement) {
			fills.unshift(getComputedStyle(el).backgroundColor);
		}
		const sentinel = "#fe0102";
		for (const fill of fills) {
			ctx.fillStyle = sentinel;
			ctx.fillStyle = fill;
			if (ctx.fillStyle === sentinel) {
				return null;
			}
			ctx.fillRect(0, 0, 1, 1);
		}
		const [r = 0, g = 0, b = 0] = ctx.getImageData(0, 0, 1, 1).data;
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	});

const shot = async (page: Page, name: string) => {
	mkdirSync(PROOF_DIR, { recursive: true });
	await page.screenshot({
		fullPage: true,
		path: path.join(PROOF_DIR, `${name}.png`),
	});
};

declare global {
	interface Window {
		__providerProof?: {
			catalogReads: () => number;
			installCalls: () => string[];
			release: () => void;
		};
	}
}

test.describe("engine list of the bot editor", () => {
	for (const theme of ["light", "dark"]) {
		test(`ready and found lead, the rest is one closed section (${theme})`, async ({
			page,
		}) => {
			await open(page, theme === "dark" ? "?theme=dark" : "");
			for (const [id, word] of [
				["acp:pi", "Ready"],
				["acp:claude", "Ready"],
				["acp:codex", "Found on this computer"],
				["acp:gemini", "Found on this computer"],
			]) {
				await expect(row(page, id)).toBeVisible();
				await expect(row(page, id)).toContainText(word);
			}
			await expect(others(page)).toHaveAttribute("aria-expanded", "false");
			await expect(others(page)).toContainText("Looking for another provider?");
			await expect(
				page.locator('[data-slot="found-first-others-count"]')
			).toHaveText("5");
			await expect(row(page, "acp:goose")).toBeHidden();
			// The theme sits on <html> as in the app, so the card takes the
			// theme's own surface: near black in dark (a light-derived card read
			// as mid grey there), near white in light.
			const luminance = await cardLuminance(page);
			expect(luminance).not.toBeNull();
			if (theme === "dark") {
				await expect(page.locator("html")).toHaveClass(/\bdark\b/);
				expect(luminance).toBeLessThan(64);
			} else {
				await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
				expect(luminance).toBeGreaterThan(200);
			}
			await shot(page, `engine-list-collapsed-${theme}`);

			await others(page).click();
			await expect(others(page)).toHaveAttribute("aria-expanded", "true");
			await expect(row(page, "acp:goose")).toContainText("Not installed");
			await expect(row(page, "acp:cursor")).toContainText(
				"Blocked by your organization"
			);
			await expect(row(page, "acp:devin")).toContainText(
				"Not available on this computer"
			);
			await shot(page, `engine-list-open-${theme}`);
			// Looking at the list installs nothing.
			expect(await installCalls(page)).toEqual([]);
		});
	}

	test("a blocked or unavailable row is disabled and starts nothing", async ({
		page,
	}) => {
		await open(page);
		await others(page).click();
		for (const id of ["acp:cursor", "acp:devin"]) {
			await expect(row(page, id)).toHaveAttribute("aria-disabled", "true");
			await row(page, id).click({ force: true });
			await row(page, id).focus();
			await page.keyboard.press("Enter");
			await expect(row(page, id)).toHaveAttribute("aria-pressed", "false");
		}
		await expect(row(page, "acp:pi")).toHaveAttribute("aria-pressed", "true");
		expect(await installCalls(page)).toEqual([]);
	});

	test("one pick makes exactly one install call; saving waits for Ready", async ({
		page,
	}) => {
		await open(page, "?install=hold");
		await others(page).click();
		await row(page, "acp:goose").dblclick();
		await expect(row(page, "acp:goose")).toHaveAttribute(
			"data-state",
			"setting-up"
		);
		await expect(row(page, "acp:goose")).toHaveAttribute("aria-busy", "true");
		// The chosen row stayed in its place and kept the focus.
		await expect(row(page, "acp:goose")).toBeFocused();
		await page.keyboard.press("Enter");
		await page.keyboard.press("Space");
		await expect(status(page)).toContainText("Setting up Goose");
		await expect(status(page)).toContainText(
			"Ryu downloads the Goose adapter and adds it to this computer."
		);
		await expect(page.getByTestId("save-block")).toHaveText(
			"Goose is still being set up."
		);
		await expect(page.getByTestId("save")).toBeDisabled();
		expect(await installCalls(page)).toEqual(["acp:goose"]);
		await shot(page, "pick-setting-up");

		await release(page);
		await expect(status(page)).toHaveAttribute("data-provider-status", "ready");
		await expect(status(page)).toContainText("Goose is ready to use.");
		await expect(row(page, "acp:goose")).toHaveAttribute("data-state", "ready");
		await expect(page.getByTestId("save")).toBeEnabled();
		await expect(page.getByTestId("save-block")).toHaveText("");
		expect(await installCalls(page)).toEqual(["acp:goose"]);
		await shot(page, "pick-ready");
	});

	test("a failure shows the node's reason, and Retry makes one more call", async ({
		page,
	}) => {
		await open(page, "?install=fail-once");
		await row(page, "acp:codex").click();
		await expect(status(page)).toHaveAttribute(
			"data-provider-status",
			"failed"
		);
		await expect(status(page)).toContainText("Could not set up Codex.");
		await expect(status(page)).toContainText(
			"The adapter registry did not answer"
		);
		await expect(page.getByTestId("save")).toBeDisabled();
		await expect(page.getByTestId("save-block")).toHaveText(
			"Set up Codex first."
		);
		expect(await installCalls(page)).toEqual(["acp:codex"]);
		await shot(page, "failure-with-retry");

		const retry = status(page).getByRole("button", { name: "Retry" });
		await retry.focus();
		await page.keyboard.press("Enter");
		await expect(status(page)).toHaveAttribute("data-provider-status", "ready");
		expect(await installCalls(page)).toEqual(["acp:codex", "acp:codex"]);
		await expect(page.getByTestId("save")).toBeEnabled();
	});

	test("without the install permission a pick asks for an admin and starts nothing", async ({
		page,
	}) => {
		await open(page, "?permission=denied");
		await row(page, "acp:codex").click();
		await expect(row(page, "acp:codex")).toHaveAttribute(
			"aria-pressed",
			"true"
		);
		await expect(status(page)).toContainText("Ask an admin to add Codex.");
		await expect(status(page).getByRole("button")).toHaveCount(0);
		await expect(page.getByTestId("save")).toBeDisabled();
		expect(await installCalls(page)).toEqual([]);
		await shot(page, "no-permission");
	});

	test("a bot opened on a provider that is not added waits for the Set up button", async ({
		page,
	}) => {
		await open(page, "?opens=acp:goose");
		// Its row is in view though the section it belongs to is closed.
		await expect(others(page)).toHaveAttribute("aria-expanded", "false");
		await expect(row(page, "acp:goose")).toBeVisible();
		await expect(row(page, "acp:goose")).toContainText("Not installed");
		const setUp = status(page).getByRole("button", { name: "Set up Goose" });
		await expect(setUp).toBeVisible();
		// Opening, a reload of the list on focus, and time start nothing.
		await page.evaluate(() => {
			window.dispatchEvent(new Event("blur"));
			window.dispatchEvent(new Event("focus"));
		});
		await page.waitForTimeout(1000);
		expect(await installCalls(page)).toEqual([]);
		await shot(page, "opened-on-not-added");

		await setUp.click();
		await expect(status(page)).toHaveAttribute("data-provider-status", "ready");
		expect(await installCalls(page)).toEqual(["acp:goose"]);
	});

	test("with nothing ready and nothing found the section is open", async ({
		page,
	}) => {
		await open(page, "?found=none");
		await expect(others(page)).toHaveAttribute("aria-expanded", "true");
		await expect(row(page, "acp:claude")).toBeVisible();
		await expect(row(page, "acp:claude")).toContainText("Not installed");
		expect(await installCalls(page)).toEqual([]);
		await shot(page, "nothing-found");
	});

	test("a narrow editor truncates a long name and keeps the state word", async ({
		page,
	}) => {
		await page.setViewportSize({ height: 800, width: 360 });
		await open(page);
		await others(page).click();
		const long = row(page, "acp:qwen");
		await expect(long).toContainText("Not installed");
		const overflows = await page.evaluate(
			() =>
				document.documentElement.scrollWidth >
				document.documentElement.clientWidth
		);
		expect(overflows).toBe(false);
		await shot(page, "narrow-width");
	});

	test("a right to left locale mirrors the list and translates its words", async ({
		page,
	}) => {
		await open(page, "?locale=ar");
		await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
		await others(page).click();
		// The state words come from the official Arabic catalog, not English.
		await expect(row(page, "acp:codex")).toContainText(
			"موجود على هذا الكمبيوتر"
		);
		await expect(row(page, "acp:codex")).not.toContainText(
			"Found on this computer"
		);
		await expect(row(page, "acp:goose")).toContainText("غير مثبّت");
		expect(await installCalls(page)).toEqual([]);
		await shot(page, "right-to-left-ar");
	});
});
