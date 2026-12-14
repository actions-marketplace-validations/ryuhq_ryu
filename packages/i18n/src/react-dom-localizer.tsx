"use client";

import { useContext, useEffect, useRef } from "react";
import {
	createDomLocalizerRecords,
	type DomLocalizerRecords,
	type DomLocalizerState,
	observeDomLocalization,
} from "./dom-localizer.ts";
import { companionI18nApi } from "./dom-localizer-host.ts";
import { runtimeGeneration } from "./react-catalog.ts";
import { I18nContext, useI18n } from "./react-context.tsx";
import type { I18nRuntime } from "./runtime.ts";

/**
 * Run `start` once the page is idle, so the first scan never rewrites
 * server-rendered text that React has not hydrated yet. Returns a canceller.
 */
function afterHydration(start: () => void): () => void {
	if (typeof globalThis.requestIdleCallback === "function") {
		const handle = globalThis.requestIdleCallback(start, { timeout: 200 });
		return () => globalThis.cancelIdleCallback?.(handle);
	}
	const handle = setTimeout(start, 0);
	return () => clearTimeout(handle);
}

/** Elements React has hydrated (or created) and committed; they stay that way. */
const reactCommitted = new WeakSet<Element>();

/**
 * React's `Hydrating` fiber flag (react-reconciler `ReactFiberFlags`). React
 * sets it on the children of a root or Suspense boundary it starts to
 * hydrate and clears it when that tree commits; React's own
 * `getNearestMountedFiber` reads it the same way.
 */
const HYDRATING_FLAG = 4096;

/** The value React stored on `element` under its `prefix$<random>` key. */
function reactInternal(element: Element, prefix: string): unknown {
	// React tags every DOM node it creates or hydrates with own expando keys
	// (`__reactFiber$…`, `__reactProps$…`); `Object.keys` lists only those.
	for (const key of Object.keys(element)) {
		if (key.startsWith(prefix)) {
			return Reflect.get(element, key);
		}
	}
	return;
}

/**
 * Whether `fiber` belongs to a committed tree. A hydration pass tags each DOM
 * node as it reaches it, before the pass commits; when the boundary suspends
 * (a client chunk still loading) React drops that pass and hydrates again
 * later, so a tagged node can still be compared against the server HTML.
 */
function isCommittedFiber(fiber: unknown): boolean {
	for (
		let node = fiber;
		typeof node === "object" && node !== null;
		node = Reflect.get(node, "return")
	) {
		const flags = Reflect.get(node, "flags");
		if (typeof flags === "number" && (flags & HYDRATING_FLAG) !== 0) {
			return false;
		}
	}
	return true;
}

/** "committed" when React hydrated it, "pending" mid-hydration, else null. */
function reactState(element: Element): "committed" | "pending" | null {
	if (reactCommitted.has(element)) {
		return "committed";
	}
	const fiber = reactInternal(element, "__reactFiber$");
	if (fiber === undefined) {
		return null;
	}
	if (!isCommittedFiber(fiber)) {
		return "pending";
	}
	reactCommitted.add(element);
	return "committed";
}

/**
 * Whether `element` is server-rendered markup React has not hydrated yet:
 * React tagged it during a hydration pass that has not committed, or it
 * carries no React tag although an ancestor does and that ancestor did not
 * set it through `dangerouslySetInnerHTML`. A Suspense boundary that streams
 * in, or hydrates, after the page looks like this until React hydrates it,
 * and rewriting its text first makes hydration fail (#418). Markup outside
 * any React tree is never pending.
 */
export function isAwaitingHydration(element: Element): boolean {
	const own = reactState(element);
	if (own !== null) {
		return own === "pending";
	}
	for (
		let ancestor = element.parentElement;
		ancestor;
		ancestor = ancestor.parentElement
	) {
		const state = reactState(ancestor);
		if (state === "pending") {
			return true;
		}
		if (state === "committed") {
			const props = reactInternal(ancestor, "__reactProps$");
			return !(
				typeof props === "object" &&
				props !== null &&
				"dangerouslySetInnerHTML" in props &&
				props.dangerouslySetInnerHTML
			);
		}
	}
	return false;
}

/** Localization state read straight from a runtime, for non-React callers. */
function runtimeState(runtime: I18nRuntime): DomLocalizerState {
	return {
		availablePacks: runtime.availablePacks,
		hasOverlayMessage: (id) => runtime.overlayMessage(id) !== undefined,
		t: (id, values, fallback) => runtime.translate(id, values, fallback),
		templateMessage: (text) => runtime.templateMessage(text),
	};
}

/**
 * Localize a DOM subtree, such as a content script's shadow root, that no
 * `I18nProvider` observes. Follows the runtime's language changes and
 * returns a disposer.
 */
export function localizeDomRoot(
	runtime: I18nRuntime,
	root: Node,
	options: { host?: Parameters<typeof observeDomLocalization>[0]["host"] } = {}
): () => void {
	const records = createDomLocalizerRecords();
	const start = () =>
		observeDomLocalization({
			host: options.host ?? null,
			records,
			root,
			state: () => runtimeState(runtime),
			translationKey: () =>
				`${runtime.getVersion()}\u0000${runtime.selectedPackId ?? ""}\u0000${runtime.locale}`,
		});
	let stop = start();
	const unsubscribe = runtime.subscribe(() => {
		stop();
		stop = start();
	});
	return () => {
		unsubscribe();
		stop();
	};
}

/**
 * Localize raw strings left by older first-party surfaces under `root`
 * (the document by default). With `defer` (the default) the first scan waits
 * until the page is idle (at most ~200ms), so it does not rewrite
 * server-rendered text before React hydrates it, and markup of a Suspense
 * boundary that hydrates later is held back until React has hydrated it
 * ({@link isAwaitingHydration}). A client-only app has nothing to hydrate and
 * should pass `defer={false}` to avoid showing English for that first moment.
 * Later language changes rescan immediately.
 */
export function I18nDomLocalizer({
	defer = true,
	root,
}: {
	defer?: boolean;
	root?: Node | null;
}) {
	const i18n = useI18n();
	// A rebuilt runtime starts its own version count, which can equal the
	// previous runtime's. Rescan on the runtime itself, not only its version.
	const runtime = useContext(I18nContext)?.runtime ?? null;
	const stateRef = useRef(i18n);
	stateRef.current = i18n;
	const recordsRef = useRef<DomLocalizerRecords | null>(null);
	recordsRef.current ??= createDomLocalizerRecords();
	const records = recordsRef.current;
	const hydratedRef = useRef(false);

	useEffect(() => {
		if (globalThis.document === undefined || root === null) {
			return;
		}
		const generation = runtimeGeneration(runtime);
		const version = i18n.version;
		const start = () =>
			observeDomLocalization({
				host: companionI18nApi(),
				isPending: defer ? isAwaitingHydration : undefined,
				records,
				root,
				state: () => stateRef.current,
				translationKey: () => {
					const current = stateRef.current;
					return `${generation}\u0000${version}\u0000${current.selectedPackId ?? ""}\u0000${current.locale}`;
				},
			});
		if (hydratedRef.current || !defer) {
			hydratedRef.current = true;
			return start();
		}
		let stop: (() => void) | null = null;
		const cancel = afterHydration(() => {
			hydratedRef.current = true;
			stop = start();
		});
		return () => {
			cancel();
			stop?.();
		};
	}, [defer, i18n.version, records, root, runtime]);

	return null;
}
