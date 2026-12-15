// apps/desktop/src/lib/agent-migration.ts
//
// The agent products Ryu can migrate from, shared by the onboarding migration
// step, the Import agent setup dialog, and Gateway → Import agents. Detection
// and every write stay in Core (`/api/import/scan` → `/api/import/run`); this
// module only knows where each product keeps its home folder and how to label
// what Core found.

import type { SvglSpec } from "@ryu/blocks/web/svgl-icon.tsx";
import { translate as tl } from "@ryu/i18n/core";
import type { ApiTarget } from "./api/client.ts";
import {
	type ImportItemKind,
	type ScanItem,
	type ScanResult,
	scanImportFolder,
} from "./api/import.ts";
import { listDirectory } from "./api/workspace.ts";

export type MigrationSourceId =
	| "claude"
	| "codex"
	| "cursor"
	| "openclaw"
	| "hermes"
	| "muse"
	| "persona"
	| "chatgpt"
	| "claude-ai";

export interface MigrationSource {
	/** One line on where to find the folder to pick. */
	hint: string;
	/** Home folders under `~`, tried in order. Absent when the source has no
	    fixed home (an export download or a picked folder). */
	homes?: readonly string[];
	id: MigrationSourceId;
	label: string;
	/** Bundled brand mark (`/logos/<slug>.svg`). */
	logo: SvglSpec;
}

export const MIGRATION_SOURCES: readonly MigrationSource[] = [
	{
		id: "claude",
		label: "Claude Code",
		logo: "claude",
		homes: [".claude"],
		hint: "Your ~/.claude folder",
	},
	{
		id: "codex",
		label: "Codex",
		logo: { light: "openai", dark: "openai_dark" },
		homes: [".codex"],
		hint: "Your ~/.codex folder",
	},
	{
		id: "cursor",
		label: "Cursor",
		logo: { light: "cursor_light", dark: "cursor_dark" },
		homes: [".cursor"],
		hint: "Your ~/.cursor folder",
	},
	{
		id: "openclaw",
		label: "OpenClaw",
		logo: "openclaw",
		homes: [".openclaw", ".clawdbot", ".moltbot"],
		hint: "Your ~/.openclaw folder",
	},
	{
		id: "hermes",
		label: "Hermes",
		logo: { light: "hermes_light", dark: "hermes_dark" },
		// `%LOCALAPPDATA%\hermes` is the Hermes home on Windows.
		homes: [".hermes", "AppData/Local/hermes"],
		hint: "Your ~/.hermes folder",
	},
	{
		id: "chatgpt",
		label: "ChatGPT",
		logo: { light: "openai", dark: "openai_dark" },
		hint: "The unzipped folder from ChatGPT → Settings → Data controls → Export data",
	},
	{
		id: "claude-ai",
		label: "Claude",
		logo: "claude",
		hint: "The unzipped folder from Claude → Settings → Privacy → Export data",
	},
	{
		id: "muse",
		label: "Muse",
		logo: "meta",
		hint: "The extracted folder from Muse → Data controls → Download your Muse data",
	},
	{
		id: "persona",
		label: "Dots",
		logo: { light: "openai", dark: "openai_dark" },
		hint: "A folder with your dot's instructions saved as SOUL.md and notes as MEMORY.md",
	},
];

/** Brand mark for a `source` reported by Core's scan, when known. */
export function migrationSourceLogo(
	source: string | undefined
): SvglSpec | null {
	return MIGRATION_SOURCES.find((entry) => entry.id === source)?.logo ?? null;
}

/** Display name for a `source` reported by Core's scan. A source this build
    does not offer (from an older or newer Core) reads as a plain folder. */
export function migrationSourceLabel(source: string | undefined): string {
	return (
		MIGRATION_SOURCES.find((entry) => entry.id === source)?.label ?? "Folder"
	);
}

