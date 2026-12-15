// A fake node for the shared files route proof (`shared-files-route-proof.tsx`).
//
// It answers `POST /api/conversations/files` in the page itself, the way Core
// does, so the real desktop client (`listSharedFiles`), hook and views run
// unchanged against it. It keeps every request it gets, which is what the spec
// asserts on: a picture cannot show which page was asked for.
//
// The node comes from the page URL (`?node=`):
//   full     110 files over three chats, 60 a page, newest first
//   empty    the route answers, and no chat holds a file
//   old      a node from before the route: a bare 405, as Core answers for
//            `POST /api/conversations/:id`
//   refused  the caller may open none of the chats: Core's JSON 403

export type NodeKind = "empty" | "full" | "old" | "refused";

const query = new URLSearchParams(window.location.search);
const nodeParam = query.get("node");

export const scenario = {
	dark: query.get("theme") === "dark",
	node: (["empty", "old", "refused"].includes(nodeParam ?? "")
		? nodeParam
		: "full") as NodeKind,
	view: query.get("view") === "project" ? "project" : "chat",
};

export const NOW = Date.UTC(2026, 10, 30, 9, 0, 0);
const HOUR = 3_600_000;

export const CHATS = [
	{ id: "c-launch", title: "Launch plan" },
	{ id: "c-brand", title: "Brand refresh" },
	{ id: "c-research", title: "User research" },
] as const;

/** The message the chat page already holds; the node lists it too. */
export const LOCAL_MESSAGE = {
	createdAt: NOW,
	id: "m-agenda",
	metadata: { author: { id: "u-mia", name: "Mia Chen" } },
	parts: [
		{
			filename: "Kickoff agenda.pdf",
			mediaType: "application/pdf",
			type: "file",
			url: "data:application/pdf;base64,JVBERi0xLjQK",
		},
	],
	role: "user",
};

interface WireFile {
	conversation_id: string;
	conversation_title?: string;
	created_at: number;
	doc_id?: string;
	id: string;
	media_type?: string;
	message_id: string;
	name: string;
	origin: "artifact" | "attachment" | "generated";
	posted_by: { id?: string; kind: "agent" | "user"; name?: string };
	size?: number;
	space_id?: string;
	url?: string;
}

/** A small gradient PNG, so the image tiles are real images. */
function swatch(from: string, to: string): string {
	const canvas = document.createElement("canvas");
	canvas.width = 160;
	canvas.height = 160;
	const context = canvas.getContext("2d");
	if (!context) {
		return "";
	}
	const gradient = context.createLinearGradient(0, 0, 160, 160);
	gradient.addColorStop(0, from);
	gradient.addColorStop(1, to);
	context.fillStyle = gradient;
	context.fillRect(0, 0, 160, 160);
	return canvas.toDataURL("image/png");
}

const SWATCHES = [
	["#f97316", "#db2777"],
	["#0ea5e9", "#6366f1"],
	["#22c55e", "#14b8a6"],
	["#eab308", "#ef4444"],
].map(([from, to]) => swatch(from, to));

const PEOPLE = [
	{ id: "u-mia", kind: "user", name: "Mia Chen" },
	{ id: "u-jonas", kind: "user", name: "Jonas Weber" },
	{ id: "a-designer", kind: "agent", name: "Designer" },
	{ id: "a-planner", kind: "agent", name: "Planner" },
] as const;

// Each file of the node's list is one of these, in turn.
const KINDS = [
	{ ext: "pdf", media: "application/pdf", origin: "attachment", stem: "Brief" },
	{ ext: "png", media: "image/png", origin: "generated", stem: "Hero banner" },
	{
		ext: "xlsx",
		media: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
		origin: "attachment",
		stem: "Budget",
	},
	{ ext: "", media: "text/markdown", origin: "artifact", stem: "Rollout plan" },
	{ ext: "csv", media: "text/csv", origin: "attachment", stem: "Survey" },
	{ ext: "png", media: "image/png", origin: "attachment", stem: "Moodboard" },
] as const;

