// apps/desktop/src/lib/api/shared-files.ts
//
// Typed client for Core's shared files list: every file shared in a set of
// chats (a group chat, or all of a project's chats), newest first, one page
// at a time. Core checks each chat with the same rule as opening it and leaves
// out every chat the caller cannot open; the route is specified in the
// chat-files task notes (route-spec.md).
//
// A Core that predates the route answers a bare 405 (or 404), which
// `isSharedFilesRouteMissing` names so the view can fall back to the messages
// the chat page already holds. Core's route is
// `apps/core/src/server/conversation_api/shared_files.rs`.

import { z } from "zod";
import {
	isListableFileUrl,
	type SharedFile,
	type SharedFileOrigin,
} from "@/src/lib/shared-files.ts";
import { ApiError, type ApiTarget, request } from "./client.ts";

export const SHARED_FILES_PATH = "/api/conversations/files";

/** Core refuses more chats than this in one request. */
export const MAX_SHARED_FILE_CONVERSATIONS = 200;

/** Files per page when the caller names no limit. */
export const DEFAULT_SHARED_FILES_PAGE = 60;

export interface ListSharedFilesInput {
	/** The chats to list. Core drops every one the caller cannot open. */
	conversationIds: readonly string[];
	/** `nextCursor` of the previous page; absent for the first page. */
	cursor?: string | null;
	limit?: number;
	signal?: AbortSignal;
}

export interface SharedFilesPage {
	files: SharedFile[];
	/** Absent or null when this was the last page. */
	nextCursor: string | null;
}

const optionalText = z.string().trim().min(1).nullish().catch(undefined);
const storedId = z
	.string()
	.regex(/^[A-Za-z0-9_-]{1,128}$/u)
	.nullish()
	.catch(undefined);

const wireFileSchema = z.object({
	conversation_id: z.string().min(1),
	conversation_title: optionalText,
	created_at: z.number().int().nonnegative().nullish().catch(undefined),
	doc_id: storedId,
	id: z.string().min(1),
	media_type: optionalText,
	message_id: z.string().min(1),
	name: z.string().catch(""),
	origin: z.enum(["attachment", "generated", "artifact"]),
	posted_by: z.object({
		id: optionalText,
		kind: z.enum(["agent", "user"]),
		name: optionalText,
	}),
	size: z.number().int().nonnegative().nullish().catch(undefined),
	space_id: storedId,
	url: optionalText,
});

const wirePageSchema = z.object({
	// One malformed row is dropped, not the whole page.
	files: z.array(wireFileSchema.nullable().catch(null)),
	next_cursor: z.string().min(1).nullish().catch(null),
});

type WireFile = z.infer<typeof wireFileSchema>;

function fromWire(
	row: WireFile,
	allowed: ReadonlySet<string>
): SharedFile | null {
	// A row for a chat the caller did not ask for is never shown.
	if (!allowed.has(row.conversation_id)) {
		return null;
	}
	const origin: SharedFileOrigin = row.origin;
	const stored = row.space_id && row.doc_id;
	return {
		conversationId: row.conversation_id,
		conversationTitle: row.conversation_title ?? undefined,
		createdAt: row.created_at ?? undefined,
		docId: stored ? (row.doc_id ?? undefined) : undefined,
		id: row.id,
		mediaType: row.media_type ?? undefined,
		messageId: row.message_id,
		name: row.name,
		origin,
		postedBy: {
			id: row.posted_by.id ?? undefined,
			kind: row.posted_by.kind,
			name: row.posted_by.name ?? undefined,
		},
		size: row.size ?? undefined,
		spaceId: stored ? (row.space_id ?? undefined) : undefined,
		url: row.url && isListableFileUrl(row.url) ? row.url : undefined,
	};
}

/**
 * One page of the files shared in `conversationIds`, newest first. Throws an
 * {@link ApiError} on a non-2xx answer (see `isSharedFilesRouteMissing`).
 */
export async function listSharedFiles(
	target: ApiTarget,
	input: ListSharedFilesInput
): Promise<SharedFilesPage> {
	const ids = [...new Set(input.conversationIds.filter(Boolean))].slice(
		0,
		MAX_SHARED_FILE_CONVERSATIONS
	);
	if (ids.length === 0) {
		return { files: [], nextCursor: null };
	}
	const page = await request(
		target,
		SHARED_FILES_PATH,
		{
			body: {
				conversation_ids: ids,
				...(input.cursor ? { cursor: input.cursor } : {}),
				limit: input.limit ?? DEFAULT_SHARED_FILES_PAGE,
			},
			method: "POST",
			signal: input.signal,
		},
		wirePageSchema
	);
	const allowed = new Set(ids);
	return {
		files: page.files.flatMap((row) => {
			const file = row ? fromWire(row, allowed) : null;
			return file ? [file] : [];
		}),
		nextCursor: page.next_cursor ?? null,
	};
}

/**
 * True when the node has no shared files route yet. A Core without the route
 * matches the path against `/api/conversations/:id` and answers a bare 405 (or,
 * behind some proxies, a bare 404). A Core that has the route always explains
 * a refusal in a JSON `error`, so a 404 with a message is a real answer, not
 * an old node, and must not tell the person to update Ryu.
 */
export function isSharedFilesRouteMissing(error: unknown): boolean {
	if (!(error instanceof ApiError)) {
		return false;
	}
	return error.status === 405 || (error.status === 404 && !error.serverMessage);
}
