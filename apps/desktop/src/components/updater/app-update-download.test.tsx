// A failed update must leave a working way to the installer: a link to the
// offered version's release page (or the public download page) that opens in
// the system browser, and a browser fallback when the native opener fails.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { createRoot } = await import("react-dom/client");
const {
	UPDATE_DOWNLOADS_URL,
	openUpdateDownload,
	updateDownloadUrl,
	updateFailureDescription,
} = await import("./app-update-download.tsx");

const nativeOpened: string[] = [];
let nativeFails = false;
function openNative(url: string): Promise<void> {
	nativeOpened.push(url);
	return nativeFails
		? Promise.reject(new Error("no shell"))
		: Promise.resolve();
}

const RELEASE_PAGE = "https://github.com/amajorai/ryu/releases/tag/v0.5.5";
const SENTENCE =
	"This update can't be installed automatically. Download it from the release page.";

const originalWindowOpen = window.open;
const originalWarn = console.warn;
let browserOpened: string[];
let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
	nativeOpened.length = 0;
	nativeFails = false;
	browserOpened = [];
	window.open = ((url?: string | URL) => {
		browserOpened.push(String(url));
		return null;
	}) as typeof window.open;
	console.warn = () => undefined;
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
	window.open = originalWindowOpen;
	console.warn = originalWarn;
});

function renderBody(url: string, onOpen: (url: string) => void): void {
	act(() => {
		root.render(updateFailureDescription(SENTENCE, url, onOpen));
	});
}

function downloadLink(): HTMLAnchorElement {
	const link = container.querySelector<HTMLAnchorElement>(
		"a[data-update-download-link]"
	);
	if (!link) {
		throw new Error("the failure body has no download link");
	}
	return link;
}

async function flush(): Promise<void> {
	await act(async () => {
		await Promise.resolve();
		await Promise.resolve();
	});
}

test("links the offered version's release page", () => {
	expect(updateDownloadUrl({ html_url: RELEASE_PAGE })).toBe(RELEASE_PAGE);
});

test("falls back to the public download page without a safe release page", () => {
	for (const htmlUrl of [null, "", "javascript:alert(1)", "file:///C:/x"]) {
		expect(updateDownloadUrl({ html_url: htmlUrl })).toBe(UPDATE_DOWNLOADS_URL);
	}
	expect(new URL(UPDATE_DOWNLOADS_URL).protocol).toBe("https:");
});

test("the failure body keeps the reason and shows a real download link", () => {
	renderBody(RELEASE_PAGE, () => undefined);
	expect(container.textContent).toContain(SENTENCE);
	const link = downloadLink();
	expect(link.textContent).toBe("Open downloads");
	expect(link.getAttribute("href")).toBe(RELEASE_PAGE);
	expect(link.getAttribute("rel")).toBe("noopener");
});

test("clicking the link opens that page outside the webview", () => {
	const opened: string[] = [];
	renderBody(RELEASE_PAGE, (url) => opened.push(url));
	const click = new window.MouseEvent("click", {
		bubbles: true,
		cancelable: true,
	});
	let bubbled = false;
	const onBodyClick = () => {
		bubbled = true;
	};
	document.body.addEventListener("click", onBodyClick);
	act(() => {
		downloadLink().dispatchEvent(click);
	});
	expect(opened).toEqual([RELEASE_PAGE]);
	expect(click.defaultPrevented).toBe(true);
	document.body.removeEventListener("click", onBodyClick);
	expect(bubbled).toBe(false);
});

test("a press on the link never reaches the toast's pointer capture", () => {
	// Stands in for sileo's toast <button>, whose pointerdown handler captures
	// the pointer and so steals the click from anything inside it.
	const captured: string[] = [];
	const capture = (event: { target: EventTarget }) => {
		captured.push((event.target as HTMLElement).tagName);
	};
	act(() => {
		root.render(
			<button data-sileo-toast="" onPointerDown={capture} type="button">
				{updateFailureDescription(SENTENCE, RELEASE_PAGE, () => undefined)}
			</button>
		);
	});
	const press = () =>
		new window.PointerEvent("pointerdown", { bubbles: true, pointerId: 1 });
	act(() => {
		downloadLink().dispatchEvent(press());
	});
	expect(captured).toEqual([]);
	const sentence = container.querySelector("p");
	act(() => {
		sentence?.dispatchEvent(press());
	});
	expect(captured).toEqual(["P"]);
});

test("opens the page through the native shell", async () => {
	openUpdateDownload(RELEASE_PAGE, openNative);
	await flush();
	expect(nativeOpened).toEqual([RELEASE_PAGE]);
	expect(browserOpened).toEqual([]);
});

test("falls back to the browser when the native shell refuses", async () => {
	nativeFails = true;
	openUpdateDownload(UPDATE_DOWNLOADS_URL, openNative);
	await flush();
	expect(nativeOpened).toEqual([UPDATE_DOWNLOADS_URL]);
	expect(browserOpened).toEqual([UPDATE_DOWNLOADS_URL]);
});
