// Proof page for the shared files list against a node.
//
// It mounts the REAL pieces: the group chat header's Files button and its
// sheet (`ChatFilesButton`), and the project's "Shared in chats" list built
// the way `ProjectSharedFiles` builds it (project chats, `useSharedFiles`,
// chat titles, `SharedFilesView`). Both talk to the node through the real
// client (`listSharedFiles`). Only the node is fake (see
// `shared-files-route-proof.mock.ts`), and it keeps every request.
//
// `ProjectSharedFiles` itself reads the sidebar's chat history provider, which
// needs a live node; this page hands the same chats to the same functions.
//
// Query parameters: view=chat|project  theme=light|dark
//   node=full|empty|old|refused

import { Tabs, TabsList, TabsTrigger } from "@ryu/ui/components/tabs.tsx";
import { TooltipProvider } from "@ryu/ui/components/tooltip.tsx";
import { QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import { useMemo } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { ChatFilesButton } from "../../src/components/shared-files/ChatFilesButton.tsx";
import { withChatTitles } from "../../src/components/shared-files/ProjectSharedFiles.tsx";
import { SharedFilesView } from "../../src/components/shared-files/SharedFilesView.tsx";
import { EntitlementProvider } from "../../src/contexts/entitlement-context.tsx";
import { TabsProvider } from "../../src/contexts/TabsContext.tsx";
import { useSharedFileHandlers } from "../../src/hooks/useSharedFileHandlers.ts";
import { useSharedFiles } from "../../src/hooks/useSharedFiles.ts";
import type { ApiTarget } from "../../src/lib/api/client.ts";
import { queryClient } from "../../src/lib/query-client.ts";
import { projectChats } from "../../src/lib/shared-files.ts";
import { useNodeStore } from "../../src/store/useNodeStore.ts";
// The fake node replaces `fetch` when its module is evaluated, before this
// page renders anything.
import {
	CHATS,
	LOCAL_MESSAGE,
	NOW,
	scenario,
} from "./shared-files-route-proof.mock.ts";
import "../../src/index.css";

const node = {
	name: "Shared files proof",
	token: null,
	url: window.location.origin,
};
useNodeStore.setState({
	defaultNode: node.name,
	getActiveNode: () => node,
	nodes: [node],
});

const target: ApiTarget = { token: null, url: node.url, userJwt: null };
const PROJECT_FOLDER = "/work/launch";
// The project's chats, picked by the same rule the project page uses, plus one
// filed elsewhere that must never be asked for.
const PROJECT_CHATS = projectChats(
	[
		...CHATS.map((chat, index) => ({
			folderPath: PROJECT_FOLDER,
			id: chat.id,
			title: chat.title,
			updatedAt: NOW - index,
		})),
		{
			folderPath: "/work/other",
			id: "c-other",
			title: "Other",
			updatedAt: NOW,
		},
	],
	PROJECT_FOLDER
);
const PROJECT_CHAT_IDS = PROJECT_CHATS.map((chat) => chat.id);
const PROJECT_TITLES = new Map(
	PROJECT_CHATS.map((chat) => [chat.id, chat.title])
);

function ChatProof() {
	return (
		<main className="flex h-screen flex-col bg-background text-foreground">
			<header className="flex h-12 shrink-0 items-center gap-2 border-border border-b px-4">
				<span className="min-w-0 flex-1 truncate font-medium text-sm">
					Launch plan · Mia, Jonas, Designer, Planner
				</span>
				<ChatFilesButton
					conversationId="c-launch"
					readContext={() => ({ conversationTitle: "Launch plan" })}
					// A node where no chat holds a file has none on screen either.
					readMessages={() =>
						scenario.node === "empty" ? [] : [LOCAL_MESSAGE]
					}
					target={target}
				/>
			</header>
		</main>
	);
}

function ProjectProof() {
	const result = useSharedFiles({ conversationIds: PROJECT_CHAT_IDS, target });
	const handlers = useSharedFileHandlers(target);
	const files = useMemo(
		() => withChatTitles(result.files, PROJECT_TITLES),
		[result.files]
	);
	return (
		<main className="flex h-screen flex-col bg-background text-foreground">
			<Tabs className="shrink-0 px-3 pt-2" value="shared">
				<TabsList variant="pills">
					<TabsTrigger value="folder">Folder</TabsTrigger>
					<TabsTrigger value="shared">Shared in chats</TabsTrigger>
				</TabsList>
			</Tabs>
			<div className="min-h-0 flex-1">
				<SharedFilesView
					className="h-full p-4"
					handlers={handlers}
					result={{ ...result, files }}
					showChat
				/>
			</div>
		</main>
	);
}

const theme = scenario.dark ? "dark" : "light";
const root = document.getElementById("root");
if (!root) {
	throw new Error("The shared files proof has no root element.");
}
createRoot(root).render(
	<QueryClientProvider client={queryClient}>
		<MemoryRouter>
			{/* The tab strip's store reads the entitlement verdict, as in the app. */}
			<EntitlementProvider>
				<TabsProvider initialTab={{ path: "/chat", title: "Launch plan" }}>
					<ThemeProvider
						attribute="class"
						defaultTheme={theme}
						forcedTheme={theme}
					>
						<TooltipProvider delay={0}>
							{scenario.view === "project" ? <ProjectProof /> : <ChatProof />}
						</TooltipProvider>
					</ThemeProvider>
				</TabsProvider>
			</EntitlementProvider>
		</MemoryRouter>
	</QueryClientProvider>
);
