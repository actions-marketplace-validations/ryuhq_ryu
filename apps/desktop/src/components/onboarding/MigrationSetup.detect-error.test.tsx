import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}

import { afterEach, expect, mock, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ScanResult } from "@/src/lib/api/import.ts";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const claude: ScanResult = {
	items: [
		{
			alreadyExists: false,
			id: "skills/review",
			kind: "skill",
			title: "review",
		},
	],
	root: "/home/ada/.claude",
	source: "claude",
	warnings: [],
};

// Each detection answers from the front of this queue; an empty queue means
// Core could not be reached.
const answers: Array<() => Promise<ScanResult[]>> = [];
let detectCalls = 0;

mock.module("@/src/hooks/useImportOperations.ts", () => ({
	useImportOperations: () => ({
		active: false,
		operations: [],
		outcomes: [],
		settled: false,
		start: async () => [],
	}),
}));
const realMigration = await import("@/src/lib/agent-migration.ts");
mock.module("@/src/lib/agent-migration.ts", () => ({
	...realMigration,
	detectMigrationSources: () => {
		detectCalls += 1;
		const next = answers.shift();
		return next ? next() : Promise.reject(new Error("Core is unreachable"));
	},
}));

const { MigrationSetup } = await import("./MigrationSetup.tsx");

const mounted: Array<{ host: HTMLElement; root: Root }> = [];

afterEach(async () => {
	for (const { host, root } of mounted.splice(0)) {
		await act(() => root.unmount());
		host.remove();
	}
	answers.length = 0;
	detectCalls = 0;
});

async function settle() {
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
}

async function renderStep() {
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	mounted.push({ host, root });
	const target = { token: null, url: "http://migration.test" };
	await act(async () => {
		root.render(
			<MigrationSetup
				onContinue={() => undefined}
				onSkip={() => undefined}
				target={target}
			/>
		);
	});
	await settle();
	return host;
}

function buttonNamed(host: HTMLElement, name: string) {
	const button = [...host.querySelectorAll("button")].find(
		(candidate) => candidate.textContent?.trim() === name
	);
	if (!button) {
		throw new Error(`No button named ${name}`);
	}
	return button;
}

function othersTrigger(host: HTMLElement) {
	const trigger = host.querySelector<HTMLButtonElement>(
		'[data-slot="found-first-others-trigger"]'
	);
	if (!trigger) {
		throw new Error("No section for the other sources");
	}
	return trigger;
}

test("a node that could not be searched says so instead of 'nothing found'", async () => {
	const host = await renderStep();
	const text = host.textContent ?? "";
	expect(text).toContain(
		"Couldn't look for existing setups on this node. Choose a folder instead."
	);
	expect(text).not.toContain("setup was found on this node");
	// With nothing to import up front, the other ways in are already open.
	expect(othersTrigger(host).getAttribute("aria-expanded")).toBe("true");
});

test("Retry searches the node again and lists what it found", async () => {
	answers.push(() => Promise.reject(new Error("Core is unreachable")));
	answers.push(() => Promise.resolve([claude]));
	const host = await renderStep();
	expect(detectCalls).toBe(1);
	await act(async () => {
		buttonNamed(host, "Retry").click();
	});
	await settle();
	expect(detectCalls).toBe(2);
	expect(host.querySelector('[data-migration-detect="failed"]')).toBeNull();
	expect(host.querySelector('[data-migration-found="claude"]')).not.toBeNull();
	expect(host.textContent).toContain("Import 1 item");
});

test("found setups lead, and the rest wait in a closed section", async () => {
	answers.push(() => Promise.resolve([claude]));
	const host = await renderStep();
	expect(detectCalls).toBe(1);
	expect(host.querySelector('[data-migration-found="claude"]')).not.toBeNull();
	const trigger = othersTrigger(host);
	expect(trigger.textContent).toContain("Coming from somewhere else?");
	expect(trigger.getAttribute("aria-expanded")).toBe("false");
	expect(host.querySelector('[data-migration-option="codex"]')).toBeNull();
	// The old one-line pointer to a folder is gone.
	expect(host.textContent).not.toContain("Choose its folder");

	await act(async () => {
		trigger.click();
	});
	expect(trigger.getAttribute("aria-expanded")).toBe("true");
	expect(host.querySelector('[data-migration-option="codex"]')).not.toBeNull();
	expect(host.querySelector('[data-migration-option="folder"]')).not.toBeNull();
	// The setup that was found is not offered again as a folder to pick.
	expect(host.querySelector('[data-migration-option="claude"]')).toBeNull();
});

test("a node with no known setup says so and opens the other ways in", async () => {
	answers.push(() => Promise.resolve([]));
	const host = await renderStep();
	expect(host.querySelector('[data-migration-detect="none"]')).not.toBeNull();
	expect(othersTrigger(host).getAttribute("aria-expanded")).toBe("true");
	expect(host.textContent).toContain("Continue");
});
