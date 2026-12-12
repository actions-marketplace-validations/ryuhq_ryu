// Deploy version checks for the Next.js sites (ryuhq.com and docs.ryuhq.com).
// Each build serves `/version.json` with its own build id. An open tab compares
// that against the build it loaded, and once a newer deploy is live it reloads
// at a safe moment: the next in-site link click, a back or forward navigation,
// or the tab going to the background with no typed input on the page. A chunk
// that fails to load (an old tab asking for a file the new deploy removed)
// triggers one guarded reload per build, so a reload can never loop.

export const DEPLOY_VERSION_PATH = "/version.json";

/** How often an open, visible tab asks for the live version. */
export const DEPLOY_VERSION_INTERVAL_MS = 5 * 60 * 1000;

/** Focus and visibility checks closer together than this are skipped. */
export const DEPLOY_VERSION_MIN_GAP_MS = 30 * 1000;

/** sessionStorage key holding the build id a chunk error last reloaded. */
export const CHUNK_RELOAD_STORAGE_KEY = "ryu:deploy-chunk-reload";

export interface DeployVersion {
	buildId: string;
	builtAt: string | null;
	commit: string | null;
}

const COMMIT_PATTERN = /^[0-9a-f]{7,40}$/;

function optionalString(value: unknown): string | null {
	return typeof value === "string" && value.length > 0 ? value : null;
}

/** The version a build reports, from its inlined build environment. */
export function deployVersionFrom(input: {
	buildId: string | undefined;
	builtAt: string | undefined;
	commit: string | undefined;
}): DeployVersion {
	const commit = optionalString(input.commit);
	return {
		buildId: optionalString(input.buildId) ?? "development",
		builtAt: optionalString(input.builtAt),
		commit: commit && COMMIT_PATTERN.test(commit) ? commit : null,
	};
}

/** Reads a `/version.json` body; null when it is not one. */
export function parseDeployVersion(value: unknown): DeployVersion | null {
	if (typeof value !== "object" || value === null) {
		return null;
	}
	const record = value as Record<string, unknown>;
	const buildId = optionalString(record.buildId);
	if (!buildId) {
		return null;
	}
	return {
		buildId,
		builtAt: optionalString(record.builtAt),
		commit: optionalString(record.commit),
	};
}

/** The `/version.json` response. Never cached, so a check sees the live build. */
export function deployVersionResponse(version: DeployVersion): Response {
	return Response.json(version, {
		headers: {
			"Cache-Control": "no-store, max-age=0",
			"X-Robots-Tag": "noindex",
		},
	});
}

const CHUNK_ERROR_MESSAGES = [
	"loading chunk",
	"loading css chunk",
	"failed to load chunk",
	"failed to fetch dynamically imported module",
	"error loading dynamically imported module",
	"importing a module script failed",
];

/** True for the errors a browser raises when a code-split file fails to load. */
export function isChunkLoadError(reason: unknown): boolean {
	if (typeof reason !== "object" || reason === null) {
		return false;
	}
	const { message, name } = reason as { message?: unknown; name?: unknown };
	if (name === "ChunkLoadError") {
		return true;
	}
	if (typeof message !== "string") {
		return false;
	}
	const lower = message.toLowerCase();
	return CHUNK_ERROR_MESSAGES.some((fragment) => lower.includes(fragment));
}

type Listener = (event: Event) => void;

interface ListenerTarget {
	addEventListener(
		type: string,
		listener: Listener,
		options?: boolean | AddEventListenerOptions
	): void;
	removeEventListener(
		type: string,
		listener: Listener,
		options?: boolean | EventListenerOptions
	): void;
}

/** The parts of `window` the watcher uses, so tests can drive a fake one. */
export interface DeployVersionHost extends ListenerTarget {
	clearInterval(id: number): void;
	document: ListenerTarget & {
		activeElement: Element | null;
		visibilityState: DocumentVisibilityState;
	};
	location: Pick<Location, "assign" | "href" | "origin" | "reload">;
	navigator: Pick<Navigator, "onLine">;
	readonly sessionStorage: Pick<Storage, "getItem" | "setItem">;
	setInterval(handler: () => void, timeout: number): number;
}

/**
 * Reloads once for this build after a chunk failed to load. The build id is
 * written first, so the reloaded page (if it is still the same build) does not
 * reload again. Offline, or without working storage, it never reloads.
 */
export function reloadOnceForChunkError(
	host: Pick<DeployVersionHost, "location" | "navigator" | "sessionStorage">,
	buildId: string
): boolean {
	if (host.navigator.onLine === false) {
		return false;
	}
	try {
		const storage = host.sessionStorage;
		if (storage.getItem(CHUNK_RELOAD_STORAGE_KEY) === buildId) {
			return false;
		}
		storage.setItem(CHUNK_RELOAD_STORAGE_KEY, buildId);
	} catch {
		return false;
	}
	host.location.reload();
	return true;
}

function isEditable(element: Element | null): boolean {
	if (!element) {
		return false;
	}
	const tag = element.tagName;
	if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
		return true;
	}
	return (element as HTMLElement).isContentEditable === true;
}

interface AnchorLike {
	getAttribute(name: string): string | null;
	hasAttribute(name: string): boolean;
	href: string;
}

function closestAnchor(target: EventTarget | null): AnchorLike | null {
	const node = target as { closest?: (selector: string) => unknown } | null;
	if (typeof node?.closest !== "function") {
		return null;
	}
	return (node.closest("a[href]") as AnchorLike | null) ?? null;
}

