// apps/desktop/src/lib/shared-files-messages.ts
//
// Reads the files shared in a chat out of the messages a chat page already
// holds: attachments the people sent, files and images the agents sent or
// generated, and the artifacts the agents created.
//
// Every message part comes from the chat (and so, for agent parts, from a
// model), so nothing here trusts it. Fields pass a schema, a URL is kept only
// when it is one the transcript itself would draw or a stored Space file, and
// a malformed part adds no row rather than throwing.

import { dataUrlByteSize } from "@ryu/blocks/desktop/agent-elements/file-card-logic.ts";
import { z } from "zod";
import { spaceFileRef } from "@/src/lib/artifact-files.ts";
import {
	type Artifact,
	artifactFromPayload,
	artifactIdFromToolCall,
	isArtifactToolPart,
} from "@/src/lib/artifacts.ts";
import {
	isListableFileUrl,
	type SharedFile,
	type SharedFilePoster,
	sharedFileCategory,
	sharedFileId,
} from "@/src/lib/shared-files.ts";

const text = z.string().trim().min(1).optional().catch(undefined);
const byteCount = z.number().int().nonnegative().optional().catch(undefined);

const filePartSchema = z.object({
	contentType: text,
	fileName: text,
	filename: text,
	mediaType: text,
	mimeType: text,
	name: text,
	size: byteCount,
	type: text,
	url: text,
});

const imageGenerationPartSchema = z.object({
	data: z
		.object({ prompt: text, status: text, url: text })
		.optional()
		.catch(undefined),
	type: z.literal("data-image-generation"),
});

// A bare `z.unknown()` key must be present in zod 4, so the free-form fields
// are marked optional: a create input that holds only a title still counts.
const artifactInputSchema = z.object({
	content: z.unknown().optional(),
	docId: text,
	filePath: text,
	kind: z.unknown().optional(),
	language: text,
	mime: text,
	spaceId: text,
	title: z.unknown().optional(),
	url: text,
});

const artifactToolPartSchema = z.object({
	input: artifactInputSchema
		.extend({
			artifact: artifactInputSchema.optional().catch(undefined),
		})
		.optional()
		.catch(undefined),
	output: z
		.object({
			id: text,
			mime: text,
			size: byteCount,
			space_id: text,
			url: text,
		})
		.optional()
		.catch(undefined),
	toolCallId: text,
	toolName: text,
	type: text,
});

const posterSchema = z
	.object({
		agentId: text,
		agentName: text,
		author: z.object({ id: text, name: text }).optional().catch(undefined),
	})
	.catch({});

/** The loose message shape read here: a chat page's UI message or a history row. */
export interface SharedFileSourceMessage {
	/** The chat page stamps each message it draws with when it was sent. */
	createdAt?: unknown;
	experimental_attachments?: readonly unknown[];
	id?: string;
	metadata?: unknown;
	parts?: readonly unknown[];
	role?: string;
}

export interface SharedFileContext {
	/** The chat's default agent, for agent messages that name none. */
	agent?: { id?: string; name?: string };
	/** Resolve an agent id to its display name. */
	agentName?: (id: string) => string | undefined;
	conversationId: string;
	conversationTitle?: string;
	/** When a message was sent, by message id. */
	sentAt?: (messageId: string) => number | undefined;
}

const FILE_PART_TYPES = new Set(["file", "image", "data-image"]);
const MAX_GENERATED_NAME = 60;

/** Unix ms of a message's own stamp (a Date or a number), when it is sane. */
function stampOf(value: unknown): number | undefined {
	const ms =
		value instanceof Date
			? value.getTime()
			: typeof value === "number"
				? value
				: Number.NaN;
	return Number.isFinite(ms) && ms >= 0 ? ms : undefined;
}

function posterOf(
	message: SharedFileSourceMessage,
	context: SharedFileContext
): SharedFilePoster {
	const meta = posterSchema.parse(message.metadata ?? {});
	if (message.role === "user") {
		return {
			kind: "user",
			id: meta.author?.id,
			name: meta.author?.name,
		};
	}
	const id = meta.agentId ?? context.agent?.id;
	const name =
		meta.agentName ??
		(id ? context.agentName?.(id) : undefined) ??
		context.agent?.name;
	return { kind: "agent", id, name };
}

