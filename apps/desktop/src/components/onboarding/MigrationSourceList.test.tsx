import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}

import { afterEach, expect, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { MigrationDetectionStatus } from "@/src/hooks/useMigrationDetection.ts";
import type { ScanResult } from "@/src/lib/api/import.ts";
import {
	MigrationDetectionNotice,
	type MigrationExtraOption,
	MigrationSourceList,
} from "./MigrationSourceList.tsx";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const codex: ScanResult = {
	items: [
		{ alreadyExists: false, id: "memory", kind: "memory", title: "memory" },
	],
	root: "/home/ada/.codex",
	source: "codex",
	warnings: [],
};

const mounted: Array<{ host: HTMLElement; root: Root }> = [];

afterEach(async () => {
	for (const { host, root } of mounted.splice(0)) {
		await act(() => root.unmount());
		host.remove();
	}
});

async function renderList(props: {
	detecting?: boolean;
	disabled?: boolean;
	extraOptions?: MigrationExtraOption[];
	found: ScanResult[];
	onChooseFolder?: () => void;
}) {
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	mounted.push({ host, root });
	await act(async () => {
		root.render(
			<MigrationSourceList
				detecting={props.detecting ?? false}
				disabled={props.disabled ?? false}
				extraOptions={props.extraOptions}
				found={props.found}
				onChooseFolder={props.onChooseFolder ?? (() => undefined)}
				renderFound={(scan) => <p data-found={scan.source}>{scan.root}</p>}
			/>
		);
	});
	return host;
}

function trigger(host: HTMLElement) {
	const button = host.querySelector<HTMLButtonElement>(
		'[data-slot="found-first-others-trigger"]'
	);
	if (!button) {
		throw new Error("No section for the other sources");
	}
	return button;
}

function optionIds(host: HTMLElement) {
	return [...host.querySelectorAll("[data-migration-option]")].map((option) =>
		option.getAttribute("data-migration-option")
	);
}

test("a found setup leads and every other way in waits in a closed section", async () => {
	const host = await renderList({ found: [codex] });
	expect(host.querySelector('[data-found="codex"]')?.textContent).toBe(
		"/home/ada/.codex"
	);
	const button = trigger(host);
	expect(button.tagName).toBe("BUTTON");
	expect(button.textContent).toContain("Coming from somewhere else?");
	expect(button.getAttribute("aria-expanded")).toBe("false");
	expect(optionIds(host)).toEqual([]);

	await act(async () => {
		button.click();
	});
	expect(button.getAttribute("aria-expanded")).toBe("true");
	// The disclosure names the region it opens, so a screen reader can follow it.
	const controls = button.getAttribute("aria-controls");
	expect(controls).toBeTruthy();
	expect(host.querySelector(`[id="${controls}"]`)).not.toBeNull();
	expect(optionIds(host)).toEqual([
		"claude",
		"cursor",
		"openclaw",
		"hermes",
		"chatgpt",
		"claude-ai",
		"muse",
		"persona",
		"folder",
	]);
	// The count on the closed line matches what opens.
	expect(
		host.querySelector('[data-slot="found-first-others-count"]')?.textContent
	).toBe("9");
});

test("with nothing found the other ways in are open, and each picks a folder", async () => {
	let chosen = 0;
	const host = await renderList({
		found: [],
		onChooseFolder: () => {
			chosen += 1;
		},
	});
	expect(trigger(host).getAttribute("aria-expanded")).toBe("true");
	const options = host.querySelectorAll<HTMLButtonElement>(
		"[data-migration-option]"
	);
	expect(options).toHaveLength(10);
	await act(async () => {
		host
			.querySelector<HTMLButtonElement>('[data-migration-option="hermes"]')
			?.click();
		host
			.querySelector<HTMLButtonElement>('[data-migration-option="folder"]')
			?.click();
	});
	expect(chosen).toBe(2);
});

test("while detection runs the section stays closed instead of flashing open", async () => {
	const host = await renderList({ detecting: true, found: [] });
	expect(trigger(host).getAttribute("aria-expanded")).toBe("false");
});

test("an extra importer is offered last, and a busy list cannot be used", async () => {
	let opened = 0;
	const host = await renderList({
		disabled: true,
		extraOptions: [
			{
				id: "grok-bot",
				label: "Import from Grok Bot",
				onSelect: () => {
					opened += 1;
				},
			},
		],
		found: [],
	});
	expect(optionIds(host).at(-1)).toBe("grok-bot");
	const grok = host.querySelector<HTMLButtonElement>(
		'[data-migration-option="grok-bot"]'
	);
	expect(grok?.textContent).toContain("Import from Grok Bot");
	expect(grok?.disabled).toBe(true);
	await act(async () => {
		grok?.click();
	});
	expect(opened).toBe(0);
});

async function renderNotice(
	status: MigrationDetectionStatus,
	foundCount: number
) {
	let retries = 0;
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	mounted.push({ host, root });
	await act(async () => {
		root.render(
			<MigrationDetectionNotice
				detection={{
					retry: () => {
						retries += 1;
					},
					status,
				}}
				disabled={false}
				foundCount={foundCount}
			/>
		);
	});
	return { host, retries: () => retries };
}

test("detection says what it is doing, and a failure offers Retry", async () => {
	const looking = await renderNotice("detecting", 0);
	expect(looking.host.querySelector('[role="status"]')?.textContent).toContain(
		"Looking for Claude Code, Codex, Cursor, OpenClaw, and Hermes"
	);

	const failed = await renderNotice("failed", 0);
	expect(failed.host.textContent).toContain(
		"Couldn't look for existing setups on this node."
	);
	const retry = [...failed.host.querySelectorAll("button")].find(
		(button) => button.textContent === "Retry"
	);
	await act(async () => {
		retry?.click();
	});
	expect(failed.retries()).toBe(1);

	const none = await renderNotice("done", 0);
	expect(none.host.textContent).toContain("setup was found on this node");

	// Once something was found the list speaks for itself.
	const found = await renderNotice("done", 2);
	expect(found.host.textContent).toBe("");
	const closed = await renderNotice("idle", 0);
	expect(closed.host.textContent).toBe("");
});
