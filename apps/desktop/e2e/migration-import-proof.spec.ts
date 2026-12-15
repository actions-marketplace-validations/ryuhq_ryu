// Real-browser proof of importing an existing agent setup
// (`e2e/harness/migration-import-proof.{html,tsx}`): the real onboarding
// migration step and the real Import agent setup dialog against a fake node
// that records its calls.
//
// What it certifies, beyond the pictures: both surfaces look for agent setups
// as soon as they show, with nobody clicking Scan, and say so while they
// look; what was found leads, ready for one-click import; every other way in
// waits in one section that is closed by default and opens by keyboard; a
// node with nothing on it says so and opens that section; a node that could
// not be read says so (never "nothing found") and Retry looks again; and at
// phone width the dialog is a bottom drawer.

import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { proofEvidencePath } from "./proof-evidence-path.ts";

const PAGE_URL = "/migration-import-proof.html";
const PROOF_DIR = proofEvidencePath("migration-import");

// Every agent home detection tries on the fake node, in order. Claude Code
// and Hermes are found at their first home, so their other homes are skipped.
const DETECTION_PATHS = [
	"/home/ada/.claude",
	"/home/ada/.codex",
	"/home/ada/.cursor",
	"/home/ada/.openclaw",
	"/home/ada/.clawdbot",
	"/home/ada/.moltbot",
	"/home/ada/.hermes",
];

const VIEWPORTS = [
	{ height: 900, width: 1440 },
	{ height: 1180, width: 820 },
	{ height: 844, width: 390 },
];

declare global {
	interface Window {
		__migrationProof?: {
			lists: () => number;
			release: () => void;
			runs: () => unknown[];
			scans: () => string[];
		};
	}
}

const lists = (page: Page) =>
	page.evaluate(() => window.__migrationProof?.lists() ?? -1);
const scans = (page: Page) =>
	page.evaluate(() => window.__migrationProof?.scans() ?? []);
const runs = (page: Page) =>
	page.evaluate(() => window.__migrationProof?.runs() ?? []);
const others = (page: Page) =>
	page.locator('[data-slot="found-first-others-trigger"]');
const option = (page: Page, id: string) =>
	page.locator(`[data-migration-option="${id}"]`);
const detect = (page: Page, state: string) =>
	page.locator(`[data-migration-detect="${state}"]`);

const open = async (page: Page, query: string) => {
	await page.goto(`${PAGE_URL}?${query}`);
	await expect(page.getByTestId("migration-proof")).toBeVisible();
};

