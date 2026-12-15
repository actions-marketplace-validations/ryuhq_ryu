// A fake node for the migration import proof (`migration-import-proof.tsx`).
//
// It answers the routes the onboarding migration step and the Import agent
// setup dialog talk to, in the page itself, so the real desktop code runs
// unchanged: `GET /api/workspace/list` (the node's home, read first by
// detection), `POST /api/import/scan` (one per known agent home), and
// `POST /api/import/run`. It records every call, which is what the spec
// asserts on: a picture cannot show that nobody clicked Scan.
//
// The scenario comes from the page URL, so one page serves every state:
//   ?surface=dialog        the Import agent setup dialog instead of onboarding
//   ?found=none            no agent home on this node
//   ?detect=fail-once      the first read of the node fails; Retry succeeds
//   ?detect=hold           detection waits for `release()`, to see it looking
//   ?theme=dark

const query = new URLSearchParams(window.location.search);

export const scenario = {
	dark: query.get("theme") === "dark",
	detect: query.get("detect") ?? "ok",
	nothingFound: query.get("found") === "none",
	surface: query.get("surface") === "dialog" ? "dialog" : "onboarding",
};

const HOME = "/home/ada";

interface WireItem {
	already_exists?: boolean;
	detail?: string;
	id: string;
	kind: string;
	title: string;
}

const item = (
	kind: string,
	id: string,
	title: string,
	alreadyExists = false
): WireItem => ({
	already_exists: alreadyExists,
	detail: id,
	id,
	kind,
	title,
});

// Two agent homes are set up on this node: Claude Code and Hermes. One Claude
// skill is already in Ryu, so its card says so.
const HOMES: Record<string, { source?: string; items: WireItem[] }> = {
	[`${HOME}/.claude`]: {
		items: [
			item("instructions", "CLAUDE.md", "Claude instructions"),
			item("skill", "skills/release/SKILL.md", "Release checklist"),
			item("skill", "skills/review/SKILL.md", "Code review"),
			item("skill", "skills/triage/SKILL.md", "Inbox triage", true),
			item("mcp_server", "mcp/linear.json", "Linear"),
			item("slash_command", "commands/ship.md", "/ship"),
			item("slash_command", "commands/standup.md", "/standup"),
		],
	},
	[`${HOME}/.hermes`]: {
		source: "hermes",
		items: [
			item("agent", "agents/hermes.yaml", "Hermes"),
			item("memory", "memories/MEMORY.md", "Memory"),
			item("memory", "memories/USER.md", "About you"),
			item("skill", "skills/research/SKILL.md", "Research"),
		],
	},
};

const calls = {
	lists: 0,
	runs: [] as unknown[],
	scans: [] as string[],
};
let failuresLeft = scenario.detect === "fail-once" ? 1 : 0;
let held: (() => void) | null = null;
const holding =
	scenario.detect === "hold"
		? new Promise<void>((resolve) => {
				held = resolve;
			})
		: Promise.resolve();

declare global {
	interface Window {
		__migrationProof?: {
			lists: () => number;
			release: () => void;
			runs: () => unknown[];
			scans: () => string[];
		};
	}
}

window.__migrationProof = {
	lists: () => calls.lists,
	release: () => held?.(),
	runs: () => calls.runs,
	scans: () => [...calls.scans],
};

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
		status,
	});
}

function bodyPath(init: RequestInit | undefined): string {
	const parsed: unknown = JSON.parse(String(init?.body ?? "{}"));
	return typeof parsed === "object" &&
		parsed !== null &&
		"path" in parsed &&
		typeof parsed.path === "string"
		? parsed.path
		: "";
}

window.fetch = async (input, init) => {
	const url = new URL(
		input instanceof Request ? input.url : String(input),
		window.location.origin
	);
	const method = (
		init?.method ?? (input instanceof Request ? input.method : "GET")
	).toUpperCase();

	if (url.pathname === "/api/workspace/list") {
		const path = url.searchParams.get("path");
		if (path === "::this-pc") {
			return json({ error: "Not a Windows drive listing." }, 404);
		}
		if (!path) {
			calls.lists += 1;
			await holding;
			if (failuresLeft > 0) {
				failuresLeft -= 1;
				return json({ error: "Core is restarting." }, 503);
			}
		}
		return json({
			entries: [{ name: "Downloads", path: `${HOME}/Downloads` }],
			home: HOME,
			parent: null,
			path: path ?? HOME,
		});
	}
	if (url.pathname === "/api/import/scan" && method === "POST") {
		const path = bodyPath(init);
		calls.scans.push(path);
		const home = scenario.nothingFound ? undefined : HOMES[path];
		if (!home) {
			return json({ error: "No such folder." }, 404);
		}
		return json({
			items: home.items,
			root: path,
			source: home.source ?? null,
			warnings: [],
		});
	}
	if (url.pathname === "/api/import/run" && method === "POST") {
		const parsed: unknown = JSON.parse(String(init?.body ?? "{}"));
		calls.runs.push(parsed);
		const path = bodyPath(init);
		const requested =
			typeof parsed === "object" &&
			parsed !== null &&
			"items" in parsed &&
			Array.isArray(parsed.items)
				? parsed.items.length
				: 0;
		const known = HOMES[path]?.items ?? [];
		return json({
			results: known
				.filter((entry) => !entry.already_exists)
				.slice(0, requested)
				.map((entry) => ({
					id: entry.id,
					kind: entry.kind,
					status: "imported",
					title: entry.title,
				})),
			root: path,
		});
	}
	if (url.pathname === "/api/operations") {
		return json({ operations: [] });
	}
	return json({ error: `Unexpected request: ${method} ${url.pathname}` }, 404);
};
