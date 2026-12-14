import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import {
	button,
	click,
	installNativeBridge,
	registerDomWithNativeNetworking,
	text,
	until,
} from "../components/settings/unswept-b.test-support.ts";

// The agent's Integrations panel: a refused clipboard write or a refused
// browser open must show an error toast instead of doing nothing.
registerDomWithNativeNetworking();

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");
const { IntegrationsPanel } = await import(
	"./AgentEditPage-integrations-panel.tsx"
);

type Root = ReturnType<typeof createRoot>;

const realFetch = globalThis.fetch;
let root: Root | null = null;
let bridge: ReturnType<typeof installNativeBridge> | null = null;

beforeEach(async () => {
	globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		if (url.pathname === "/api/gateway/config") {
			// A gateway always serves `auth` and `providers`; the client rejects a
			// config without them, and the panel then hides the gateway URL.
			return Response.json({
				auth: { api_keys: [], require_auth: false },
				providers: {
					anthropic: null,
					core: null,
					genai: null,
					local: null,
					openai: null,
					openrouter: null,
				},
			});
		}
		return Response.json({ error: "Unexpected request" }, { status: 404 });
	}) as typeof fetch;
	window.fetch = globalThis.fetch;
	bridge = installNativeBridge();
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () =>
		root?.render(
			<>
				<Toaster />
				<IntegrationsPanel
					agentId="agent-1"
					target={{ token: "node-token", url: "http://127.0.0.1:7980" }}
				/>
			</>
		)
	);
});

afterEach(async () => {
	const mounted = root;
	root = null;
	await act(async () => mounted?.unmount());
	bridge?.uninstall();
	bridge = null;
	globalThis.fetch = realFetch;
	window.fetch = realFetch;
	sileo.clear();
	document.body.replaceChildren();
});

test("a refused clipboard write for the code sample shows an error toast", async () => {
	const refused = spyOn(navigator.clipboard, "writeText").mockRejectedValue(
		new Error("Clipboard is blocked")
	);
	try {
		await click(button("Copy code sample"));
		await until(
			() => text().includes("Couldn't copy to clipboard"),
			"copy failure toast"
		);
		expect(text()).toContain("Clipboard is blocked");
	} finally {
		refused.mockRestore();
	}
});

test("a refused clipboard write for the gateway URL shows an error toast", async () => {
	await until(
		() => text().includes("Gateway base URL"),
		"gateway section loaded"
	);
	const refused = spyOn(navigator.clipboard, "writeText").mockRejectedValue(
		new Error("Clipboard is blocked")
	);
	try {
		await click(button("Copy gateway URL"));
		await until(
			() => text().includes("Couldn't copy to clipboard"),
			"gateway copy failure toast"
		);
	} finally {
		refused.mockRestore();
	}
});

test("a refused browser open for the integration docs shows an error toast", async () => {
	bridge?.failWith("No browser is available");
	await click(button("Read integration docs"));
	await until(
		() => text().includes("Couldn't open this page"),
		"docs failure toast"
	);
	expect(text()).toContain("No browser is available");
});
