import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}

import { afterEach, expect, test } from "bun:test";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ScanItem } from "@/src/lib/api/import.ts";
import { ImportSetupItemPicker } from "./ImportSetupItemPicker.tsx";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const items: ScanItem[] = [
	{ alreadyExists: false, id: "skills/a", kind: "skill", title: "Research" },
	{ alreadyExists: false, id: "skills/b", kind: "skill", title: "Planning" },
	{ alreadyExists: true, id: "memory/notes", kind: "memory", title: "Notes" },
];

const mounted: Array<{ host: HTMLElement; root: Root }> = [];

afterEach(async () => {
	for (const { host, root } of mounted.splice(0)) {
		await act(() => root.unmount());
		host.remove();
	}
});

function Picker({ list }: { list: ScanItem[] }) {
	const [selected, setSelected] = useState<Set<string>>(new Set());
	return (
		<ImportSetupItemPicker
			disabled={false}
			items={list}
			onSelectedChange={setSelected}
			selected={selected}
		/>
	);
}

async function renderPicker(list: ScanItem[]) {
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	mounted.push({ host, root });
	await act(async () => {
		root.render(<Picker list={list} />);
	});
	return host;
}

function button(host: HTMLElement, text: string) {
	const found = [...host.querySelectorAll("button")].find((candidate) =>
		candidate.textContent?.includes(text)
	);
	if (!found) {
		throw new Error(`No button with ${text}`);
	}
	return found;
}

async function click(target: HTMLElement) {
	await act(async () => {
		target.click();
	});
}

test("items, a group, and the whole list toggle, and the count follows", async () => {
	const host = await renderPicker(items);
	expect(host.textContent).toContain("0 of 3 selected");
	expect(host.textContent).toContain("Already imported");

	await click(button(host, "Research"));
	expect(button(host, "Research").getAttribute("aria-pressed")).toBe("true");
	expect(host.textContent).toContain("1 of 3 selected");

	const skills = [...host.querySelectorAll("h4")].find(
		(heading) => heading.textContent === "Skills"
	);
	const groupToggle = skills?.parentElement?.querySelector("button");
	if (!groupToggle) {
		throw new Error("No toggle for the Skills group");
	}
	await click(groupToggle);
	expect(host.textContent).toContain("2 of 3 selected");
	expect(groupToggle.textContent).toBe("Deselect");
	await click(groupToggle);
	expect(host.textContent).toContain("0 of 3 selected");

	await click(button(host, "Select all"));
	expect(host.textContent).toContain("3 of 3 selected");
	await click(button(host, "Deselect all"));
	expect(host.textContent).toContain("0 of 3 selected");
});

test("an empty folder says so instead of drawing an empty list", async () => {
	const host = await renderPicker([]);
	expect(host.textContent).toContain(
		"Nothing importable found in this folder."
	);
	expect(host.querySelectorAll("button")).toHaveLength(0);
});
