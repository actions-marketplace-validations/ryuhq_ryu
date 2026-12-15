// Real-browser proof of the shared files list
// (`e2e/harness/shared-files-route-proof.{html,tsx}`): the real Files button
// and sheet of a group chat, and the real project list, through the real
// client, against a fake node that keeps every request.
//
// What it certifies, beyond the pictures: the list asks the node for every
// chat it shows (one chat, or all of a project's and no other), comes back
// with files older than any page on screen, and fetches the next page with
// the node's cursor; a file both on screen and on the node shows once; an
// empty answer says "No files yet"; only a node without the route is called
// old (and a single chat still lists the messages on screen there); a node
// that refuses is an error, never "Update Ryu"; on a phone the sheet is a
// bottom drawer of at most half the screen.

import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { proofEvidencePath } from "./proof-evidence-path.ts";

const PAGE_URL = "/shared-files-route-proof.html";
const PROOF_DIR = proofEvidencePath("shared-files-route");

const SIZES = [
	{ height: 900, width: 1440 },
	{ height: 1180, width: 820 },
	{ height: 844, width: 390 },
] as const;

const PROJECT_IDS = ["c-launch", "c-brand", "c-research"];
// The fake node's list: 66 files in the launch chat, 110 in the project.
const TOTAL = { chat: 66, project: 110 } as const;

type View = "chat" | "project";

interface FilesRequest {
	conversationIds: string[];
	cursor: string | null;
	limit: number | null;
	status: number;
}

declare global {
	interface Window {
		__sharedFilesProof?: { requests: () => FilesRequest[] };
	}
}

const requests = (page: Page) =>
	page.evaluate(() => window.__sharedFilesProof?.requests() ?? []);

const items = (page: Page) =>
	page.locator(
		'[data-testid="shared-file-row"], [data-testid="shared-image-tile"]'
	);

async function open(
	page: Page,
	view: View,
	node: string,
	theme: string
): Promise<void> {
	await page.goto(`${PAGE_URL}?view=${view}&node=${node}&theme=${theme}`);
	if (view === "chat") {
		await page.getByTestId("chat-files-button").click();
		await expect(page.getByTestId("chat-files-sheet")).toBeVisible();
		// The pointer leaves the header button, so its tooltip closes.
		await page.mouse.move(0, page.viewportSize()?.height ?? 0);
	}
	await expect(page.getByTestId("shared-files-view")).toBeVisible();
}

/** The sheet's slide and fade have finished. */
async function settled(page: Page): Promise<void> {
	await page.waitForFunction(() =>
		document
			.getAnimations()
			.every((animation) => animation.playState !== "running")
	);
}

async function shot(page: Page, name: string): Promise<void> {
	mkdirSync(PROOF_DIR, { recursive: true });
	// Thumbnails are decoded before the shot.
	await page.waitForFunction(() =>
		[...document.querySelectorAll("img")].every(
			(image) => image.complete && image.naturalWidth > 0
		)
	);
	await settled(page);
	await page.screenshot({ path: path.join(PROOF_DIR, `${name}.png`) });
}

// A phone's sheets float 0.5rem inside the screen's edges (packages/ui sheet).
const PHONE_INSET = 8;

async function expectSheetSide(page: Page, width: number): Promise<void> {
	const sheet = page.getByTestId("chat-files-sheet");
	if (width >= 768) {
		await expect(sheet).toHaveAttribute("data-side", "right");
		return;
	}
	await expect(sheet).toHaveAttribute("data-side", "bottom");
	await settled(page);
	const box = await sheet.boundingBox();
	const viewport = page.viewportSize();
	expect(box && viewport).toBeTruthy();
	if (box && viewport) {
		expect(box.width).toBeGreaterThanOrEqual(
			viewport.width - 2 * PHONE_INSET - 1
		);
		expect(box.height).toBeLessThanOrEqual(viewport.height / 2 + 1);
		expect(box.y + box.height).toBeGreaterThanOrEqual(
			viewport.height - PHONE_INSET - 1
		);
	}
}

