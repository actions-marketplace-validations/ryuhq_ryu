import { Tabs, TabsList, TabsTrigger } from "@ryu/ui/components/tabs.tsx";
import { FileTreePanel } from "@/src/components/panels/workspace-panels/file-tree-panel.tsx";
import { ProjectSharedFiles } from "@/src/components/shared-files/ProjectSharedFiles.tsx";
import { useTabViewMode } from "@/src/hooks/useTabViewMode.ts";

type ProjectFilesTab = "folder" | "shared";

const PROJECT_FILES_TABS: readonly ProjectFilesTab[] = ["folder", "shared"];

/** Where each project remembers its chosen view, keyed by folder. */
const PROJECT_FILES_TAB_KEY = "ryu:project-files-tab";

/** The project's files: its folder tree, and the files shared in its chats. */
export default function ProjectFilesPage({ folder }: { folder: string }) {
	// Kept per project, so leaving the page and coming back (Back, Forward or a
	// reload) reopens the view the person last chose.
	const [tab, setTab] = useTabViewMode<ProjectFilesTab>({
		defaultMode: "folder",
		storageKey: PROJECT_FILES_TAB_KEY,
		tabKey: folder,
		validModes: PROJECT_FILES_TABS,
	});
	return (
		<div className="flex h-full min-h-0 flex-col">
			<Tabs
				className="shrink-0 px-3 pt-2"
				onValueChange={(next: string) =>
					setTab(next === "shared" ? "shared" : "folder")
				}
				value={tab}
			>
				<TabsList variant="pills">
					<TabsTrigger value="folder">Folder</TabsTrigger>
					<TabsTrigger value="shared">Shared in chats</TabsTrigger>
				</TabsList>
			</Tabs>
			<div className="min-h-0 flex-1">
				{tab === "folder" ? (
					<FileTreePanel folder={folder} />
				) : (
					<ProjectSharedFiles folder={folder} />
				)}
			</div>
		</div>
	);
}
