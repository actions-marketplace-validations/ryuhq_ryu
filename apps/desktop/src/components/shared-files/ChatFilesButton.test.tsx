import { afterEach, describe, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import type { SharedFile } from "@/src/lib/shared-files.ts";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const shownInChat: string[] = [];
mock.module("@/src/hooks/useSharedFileHandlers.ts", () => ({
	useSharedFileHandlers: () => ({
		onDownload: () => undefined,
		onOpen: () => undefined,
		onShowInChat: (file: SharedFile) => shownInChat.push(file.id),
	}),
}));

const listCalls: string[][] = [];
// The node answers 404: an older Core without the route.
mock.module("@/src/lib/api/shared-files.ts", () => ({
	isSharedFilesRouteMissing: () => true,
	listSharedFiles: (
		_target: ApiTarget,
		input: { conversationIds: string[] }
	) => {
		listCalls.push([...input.conversationIds]);
		return Promise.reject(new Error("404"));
	},
}));

const { ChatFilesButton, ChatFilesPanel } = await import(
	"./ChatFilesButton.tsx"
);
const { MobileLayoutContext } = await import("@ryu/ui/hooks/use-mobile.ts");

const target: ApiTarget = {
	url: "http://node.test",
	token: "t",
	userJwt: null,
};
const messages = [
	{
		createdAt: new Date(1000),
		id: "m1",
		metadata: { author: { name: "Mia" } },
		parts: [
			{
				filename: "brief.pdf",
				mediaType: "application/pdf",
				type: "file",
				url: "data:application/pdf;base64,AAAA",
			},
		],
		role: "user",
	},
	{
		id: "m2",
		parts: [
			{
				data: {
					prompt: "A red fox",
					status: "complete",
					url: "data:image/png;base64,AAAA",
				},
				type: "data-image-generation",
			},
		],
		role: "assistant",
	},
];

let root: Root | null = null;
let container: HTMLElement;

afterEach(() => {
	act(() => root?.unmount());
	root = null;
	container?.remove();
	shownInChat.length = 0;
	listCalls.length = 0;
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

describe("ChatFilesPanel", () => {
	test("lists the files of the messages on screen when the node has no route", async () => {
		const readMessages = mock(() => messages);
		await render(
			<ChatFilesPanel
				conversationId="c1"
				onLeave={() => undefined}
				readContext={() => ({
					agent: { id: "a1", name: "Designer" },
					conversationTitle: "Launch plan",
				})}
				readMessages={readMessages}
				target={target}
			/>
		);
		expect(listCalls).toEqual([["c1"]]);
		expect(readMessages).toHaveBeenCalledTimes(1);
		const text = document.body.textContent ?? "";
		expect(text).toContain("brief.pdf");
		expect(text).toContain("Mia");
		expect(text).toContain("A red fox");
		expect(text).toContain("Designer");
	});

	test("Show in chat closes the sheet first", async () => {
		const onLeave = mock(() => undefined);
		await render(
			<ChatFilesPanel
				conversationId="c1"
				onLeave={onLeave}
				readContext={() => ({})}
				readMessages={() => messages}
				target={target}
			/>
		);
		const button = document.body.querySelector(
			'button[aria-label="Show brief.pdf in chat"]'
		);
		act(() => {
			button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		});
		expect(onLeave).toHaveBeenCalledTimes(1);
		expect(shownInChat).toEqual(["c1:m1:0"]);
	});
});

describe("ChatFilesButton", () => {
	test("reads nothing until it is opened", async () => {
		const readMessages = mock(() => messages);
		await render(
			<ChatFilesButton
				conversationId="c1"
				readContext={() => ({})}
				readMessages={readMessages}
				target={target}
			/>
		);
		expect(readMessages).not.toHaveBeenCalled();
		expect(listCalls).toEqual([]);
		const button = container.querySelector('[data-testid="chat-files-button"]');
		expect(button?.getAttribute("aria-label")).toBe("Files in this chat");
		await act(async () => {
			button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
			await Promise.resolve();
		});
		expect(readMessages).toHaveBeenCalledTimes(1);
		expect(document.body.textContent).toContain("brief.pdf");
	});

	for (const [phone, side] of [
		[true, "bottom"],
		[false, "right"],
	] as const) {
		test(`opens as a ${side} sheet when phone layout is ${phone}`, async () => {
			await render(
				<MobileLayoutContext.Provider value={phone}>
					<ChatFilesButton
						conversationId="c1"
						readContext={() => ({})}
						readMessages={() => messages}
						target={target}
					/>
				</MobileLayoutContext.Provider>
			);
			const button = container.querySelector(
				'[data-testid="chat-files-button"]'
			);
			await act(async () => {
				button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
				await Promise.resolve();
			});
			const sheet = document.body.querySelector(
				'[data-testid="chat-files-sheet"]'
			);
			expect(sheet?.getAttribute("data-side")).toBe(side);
			// The full-width side sheet class would stretch a bottom drawer.
			expect(sheet?.className.includes("sm:max-w-md")).toBe(!phone);
		});
	}
});
