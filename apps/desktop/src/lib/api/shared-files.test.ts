// The path, method, body and response are a contract with Core's shared files
// route (route-spec.md of the chat-files task). Core must answer 200 with the
// chat left out for a chat the caller cannot open; the client still drops any
// row for a chat it did not ask for.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { ApiTarget } from "./client.ts";

// The client module graph loads react-dom. Register the DOM before it loads.
if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
const {
	DEFAULT_SHARED_FILES_PAGE,
	isSharedFilesRouteMissing,
	listSharedFiles,
	MAX_SHARED_FILE_CONVERSATIONS,
	SHARED_FILES_PATH,
} = await import("./shared-files.ts");
const { ApiError } = await import("./client.ts");

const target: ApiTarget = {
	url: "https://shared-files.fixture",
	token: "shared-files-token",
	userJwt: null,
};

interface Call {
	body: unknown;
	method: string;
	path: string;
}

const originalFetch = globalThis.fetch;
let calls: Call[];
let respond: (call: Call) => Response;

const ROW = {
	conversation_id: "c1",
	conversation_title: "Launch plan",
	created_at: 1_764_460_800_000,
	doc_id: "d1",
	id: "c1:m7:0",
	media_type: "application/pdf",
	message_id: "m7",
	name: "brief.pdf",
	origin: "attachment",
	posted_by: { id: "u1", kind: "user", name: "Mia" },
	size: 48_213,
	space_id: "s1",
	url: "https://cdn.fixture/brief.pdf",
};

beforeEach(() => {
	calls = [];
	respond = () => Response.json({ files: [ROW], next_cursor: "next-1" });
	globalThis.fetch = Object.assign(
		(input: RequestInfo | URL, init?: RequestInit) => {
			const call: Call = {
				body: init?.body ? JSON.parse(String(init.body)) : null,
				method: init?.method ?? "GET",
				path: new URL(String(input)).pathname,
			};
			calls.push(call);
			return Promise.resolve(respond(call));
		},
		{ preconnect: originalFetch.preconnect }
	);
});

afterEach(() => {
	globalThis.fetch = originalFetch;
});