for (const theme of ["light", "dark"] as const) {
	for (const viewport of VIEWPORTS) {
		const tag = `${theme}-${viewport.width}`;
		const themeQuery = theme === "dark" ? "&theme=dark" : "";
		const shot = async (page: Page, name: string) => {
			mkdirSync(PROOF_DIR, { recursive: true });
			await page.screenshot({
				animations: "disabled",
				fullPage: true,
				path: path.join(PROOF_DIR, `${name}-${tag}.png`),
			});
		};

		test.describe(`importing an agent setup (${tag})`, () => {
			test.beforeEach(async ({ page }) => {
				await page.setViewportSize(viewport);
			});

			test("onboarding looks by itself, leads with what it found, and keeps the rest closed", async ({
				page,
			}) => {
				await open(page, `detect=hold${themeQuery}`);
				// Detection started on its own: the node was asked for its home
				// with no click, and the step says it is looking.
				await expect(detect(page, "detecting")).toContainText(
					"Looking for Claude Code, Codex, Cursor, OpenClaw, and Hermes"
				);
				await expect.poll(() => lists(page)).toBe(1);
				await expect(others(page)).toHaveAttribute("aria-expanded", "false");
				await shot(page, "onboarding-looking");
				await page.evaluate(() => window.__migrationProof?.release());

				const claude = page.locator('[data-migration-found="claude"]');
				const hermes = page.locator('[data-migration-found="hermes"]');
				await expect(claude).toContainText("Claude Code");
				await expect(claude).toContainText("1 already in Ryu");
				await expect(hermes).toContainText("Hermes");
				await expect(detect(page, "detecting")).toHaveCount(0);
				expect(await scans(page)).toEqual(DETECTION_PATHS);
				// Both found setups are chosen: one click imports them.
				await expect(
					page.getByRole("button", { name: "Import 10 items" })
				).toBeEnabled();

				await expect(others(page)).toContainText("Coming from somewhere else?");
				await expect(others(page)).toHaveAttribute("aria-expanded", "false");
				await expect(
					page.locator('[data-slot="found-first-others-count"]')
				).toHaveText("8");
				await expect(option(page, "codex")).toHaveCount(0);
				await expect(page.getByText("Choose its folder")).toHaveCount(0);
				await shot(page, "onboarding-found");

				// The section is a real disclosure: it opens and closes by keyboard.
				await others(page).focus();
				await page.keyboard.press("Enter");
				await expect(others(page)).toHaveAttribute("aria-expanded", "true");
				for (const id of ["codex", "cursor", "openclaw", "chatgpt", "folder"]) {
					await expect(option(page, id)).toBeVisible();
				}
				await expect(option(page, "claude")).toHaveCount(0);
				await expect(option(page, "hermes")).toHaveCount(0);
				await shot(page, "onboarding-others-open");
				await page.keyboard.press("Space");
				await expect(others(page)).toHaveAttribute("aria-expanded", "false");
				await expect(option(page, "codex")).toHaveCount(0);
			});

			test("onboarding on a node with no agent setup says so and opens the other ways in", async ({
				page,
			}) => {
				await open(page, `found=none${themeQuery}`);
				await expect(detect(page, "none")).toContainText(
					"No Claude Code, Codex, Cursor, OpenClaw, or Hermes setup was found on this node."
				);
				expect(await scans(page)).toHaveLength(8);
				await expect(others(page)).toHaveAttribute("aria-expanded", "true");
				await expect(option(page, "folder")).toBeVisible();
				await expect(
					page.getByRole("button", { name: "Continue", exact: true })
				).toBeEnabled();
				await shot(page, "onboarding-none");
			});

			test("onboarding on a node it could not read says so, and Retry looks again", async ({
				page,
			}) => {
				await open(page, `detect=fail-once${themeQuery}`);
				await expect(detect(page, "failed")).toContainText(
					"Couldn't look for existing setups on this node. Choose a folder instead."
				);
				await expect(detect(page, "none")).toHaveCount(0);
				await expect(option(page, "folder")).toBeVisible();
				await shot(page, "onboarding-error");

				await detect(page, "failed")
					.getByRole("button", { name: "Retry", exact: true })
					.click();
				await expect(
					page.locator('[data-migration-found="claude"]')
				).toBeVisible();
				await expect(detect(page, "failed")).toHaveCount(0);
				expect(await lists(page)).toBe(2);
				await shot(page, "onboarding-retried");
			});

			test("the dialog looks as it opens and imports a found setup in one click", async ({
				page,
			}) => {
				await open(page, `surface=dialog${themeQuery}`);
				const dialog = page.getByRole("dialog", { name: "Import agent setup" });
				await expect(dialog).toBeVisible();
				const hermes = dialog.locator('[data-import-detected="hermes"]');
				await expect(
					dialog.locator('[data-import-detected="claude"]')
				).toBeVisible();
				await expect(hermes).toContainText("1 agent");
				expect(await scans(page)).toEqual(DETECTION_PATHS);
				await expect(others(page)).toHaveAttribute("aria-expanded", "false");
				if (viewport.width < 640) {
					// At phone width the dialog is the shared floating bottom drawer:
					// 0.5rem above the bottom edge and in from each side, at most
					// half the screen tall.
					const box = await dialog.boundingBox();
					expect(box).not.toBeNull();
					if (box) {
						const gap = viewport.height - (box.y + box.height);
						expect(gap).toBeGreaterThanOrEqual(0);
						expect(gap).toBeLessThanOrEqual(9);
						expect(box.width).toBeGreaterThanOrEqual(viewport.width - 17);
						expect(box.height).toBeLessThanOrEqual(viewport.height / 2 + 1);
					}
				}
				await shot(page, "dialog-found");

				await others(page).click();
				await expect(option(page, "grok-bot")).toBeVisible();
				await expect(option(page, "folder")).toBeVisible();
				// The open list scrolls inside the dialog; the dialog itself (title
				// and Close) stays in the window.
				const openBox = await dialog.boundingBox();
				expect(openBox).not.toBeNull();
				if (openBox) {
					expect(openBox.y).toBeGreaterThanOrEqual(0);
					expect(openBox.y + openBox.height).toBeLessThanOrEqual(
						viewport.height + 1
					);
				}
				await expect(
					dialog.getByRole("heading", { name: "Import agent setup" })
				).toBeInViewport();
				await shot(page, "dialog-others-open");
				await others(page).click();

				await hermes
					.getByRole("button", { name: "Import 4", exact: true })
					.click();
				await expect(
					dialog.getByText("Imported 4, skipped 0, failed 0")
				).toBeVisible();
				const started = await runs(page);
				expect(started).toHaveLength(1);
				expect(started[0]).toMatchObject({
					items: [
						{ id: "agents/hermes.yaml", kind: "agent" },
						{ id: "memories/MEMORY.md", kind: "memory" },
						{ id: "memories/USER.md", kind: "memory" },
						{ id: "skills/research/SKILL.md", kind: "skill" },
					],
					path: "/home/ada/.hermes",
				});
				// One click scanned nothing again.
				expect(await scans(page)).toEqual(DETECTION_PATHS);
				await shot(page, "dialog-imported");
			});

			test("the dialog on a node it could not read offers Retry", async ({
				page,
			}) => {
				await open(page, `surface=dialog&detect=fail-once${themeQuery}`);
				const dialog = page.getByRole("dialog", { name: "Import agent setup" });
				await expect(detect(page, "failed")).toBeVisible();
				await expect(option(page, "folder")).toBeVisible();
				await shot(page, "dialog-error");
				await dialog
					.getByRole("button", { name: "Retry", exact: true })
					.click();
				await expect(
					dialog.locator('[data-import-detected="claude"]')
				).toBeVisible();
				expect(await lists(page)).toBe(2);
			});
		});
	}
}
