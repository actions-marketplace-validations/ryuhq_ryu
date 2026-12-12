import { afterEach, expect, test } from "bun:test";
import {
	button,
	click,
	installNativeBridge,
	registerDomWithNativeNetworking,
	text,
	until,
} from "./unswept-b.test-support.ts";

// "Learn more" hands the training commitment page to the native shell. When
// the shell refuses (no default browser), the click must say so in an error
// toast instead of doing nothing.
const FRONTEND = "https://ryu-frontend.training-refused.test";
process.env.VITE_APP_FRONTEND_URL = FRONTEND;
registerDomWithNativeNetworking();

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");
const { TrainingDataNotice } = await import("./TrainingDataNotice.tsx");

let root: ReturnType<typeof createRoot> | null = null;
let bridge: ReturnType<typeof installNativeBridge> | null = null;

afterEach(async () => {
	const mounted = root;
	root = null;
	await act(async () => mounted?.unmount());
	await act(async () => sileo.clear());
	bridge?.uninstall();
	bridge = null;
	document.body.replaceChildren();
});

test("a refused Learn more open shows an error toast with the shell's reason", async () => {
	bridge = installNativeBridge();
	bridge.failWith("open_external: no default browser");
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () =>
		root?.render(
			<>
				<TrainingDataNotice />
				<Toaster position="bottom-right" />
			</>
		)
	);
	expect(text()).not.toContain("Couldn't open the link");

	await click(button("Learn more"));
	await until(
		() => text().includes("Couldn't open the link"),
		"training commitment open failure toast"
	);
	expect(text()).toContain("open_external: no default browser");
	expect(
		bridge.calls
			.filter((call) => call.command === "open_external")
			.map((call) => (call.args as { url?: unknown }).url)
	).toEqual([
		"https://docs.ryuhq.com/docs/surfaces/desktop/transparency#training-commitment",
	]);
});
