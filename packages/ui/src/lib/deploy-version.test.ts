// The deploy version watcher: it notices a newer deploy through /version.json,
// reloads only at a safe moment (never while the visitor has typed into the
// page), and reloads once per build after a chunk fails to load.

import { describe, expect, test } from "bun:test";
import {
	CHUNK_RELOAD_STORAGE_KEY,
	type DeployVersionHost,
	deployVersionFrom,
	deployVersionResponse,
	hardNavigationTarget,
	isChunkLoadError,
	parseDeployVersion,
	reloadOnceForChunkError,
	startDeployVersionWatcher,
} from "./deploy-version.ts";

const ORIGIN = "https://ryuhq.com";

class FakeStorage {
	readonly values = new Map<string, string>();
	failing = false;
	getItem(key: string): string | null {
		if (this.failing) {
			throw new Error("storage blocked");
		}
		return this.values.get(key) ?? null;
	}
	setItem(key: string, value: string): void {
		if (this.failing) {
			throw new Error("storage blocked");
		}
		this.values.set(key, value);
	}
}

function fakeHost() {
	const win = new EventTarget();
	const doc = new EventTarget();
	const storage = new FakeStorage();
	const calls = { assigned: [] as string[], reloads: 0 };
	const timers: (() => void)[] = [];
	const state = {
		activeElement: null as Element | null,
		online: true,
		visibility: "visible" as DocumentVisibilityState,
	};
	const host: DeployVersionHost = {
		addEventListener: win.addEventListener.bind(win),
		removeEventListener: win.removeEventListener.bind(win),
		clearInterval(id: number) {
			timers[id] = () => undefined;
		},
		setInterval(handler: () => void) {
			timers.push(handler);
			return timers.length - 1;
		},
		document: Object.defineProperties(doc, {
			activeElement: { get: () => state.activeElement },
			visibilityState: { get: () => state.visibility },
		}) as unknown as DeployVersionHost["document"],
		location: {
			assign(url: string | URL) {
				calls.assigned.push(String(url));
			},
			href: `${ORIGIN}/blog`,
			origin: ORIGIN,
			reload() {
				calls.reloads += 1;
			},
		},
		navigator: {
			get onLine() {
				return state.online;
			},
		},
		get sessionStorage() {
			return storage;
		},
	};
	return { calls, doc, host, state, storage, timers, win };
}

function versionFetch(buildId: () => string) {
	const requests: string[] = [];
	const fetcher = (input: string): Promise<Response> => {
		requests.push(input);
		return Promise.resolve(
			Response.json({ buildId: buildId(), builtAt: null, commit: null })
		);
	};
	return { fetcher, requests };
}

function input(tagName: string): Element {
	return { isContentEditable: false, tagName } as unknown as Element;
}

function linkClick(href: string, attributes: Record<string, string> = {}) {
	const anchor = {
		getAttribute: (name: string) => attributes[name] ?? null,
		hasAttribute: (name: string) => name in attributes,
		href: new URL(href, ORIGIN).href,
	};
	const event = new Event("click", { bubbles: true, cancelable: true });
	Object.assign(event, {
		altKey: false,
		button: 0,
		ctrlKey: false,
		metaKey: false,
		shiftKey: false,
	});
	Object.defineProperty(event, "target", {
		value: { closest: () => anchor },
	});
	return event;
}

function watcher(
	fake: ReturnType<typeof fakeHost>,
	liveBuild: () => string,
	clock: { now: number }
) {
	const { fetcher, requests } = versionFetch(liveBuild);
	const handle = startDeployVersionWatcher({
		currentBuildId: "build-a",
		fetch: fetcher,
		host: fake.host,
		intervalMs: 1000,
		minGapMs: 100,
		now: () => clock.now,
	});
	return { handle, requests };
}

