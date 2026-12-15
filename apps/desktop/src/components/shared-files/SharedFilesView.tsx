// apps/desktop/src/components/shared-files/SharedFilesView.tsx
//
// The Files view of a group chat or a project: every file shared in its chats,
// newest first, with kind filters and a search by name, poster or chat.
// Images draw as a thumbnail grid that opens the lightbox; anything else draws
// as rows. The list renders a page at a time and asks the node for the next
// page only when the rows on screen run out.

import {
	Alert02Icon,
	Folder01Icon,
	Search01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	ImageLightbox,
	type LightboxImage,
} from "@ryu/blocks/desktop/agent-elements/image-lightbox.tsx";
import { Button } from "@ryu/ui/components/button.tsx";
import {
	Empty,
	EmptyContent,
	EmptyDescription,
	EmptyHeader,
	EmptyMedia,
	EmptyTitle,
} from "@ryu/ui/components/empty.tsx";
import {
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
} from "@ryu/ui/components/input-group.tsx";
import { SkeletonRows } from "@ryu/ui/components/skeleton.tsx";
import {
	ToggleGroup,
	ToggleGroupItem,
} from "@ryu/ui/components/toggle-group.tsx";
import { cn } from "@ryu/ui/lib/utils.ts";
import { type ReactNode, useMemo, useRef, useState } from "react";
import type { SharedFileHandlers } from "@/src/hooks/useSharedFileHandlers.ts";
import type { SharedFilesResult } from "@/src/hooks/useSharedFiles.ts";
import { sharedFileThumbnailUrl } from "@/src/lib/shared-file-actions.ts";
import {
	type SharedFile,
	type SharedFileFilter,
	sharedFileCategory,
	visibleSharedFiles,
} from "@/src/lib/shared-files.ts";
import { SharedFileRow, SharedImageTile } from "./SharedFileItems.tsx";

/** Files drawn per step; "Show more" adds the next step. */
export const SHARED_FILES_STEP = 60;

const FILTERS: readonly SharedFileFilter[] = [
	"all",
	"images",
	"documents",
	"other",
];

function isFilter(value: unknown): value is SharedFileFilter {
	return FILTERS.some((filter) => filter === value);
}

export interface SharedFilesViewProps {
	className?: string;
	handlers: SharedFileHandlers;
	result: SharedFilesResult;
	/** Name the chat each file came from (a project lists several chats). */
	showChat: boolean;
}

function StateMessage({
	action,
	description,
	title,
	tone = "empty",
}: {
	action?: ReactNode;
	description: ReactNode;
	title: ReactNode;
	tone?: "empty" | "error";
}) {
	return (
		<Empty className="min-h-64" data-testid={`shared-files-${tone}`}>
			<EmptyHeader>
				<EmptyMedia variant="icon">
					<HugeiconsIcon icon={tone === "error" ? Alert02Icon : Folder01Icon} />
				</EmptyMedia>
				<EmptyTitle>{title}</EmptyTitle>
				<EmptyDescription>{description}</EmptyDescription>
			</EmptyHeader>
			{action ? <EmptyContent>{action}</EmptyContent> : null}
		</Empty>
	);
}

function FilesBody({
	handlers,
	onOpenImage,
	result,
	shown,
	showChat,
	visible,
}: {
	handlers: SharedFileHandlers;
	onOpenImage: (file: SharedFile, origin: HTMLElement) => void;
	result: SharedFilesResult;
	shown: SharedFile[];
	showChat: boolean;
	visible: SharedFile[];
}) {
	if (result.files.length === 0) {
		if (result.status === "loading") {
			return <SkeletonRows label="Loading files" rows={6} />;
		}
		if (result.status === "error") {
			return (
				<StateMessage
					action={
						<Button
							onClick={result.retry}
							size="sm"
							type="button"
							variant="outline"
						>
							Retry
						</Button>
					}
					description="The node didn't answer. Check the connection and try again."
					title="Couldn't load the files"
					tone="error"
				/>
			);
		}
		if (result.status === "unsupported") {
			return (
				<StateMessage
					description="The computer that runs these chats can't list their files yet. Update Ryu on it, then open this tab again."
					title="Not available on this computer yet"
				/>
			);
		}
		return (
			<StateMessage
				description="Attachments, images and artifacts shared in these chats show up here."
				title="No files yet"
			/>
		);
	}
	if (visible.length === 0) {
		return (
			<StateMessage
				description="Try another filter or search."
				title="No files match"
			/>
		);
	}
	const images = shown.filter((file) => sharedFileCategory(file) === "image");
	const others = shown.filter((file) => sharedFileCategory(file) !== "image");
	const itemProps = {
		onDownload: handlers.onDownload,
		onShowInChat: handlers.onShowInChat,
		showChat,
	};
	return (
		<div className="flex flex-col gap-5">
			{images.length > 0 ? (
				<section aria-label="Images" className="flex flex-col gap-2">
					<h3 className="font-medium text-muted-foreground text-xs">Images</h3>
					<ul className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-3">
						{images.map((file) => (
							<SharedImageTile
								file={file}
								key={file.id}
								onOpen={(item, origin) =>
									sharedFileThumbnailUrl(item)
										? onOpenImage(item, origin)
										: handlers.onOpen(item)
								}
								{...itemProps}
							/>
						))}
					</ul>
				</section>
			) : null}
			{others.length > 0 ? (
				<section aria-label="Files" className="flex flex-col gap-1">
					<h3 className="font-medium text-muted-foreground text-xs">Files</h3>
					<ul className="flex flex-col">
						{others.map((file) => (
							<SharedFileRow
								file={file}
								key={file.id}
								onOpen={(item) => handlers.onOpen(item)}
								{...itemProps}
							/>
						))}
					</ul>
				</section>
			) : null}
		</div>
	);
}