function filePartFile(
	value: unknown,
	base: Omit<SharedFile, "name" | "origin">,
	fromUser: boolean,
	legacy: boolean
): SharedFile | null {
	const parsed = filePartSchema.safeParse(value);
	if (!parsed.success) {
		return null;
	}
	const part = parsed.data;
	if (!(legacy || (part.type && FILE_PART_TYPES.has(part.type)))) {
		return null;
	}
	const url = part.url && isListableFileUrl(part.url) ? part.url : undefined;
	const mediaType =
		part.mediaType ??
		part.mimeType ??
		part.contentType ??
		(part.type === "image" || part.type === "data-image"
			? "image/*"
			: undefined);
	const name = part.filename ?? part.name ?? part.fileName;
	if (!(url || name)) {
		return null;
	}
	const file: SharedFile = {
		...base,
		mediaType,
		name: name ?? "",
		origin: "attachment",
		size: part.size ?? (url ? dataUrlByteSize(url) : undefined),
		url,
	};
	if (!fromUser && sharedFileCategory(file) === "image") {
		file.origin = "generated";
	}
	return file;
}

function generatedImageFile(
	value: unknown,
	base: Omit<SharedFile, "name" | "origin">
): SharedFile | null {
	const parsed = imageGenerationPartSchema.safeParse(value);
	const data = parsed.success ? parsed.data.data : undefined;
	if (!(data?.status === "complete" && data.url)) {
		return null;
	}
	if (!isListableFileUrl(data.url)) {
		return null;
	}
	const prompt = data.prompt ?? "";
	return {
		...base,
		mediaType: "image/*",
		name:
			prompt.length > MAX_GENERATED_NAME
				? `${prompt.slice(0, MAX_GENERATED_NAME - 1).trimEnd()}…`
				: prompt,
		origin: "generated",
		url: data.url,
	};
}

function artifactFile(
	value: unknown,
	base: Omit<SharedFile, "name" | "origin">
): SharedFile | null {
	const parsed = artifactToolPartSchema.safeParse(value);
	if (!(parsed.success && isArtifactToolPart(parsed.data))) {
		return null;
	}
	const part = parsed.data;
	const toolName = part.toolName ?? part.type?.slice("tool-".length) ?? "";
	const id = artifactIdFromToolCall(part.toolCallId);
	const input = part.input;
	let artifact: Artifact;
	if (toolName === "artifact.create") {
		// The create RESULT carries url, type and ids; the title is in the input.
		if (!part.output?.url) {
			return null;
		}
		artifact = artifactFromPayload(
			{
				docId: part.output.id,
				mime: part.output.mime,
				spaceId: part.output.space_id,
				title: input?.title,
				url: part.output.url,
			},
			id,
			base.messageId
		);
	} else {
		const payload = input?.artifact ?? input;
		if (!payload) {
			return null;
		}
		artifact = artifactFromPayload(payload, id, base.messageId);
	}
	const stored = spaceFileRef({
		docId: artifact.docId,
		spaceId: artifact.spaceId,
		url: artifact.url,
	});
	return {
		...base,
		artifact,
		docId: stored?.docId,
		mediaType: artifact.mime,
		name: artifact.title,
		origin: "artifact",
		size: part.output?.size,
		spaceId: stored?.spaceId,
		url:
			artifact.url && isListableFileUrl(artifact.url)
				? artifact.url
				: undefined,
	};
}

/**
 * Every file shared in the messages of one chat, in message order. People's
 * attachments, the files and images agents sent or generated, and the
 * artifacts agents created. Fenced code in a reply is not a shared file.
 */
export function sharedFilesFromMessages(
	messages: readonly SharedFileSourceMessage[],
	context: SharedFileContext
): SharedFile[] {
	const files: SharedFile[] = [];
	for (const [messageIndex, message] of messages.entries()) {
		const messageId = message.id || `message-${messageIndex}`;
		const fromUser = message.role === "user";
		const common = {
			conversationId: context.conversationId,
			conversationTitle: context.conversationTitle,
			createdAt: context.sentAt?.(messageId) ?? stampOf(message.createdAt),
			messageId,
			postedBy: posterOf(message, context),
		};
		for (const [partIndex, part] of (message.parts ?? []).entries()) {
			const base = {
				...common,
				id: sharedFileId(context.conversationId, messageId, partIndex),
			};
			const file =
				filePartFile(part, base, fromUser, false) ??
				(fromUser
					? null
					: (generatedImageFile(part, base) ?? artifactFile(part, base)));
			if (file) {
				files.push(file);
			}
		}
		if (fromUser) {
			for (const [index, attachment] of (
				message.experimental_attachments ?? []
			).entries()) {
				const file = filePartFile(
					attachment,
					{
						...common,
						id: sharedFileId(
							context.conversationId,
							messageId,
							`attachment-${index}`
						),
					},
					true,
					true
				);
				if (file) {
					files.push(file);
				}
			}
		}
	}
	return files;
}