describe("version.json values", () => {
	test("reports the inlined build and drops a malformed commit", () => {
		expect(
			deployVersionFrom({
				buildId: "abc-1",
				builtAt: "2026-12-12T01:00:00.000Z",
				commit: "not a sha",
			})
		).toEqual({
			buildId: "abc-1",
			builtAt: "2026-12-12T01:00:00.000Z",
			commit: null,
		});
		expect(
			deployVersionFrom({ buildId: "", builtAt: "", commit: "" }).buildId
		).toBe("development");
	});

	test("serves JSON that is never cached", async () => {
		const response = deployVersionResponse({
			buildId: "abc-1",
			builtAt: null,
			commit: "0123456789abcdef0123456789abcdef01234567",
		});
		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("no-store, max-age=0");
		expect(parseDeployVersion(await response.json())).toEqual({
			buildId: "abc-1",
			builtAt: null,
			commit: "0123456789abcdef0123456789abcdef01234567",
		});
	});

	test("rejects bodies without a build id", () => {
		expect(parseDeployVersion(null)).toBeNull();
		expect(parseDeployVersion({ commit: "abc" })).toBeNull();
		expect(parseDeployVersion("<!doctype html>")).toBeNull();
	});
});

describe("isChunkLoadError", () => {
	test("matches webpack, Turbopack and browser dynamic import failures", () => {
		const chunk = new Error("Loading chunk 42 failed.");
		chunk.name = "ChunkLoadError";
		expect(isChunkLoadError(chunk)).toBe(true);
		expect(
			isChunkLoadError(new Error("Failed to load chunk /_next/static/a.js"))
		).toBe(true);
		expect(
			isChunkLoadError(
				new TypeError("Failed to fetch dynamically imported module: /a.js")
			)
		).toBe(true);
		expect(
			isChunkLoadError(new TypeError("Importing a module script failed."))
		).toBe(true);
	});

	test("ignores unrelated errors", () => {
		expect(isChunkLoadError(new Error("Network request failed"))).toBe(false);
		expect(isChunkLoadError("Loading chunk 1 failed")).toBe(false);
		expect(isChunkLoadError(undefined)).toBe(false);
	});
});

describe("reloadOnceForChunkError", () => {
	test("reloads once per build and never loops", () => {
		const fake = fakeHost();
		expect(reloadOnceForChunkError(fake.host, "build-a")).toBe(true);
		expect(fake.storage.values.get(CHUNK_RELOAD_STORAGE_KEY)).toBe("build-a");
		expect(reloadOnceForChunkError(fake.host, "build-a")).toBe(false);
		expect(fake.calls.reloads).toBe(1);
		expect(reloadOnceForChunkError(fake.host, "build-b")).toBe(true);
		expect(fake.calls.reloads).toBe(2);
	});

	test("does not reload offline or when storage is blocked", () => {
		const fake = fakeHost();
		fake.state.online = false;
		expect(reloadOnceForChunkError(fake.host, "build-a")).toBe(false);
		fake.state.online = true;
		fake.storage.failing = true;
		expect(reloadOnceForChunkError(fake.host, "build-a")).toBe(false);
		expect(fake.calls.reloads).toBe(0);
	});
});

describe("hardNavigationTarget", () => {
	const location = { href: `${ORIGIN}/blog`, origin: ORIGIN };

	test("returns same-site page links", () => {
		const event = linkClick("/pricing") as unknown as MouseEvent;
		expect(hardNavigationTarget(event, location)).toBe(`${ORIGIN}/pricing`);
	});

	test("leaves other sites, new tabs, downloads and hash links alone", () => {
		const cases = [
			linkClick("https://example.com/"),
			linkClick("/pricing", { target: "_blank" }),
			linkClick("/file.pdf", { download: "" }),
			linkClick("/blog#section"),
		];
		for (const event of cases) {
			expect(
				hardNavigationTarget(event as unknown as MouseEvent, location)
			).toBeNull();
		}
	});
});