const KIND_COUNTS: Record<ImportItemKind, (count: number) => string> = {
	agent: (count) =>
		tl("{count, plural, one {# agent} other {# agents}}", { count }),
	conversations: (count) =>
		tl("{count, plural, one {# project} other {# projects}}", { count }),
	instructions: (count) =>
		tl(
			"{count, plural, one {# instructions file} other {# instructions files}}",
			{ count }
		),
	mcp_server: (count) =>
		tl("{count, plural, one {# MCP server} other {# MCP servers}}", {
			count,
		}),
	memory: (count) =>
		tl("{count, plural, one {# memory file} other {# memory files}}", {
			count,
		}),
	plugin: (count) =>
		tl("{count, plural, one {# plugin} other {# plugins}}", { count }),
	skill: (count) =>
		tl("{count, plural, one {# skill} other {# skills}}", { count }),
	slash_command: (count) =>
		tl("{count, plural, one {# slash command} other {# slash commands}}", {
			count,
		}),
};

const KIND_ORDER: readonly ImportItemKind[] = [
	"conversations",
	"agent",
	"memory",
	"skill",
	"mcp_server",
	"instructions",
	"plugin",
	"slash_command",
];

/** A ChatGPT / Claude export's chats outside any project. */
const isLooseChats = (item: ScanItem) =>
	item.kind === "conversations" && item.id.endsWith("#chats");
/** ChatGPT custom instructions or Claude saved memory from an export. */
const isSavedContext = (item: ScanItem) =>
	item.kind === "memory" && item.id.endsWith("#saved-context");

/** "1 agent · 4 memory files · 2 skills" for the items Ryu does not have yet;
    export items read "Chats · 2 projects · saved context". */
export function summarizeMigrationItems(items: readonly ScanItem[]): string {
	const parts: string[] = [];
	if (items.some(isLooseChats)) {
		parts.push(tl("Chats"));
	}
	const rest = items.filter((item) => !isLooseChats(item));
	for (const kind of KIND_ORDER) {
		const count = rest.filter(
			(item) => item.kind === kind && !isSavedContext(item)
		).length;
		if (count > 0) {
			parts.push(KIND_COUNTS[kind](count));
		}
	}
	if (items.some(isSavedContext)) {
		parts.push(tl("saved context"));
	}
	return parts.join(" · ");
}

/**
 * The sources that are not among `listed` scans, in catalog order: agent
 * homes detection did not find, then every source that only comes as a
 * picked folder (an export download, a folder of notes). These are the
 * choices kept behind "Coming from somewhere else?".
 */
export function otherMigrationSources(
	listed: readonly ScanResult[]
): MigrationSource[] {
	const shown = new Set(listed.map((scan) => scan.source));
	const homes = MIGRATION_SOURCES.filter(
		(source) => source.homes && !shown.has(source.id)
	);
	const folders = MIGRATION_SOURCES.filter(
		(source) => !(source.homes || shown.has(source.id))
	);
	return [...homes, ...folders];
}

/** Items a migration should import: everything not already present in Ryu. */
export function newMigrationItems(scan: ScanResult): ScanItem[] {
	return scan.items.filter((item) => !item.alreadyExists);
}

/** `name` (written with `/`) under the node's home, in the node's path style. */
export function joinHome(home: string, name: string): string {
	const separator = home.includes("\\") ? "\\" : "/";
	return `${home.replace(/[\\/]$/, "")}${separator}${name.replaceAll("/", separator)}`;
}

/**
 * The Hermes home folder name under the node's home. Hermes on Windows keeps
 * its home in `%LOCALAPPDATA%\hermes`; everywhere else it is `~/.hermes`.
 */
export function hermesHomeName(home: string): string {
	return home.includes("\\") ? "AppData/Local/hermes" : ".hermes";
}

/**
 * Scan the well-known home folders on the node and return one scan per source
 * that has something to import. A missing folder is simply not detected.
 */
export async function detectMigrationSources(
	target: ApiTarget
): Promise<ScanResult[]> {
	const listing = await listDirectory(target);
	const found: ScanResult[] = [];
	for (const source of MIGRATION_SOURCES) {
		for (const home of source.homes ?? []) {
			// Best effort: Core refuses a scan of a folder the node lacks, and
			// detection is only a suggestion; the person can still pick a folder.
			const scan = await scanImportFolder(
				target,
				joinHome(listing.home, home)
			).catch(() => null);
			if (scan && scan.items.length > 0) {
				// Core names framework homes itself; agent config roots such as
				// ~/.claude carry no framework `source`, so label them here.
				found.push({ ...scan, source: scan.source ?? source.id });
				break;
			}
		}
	}
	return found;
}
