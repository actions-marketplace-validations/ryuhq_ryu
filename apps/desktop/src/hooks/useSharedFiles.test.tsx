import { afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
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

const { ApiError } = await import("@/src/lib/api/client.ts");
const { useSharedFiles } = await import("./useSharedFiles.ts");
type Result = ReturnType<typeof useSharedFiles>;

const target: ApiTarget = {
	url: "http://shared-files.test",
	token: "t",
	userJwt: null,
};

function file(id: string, createdAt?: number): SharedFile {
	return {
		conversationId: "c1",
		createdAt,
		id,
		messageId: id,
		name: `${id}.pdf`,
		origin: "attachment",
		postedBy: { kind: "user" },
	};
}

interface Call {
	input: ListSharedFilesInput;
	reject: (error: unknown) => void;
	resolve: (page: SharedFilesPage) => void;
}

function fakeList() {
	const calls: Call[] = [];
	const list = (_target: ApiTarget, input: ListSharedFilesInput) =>
		new Promise<SharedFilesPage>((resolve, reject) => {
			calls.push({ input, reject, resolve });
		});
	return { calls, list };
}

let root: Root | null = null;

afterEach(() => {
	act(() => root?.unmount());
	root = null;
});

function mount(props: Parameters<typeof useSharedFiles>[0]) {
	const latest: { current: Result | null } = { current: null };
	function Probe(probeProps: Parameters<typeof useSharedFiles>[0]) {
		latest.current = useSharedFiles(probeProps);
		return null;
	}
	const container = document.createElement("div");
	root = createRoot(container);
	act(() => root?.render(<Probe {...props} />));
	return {
		latest,
		rerender: (next: Parameters<typeof useSharedFiles>[0]) =>
			act(() => root?.render(<Probe {...next} />)),
	};
}

async function settle(fn: () => void) {
	await act(async () => {
		fn();
		await Promise.resolve();
	});
}

describe("useSharedFiles", () => {
	test("lists the node's page merged with the files on screen", async () => {
		const { calls, list } = fakeList();
		const localFiles = [file("c1:local:0"), file("c1:m1:0")];
		const { latest } = mount({
			conversationIds: ["c1"],
			list,
			localFiles,
			target,
		});
		expect(latest.current?.status).toBe("loading");
		expect(calls[0]?.input.conversationIds).toEqual(["c1"]);
		await settle(() =>
			calls[0]?.resolve({
				files: [{ ...file("c1:m1:0"), name: "node copy" }],
				nextCursor: "n1",
			})
		);
		expect(latest.current?.status).toBe("ready");
		expect(latest.current?.source).toBe("node");
		expect(latest.current?.hasMore).toBe(true);
		expect(latest.current?.files.map((f) => f.name)).toEqual([
			"node copy",
			"c1:local:0.pdf",
		]);
	});

	test("loads the next page with the cursor and appends it", async () => {
		const { calls, list } = fakeList();
		const { latest } = mount({ conversationIds: ["c1", "c2"], list, target });
		await settle(() =>
			calls[0]?.resolve({ files: [file("a")], nextCursor: "n1" })
		);
		await settle(() => latest.current?.loadMore());
		expect(latest.current?.loadingMore).toBe(true);
		expect(calls[1]?.input).toMatchObject({
			conversationIds: ["c1", "c2"],
			cursor: "n1",
		});
		// A second click while a page loads starts no second request.
		await settle(() => latest.current?.loadMore());
		expect(calls).toHaveLength(2);
		await settle(() =>
			calls[1]?.resolve({ files: [file("a"), file("b")], nextCursor: null })
		);
		expect(latest.current?.files.map((f) => f.id)).toEqual(["a", "b"]);
		expect(latest.current?.hasMore).toBe(false);
		expect(latest.current?.loadingMore).toBe(false);
	});

	test("a node without the route serves a chat from its messages", async () => {
		const { calls, list } = fakeList();
		const localFiles = [file("c1:m1:0")];
		const { latest } = mount({
			conversationIds: ["c1"],
			list,
			localFiles,
			target,
		});
		await settle(() =>
			calls[0]?.reject(new ApiError("/api/conversations/files", 404))
		);
		expect(latest.current?.status).toBe("ready");
		expect(latest.current?.source).toBe("local");
		expect(latest.current?.hasMore).toBe(false);
		expect(latest.current?.files.map((f) => f.id)).toEqual(["c1:m1:0"]);
	});

	test("a project without the route says it is not supported", async () => {
		const { calls, list } = fakeList();
		const { latest } = mount({ conversationIds: ["c1", "c2"], list, target });
		await settle(() =>
			calls[0]?.reject(new ApiError("/api/conversations/files", 405))
		);
		expect(latest.current?.status).toBe("unsupported");
		expect(latest.current?.files).toEqual([]);
	});

	test("Core's own refusal is an error, never an old node", async () => {
		const { calls, list } = fakeList();
		const { latest } = mount({ conversationIds: ["c1", "c2"], list, target });
		await settle(() =>
			calls[0]?.reject(
				new ApiError(
					"/api/conversations/files",
					404,
					"conversation 'c1' not found"
				)
			)
		);
		expect(latest.current?.status).toBe("error");
		expect(latest.current?.source).toBe("node");
	});

	test("a node with the route and no files is ready and empty", async () => {
		const { calls, list } = fakeList();
		const { latest } = mount({ conversationIds: ["c1", "c2"], list, target });
		await settle(() => calls[0]?.resolve({ files: [], nextCursor: null }));
		expect(latest.current?.status).toBe("ready");
		expect(latest.current?.source).toBe("node");
		expect(latest.current?.files).toEqual([]);
		expect(latest.current?.hasMore).toBe(false);
	});

	test("an error shows, and retry loads again", async () => {
		const { calls, list } = fakeList();
		const { latest } = mount({ conversationIds: ["c1"], list, target });
		await settle(() =>
			calls[0]?.reject(new ApiError("/api/conversations/files", 500))
		);
		expect(latest.current?.status).toBe("error");
		expect(latest.current?.error).toContain("500");
		await settle(() => latest.current?.retry());
		expect(latest.current?.status).toBe("loading");
		expect(calls).toHaveLength(2);
		await settle(() =>
			calls[1]?.resolve({ files: [file("x")], nextCursor: null })
		);
		expect(latest.current?.status).toBe("ready");
	});

	test("an answer for an older chat list is dropped", async () => {
		const { calls, list } = fakeList();
		const { latest, rerender } = mount({
			conversationIds: ["c1"],
			list,
			target,
		});
		rerender({ conversationIds: ["c2"], list, target });
		expect(calls).toHaveLength(2);
		expect(calls[0]?.input.signal?.aborted).toBe(true);
		await settle(() =>
			calls[0]?.resolve({ files: [file("old")], nextCursor: null })
		);
		expect(latest.current?.status).toBe("loading");
		await settle(() =>
			calls[1]?.resolve({ files: [file("new")], nextCursor: null })
		);
		expect(latest.current?.files.map((f) => f.id)).toEqual(["new"]);
	});

	test("the same ids in a new array do not load again", () => {
		const { calls, list } = fakeList();
		const { rerender } = mount({ conversationIds: ["c1"], list, target });
		rerender({ conversationIds: ["c1"], list, target });
		expect(calls).toHaveLength(1);
	});

	test("a project without chats is an empty node list, not a call", () => {
		const { calls, list } = fakeList();
		const { latest } = mount({ conversationIds: [], list, target });
		expect(calls).toEqual([]);
		expect(latest.current?.status).toBe("ready");
		expect(latest.current?.source).toBe("node");
		expect(latest.current?.files).toEqual([]);
	});

	test("no node or no chat lists the files on screen without a call", () => {
		const { calls, list } = fakeList();
		const localFiles = [file("c1:m1:0")];
		const { latest } = mount({
			conversationIds: ["c1"],
			list,
			localFiles,
			target: null,
		});
		expect(calls).toEqual([]);
		expect(latest.current?.status).toBe("ready");
		expect(latest.current?.files).toEqual(localFiles);
	});
});