function nodeFile(index: number): WireFile {
	// Three in five go to the launch chat, so it alone needs a second page.
	const chat =
		index % 5 === 1 ? CHATS[1] : index % 5 === 3 ? CHATS[2] : CHATS[0];
	const chatIndex = CHATS.indexOf(chat);
	const kind = KINDS[index % KINDS.length];
	const poster =
		kind.origin === "attachment" ? PEOPLE[index % 2] : PEOPLE[2 + (index % 2)];
	const messageId = `m-${index + 1}`;
	const number = Math.floor(index / KINDS.length) + 1;
	const isImage = kind.media.startsWith("image/");
	return {
		conversation_id: chat.id,
		conversation_title: chat.title,
		created_at: NOW - (index + 1) * HOUR,
		...(kind.origin === "artifact" ? { doc_id: `doc-${index}` } : {}),
		id: `${chat.id}:${messageId}:0`,
		media_type: kind.media,
		message_id: messageId,
		name: kind.ext
			? `${kind.stem} ${number}.${kind.ext}`
			: `${kind.stem} ${number}`,
		origin: kind.origin,
		posted_by: { ...poster },
		size: 2048 * (index + 3) + chatIndex,
		...(kind.origin === "artifact" ? { space_id: "space-launch" } : {}),
		...(isImage
			? { url: SWATCHES[index % SWATCHES.length] }
			: kind.origin === "artifact"
				? {}
				: { url: "data:application/octet-stream;base64,UkVZVQ==" }),
	};
}

const AGENDA: WireFile = {
	conversation_id: "c-launch",
	conversation_title: "Launch plan",
	created_at: NOW,
	id: `c-launch:${LOCAL_MESSAGE.id}:0`,
	media_type: "application/pdf",
	message_id: LOCAL_MESSAGE.id,
	name: "Kickoff agenda.pdf",
	origin: "attachment",
	posted_by: { id: "u-mia", kind: "user", name: "Mia Chen" },
	size: 6,
	url: "data:application/pdf;base64,JVBERi0xLjQK",
};

// 110 files: 66 in the launch chat (60 + 6 over two pages), 22 in each of the
// others (60 + 50 for the whole project).
export const NODE_FILES: WireFile[] = [
	AGENDA,
	...Array.from({ length: 109 }, (_, index) => nodeFile(index)),
];

export interface FilesRequest {
	conversationIds: string[];
	cursor: string | null;
	limit: number | null;
	status: number;
}

const requests: FilesRequest[] = [];

declare global {
	interface Window {
		__sharedFilesProof?: { requests: () => FilesRequest[] };
	}
}

window.__sharedFilesProof = { requests: () => [...requests] };

const json = (body: unknown, status = 200): Response =>
	new Response(JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
		status,
	});

interface FilesBody {
	conversation_ids?: string[];
	cursor?: string;
	limit?: number;
}

async function bodyOf(
	input: RequestInfo | URL,
	init: RequestInit | undefined
): Promise<FilesBody> {
	if (typeof init?.body === "string") {
		return JSON.parse(init.body) as FilesBody;
	}
	if (input instanceof Request) {
		return (await input.clone().json()) as FilesBody;
	}
	throw new Error("The files request carried no JSON body.");
}

function page(body: FilesBody): Response {
	const ids = new Set(body.conversation_ids ?? []);
	const limit = body.limit ?? 60;
	const rows = NODE_FILES.filter((file) => ids.has(file.conversation_id));
	// The cursor is opaque to the client; here it is the next offset.
	const start = body.cursor ? Number(atob(body.cursor)) : 0;
	const slice = rows.slice(start, start + limit);
	const next = start + limit < rows.length ? btoa(String(start + limit)) : null;
	return json({ files: slice, next_cursor: next });
}

function answer(body: FilesBody): Response {
	switch (scenario.node) {
		case "empty":
			return json({ files: [], next_cursor: null });
		case "old":
			return new Response(null, { status: 405 });
		case "refused":
			return json({ error: "you cannot open conversation 'c-launch'" }, 403);
		default:
			return page(body);
	}
}

const realFetch = window.fetch.bind(window);

const fakeFetch = async (
	input: RequestInfo | URL,
	init?: RequestInit
): Promise<Response> => {
	const requestUrl = input instanceof Request ? input.url : String(input);
	const url = new URL(requestUrl, window.location.href);
	if (!url.pathname.startsWith("/api/")) {
		return realFetch(input, init);
	}
	const method = (
		init?.method ?? (input instanceof Request ? input.method : "GET")
	).toUpperCase();
	if (url.pathname === "/api/conversations/files" && method === "POST") {
		const body = await bodyOf(input, init);
		const response = answer(body);
		requests.push({
			conversationIds: body.conversation_ids ?? [],
			cursor: body.cursor ?? null,
			limit: body.limit ?? null,
			status: response.status,
		});
		return response;
	}
	return json({ error: `not part of this proof: ${url.pathname}` }, 404);
};

window.fetch = Object.assign(fakeFetch, {
	preconnect: window.fetch.preconnect,
});
