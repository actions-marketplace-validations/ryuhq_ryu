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
	items: [{ alreadyExists: false, id: "skills/a", kind: "skill", title: "a" }],
	root: "/home/ada/.claude",
	source: "claude",
	warnings: [],
};

// Each call to Core's detection answers from the front of this queue.
const answers: Array<() => Promise<ScanResult[]>> = [];
let detectCalls = 0;
const realMigration = await import("@/src/lib/agent-migration.ts");
mock.module("@/src/lib/agent-migration.ts", () => ({
	...realMigration,
	detectMigrationSources: () => {
		detectCalls += 1;
		const next = answers.shift();
		return next ? next() : Promise.resolve([]);
	},
}));

const { useMigrationDetection } = await import("./useMigrationDetection.ts");

const target = { token: null, url: "http://detect.test" };
let view: ReturnType<typeof useMigrationDetection> | null = null;

function Probe({ enabled }: { enabled: boolean }) {
	view = useMigrationDetection({ ...target }, enabled);
	return (
		<p>
			{view.status}:{view.scans.map((scan) => scan.root).join(",")}
		</p>
	);
}

const mounted: Array<{ host: HTMLElement; root: Root }> = [];

async function render(enabled: boolean) {
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	mounted.push({ host, root });
	await act(async () => {
		root.render(<Probe enabled={enabled} />);
		await Promise.resolve();
	});
	return {
		host,
		rerender: async (next: boolean) => {
			await act(async () => {
				root.render(<Probe enabled={next} />);
				await Promise.resolve();
			});
		},
	};
}

afterEach(async () => {
	for (const { host, root } of mounted.splice(0)) {
		await act(() => root.unmount());
		host.remove();
	}
	answers.length = 0;
	detectCalls = 0;
	view = null;
});

test("scans on mount with no click, and lists what Core found", async () => {
	let finish: (scans: ScanResult[]) => void = () => undefined;
	answers.push(
		() =>
			new Promise((resolve) => {
				finish = resolve;
			})
	);
	const { host } = await render(true);
	expect(detectCalls).toBe(1);
	expect(host.textContent).toBe("detecting:");
	await act(async () => {
		finish([claude]);
		await Promise.resolve();
	});
	expect(host.textContent).toBe("done:/home/ada/.claude");
});

test("a node that could not be read fails apart from nothing found, and Retry scans again", async () => {
	answers.push(() => Promise.reject(new Error("Core is unreachable")));
	answers.push(() => Promise.resolve([claude]));
	const { host } = await render(true);
	expect(host.textContent).toBe("failed:");
	await act(async () => {
		view?.retry();
		await Promise.resolve();
	});
	expect(detectCalls).toBe(2);
	expect(host.textContent).toBe("done:/home/ada/.claude");
});

test("nothing found is done with no scans", async () => {
	answers.push(() => Promise.resolve([]));
	const { host } = await render(true);
	expect(host.textContent).toBe("done:");
});

test("a closed surface scans nothing until it opens, and opening scans afresh", async () => {
	const { host, rerender } = await render(false);
	expect(detectCalls).toBe(0);
	expect(host.textContent).toBe("idle:");
	answers.push(() => Promise.resolve([claude]));
	await rerender(true);
	expect(detectCalls).toBe(1);
	expect(host.textContent).toBe("done:/home/ada/.claude");
	// A rebuilt target object for the same node does not scan again.
	await rerender(true);
	expect(detectCalls).toBe(1);
	await rerender(false);
	expect(view?.status).toBe("idle");
	answers.push(() => Promise.resolve([]));
	await rerender(true);
	expect(detectCalls).toBe(2);
	expect(host.textContent).toBe("done:");
});
