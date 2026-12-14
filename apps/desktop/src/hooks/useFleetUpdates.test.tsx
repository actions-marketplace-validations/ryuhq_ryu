import { afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import type { ReleaseAsset, UpdateCheck } from "@/src/lib/api/update.ts";

if (globalThis.document === undefined) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

interface TestNode {
	managed?: boolean;
	name: string;
	token: string | null;
	url: string;
}

const LOCAL_URL = "http://127.0.0.1:7980";
const SERVER_URL = "http://server.test";
const NAS_URL = "http://nas.test";

const here: TestNode = { name: "local", token: null, url: LOCAL_URL };
const server: TestNode = { name: "server", token: "s", url: SERVER_URL };
const nas: TestNode = { name: "nas", token: "n", url: NAS_URL };

const assetFor = (name: string): ReleaseAsset => ({
	kind: "exe",
	name: `ryu-core-${name}`,
	size: 1,
	url: `https://releases.test/${name}`,
});

/** A verdict that offers 1.1.0 to a computer on 1.0.0. */
const offer = (name: string, over: Partial<UpdateCheck> = {}): UpdateCheck => ({
	asset: assetFor(name),
	channel: "stable",
	current: "1.0.0",
	html_url: null,
	latest: "1.1.0",
	notes: null,
	update_available: true,
	...over,
});

/** What `checkForUpdate` returns for a computer that did not answer. */
const NO_ANSWER: UpdateCheck = {
	asset: null,
	channel: "stable",
	current: "",
	html_url: null,
	latest: "",
	notes: null,
	update_available: false,
};

let nodes: TestNode[] = [];
/** The verdict of each computer that answers, by URL. */
const verdicts = new Map<string, UpdateCheck>();
const reads: string[] = [];
const sent: { asset: ReleaseAsset; url: string }[] = [];
const events: string[] = [];

mock.module("@/src/components/updater/AutoUpdater-node-update.ts", () => ({
	applyReleaseUpdate: (target: ApiTarget) => {
		events.push(`local:${target.url}`);
		return Promise.resolve(null);
	},
}));
mock.module("@/src/lib/api/client.ts", () => ({
	toTarget: (node: TestNode): ApiTarget => ({
		token: node.token,
		url: node.url,
		userJwt: null,
	}),
}));
mock.module("@/src/lib/api/update.ts", () => ({
	applyNodeUpdate: (target: ApiTarget, asset: ReleaseAsset) => {
		events.push(`remote:${target.url}`);
		sent.push({ asset, url: target.url });
		return Promise.resolve({
			applied: true,
			message: "",
			message_id: "update.installed_with_gateway",
			restart_required: true,
			staged_path: "/tmp/staged",
		});
	},
	checkForUpdate: (target: ApiTarget) => {
		reads.push(target.url);
		return Promise.resolve(verdicts.get(target.url) ?? NO_ANSWER);
	},
	getVersionInfo: (target: ApiTarget) => {
		const verdict = verdicts.get(target.url);
		return verdict
			? Promise.resolve({
					components: [],
					platform: "linux-x86_64",
					ryu_version: verdict.current,
				})
			: Promise.reject(new Error("no answer"));
	},
	updateCheckFailed: (verdict: UpdateCheck) => Boolean(verdict.error),
}));
mock.module("@/src/store/useNodeStore.ts", () => ({
	isLocalNode: (node: { url: string }) => node.url === LOCAL_URL,
	useNodeStore: <TResult,>(
		selector: (state: { nodes: TestNode[] }) => TResult
	) => selector({ nodes }),
}));

const { useFleetUpdates } = await import("./useFleetUpdates.ts");

const client = new QueryClient({
	defaultOptions: { queries: { retry: false } },
});
let fleet: ReturnType<typeof useFleetUpdates>;
let root = createRoot(document.createElement("div"));

function Reader() {
	fleet = useFleetUpdates();
	return null;
}

/**
 * Let answers that arrive after an `act` scope reach the screen. React holds
 * the work of an async `act` until its callback ends, so a read that starts
 * on that flush answers outside it; a second scope renders the answer.
 */
async function letAnswersRender(): Promise<void> {
	await act(async () => {
		await Bun.sleep(20);
	});
}

/** Render the hook over `list` and let its first reads come back. */
async function mount(list: TestNode[]): Promise<void> {
	nodes = list;
	await act(async () => {
		root.render(
			<QueryClientProvider client={client}>
				<Reader />
			</QueryClientProvider>
		);
	});
	await letAnswersRender();
}

/** Run `work` and let the run, its state changes and the reread settle. */
async function settle(work: () => Promise<unknown>): Promise<void> {
	await act(async () => {
		await work();
		await Bun.sleep(20);
	});
	await letAnswersRender();
}

const stateOf = (name: string) =>
	fleet.computers.find((view) => view.computer.name === name)?.state;

afterEach(async () => {
	await act(async () => root.unmount());
	client.clear();
	root = createRoot(document.createElement("div"));
	nodes = [];
	verdicts.clear();
	reads.length = 0;
	sent.length = 0;
	events.length = 0;
});

test("reads nothing while this computer is the only one", async () => {
	verdicts.set(LOCAL_URL, offer("local"));
	await mount([here]);

	expect(reads).toEqual([]);
	expect(fleet.visible).toBe(false);
	expect(fleet.remoteUpdatable).toBe(0);
});

test("lists each computer once and counts the remote ones", async () => {
	verdicts.set(LOCAL_URL, offer("local"));
	verdicts.set(SERVER_URL, offer("server"));
	verdicts.set(
		NAS_URL,
		offer("nas", { asset: null, latest: "1.0.0", update_available: false })
	);
	await mount([
		here,
		server,
		// The same computer under a second spelling of its address.
		{ name: "server-again", token: "s", url: `${SERVER_URL}/` },
		nas,
		{ name: "away", token: null, url: "http://away.test" },
	]);

	expect(
		fleet.computers.map((view) => [view.computer.name, view.state])
	).toEqual([
		["local", "update-available"],
		["server", "update-available"],
		["nas", "up-to-date"],
		["away", "offline"],
	]);
	expect([...reads].sort()).toEqual(
		[LOCAL_URL, SERVER_URL, NAS_URL, "http://away.test"].sort()
	);
	expect(fleet.visible).toBe(true);
	expect(fleet.updatable).toBe(2);
	// This computer's update is already the app row of the tray.
	expect(fleet.remoteUpdatable).toBe(1);
});

test("one run updates the remote computers, then this one", async () => {
	verdicts.set(LOCAL_URL, offer("local"));
	verdicts.set(SERVER_URL, offer("server"));
	verdicts.set("http://cloud.test", offer("cloud"));
	await mount([
		here,
		server,
		{ managed: true, name: "cloud", token: null, url: "http://cloud.test" },
	]);
	expect(stateOf("cloud")).toBe("automatic");
	const readsBefore = reads.length;

	await settle(() => fleet.updateAll());

	// The server got the asset of its own check; the cloud computer no call.
	expect(sent).toEqual([{ asset: assetFor("server"), url: SERVER_URL }]);
	expect(events).toEqual([`remote:${SERVER_URL}`, `local:${LOCAL_URL}`]);
	expect(fleet.running).toBe(false);
	expect(stateOf("server")).toBe("restart-needed");
	// The new build is in place there, so it is not offered a second time.
	expect(fleet.remoteUpdatable).toBe(0);
	// Every computer is read again once the run is over.
	expect(reads.length).toBeGreaterThan(readsBefore);
});

test("a second press during a run starts no second run", async () => {
	verdicts.set(SERVER_URL, offer("server"));
	await mount([here, server]);

	await settle(() => Promise.all([fleet.updateAll(), fleet.updateAll()]));

	expect(sent).toHaveLength(1);
});

test("a row's action updates that computer and no other", async () => {
	verdicts.set(SERVER_URL, offer("server"));
	verdicts.set(NAS_URL, offer("nas"));
	await mount([server, nas]);

	await settle(() => fleet.updateOne("http://unknown.test"));
	expect(sent).toEqual([]);

	await settle(() => fleet.updateOne(NAS_URL));
	expect(sent).toEqual([{ asset: assetFor("nas"), url: NAS_URL }]);
	expect(stateOf("server")).toBe("update-available");
	expect(stateOf("nas")).toBe("restart-needed");
});
