import { afterEach, describe, expect, test } from "bun:test";
import { act } from "react";

import type { I18nRuntime as Runtime } from "./core.ts";
import { registerTestDom } from "./test-dom-env.ts";

await registerTestDom();
const { loadReactDomClient, loadReactDomServer } = await import(
	"./test-dom-env.ts"
);
const { hydrateRoot } = await loadReactDomClient();
const { renderToString } = await loadReactDomServer();
const { I18nRuntime } = await import("./core.ts");
const { I18nContext, useI18n } = await import("./react-context.tsx");
const { messageIdForLiteral, registerLiteralCatalogLoader } = await import(
	"./literal-catalog.ts"
);

// A server render never waits for the lazily loaded official literal catalog,
// so it prints the English source; a browser that already has the catalog
// when a component hydrates must print that same English first, or React
// throws #418 and redraws the page. This is what failed on every public page
// requested in German or Japanese.

const SOURCE = "Return to the summit";
const GERMAN = { [SOURCE]: "Zurück zum Gipfel" };
const id = messageIdForLiteral(SOURCE);

function settle(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

function germanRuntime() {
	return new I18nRuntime([], { initialLocale: "de", initialPackId: null });
}

function Label() {
	const { t } = useI18n();
	return <span>{t(id, {}, SOURCE)}</span>;
}

function page(runtime: Runtime) {
	return (
		<I18nContext.Provider value={{ hostMethods: runtime, runtime, version: 0 }}>
			<Label />
		</I18nContext.Provider>
	);
}

afterEach(() => {
	registerLiteralCatalogLoader(null);
	document.body.innerHTML = "";
});

describe("lazily loaded literal catalogs and hydration", () => {
	test("a runtime answers as the server did until the component hydrates", async () => {
		registerLiteralCatalogLoader(() => Promise.resolve(GERMAN));
		const runtime = germanRuntime();
		expect(runtime.mayDifferFromServer()).toBe(true);
		expect(runtime.translateAsServer(id, {}, SOURCE)).toBe(SOURCE);
		await settle();

		expect(runtime.translate(id, {}, SOURCE)).toBe("Zurück zum Gipfel");
		expect(runtime.translateAsServer(id, {}, SOURCE)).toBe(SOURCE);
		expect(runtime.overlayMessage(id, true)).toBeUndefined();
		expect(runtime.overlayMessage(id)).toBe("Zurück zum Gipfel");
	});

	test("hydrates the server's English, then shows the translation", async () => {
		registerLiteralCatalogLoader(() => Promise.resolve(GERMAN));
		const html = renderToString(page(germanRuntime()));
		expect(html).toContain(SOURCE);

		// The browser's runtime has the catalog before the component hydrates.
		const client = germanRuntime();
		client.overlayMessage(id);
		await settle();
		expect(client.translate(id, {}, SOURCE)).toBe("Zurück zum Gipfel");

		const container = document.createElement("div");
		container.innerHTML = html;
		document.body.append(container);
		const recoverable: unknown[] = [];
		await act(async () => {
			hydrateRoot(container, page(client), {
				onRecoverableError: (error) => {
					recoverable.push(error);
				},
			});
			await settle();
		});

		expect(recoverable).toEqual([]);
		expect(container.textContent).toBe("Zurück zum Gipfel");
	});

	test("a bundled catalog serves the server render, so nothing is held back", () => {
		registerLiteralCatalogLoader(() => GERMAN);
		const runtime = germanRuntime();
		expect(runtime.translateAsServer(id, {}, SOURCE)).toBe("Zurück zum Gipfel");
		expect(renderToString(page(germanRuntime()))).toContain(
			"Zurück zum Gipfel"
		);
	});

	test("English and catalog-free runtimes hydrate with no second pass", () => {
		registerLiteralCatalogLoader(() => Promise.resolve(GERMAN));
		const english = new I18nRuntime([], {
			initialLocale: "en",
			initialPackId: null,
		});
		expect(english.mayDifferFromServer()).toBe(false);

		registerLiteralCatalogLoader(null);
		expect(germanRuntime().mayDifferFromServer()).toBe(false);
	});
});
