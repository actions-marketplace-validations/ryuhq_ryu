import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

const ownsDom = typeof document === "undefined";
if (ownsDom) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
const { MediaLightbox, naturalMediaSize } = await import(
	"./media-lightbox.tsx"
);

const LABELS = {
	close: "Close image preview",
	dialog: "Architecture diagram",
	download: "Download Architecture diagram",
	trigger: "Open Architecture diagram",
	zoomIn: "Zoom in",
	zoomOut: "Zoom out",
};
const SRC = "/blog/architecture.png";

let root: Root | undefined;
let container: HTMLElement | undefined;
afterEach(async () => {
	await act(async () => {
		root?.unmount();
	});
	container?.remove();
	root = undefined;
	container = undefined;
});
afterAll(async () => {
	if (ownsDom) {
		await GlobalRegistrator.unregister();
	}
});

async function render(node: ReactNode): Promise<void> {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () => {
		root?.render(node);
	});
}

async function waitFor<T>(read: () => T | null | undefined): Promise<T> {
	for (let attempt = 0; attempt < 100; attempt += 1) {
		const value = read();
		if (value) {
			return value;
		}
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 20));
		});
	}
	throw new Error("Timed out waiting for the lightbox");
}

function trigger(): HTMLButtonElement {
	const button = document.querySelector<HTMLButtonElement>(
		'[data-slot="media-lightbox-trigger"]'
	);
	if (!button) {
		throw new Error("Trigger did not render");
	}
	return button;
}

function dialog(): HTMLElement | null {
	return document.querySelector<HTMLElement>('[role="dialog"]');
}

async function openViewer(): Promise<HTMLElement> {
	await act(async () => {
		trigger().click();
	});
	return await waitFor(dialog);
}

describe("MediaLightbox trigger", () => {
	test("renders the inline image as a labelled button without the viewer", () => {
		const markup = renderToStaticMarkup(
			<MediaLightbox alt="Architecture diagram" labels={LABELS} src={SRC} />
		);
		expect(markup).toContain('aria-label="Open Architecture diagram"');
		expect(markup).toContain(`src="${SRC}"`);
		expect(markup).toContain('alt="Architecture diagram"');
		expect(markup).not.toContain('role="dialog"');
	});

	test("shows custom trigger content in place of the media", () => {
		const markup = renderToStaticMarkup(
			<MediaLightbox alt="Cover" labels={LABELS} src={SRC}>
				<span data-testid="cover">Cover art</span>
			</MediaLightbox>
		);
		expect(markup).toContain('data-testid="cover"');
		expect(markup).not.toContain("<img");
	});

	test("shows a video trigger with a play mark and no autoplay", () => {
		const markup = renderToStaticMarkup(
			<MediaLightbox
				alt="Screen recording"
				kind="video"
				labels={LABELS}
				src="/clip.mp4"
			/>
		);
		expect(markup).toContain("<video");
		expect(markup).toContain('preload="metadata"');
		expect(markup).not.toContain("autoplay");
	});
});

describe("naturalMediaSize", () => {
	test("is empty for a missing or unloaded element", () => {
		expect(naturalMediaSize(null)).toBeNull();
		expect(naturalMediaSize(document.createElement("img"))).toBeNull();
	});

	test("reads a loaded image's intrinsic size", () => {
		const image = document.createElement("img");
		Object.defineProperty(image, "naturalWidth", { value: 1600 });
		Object.defineProperty(image, "naturalHeight", { value: 900 });
		expect(naturalMediaSize(image)).toEqual({ height: 900, width: 1600 });
	});
});

describe("MediaLightbox viewer", () => {
	test("opens a named dialog with close, download and zoom controls", async () => {
		await render(
			<MediaLightbox
				alt="Architecture diagram"
				downloadName="architecture.png"
				height={900}
				labels={LABELS}
				src={SRC}
				width={1600}
			/>
		);
		const viewer = await openViewer();
		expect(viewer.getAttribute("aria-label")).toBe("Architecture diagram");
		expect(viewer.getAttribute("aria-modal")).toBe("true");
		expect(
			viewer.querySelector('button[aria-label="Close image preview"]')
		).not.toBeNull();
		expect(viewer.querySelector('button[aria-label="Zoom in"]')).not.toBeNull();
		expect(
			viewer.querySelector('button[aria-label="Zoom out"]')
		).not.toBeNull();
		const download = viewer.querySelector<HTMLAnchorElement>(
			'a[aria-label="Download Architecture diagram"]'
		);
		expect(download?.getAttribute("href")).toBe(SRC);
		expect(download?.getAttribute("download")).toBe("architecture.png");
		const image = viewer.querySelector<HTMLImageElement>(`img[src="${SRC}"]`);
		expect(image?.getAttribute("alt")).toBe("Architecture diagram");
	});

	test("leaves out the download link when no label is given", async () => {
		const { download: _download, ...labels } = LABELS;
		await render(<MediaLightbox alt="Diagram" labels={labels} src={SRC} />);
		const viewer = await openViewer();
		expect(viewer.querySelector("a[download]")).toBeNull();
	});

	test("the close control closes the viewer", async () => {
		await render(<MediaLightbox alt="Diagram" labels={LABELS} src={SRC} />);
		const viewer = await openViewer();
		await act(async () => {
			viewer
				.querySelector<HTMLButtonElement>(
					'button[aria-label="Close image preview"]'
				)
				?.click();
		});
		await waitFor(
			() => dialog() === null || dialog()?.hasAttribute("data-closed")
		);
	});

	test("Escape closes the viewer", async () => {
		await render(<MediaLightbox alt="Diagram" labels={LABELS} src={SRC} />);
		const viewer = await openViewer();
		await act(async () => {
			viewer.dispatchEvent(
				new KeyboardEvent("keydown", { bubbles: true, key: "Escape" })
			);
		});
		await waitFor(
			() => dialog() === null || dialog()?.hasAttribute("data-closed")
		);
	});

	test("plays video with controls and shows no zoom controls", async () => {
		await render(
			<MediaLightbox
				alt="Screen recording"
				kind="video"
				labels={LABELS}
				src="/clip.mp4"
			/>
		);
		const viewer = await openViewer();
		const video = viewer.querySelector("video");
		expect(video?.hasAttribute("controls")).toBe(true);
		expect(video?.getAttribute("src")).toBe("/clip.mp4");
		expect(viewer.querySelector('button[aria-label="Zoom in"]')).toBeNull();
	});
});
