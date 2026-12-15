import { afterEach, describe, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import type { SharedFilesResult } from "@/src/hooks/useSharedFiles.ts";
import type { SharedFile } from "@/src/lib/shared-files.ts";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

// React DOM decides at load whether the page has `input` events. Loaded before
// the document exists, it never turns typing into `onChange`, so load it after.
const { createRoot } = await import("react-dom/client");
const { SHARED_FILES_STEP, SharedFilesView } = await import(
	"./SharedFilesView.tsx"
);
const { SharedFileRow, SharedImageTile } = await import(
	"./SharedFileItems.tsx"
);

const PNG = "data:image/png;base64,AAAA";

function file(overrides: Partial<SharedFile> & { id: string }): SharedFile {
	return {
		conversationId: "c1",
		conversationTitle: "Launch plan",
		createdAt: 1_764_460_800_000,
		messageId: "m1",
		name: `${overrides.id}.pdf`,
		origin: "attachment",
		postedBy: { kind: "user", name: "Mia" },
		...overrides,
	};
}

function result(overrides: Partial<SharedFilesResult> = {}): SharedFilesResult {
	return {
		files: [],
		hasMore: false,
		loadingMore: false,
		loadMore: () => undefined,
		retry: () => undefined,
		source: "node",
		status: "ready",
		...overrides,
	};
}

function handlers() {
	return {
		onDownload: mock((_file: SharedFile) => undefined),
		onOpen: mock((_file: SharedFile) => undefined),
		onShowInChat: mock((_file: SharedFile) => undefined),
	};
}

let root: Root | null = null;
let container: HTMLElement;

afterEach(() => {
	act(() => root?.unmount());
	root = null;
	container?.remove();
});

function render(node: ReactNode) {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	act(() => root?.render(node));
	return container;
}

function click(element: Element | null | undefined) {
	if (!element) {
		throw new Error("element missing");
	}
	act(() => {
		element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
	});
}

function buttonByLabel(label: string) {
	return container.querySelector(`button[aria-label="${label}"]`);
}

function typeInto(input: HTMLInputElement, value: string) {
	act(() => {
		const setter = Object.getOwnPropertyDescriptor(
			HTMLInputElement.prototype,
			"value"
		)?.set;
		setter?.call(input, value);
		input.dispatchEvent(new Event("input", { bubbles: true }));
	});
}

describe("SharedFilesView states", () => {
	test("loading shows placeholder rows", () => {
		render(
			<SharedFilesView
				handlers={handlers()}
				result={result({ status: "loading" })}
				showChat={false}
			/>
		);
		expect(container.textContent).toContain("Loading files");
	});

	test("an error offers Retry", () => {
		const retry = mock(() => undefined);
		render(
			<SharedFilesView
				handlers={handlers()}
				result={result({ retry, status: "error" })}
				showChat={false}
			/>
		);
		expect(
			container.querySelector('[data-testid="shared-files-error"]')
		).not.toBeNull();
		const button = [...container.querySelectorAll("button")].find(
			(element) => element.textContent === "Retry"
		);
		click(button);
		expect(retry).toHaveBeenCalledTimes(1);
	});

	test("a node without the route says so", () => {
		render(
			<SharedFilesView
				handlers={handlers()}
				result={result({ status: "unsupported" })}
				showChat
			/>
		);
		expect(container.textContent).toContain(
			"Not available on this computer yet"
		);
	});

	test("no files says so", () => {
		render(
			<SharedFilesView
				handlers={handlers()}
				result={result()}
				showChat={false}
			/>
		);
		expect(container.textContent).toContain("No files yet");
	});

	test("a failed first load next to files on screen says so and retries", () => {
		const retry = mock(() => undefined);
		const loadMore = mock(() => undefined);
		render(
			<SharedFilesView
				handlers={handlers()}
				result={result({
					error: "you cannot open conversation 'c1'",
					files: [file({ id: "a" })],
					loadMore,
					retry,
					status: "error",
				})}
				showChat={false}
			/>
		);
		expect(container.textContent).toContain("Couldn't load more files.");
		expect(container.textContent).not.toContain("Update Ryu");
		const button = [...container.querySelectorAll("button")].find(
			(element) => element.textContent === "Retry"
		);
		click(button);
		expect(retry).toHaveBeenCalledTimes(1);
		expect(loadMore).toHaveBeenCalledTimes(0);
	});

	test("files from the messages on screen are labelled", () => {
		render(
			<SharedFilesView
				handlers={handlers()}
				result={result({ files: [file({ id: "a" })], source: "local" })}
				showChat={false}
			/>
		);
		expect(container.textContent).toContain(
			"Showing the files of the messages loaded in this chat."
		);
	});
});

describe("SharedFilesView list", () => {
	const files = [
		file({ createdAt: 1, id: "old" }),
		file({
			createdAt: 3,
			id: "shot",
			mediaType: "image/png",
			name: "shot.png",
			url: PNG,
		}),
		file({ createdAt: 2, id: "notes", name: "notes.zip" }),
	];

	test("images draw as tiles, other files as rows, newest first", () => {
		render(
			<SharedFilesView
				handlers={handlers()}
				result={result({ files })}
				showChat
			/>
		);
		const tiles = container.querySelectorAll(
			'[data-testid="shared-image-tile"]'
		);
		const rows = container.querySelectorAll('[data-testid="shared-file-row"]');
		expect(tiles).toHaveLength(1);
		expect(tiles[0]?.querySelector("img")?.getAttribute("src")).toBe(PNG);
		expect([...rows].map((row) => row.textContent?.split("Mia")[0])).toEqual([
			"notes.zip",
			"old.pdf",
		]);
		// A project names the chat each file came from.
		expect(rows[0]?.textContent).toContain("Launch plan");
	});

	test("the kind filters and the search narrow the list", () => {
		render(
			<SharedFilesView
				handlers={handlers()}
				result={result({ files })}
				showChat
			/>
		);
		const images = [...container.querySelectorAll("button")].find(
			(element) => element.textContent === "Images"
		);
		click(images);
		expect(
			container.querySelectorAll('[data-testid="shared-file-row"]')
		).toHaveLength(0);
		expect(
			container.querySelectorAll('[data-testid="shared-image-tile"]')
		).toHaveLength(1);

		const all = [...container.querySelectorAll("button")].find(
			(element) => element.textContent === "All"
		);
		click(all);
		const search = container.querySelector(
			'input[aria-label="Search files"]'
		) as HTMLInputElement;
		typeInto(search, "zip");
		expect(
			container.querySelectorAll('[data-testid="shared-file-row"]')
		).toHaveLength(1);
		typeInto(search, "nothing like it");
		expect(container.textContent).toContain("No files match");
	});

	test("a row opens, downloads and jumps to the chat", () => {
		const actions = handlers();
		const inline = file({ id: "inline", url: "data:text/plain,hi" });
		render(
			<SharedFilesView
				handlers={actions}
				result={result({ files: [inline] })}
				showChat={false}
			/>
		);
		click(buttonByLabel("Open inline.pdf"));
		click(buttonByLabel("Download inline.pdf"));
		click(buttonByLabel("Show inline.pdf in chat"));
		expect(actions.onOpen).toHaveBeenCalledWith(inline);
		expect(actions.onDownload).toHaveBeenCalledWith(inline);
		expect(actions.onShowInChat).toHaveBeenCalledWith(inline);
	});

	test("Download shows only where the chat allows it", () => {
		render(
			<SharedFilesView
				handlers={handlers()}
				result={result({
					files: [file({ id: "web", url: "https://x.test/a.pdf" })],
				})}
				showChat={false}
			/>
		);
		expect(buttonByLabel("Download web.pdf")).toBeNull();
		expect(buttonByLabel("Show web.pdf in chat")).not.toBeNull();
	});

	test("an image opens the lightbox, not the open handler", () => {
		const actions = handlers();
		render(
			<SharedFilesView handlers={actions} result={result({ files })} showChat />
		);
		click(buttonByLabel("Open shot.png"));
		expect(actions.onOpen).not.toHaveBeenCalled();
	});

	test("Show more draws the next step, then asks the node", () => {
		const loadMore = mock(() => undefined);
		const many = Array.from({ length: SHARED_FILES_STEP + 5 }, (_, index) =>
			file({ createdAt: index, id: `f${index}`, name: `f${index}.zip` })
		);
		render(
			<SharedFilesView
				handlers={handlers()}
				result={result({ files: many, hasMore: true, loadMore })}
				showChat={false}
			/>
		);
		const rows = () =>
			container.querySelectorAll('[data-testid="shared-file-row"]').length;
		expect(rows()).toBe(SHARED_FILES_STEP);
		const more = [...container.querySelectorAll("button")].find(
			(element) => element.textContent === "Show more"
		);
		click(more);
		expect(rows()).toBe(SHARED_FILES_STEP + 5);
		expect(loadMore).toHaveBeenCalledTimes(1);
	});
});

describe("SharedFileItems", () => {
	test("a row names an unnamed file and an unnamed agent", () => {
		render(
			<ul>
				<SharedFileRow
					file={file({
						id: "x",
						name: "",
						origin: "artifact",
						postedBy: { kind: "agent" },
						size: 2048,
					})}
					onDownload={() => undefined}
					onOpen={() => undefined}
					onShowInChat={() => undefined}
					showChat={false}
				/>
			</ul>
		);
		expect(container.textContent).toContain("Untitled file");
		expect(container.textContent).toContain("Agent");
		expect(container.textContent).toContain("2.0 KB");
		expect(container.textContent).not.toContain("Launch plan");
	});

	test("an image without a drawable address shows an icon", () => {
		render(
			<ul>
				<SharedImageTile
					file={file({
						id: "svg",
						mediaType: "image/svg+xml",
						name: "logo.svg",
						url: "data:image/svg+xml;base64,PHN2Zz4=",
					})}
					onDownload={() => undefined}
					onOpen={() => undefined}
					onShowInChat={() => undefined}
					showChat={false}
				/>
			</ul>
		);
		expect(container.querySelector("img")).toBeNull();
		expect(
			container.querySelector('button[aria-label="Open logo.svg"] svg')
		).not.toBeNull();
	});
});