for (const view of ["chat", "project"] as const) {
	const ids = view === "chat" ? ["c-launch"] : PROJECT_IDS;
	for (const theme of ["light", "dark"] as const) {
		for (const size of SIZES) {
			const tag = `${view} ${size.width} ${theme}`;

			test(`${tag}: every file comes back, page by page`, async ({ page }) => {
				await page.setViewportSize(size);
				await open(page, view, "full", theme);
				if (view === "chat") {
					await expectSheetSide(page, size.width);
				}
				await expect(items(page)).toHaveCount(60);
				expect(await requests(page)).toEqual([
					{ conversationIds: ids, cursor: null, limit: 60, status: 200 },
				]);
				// On screen and on the node: listed once.
				await expect(
					page.getByTestId("shared-file-row").filter({
						hasText: "Kickoff agenda.pdf",
					})
				).toHaveCount(1);
				await expect(page.getByText(/Update Ryu/u)).toHaveCount(0);
				await expect(
					page.getByText(/messages loaded in this chat/u)
				).toHaveCount(0);
				await shot(page, `${view}-full-${size.width}-${theme}`);

				await page.getByRole("button", { name: "Show more" }).click();
				await expect(items(page)).toHaveCount(TOTAL[view]);
				expect(await requests(page)).toEqual([
					{ conversationIds: ids, cursor: null, limit: 60, status: 200 },
					{ conversationIds: ids, cursor: btoa("60"), limit: 60, status: 200 },
				]);
				// The last page is the last: nothing more to ask for.
				await expect(
					page.getByRole("button", { name: "Show more" })
				).toHaveCount(0);
			});

			test(`${tag}: a node with no files says so`, async ({ page }) => {
				await page.setViewportSize(size);
				await open(page, view, "empty", theme);
				if (view === "chat") {
					await expectSheetSide(page, size.width);
				}
				await expect(page.getByText("No files yet")).toBeVisible();
				await expect(page.getByText(/Update Ryu/u)).toHaveCount(0);
				expect(await requests(page)).toEqual([
					{ conversationIds: ids, cursor: null, limit: 60, status: 200 },
				]);
				await shot(page, `${view}-empty-${size.width}-${theme}`);
			});
		}
	}
}

test.describe("a node without the route", () => {
	for (const size of [SIZES[0], SIZES[2]]) {
		test(`a chat lists the messages on screen (${size.width})`, async ({
			page,
		}) => {
			await page.setViewportSize(size);
			await open(page, "chat", "old", "dark");
			await expect(
				page.getByText("Showing the files of the messages loaded in this chat.")
			).toBeVisible();
			await expect(
				page
					.getByTestId("shared-file-row")
					.filter({ hasText: "Kickoff agenda.pdf" })
			).toHaveCount(1);
			await expect(items(page)).toHaveCount(1);
			await expect(page.getByText(/Update Ryu/u)).toHaveCount(0);
			expect((await requests(page)).map((request) => request.status)).toEqual([
				405,
			]);
			await shot(page, `chat-old-${size.width}-dark`);
		});

		test(`a project asks for an update (${size.width})`, async ({ page }) => {
			await page.setViewportSize(size);
			await open(page, "project", "old", "dark");
			await expect(
				page.getByText("Not available on this computer yet")
			).toBeVisible();
			await expect(page.getByText(/Update Ryu/u)).toBeVisible();
			await shot(page, `project-old-${size.width}-dark`);
		});
	}
});

test.describe("a node that refuses", () => {
	// A chat keeps the messages on screen and says the rest failed; a project
	// has nothing on screen and shows the error.
	const failure = {
		chat: "Couldn't load more files.",
		project: "Couldn't load the files",
	} as const;
	for (const view of ["chat", "project"] as const) {
		test(`${view}: an error with Retry, never Update Ryu`, async ({ page }) => {
			await page.setViewportSize(SIZES[0]);
			await open(page, view, "refused", "light");
			await expect(page.getByText(failure[view])).toBeVisible();
			await expect(page.getByText(/Update Ryu/u)).toHaveCount(0);
			await expect(page.getByText(/messages loaded in this chat/u)).toHaveCount(
				0
			);
			await page.getByRole("button", { name: "Retry" }).click();
			await expect.poll(async () => (await requests(page)).length).toBe(2);
			await expect(page.getByText(failure[view])).toBeVisible();
			expect((await requests(page)).map((request) => request.status)).toEqual([
				403, 403,
			]);
			await shot(page, `${view}-refused-1440-light`);
		});
	}
});
