// apps/desktop/src/components/shared-files/SharedFileItems.tsx
//
// One listed file in the Files view: an image as a thumbnail tile, anything
// else as a row with an icon, the name and the size. Both carry who posted it,
// the chat (in a project) and the date, plus Show in chat and, where the chat
// already allows it, Download.

import {
	BubbleChatIcon,
	Download01Icon,
	File01Icon,
	Image01Icon,
	SourceCodeIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { formatByteSize } from "@ryu/blocks/desktop/agent-elements/locale-format.ts";
import { useLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button.tsx";
import { cn } from "@ryu/ui/lib/utils.ts";
import type { Ref } from "react";
import { formatLocalDateTime } from "@/src/lib/locale-format.ts";
import {
	canDownloadSharedFile,
	sharedFileThumbnailUrl,
} from "@/src/lib/shared-file-actions.ts";
import { type SharedFile, sharedFileCategory } from "@/src/lib/shared-files.ts";

const DATE_ONLY: Intl.DateTimeFormatOptions = { dateStyle: "medium" };

export interface SharedFileItemProps {
	file: SharedFile;
	onDownload: (file: SharedFile) => void;
	onOpen: (file: SharedFile, origin: HTMLElement) => void;
	onShowInChat: (file: SharedFile) => void;
	/** Show the chat a file came from (a project lists many chats). */
	showChat: boolean;
}

function useFileLabels(file: SharedFile) {
	const tl = useLiteralMessages();
	const name =
		file.name ||
		(sharedFileCategory(file) === "image" ? tl("Image") : tl("Untitled file"));
	const poster =
		file.postedBy.name ||
		(file.postedBy.kind === "agent" ? tl("Agent") : tl("Person"));
	return { name, poster, tl };
}

function FileMeta({
	file,
	poster,
	showChat,
}: {
	file: SharedFile;
	poster: string;
	showChat: boolean;
}) {
	return (
		<span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-muted-foreground text-xs">
			<span className="truncate">{poster}</span>
			{showChat && file.conversationTitle ? (
				<>
					<span aria-hidden="true">·</span>
					<span className="truncate">{file.conversationTitle}</span>
				</>
			) : null}
			{file.createdAt === undefined ? null : (
				<>
					<span aria-hidden="true">·</span>
					<time dateTime={new Date(file.createdAt).toISOString()}>
						{formatLocalDateTime(file.createdAt, DATE_ONLY)}
					</time>
				</>
			)}
		</span>
	);
}

/**
 * A tile's meta in two lines: who (and where) cut short as one line, then the
 * date. A tile is too narrow for the row's wrapping line, which left a lone
 * separator at a line's end.
 */
function TileMeta({
	file,
	poster,
	showChat,
}: {
	file: SharedFile;
	poster: string;
	showChat: boolean;
}) {
	const where =
		showChat && file.conversationTitle
			? `${poster} · ${file.conversationTitle}`
			: poster;
	return (
		<span className="flex min-w-0 flex-col text-muted-foreground text-xs">
			<span className="truncate" title={where}>
				{where}
			</span>
			{file.createdAt === undefined ? null : (
				<time
					className="truncate"
					dateTime={new Date(file.createdAt).toISOString()}
				>
					{formatLocalDateTime(file.createdAt, DATE_ONLY)}
				</time>
			)}
		</span>
	);
}

function FileActions({
	file,
	name,
	onDownload,
	onShowInChat,
}: Pick<SharedFileItemProps, "file" | "onDownload" | "onShowInChat"> & {
	name: string;
}) {
	const tl = useLiteralMessages();
	return (
		<span className="flex shrink-0 items-center gap-0.5">
			<Button
				aria-label={tl("Show {name} in chat", { name })}
				onClick={() => onShowInChat(file)}
				size="icon-sm"
				title="Show in chat"
				type="button"
				variant="ghost-muted"
			>
				<HugeiconsIcon className="size-4" icon={BubbleChatIcon} />
			</Button>
			{canDownloadSharedFile(file) ? (
				<Button
					aria-label={tl("Download {name}", { name })}
					onClick={() => onDownload(file)}
					size="icon-sm"
					title="Download"
					type="button"
					variant="ghost-muted"
				>
					<HugeiconsIcon className="size-4" icon={Download01Icon} />
				</Button>
			) : null}
		</span>
	);
}

/** An image as a square thumbnail; a click opens the lightbox. */
export function SharedImageTile({
	file,
	onDownload,
	onOpen,
	onShowInChat,
	showChat,
	thumbRef,
}: SharedFileItemProps & { thumbRef?: Ref<HTMLButtonElement> }) {
	const { name, poster, tl } = useFileLabels(file);
	const src = sharedFileThumbnailUrl(file);
	return (
		<li className="flex min-w-0 flex-col gap-1" data-testid="shared-image-tile">
			<button
				aria-label={tl("Open {name}", { name })}
				className="group/tile relative aspect-square w-full cursor-zoom-in overflow-hidden rounded-lg bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring"
				onClick={(event) => onOpen(file, event.currentTarget)}
				ref={thumbRef}
				type="button"
			>
				{src ? (
					<img
						alt={name}
						className="size-full object-cover transition-[filter] group-hover/tile:brightness-95"
						decoding="async"
						loading="lazy"
						src={src}
					/>
				) : (
					<HugeiconsIcon
						className="absolute inset-0 m-auto size-6 text-muted-foreground"
						icon={Image01Icon}
					/>
				)}
			</button>
			<span className="flex min-w-0 items-start gap-1">
				<span className="flex min-w-0 flex-1 flex-col">
					<span className="truncate font-medium text-xs" title={name}>
						{name}
					</span>
					<TileMeta file={file} poster={poster} showChat={showChat} />
				</span>
				<FileActions
					file={file}
					name={name}
					onDownload={onDownload}
					onShowInChat={onShowInChat}
				/>
			</span>
		</li>
	);
}

/** Any other file as a row: icon, name, size, who and when. */
export function SharedFileRow({
	file,
	onDownload,
	onOpen,
	onShowInChat,
	showChat,
}: SharedFileItemProps) {
	const { name, poster, tl } = useFileLabels(file);
	const icon = file.origin === "artifact" ? SourceCodeIcon : File01Icon;
	return (
		<li
			className="flex min-w-0 items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-muted/60"
			data-testid="shared-file-row"
		>
			<button
				aria-label={tl("Open {name}", { name })}
				className={cn(
					"flex min-w-0 flex-1 items-center gap-3 text-start outline-none",
					"rounded-md focus-visible:ring-2 focus-visible:ring-ring"
				)}
				onClick={(event) => onOpen(file, event.currentTarget)}
				type="button"
			>
				<span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
					<HugeiconsIcon className="size-4 text-muted-foreground" icon={icon} />
				</span>
				<span className="flex min-w-0 flex-1 flex-col">
					<span className="flex min-w-0 items-baseline gap-2">
						<span className="truncate font-medium text-sm">{name}</span>
						{file.size === undefined ? null : (
							<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
								{formatByteSize(file.size)}
							</span>
						)}
					</span>
					<FileMeta file={file} poster={poster} showChat={showChat} />
				</span>
			</button>
			<FileActions
				file={file}
				name={name}
				onDownload={onDownload}
				onShowInChat={onShowInChat}
			/>
		</li>
	);
}
