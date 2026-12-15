// apps/desktop/src/components/shared-files/ChatFilesButton.tsx
//
// The group chat header's Files button. It opens a side sheet (a bottom drawer
// on a phone) that lists every file shared in the chat: the node's list when
// it has the route, merged with the files of the messages on screen (a file
// just sent shows at once), and the messages on screen alone on a node without
// the route.

import { Folder01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@ryu/ui/components/button.tsx";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
} from "@ryu/ui/components/sheet.tsx";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@ryu/ui/components/tooltip.tsx";
import { useIsMobile } from "@ryu/ui/hooks/use-mobile.ts";
import { useMemo, useState } from "react";
import { useSharedFileHandlers } from "@/src/hooks/useSharedFileHandlers.ts";
import { useSharedFiles } from "@/src/hooks/useSharedFiles.ts";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import type { SharedFile } from "@/src/lib/shared-files.ts";
import {
	type SharedFileContext,
	type SharedFileSourceMessage,
	sharedFilesFromMessages,
} from "@/src/lib/shared-files-messages.ts";
import { SharedFilesView } from "./SharedFilesView.tsx";

export interface ChatFilesButtonProps {
	conversationId: string;
	/** The chat's title and agents, read when the sheet opens. */
	readContext: () => Omit<SharedFileContext, "conversationId">;
	/** The messages on screen, read when the sheet opens. */
	readMessages: () => readonly SharedFileSourceMessage[];
	target: ApiTarget;
}

/** The sheet's body; mounted only while the sheet is open. */
export function ChatFilesPanel({
	conversationId,
	onLeave,
	readContext,
	readMessages,
	target,
}: ChatFilesButtonProps & { onLeave: () => void }) {
	// One read per opening: the list does not refetch as messages stream in.
	const localFiles = useMemo(
		() =>
			sharedFilesFromMessages(readMessages(), {
				...readContext(),
				conversationId,
			}),
		[conversationId]
	);
	const conversationIds = useMemo(() => [conversationId], [conversationId]);
	const result = useSharedFiles({ conversationIds, localFiles, target });
	const handlers = useSharedFileHandlers(target);
	const panelHandlers = useMemo(
		() => ({
			...handlers,
			// Jumping to a message of this chat closes the sheet over it.
			onShowInChat: (file: SharedFile) => {
				onLeave();
				handlers.onShowInChat(file);
			},
		}),
		[handlers, onLeave]
	);
	return (
		<SharedFilesView
			className="min-h-0 flex-1 px-4 pb-4"
			handlers={panelHandlers}
			result={result}
			showChat={false}
		/>
	);
}

export function ChatFilesButton(props: ChatFilesButtonProps) {
	const [open, setOpen] = useState(false);
	const close = useMemo(() => () => setOpen(false), []);
	// A phone gets the half-height bottom drawer every picker uses there; a
	// full-height side sheet would cover the whole chat.
	const isMobile = useIsMobile();
	return (
		<>
			<Tooltip>
				<TooltipTrigger
					render={
						<Button
							aria-label="Files in this chat"
							data-testid="chat-files-button"
							onClick={() => setOpen(true)}
							size="icon-sm"
							type="button"
							variant="ghost-muted"
						>
							<HugeiconsIcon className="size-4" icon={Folder01Icon} />
						</Button>
					}
				/>
				<TooltipContent>Files in this chat</TooltipContent>
			</Tooltip>
			<Sheet onOpenChange={setOpen} open={open}>
				<SheetContent
					className={isMobile ? "gap-0" : "w-full gap-0 sm:max-w-md"}
					data-testid="chat-files-sheet"
					side={isMobile ? "bottom" : "inline-end"}
				>
					<SheetHeader>
						<SheetTitle>Files</SheetTitle>
						<SheetDescription>
							Everything people and agents shared in this chat.
						</SheetDescription>
					</SheetHeader>
					{open ? <ChatFilesPanel {...props} onLeave={close} /> : null}
				</SheetContent>
			</Sheet>
		</>
	);
}
