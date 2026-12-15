import { afterEach, describe, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import type {
	ListSharedFilesInput,
	SharedFilesPage,
} from "@/src/lib/api/shared-files.ts";
import type { SharedFile } from "@/src/lib/shared-files.ts";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const conversations = [
	{ folderPath: "/w/app", id: "c-old", title: "Kickoff", updatedAt: 1 },
	{ folderPath: "/w/app/", id: "c-new", title: "Launch plan", updatedAt: 5 },
	{ folderPath: "/w/other", id: "c-elsewhere", title: "Other", updatedAt: 9 },
];

mock.module("@/src/contexts/ChatHistoryContext.tsx", () => ({
	useChatHistoryContext: () => ({ listConversations: () => conversations }),
}));
mock.module("@/src/store/useWorkspaceStore.ts", () => ({
	useWorkspaceStore: (select: (state: { projects: never[] }) => unknown) =>
		select({ projects: [] }),
}));
mock.module("@/src/hooks/useActiveNode.ts", () => ({
	useActiveNode: () => ({ token: "t", url: "http://node.test", userJwt: null }),
}));
mock.module("@/src/hooks/useSharedFileHandlers.ts", () => ({
	useSharedFileHandlers: () => ({
		onDownload: () => undefined,
		onOpen: () => undefined,
		onShowInChat: () => undefined,
	}),
}));
// The default client: a node that predates the route (404).
mock.module("@/src/lib/api/shared-files.ts", () => ({
	isSharedFilesRouteMissing: (error: unknown) =>
		error instanceof Error && error.message === "route missing",
	listSharedFiles: () => Promise.reject(new Error("route missing")),
	MAX_SHARED_FILE_CONVERSATIONS: 200,
}));
mock.module(
	"@/src/components/panels/workspace-panels/file-tree-panel.tsx",
	() => ({
		FileTreePanel: ({ folder }: { folder: string }) => (
			<div data-testid="file-tree">{folder}</div>
		),
	})
);

const { ProjectSharedFiles, withChatTitles } = await import(
	"./ProjectSharedFiles.tsx"
);
const { default: ProjectFilesPage } = await import(
	"@/src/pages/ProjectFilesPage.tsx"
);

function file(overrides: Partial<SharedFile> & { id: string }): SharedFile {
	return {
		conversationId: "c-new",
		messageId: "m1",
		name: "brief.pdf",
		origin: "attachment",
		postedBy: { kind: "user", name: "Mia" },
		...overrides,
	};
}

let root: Root | null = null;
let container: HTMLElement;

afterEach(() => {
	act(() => root?.unmount());
	root = null;
	container?.remove();
});

async function render(node: ReactNode) {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () => {
		root?.render(node);
		await Promise.resolve();
	});
}

describe("withChatTitles", () => {
	test("fills a missing title and keeps the node's own", () => {
		const titles = new Map([["c-new", "Launch plan"]]);
		const filled = withChatTitles(
			[
				file({ id: "a" }),
				file({ conversationTitle: "From node", id: "b" }),
				file({ conversationId: "unknown", id: "c" }),
			],
			titles
		);
		expect(filled.map((f) => f.conversationTitle)).toEqual([
			"Launch plan",
			"From node",
			undefined,
		]);
	});
});

describe("ProjectSharedFiles", () => {
	test("asks the node for the project's chats, newest first", async () => {
		const calls: ListSharedFilesInput[] = [];
		const list = (_target: ApiTarget, input: ListSharedFilesInput) => {
			calls.push(input);
			return Promise.resolve<SharedFilesPage>({
				files: [file({ id: "c-new:m1:0" })],
				nextCursor: null,
			});
		};
		await render(<ProjectSharedFiles folder="/w/app" list={list} />);
		expect(calls[0]?.conversationIds).toEqual(["c-new", "c-old"]);
		expect(container.textContent).toContain("brief.pdf");
		// The chat title comes from the chat list when the node sends none.
		expect(container.textContent).toContain("Launch plan");
	});

	test("an older node says the list is not available yet", async () => {
		await render(<ProjectSharedFiles folder="/w/app" />);
		await act(async () => {
			await Promise.resolve();
		});
		expect(container.textContent).toContain(
			"Not available on this computer yet"
		);
	});
});

describe("ProjectFilesPage", () => {
	test("opens on the folder tree and switches to the shared files", async () => {
		await render(<ProjectFilesPage folder="/w/app" />);
		expect(container.querySelector('[data-testid="file-tree"]')).not.toBeNull();
		const shared = [...container.querySelectorAll("button")].find(
			(element) => element.textContent === "Shared in chats"
		);
		await act(async () => {
			shared?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
			await Promise.resolve();
		});
		expect(container.querySelector('[data-testid="file-tree"]')).toBeNull();
		expect(
			container.querySelector('[data-testid="shared-files-view"]')
		).not.toBeNull();
	});

	test("reopens a project on the view chosen there, and only there", async () => {
		localStorage.clear();
		await render(<ProjectFilesPage folder="/w/remember" />);
		const shared = [...container.querySelectorAll("button")].find(
			(element) => element.textContent === "Shared in chats"
		);
		await act(async () => {
			shared?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
			await Promise.resolve();
		});
		act(() => root?.unmount());
		container.remove();

		// Coming back (Back, Forward or a reload) remounts the page.
		await render(<ProjectFilesPage folder="/w/remember" />);
		expect(
			container.querySelector('[data-testid="shared-files-view"]')
		).not.toBeNull();
		act(() => root?.unmount());
		container.remove();

		await render(<ProjectFilesPage folder="/w/elsewhere" />);
		expect(container.querySelector('[data-testid="file-tree"]')).not.toBeNull();
		localStorage.clear();
	});
});