describe("listSharedFiles", () => {
	it("posts the deduplicated chat ids, the cursor and the page size", async () => {
		const page = await listSharedFiles(target, {
			conversationIds: ["c1", "c2", "c1", ""],
			cursor: "abc",
		});
		expect(calls).toEqual([
			{
				body: {
					conversation_ids: ["c1", "c2"],
					cursor: "abc",
					limit: DEFAULT_SHARED_FILES_PAGE,
				},
				method: "POST",
				path: SHARED_FILES_PATH,
			},
		]);
		expect(page).toEqual({
			files: [
				{
					conversationId: "c1",
					conversationTitle: "Launch plan",
					createdAt: 1_764_460_800_000,
					docId: "d1",
					id: "c1:m7:0",
					mediaType: "application/pdf",
					messageId: "m7",
					name: "brief.pdf",
					origin: "attachment",
					postedBy: { id: "u1", kind: "user", name: "Mia" },
					size: 48_213,
					spaceId: "s1",
					url: "https://cdn.fixture/brief.pdf",
				},
			],
			nextCursor: "next-1",
		});
	});

	it("sends no cursor on the first page and its own limit", async () => {
		await listSharedFiles(target, { conversationIds: ["c1"], limit: 10 });
		expect(calls[0]?.body).toEqual({ conversation_ids: ["c1"], limit: 10 });
	});

	it("never calls the node for an empty list", async () => {
		expect(await listSharedFiles(target, { conversationIds: [""] })).toEqual({
			files: [],
			nextCursor: null,
		});
		expect(calls).toEqual([]);
	});

	it("sends at most the route's chat limit", async () => {
		const ids = Array.from({ length: 250 }, (_, index) => `c${index}`);
		await listSharedFiles(target, { conversationIds: ids });
		const body = calls[0]?.body as { conversation_ids: string[] };
		expect(body.conversation_ids).toHaveLength(MAX_SHARED_FILE_CONVERSATIONS);
	});

	it("drops a row of a chat it did not ask for", async () => {
		respond = () =>
			Response.json({
				files: [ROW, { ...ROW, conversation_id: "other", id: "other:m1:0" }],
				next_cursor: null,
			});
		const page = await listSharedFiles(target, { conversationIds: ["c1"] });
		expect(page.files.map((file) => file.id)).toEqual(["c1:m7:0"]);
		expect(page.nextCursor).toBeNull();
	});

	it("drops a malformed row and keeps the rest of the page", async () => {
		respond = () =>
			Response.json({
				files: [
					{ ...ROW, origin: "virus" },
					{ ...ROW, message_id: "" },
					null,
					{ ...ROW, id: "c1:m8:0" },
				],
			});
		const page = await listSharedFiles(target, { conversationIds: ["c1"] });
		expect(page.files.map((file) => file.id)).toEqual(["c1:m8:0"]);
		expect(page.nextCursor).toBeNull();
	});

	it("never keeps a node path or a half stored file", async () => {
		respond = () =>
			Response.json({
				files: [
					{ ...ROW, doc_id: null, url: "file:///Users/me/brief.pdf" },
					{ ...ROW, id: "c1:m7:1", space_id: "../etc", url: "C:\\x.pdf" },
				],
				next_cursor: null,
			});
		const page = await listSharedFiles(target, { conversationIds: ["c1"] });
		for (const file of page.files) {
			expect(file.url).toBeUndefined();
			expect(file.spaceId).toBeUndefined();
			expect(file.docId).toBeUndefined();
		}
		expect(page.files).toHaveLength(2);
	});

	it("reads optional fields given as null", async () => {
		respond = () =>
			Response.json({
				files: [
					{
						conversation_id: "c1",
						conversation_title: null,
						created_at: null,
						id: "c1:m1:0",
						media_type: null,
						message_id: "m1",
						name: "x",
						origin: "artifact",
						posted_by: { id: null, kind: "agent", name: null },
						size: null,
						url: null,
					},
				],
				next_cursor: null,
			});
		const page = await listSharedFiles(target, { conversationIds: ["c1"] });
		expect(page.files).toEqual([
			{
				conversationId: "c1",
				conversationTitle: undefined,
				createdAt: undefined,
				docId: undefined,
				id: "c1:m1:0",
				mediaType: undefined,
				messageId: "m1",
				name: "x",
				origin: "artifact",
				postedBy: { id: undefined, kind: "agent", name: undefined },
				size: undefined,
				spaceId: undefined,
				url: undefined,
			},
		]);
	});
});

describe("isSharedFilesRouteMissing", () => {
	it("does not name Core's own JSON 404 or 403 as an old node", async () => {
		for (const status of [404, 403]) {
			respond = () =>
				Response.json(
					{ error: "forbidden: you do not have access to this resource" },
					{ status }
				);
			const error = await listSharedFiles(target, {
				conversationIds: ["c1"],
			}).catch((caught: unknown) => caught);
			expect(error).toBeInstanceOf(ApiError);
			expect(isSharedFilesRouteMissing(error)).toBe(false);
		}
	});

	it("names a bare 404 and 405 only", async () => {
		for (const [status, missing] of [
			[404, true],
			[405, true],
			[403, false],
			[500, false],
		] as const) {
			respond = () => new Response("", { status });
			const error = await listSharedFiles(target, {
				conversationIds: ["c1"],
			}).catch((caught: unknown) => caught);
			expect(error).toBeInstanceOf(ApiError);
			expect(isSharedFilesRouteMissing(error)).toBe(missing);
		}
		expect(isSharedFilesRouteMissing(new Error("x"))).toBe(false);
	});
});