describe("startDeployVersionWatcher", () => {
	test("checks on focus and on the interval, respecting the minimum gap", async () => {
		const fake = fakeHost();
		const clock = { now: 0 };
		const { handle, requests } = watcher(fake, () => "build-a", clock);
		fake.win.dispatchEvent(new Event("focus"));
		await Promise.resolve();
		expect(requests).toHaveLength(0);
		clock.now = 500;
		fake.win.dispatchEvent(new Event("focus"));
		await handle.check();
		clock.now = 2000;
		fake.timers[0]?.();
		await handle.check();
		expect(requests).toHaveLength(2);
		expect(requests[0]).toBe("/version.json?t=500");
		expect(handle.updateReady).toBe(false);
		handle.stop();
	});

	test("waits for the tab to be hidden, then reloads quietly", async () => {
		const fake = fakeHost();
		const clock = { now: 0 };
		const { handle } = watcher(fake, () => "build-b", clock);
		clock.now = 500;
		await handle.check();
		expect(handle.updateReady).toBe(true);
		expect(fake.calls.reloads).toBe(0);
		fake.state.visibility = "hidden";
		fake.doc.dispatchEvent(new Event("visibilitychange"));
		expect(fake.calls.reloads).toBe(1);
		handle.stop();
	});

	test("never reloads a hidden tab after the visitor typed", async () => {
		const fake = fakeHost();
		const clock = { now: 0 };
		const { handle } = watcher(fake, () => "build-b", clock);
		clock.now = 500;
		const typing = new Event("input");
		Object.defineProperty(typing, "target", { value: input("TEXTAREA") });
		fake.doc.dispatchEvent(typing);
		await handle.check();
		fake.state.visibility = "hidden";
		fake.doc.dispatchEvent(new Event("visibilitychange"));
		expect(fake.calls.reloads).toBe(0);
		handle.stop();
	});

	test("never reloads while a field has focus", async () => {
		const fake = fakeHost();
		const clock = { now: 0 };
		const { handle } = watcher(fake, () => "build-b", clock);
		clock.now = 500;
		await handle.check();
		fake.state.activeElement = input("INPUT");
		fake.state.visibility = "hidden";
		fake.doc.dispatchEvent(new Event("visibilitychange"));
		expect(fake.calls.reloads).toBe(0);
		handle.stop();
	});

	test("turns the next in-site link click into a full page load", async () => {
		const fake = fakeHost();
		const clock = { now: 0 };
		const { handle } = watcher(fake, () => "build-b", clock);
		clock.now = 500;
		const before = linkClick("/pricing");
		fake.win.dispatchEvent(before);
		expect(before.defaultPrevented).toBe(false);
		await handle.check();
		const after = linkClick("/pricing");
		fake.win.dispatchEvent(after);
		expect(after.defaultPrevented).toBe(true);
		expect(fake.calls.assigned).toEqual([`${ORIGIN}/pricing`]);
		handle.stop();
	});

	test("reloads on back or forward once an update is ready", async () => {
		const fake = fakeHost();
		const clock = { now: 0 };
		const { handle } = watcher(fake, () => "build-b", clock);
		clock.now = 500;
		fake.win.dispatchEvent(new Event("popstate"));
		expect(fake.calls.reloads).toBe(0);
		await handle.check();
		fake.win.dispatchEvent(new Event("popstate"));
		expect(fake.calls.reloads).toBe(1);
		handle.stop();
	});

	test("reloads once for a chunk error and stops listening after stop()", () => {
		const fake = fakeHost();
		const clock = { now: 0 };
		const { handle } = watcher(fake, () => "build-a", clock);
		const rejection = new Event("unhandledrejection");
		Object.assign(rejection, {
			reason: new TypeError("Failed to fetch dynamically imported module"),
		});
		fake.win.dispatchEvent(rejection);
		fake.win.dispatchEvent(rejection);
		expect(fake.calls.reloads).toBe(1);
		handle.stop();
		fake.storage.values.clear();
		fake.win.dispatchEvent(rejection);
		expect(fake.calls.reloads).toBe(1);
	});
});