export function SharedFilesView({
	className,
	handlers,
	result,
	showChat,
}: SharedFilesViewProps) {
	const [filter, setFilter] = useState<SharedFileFilter>("all");
	const [query, setQuery] = useState("");
	const [limit, setLimit] = useState(SHARED_FILES_STEP);
	const [lightbox, setLightbox] = useState<string | null>(null);
	const originRef = useRef<HTMLElement | null>(null);

	const visible = useMemo(
		() => visibleSharedFiles(result.files, filter, query),
		[filter, query, result.files]
	);
	const shown = visible.slice(0, limit);
	const lightboxImages = useMemo<LightboxImage[]>(
		() =>
			visible.flatMap((file) => {
				const url = sharedFileThumbnailUrl(file);
				return url
					? [{ filename: file.name || undefined, id: file.id, url }]
					: [];
			}),
		[visible]
	);
	const lightboxIndex = Math.max(
		0,
		lightboxImages.findIndex((image) => image.id === lightbox)
	);
	const canShowMore = visible.length > limit || result.hasMore;

	const showMore = () => {
		setLimit((value) => value + SHARED_FILES_STEP);
		// Ask the node for its next page once the rows already here run out.
		if (visible.length <= limit + SHARED_FILES_STEP && result.hasMore) {
			result.loadMore();
		}
	};

	return (
		<div
			className={cn("flex min-h-0 flex-col gap-3", className)}
			data-testid="shared-files-view"
		>
			<div className="flex flex-wrap items-center gap-2">
				<ToggleGroup
					aria-label="File kind"
					multiple={false}
					onValueChange={(values: string[]) => {
						const value = values[0];
						if (isFilter(value)) {
							setFilter(value);
							setLimit(SHARED_FILES_STEP);
						}
					}}
					size="sm"
					value={[filter]}
					variant="outline"
				>
					<ToggleGroupItem value="all">All</ToggleGroupItem>
					<ToggleGroupItem value="images">Images</ToggleGroupItem>
					<ToggleGroupItem value="documents">Documents</ToggleGroupItem>
					<ToggleGroupItem value="other">Other</ToggleGroupItem>
				</ToggleGroup>
				<InputGroup className="min-w-40 flex-1">
					<InputGroupAddon>
						<HugeiconsIcon className="size-4" icon={Search01Icon} />
					</InputGroupAddon>
					<InputGroupInput
						aria-label="Search files"
						onChange={(event) => {
							setQuery(event.target.value);
							setLimit(SHARED_FILES_STEP);
						}}
						placeholder="Search by name, person or chat"
						value={query}
					/>
				</InputGroup>
			</div>
			{result.source === "local" && result.status === "ready" ? (
				<p className="text-muted-foreground text-xs">
					Showing the files of the messages loaded in this chat.
				</p>
			) : null}
			<div className="min-h-0 flex-1 overflow-y-auto">
				<FilesBody
					handlers={handlers}
					onOpenImage={(file, origin) => {
						originRef.current = origin;
						setLightbox(file.id);
					}}
					result={result}
					showChat={showChat}
					shown={shown}
					visible={visible}
				/>
				{/* A failed first load still lists the files on screen, so the
				    failure is said here, and Retry asks for the first page again. */}
				{result.error && result.files.length > 0 ? (
					<p className="mt-3 flex items-center gap-2 text-destructive text-xs">
						Couldn't load more files.
						<Button
							onClick={
								result.status === "error" ? result.retry : result.loadMore
							}
							size="xs"
							type="button"
							variant="link"
						>
							Retry
						</Button>
					</p>
				) : null}
				{canShowMore && visible.length > 0 ? (
					<div className="mt-3 flex justify-center">
						<Button
							disabled={result.loadingMore}
							onClick={showMore}
							size="sm"
							type="button"
							variant="outline"
						>
							{result.loadingMore ? "Loading…" : "Show more"}
						</Button>
					</div>
				) : null}
			</div>
			<ImageLightbox
				images={lightboxImages}
				initialIndex={lightboxIndex}
				onClose={() => setLightbox(null)}
				open={lightbox !== null && lightboxImages.length > 0}
				originRef={originRef}
			/>
		</div>
	);
}
