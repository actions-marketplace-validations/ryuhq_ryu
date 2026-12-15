import { expect, test } from "bun:test";
import {
	hermesHomeName,
	joinHome,
	MIGRATION_SOURCES,
	migrationSourceLabel,
	migrationSourceLogo,
	newMigrationItems,
	otherMigrationSources,
	summarizeMigrationItems,
} from "./agent-migration.ts";
import type { ScanItem } from "./api/import.ts";

function item(kind: ScanItem["kind"], alreadyExists = false): ScanItem {
	return { alreadyExists, id: `${kind}/x`, kind, title: kind };
}

test("summarizes items in a stable kind order with singular and plural nouns", () => {
	expect(
		summarizeMigrationItems([
			item("skill"),
			item("memory"),
			item("agent"),
			item("memory"),
			item("mcp_server"),
		])
	).toBe("1 agent · 2 memory files · 1 skill · 1 MCP server");
	expect(summarizeMigrationItems([])).toBe("");
});

test("summarizes a chat export as chats, projects, and saved context", () => {
	expect(
		summarizeMigrationItems([
			{
				...item("conversations"),
				id: "conversations/conversations.json#chats",
			},
			{ ...item("conversations"), id: "conversations/conversations.json#p1" },
			{ ...item("conversations"), id: "conversations/conversations.json#p2" },
			{ ...item("memory"), id: "memory/conversations.json#saved-context" },
		])
	).toBe("Chats · 2 projects · saved context");
});

test("new items exclude what Ryu already has", () => {
	const scan = {
		items: [item("agent"), item("skill", true)],
		root: "/home/u/.openclaw",
		warnings: [],
	};
	expect(newMigrationItems(scan).map((i) => i.kind)).toEqual(["agent"]);
});

test("labels Core sources and keeps home folders only for installed agents", () => {
	expect(migrationSourceLabel("persona")).toBe("Dots");
	expect(migrationSourceLabel("hermes")).toBe("Hermes");
	expect(migrationSourceLabel(undefined)).toBe("Folder");
	expect(MIGRATION_SOURCES.filter((s) => s.homes).map((s) => s.id)).toEqual([
		"claude",
		"codex",
		"cursor",
		"openclaw",
		"hermes",
	]);
});

test("a source this build does not offer reads as a plain folder", () => {
	// Mastra and LangChain are frameworks, not import sources; a scan an older
	// Core still labels with one of them, or any source a newer Core adds,
	// shows as a plain folder with no brand mark instead of a raw wire id.
	for (const source of ["mastra", "langchain", "martian-framework"]) {
		expect(migrationSourceLabel(source)).toBe("Folder");
		expect(migrationSourceLogo(source)).toBeNull();
	}
	expect(MIGRATION_SOURCES.map((s) => s.id)).not.toContain("mastra");
	expect(MIGRATION_SOURCES.map((s) => s.id)).not.toContain("langchain");
	expect(MIGRATION_SOURCES.filter((s) => !s.homes).map((s) => s.id)).toEqual([
		"chatgpt",
		"claude-ai",
		"muse",
		"persona",
	]);
});

test("finds the Hermes home on Windows as well as on macOS and Linux", () => {
	const hermes = MIGRATION_SOURCES.find((source) => source.id === "hermes");
	expect(hermes?.homes).toEqual([".hermes", "AppData/Local/hermes"]);
	expect(joinHome("C:\\Users\\ada", "AppData/Local/hermes")).toBe(
		"C:\\Users\\ada\\AppData\\Local\\hermes"
	);
	expect(joinHome("/home/ada/", ".hermes")).toBe("/home/ada/.hermes");
	expect(hermesHomeName("C:\\Users\\ada")).toBe("AppData/Local/hermes");
	expect(hermesHomeName("/Users/ada")).toBe(".hermes");
});

test("other sources are the homes not found, then the folder-only sources", () => {
	const found = (source: string) => ({
		items: [item("skill")],
		root: `/home/u/.${source}`,
		source,
		warnings: [],
	});
	expect(otherMigrationSources([]).map((s) => s.id)).toEqual([
		"claude",
		"codex",
		"cursor",
		"openclaw",
		"hermes",
		"chatgpt",
		"claude-ai",
		"muse",
		"persona",
	]);
	expect(
		otherMigrationSources([found("claude"), found("hermes")]).map((s) => s.id)
	).toEqual([
		"codex",
		"cursor",
		"openclaw",
		"chatgpt",
		"claude-ai",
		"muse",
		"persona",
	]);
	// A picked ChatGPT export is listed with the found setups, so it is not
	// offered again; a plain folder (no source) hides nothing.
	expect(
		otherMigrationSources([
			found("chatgpt"),
			{ items: [], root: "/tmp/notes", warnings: [] },
		]).map((s) => s.id)
	).not.toContain("chatgpt");
	expect(
		otherMigrationSources([{ items: [], root: "/tmp/notes", warnings: [] }])
	).toHaveLength(9);
});
