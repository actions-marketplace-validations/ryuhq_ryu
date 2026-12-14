import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}

import { expect, mock, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const node = { url: "http://127.0.0.1:7980", token: "t", userJwt: null };
mock.module("@/src/hooks/useActiveNode.ts", () => ({
	useActiveNode: () => node,
}));
const realSurface = await import("@/src/contexts/app-surface-context.tsx");
// `mock.module` patches the imported namespace in place, so
// `realSurface.useAppSurface` would be this mock calling itself. Keep the
// original function before mocking.
const realUseAppSurface = realSurface.useAppSurface;
mock.module("@/src/contexts/app-surface-context.tsx", () => ({
	...realSurface,
	useAppSurface: () => ({
		...realUseAppSurface(),
		canUseNativeShell: true,
	}),
}));
const realNodes = await import("@/src/store/useNodeStore.ts");
mock.module("@/src/store/useNodeStore.ts", () => ({
	...realNodes,
	isLocalNode: () => true,
}));
const realPreferences = await import("@/src/lib/api/preferences.ts");
mock.module("@/src/lib/api/preferences.ts", () => ({
	...realPreferences,
	getPreference: async () => {
		throw new Error("Core is unreachable");
	},
}));

const { MemoryGitSourceCard } = await import("./MemoryGitSourceCard.tsx");

test("a saved folder Core could not read shows an error, not 'none chosen'", async () => {
	window.localStorage.clear();
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	await act(async () => {
		root.render(
			<MemoryGitSourceCard
				memories={[]}
				onImported={() => undefined}
				target={node}
			/>
		);
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
	expect(host.textContent).toContain(
		"Couldn't read the saved Memory Git folder."
	);
	await act(() => root.unmount());
	host.remove();
});