/** The same-site page a plain link click opens, or null to leave the click alone. */
export function hardNavigationTarget(
	event: Pick<
		MouseEvent,
		| "altKey"
		| "button"
		| "ctrlKey"
		| "defaultPrevented"
		| "metaKey"
		| "shiftKey"
		| "target"
	>,
	location: Pick<Location, "href" | "origin">
): string | null {
	if (
		event.defaultPrevented ||
		event.button !== 0 ||
		event.altKey ||
		event.ctrlKey ||
		event.metaKey ||
		event.shiftKey
	) {
		return null;
	}
	const anchor = closestAnchor(event.target);
	if (!anchor || anchor.hasAttribute("download")) {
		return null;
	}
	const target = anchor.getAttribute("target");
	if (target && target !== "_self") {
		return null;
	}
	let next: URL;
	try {
		next = new URL(anchor.href, location.href);
	} catch {
		return null;
	}
	if (next.origin !== location.origin) {
		return null;
	}
	const current = new URL(location.href);
	if (next.pathname === current.pathname && next.search === current.search) {
		// Same page, only the hash moves: nothing to reload for.
		return null;
	}
	return next.href;
}

export interface DeployVersionWatcherOptions {
	currentBuildId: string;
	fetch: (input: string, init?: RequestInit) => Promise<Response>;
	host: DeployVersionHost;
	intervalMs?: number;
	minGapMs?: number;
	now?: () => number;
}

export interface DeployVersionWatcher {
	/** Asks for the live version now (respecting the minimum gap). */
	check(): Promise<void>;
	stop(): void;
	/** Whether a newer deploy has been seen. */
	readonly updateReady: boolean;
}

/** Starts watching for a newer deploy. Returns a handle that stops it. */
export function startDeployVersionWatcher(
	options: DeployVersionWatcherOptions
): DeployVersionWatcher {
	const {
		currentBuildId,
		fetch: fetchVersion,
		host,
		intervalMs = DEPLOY_VERSION_INTERVAL_MS,
		minGapMs = DEPLOY_VERSION_MIN_GAP_MS,
		now = Date.now,
	} = options;
	const { document } = host;
	let updateReady = false;
	let typed = false;
	let lastCheck = now();
	let pending: Promise<void> | null = null;
	let stopped = false;
	let reloading = false;

	const reloadWhenSafe = (): void => {
		if (
			reloading ||
			stopped ||
			!updateReady ||
			typed ||
			host.navigator.onLine === false ||
			isEditable(document.activeElement)
		) {
			return;
		}
		reloading = true;
		host.location.reload();
	};

	const fetchLatest = async (at: number): Promise<void> => {
		try {
			const response = await fetchVersion(`${DEPLOY_VERSION_PATH}?t=${at}`, {
				cache: "no-store",
				credentials: "same-origin",
			});
			if (!response.ok) {
				return;
			}
			const live = parseDeployVersion(await response.json());
			if (live && live.buildId !== currentBuildId) {
				updateReady = true;
				if (document.visibilityState === "hidden") {
					reloadWhenSafe();
				}
			}
		} catch {
			// Offline or mid-deploy: the next check tries again.
		}
	};

	// A check already on the wire is shared, so a caller can await its answer.
	const check = (): Promise<void> => {
		if (pending) {
			return pending;
		}
		if (
			stopped ||
			updateReady ||
			now() - lastCheck < minGapMs ||
			host.navigator.onLine === false
		) {
			return Promise.resolve();
		}
		lastCheck = now();
		pending = fetchLatest(lastCheck).finally(() => {
			pending = null;
		});
		return pending;
	};

	const onFocus: Listener = () => {
		void check();
	};
	const onVisibility: Listener = () => {
		if (document.visibilityState === "hidden") {
			reloadWhenSafe();
		} else {
			void check();
		}
	};
	const onInput: Listener = (event) => {
		if (isEditable(event.target as Element | null)) {
			typed = true;
		}
	};
	const onClick: Listener = (event) => {
		if (!updateReady || reloading) {
			return;
		}
		const href = hardNavigationTarget(event as MouseEvent, host.location);
		if (!href) {
			return;
		}
		// A full page load instead of the client-side route change picks up the
		// new deploy; the visitor is leaving this page anyway.
		event.preventDefault();
		event.stopPropagation();
		reloading = true;
		host.location.assign(href);
	};
	const onPopState: Listener = () => {
		if (updateReady && !reloading) {
			reloading = true;
			host.location.reload();
		}
	};
	const onRejection: Listener = (event) => {
		if (isChunkLoadError((event as PromiseRejectionEvent).reason)) {
			reloadOnceForChunkError(host, currentBuildId);
		}
	};
	const onError: Listener = (event) => {
		if (isChunkLoadError((event as ErrorEvent).error)) {
			reloadOnceForChunkError(host, currentBuildId);
		}
	};

	host.addEventListener("focus", onFocus);
	host.addEventListener("click", onClick, true);
	host.addEventListener("popstate", onPopState);
	host.addEventListener("unhandledrejection", onRejection);
	host.addEventListener("error", onError);
	document.addEventListener("visibilitychange", onVisibility);
	document.addEventListener("input", onInput, true);
	// Background tabs check too: a hidden tab with no typed input reloads as soon
	// as it sees a newer deploy, so the visitor comes back to the current site.
	const interval = host.setInterval(() => {
		void check();
	}, intervalMs);

	return {
		check,
		get updateReady() {
			return updateReady;
		},
		stop() {
			stopped = true;
			host.clearInterval(interval);
			host.removeEventListener("focus", onFocus);
			host.removeEventListener("click", onClick, true);
			host.removeEventListener("popstate", onPopState);
			host.removeEventListener("unhandledrejection", onRejection);
			host.removeEventListener("error", onError);
			document.removeEventListener("visibilitychange", onVisibility);
			document.removeEventListener("input", onInput, true);
		},
	};
}
