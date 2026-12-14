import { afterEach, describe, expect, test } from "bun:test";

import { registerTestDom } from "./test-dom-env.ts";

await registerTestDom();
const { observeDomLocalization } = await import("./dom-localizer.ts");
const { isAwaitingHydration } = await import("./react-dom-localizer.tsx");
const { registerLiteralCatalogLoader } = await import("./literal-catalog.ts");
const { I18nRuntime } = await import("./core.ts");

// A Suspense boundary that streams in after the page hydrated is plain server
// HTML until React hydrates it. Translating its text first makes React's
// hydration comparison fail (#418), so the localizer holds it back and
// translates it once React owns it.

const SOURCE = "Community stats";
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const disposers: (() => void)[] = [];

afterEach(() => {
	for (const dispose of disposers.splice(0)) {
		dispose();
	}
	registerLiteralCatalogLoader(null);
	document.body.innerHTML = "";
});

function tagAsReact(element: Element, props: object = {}): void {
	Reflect.set(element, "__reactFiber$test", {});
	Reflect.set(element, "__reactProps$test", props);
}

describe("markup awaiting hydration", () => {
	test("is held back, then translated once hydrated", async () => {
		registerLiteralCatalogLoader(() => ({
			[SOURCE]: "Community-Statistiken",
		}));
		const runtime = new I18nRuntime([], {
			initialLocale: "de",
			initialPackId: null,
		});
		const pending = document.createElement("p");
		pending.dataset.pending = "";
		pending.textContent = SOURCE;
		const ready = document.createElement("p");
		ready.textContent = SOURCE;
		document.body.append(pending, ready);

		disposers.push(
			observeDomLocalization({
				isPending: (element) =>
					element.closest("[data-pending]") !== null,
				root: document.body,
				state: () => ({
					availablePacks: runtime.availablePacks,
					hasOverlayMessage: (id: string) =>
						runtime.overlayMessage(id) !== undefined,
					t: (id: string, values?: Record<string, string>, fallback?: string) =>
						runtime.translate(id, values, fallback),
				}),
				translationKey: () => String(runtime.getVersion()),
			})
		);
		await wait(5);
		expect(ready.textContent).toBe("Community-Statistiken");
		expect(pending.textContent).toBe(SOURCE);

		delete pending.dataset.pending;
		await wait(250);
		expect(pending.textContent).toBe("Community-Statistiken");
	});

	test("is markup inside a React tree that React has not tagged", () => {
		const root = document.createElement("div");
		tagAsReact(root);
		const streamed = document.createElement("nav");
		const link = document.createElement("a");
		streamed.append(link);
		root.append(streamed);
		document.body.append(root);

		expect(isAwaitingHydration(root)).toBe(false);
		expect(isAwaitingHydration(streamed)).toBe(true);
		expect(isAwaitingHydration(link)).toBe(true);

		tagAsReact(streamed);
		tagAsReact(link);
		expect(isAwaitingHydration(link)).toBe(false);
	});

	test("is markup React tagged in a hydration pass that has not committed", () => {
		const root = document.createElement("div");
		tagAsReact(root);
		const link = document.createElement("a");
		const label = document.createElement("span");
		link.append(label);
		root.append(link);
		document.body.append(root);
		// A pass React dropped when the boundary suspended: its fibers keep
		// the `Hydrating` flag (4096) on the boundary's child fragment.
		const fragment = { flags: 4096, return: {} };
		Reflect.set(link, "__reactFiber$test", { flags: 0, return: fragment });
		Reflect.set(link, "__reactProps$test", {});

		expect(isAwaitingHydration(link)).toBe(true);
		expect(isAwaitingHydration(label)).toBe(true);

		// The next pass commits and React clears the flag.
		fragment.flags = 0;
		expect(isAwaitingHydration(link)).toBe(false);
		expect(isAwaitingHydration(label)).toBe(true);
	});

	test("never holds markup set through dangerouslySetInnerHTML or outside React", () => {
		const host = document.createElement("article");
		tagAsReact(host, { dangerouslySetInnerHTML: { __html: "<p>x</p>" } });
		const inner = document.createElement("p");
		host.append(inner);
		const outside = document.createElement("section");
		const child = document.createElement("span");
		outside.append(child);
		document.body.append(host, outside);

		expect(isAwaitingHydration(inner)).toBe(false);
		expect(isAwaitingHydration(child)).toBe(false);
	});
});
