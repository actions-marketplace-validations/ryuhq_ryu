import { describe, expect, it } from "bun:test";
import type { AppResponseValue } from "@ryuhq/core-client/app-request-json.ts";
import type { UpdateCheck } from "@/src/lib/api/update.ts";
import type { AppUpdateSource } from "@/src/lib/app-update-preparation.ts";
import type { ReleaseChannel } from "@/src/lib/release-channel.ts";
import {
	type NativeFeedDeps,
	nativeFeedVerdict,
	withNativeFeedFallback,
} from "./AutoUpdater-feed.ts";

/** What `checkForUpdate` returns when Core cannot be reached. */
function unreachable(channel: ReleaseChannel = "stable"): UpdateCheck {
	return {
		asset: null,
		channel,
		current: "",
		html_url: null,
		latest: "",
		notes: null,
		update_available: false,
	};
}

function coreVerdict(latest: string, updateAvailable: boolean): UpdateCheck {
	return {
		asset: null,
		channel: "stable",
		current: "0.5.3",
		html_url: null,
		latest,
		notes: null,
		tag: `v${latest}`,
		update_available: updateAvailable,
	};
}

function feed(
	reply: AppResponseValue | Error,
	options: { channel?: ReleaseChannel; cutoff?: string | null } = {}
) {
	const asked: AppUpdateSource[] = [];
	const deps: NativeFeedDeps = {
		appVersion: () => Promise.resolve("0.5.3"),
		channel: () => options.channel ?? "stable",
		checkFeed: (source) => {
			asked.push(source);
			return reply instanceof Error
				? Promise.reject(reply)
				: Promise.resolve(reply);
		},
		updatesCutoff: () => options.cutoff ?? null,
	};
	return { asked, deps };
}

const RELEASE_PAGE = "https://github.com/amajorai/ryu/releases/tag/v0.5.4";

const OFFER = {
	date: "2026-12-12T10:00:00Z",
	notes: "Fixes",
	releaseUrl: RELEASE_PAGE,
	version: "0.5.4",
};

describe("quiet updater falls back to the signed feed when Core cannot answer", () => {
	it("offers the feed's newer release when Core is unreachable", async () => {
		const { asked, deps } = feed(OFFER);
		const verdict = await withNativeFeedFallback(unreachable(), deps);
		expect(asked).toEqual([{ kind: "stable" }]);
		expect(verdict).toEqual({
			asset: null,
			channel: "stable",
			current: "0.5.3",
			html_url: RELEASE_PAGE,
			latest: "0.5.4",
			notes: "Fixes",
			published_at: "2026-12-12T10:00:00Z",
			update_available: true,
		});
		// No tag: the install resolves the unpinned feed.
		expect(verdict.tag).toBeUndefined();
	});

	it("links only an http(s) release page", async () => {
		for (const releaseUrl of [null, "javascript:alert(1)", ""]) {
			const { deps } = feed({ ...OFFER, releaseUrl });
			const verdict = await withNativeFeedFallback(unreachable(), deps);
			expect(verdict.latest).toBe("0.5.4");
			expect(verdict.html_url).toBeNull();
		}
	});

	it("also falls back when Core answers that its own check failed", async () => {
		const { asked, deps } = feed(OFFER);
		const failed = { ...coreVerdict("0.5.3", false), error: "rate limited" };
		const verdict = await withNativeFeedFallback(failed, deps);
		expect(asked).toEqual([{ kind: "stable" }]);
		expect(verdict.update_available).toBe(true);
		expect(verdict.latest).toBe("0.5.4");
	});

	it("reads the beta feed on the beta channel", async () => {
		const { asked, deps } = feed(
			{ ...OFFER, version: "0.5.4-beta.1" },
			{ channel: "beta" }
		);
		const verdict = await withNativeFeedFallback(unreachable("beta"), deps);
		expect(asked).toEqual([{ channel: "beta", kind: "channel" }]);
		expect(verdict.update_available).toBe(true);
		expect(verdict.latest).toBe("0.5.4-beta.1");
	});

	it("reports no update when the feed offers nothing newer", async () => {
		for (const reply of [
			null,
			{ ...OFFER, version: "0.5.3" },
			{ ...OFFER, version: "0.5.2" },
		]) {
			const { asked, deps } = feed(reply);
			const verdict = await withNativeFeedFallback(unreachable(), deps);
			expect(asked).toEqual([{ kind: "stable" }]);
			expect(verdict).toEqual(unreachable());
		}
	});

	it("reports no update, without throwing, when the feed check fails", async () => {
		for (const reply of [
			new Error("feed unreachable"),
			{ version: 54 },
			"0.5.4",
		]) {
			const { asked, deps } = feed(reply);
			const verdict = await withNativeFeedFallback(unreachable(), deps);
			expect(asked).toEqual([{ kind: "stable" }]);
			expect(verdict).toEqual(unreachable());
		}
	});

	it("does not consult the feed when Core answers", async () => {
		for (const answer of [
			coreVerdict("0.5.3", false),
			coreVerdict("0.5.4", true),
		]) {
			const { asked, deps } = feed(OFFER);
			const verdict = await withNativeFeedFallback(answer, deps);
			expect(asked).toEqual([]);
			expect(verdict).toBe(answer);
		}
	});

	it("keeps Core's answer for a lapsed updates window", async () => {
		const { asked, deps } = feed(OFFER, { cutoff: "2026-06-01T00:00:00.000Z" });
		const verdict = await withNativeFeedFallback(unreachable(), deps);
		expect(asked).toEqual([]);
		expect(verdict).toEqual(unreachable());
	});

	it("has no unpinned feed for nightly or canary", async () => {
		for (const channel of ["nightly", "canary"] as const) {
			const { asked, deps } = feed(OFFER, { channel });
			expect(await nativeFeedVerdict(channel, deps)).toBeNull();
			expect(asked).toEqual([]);
		}
	});
});
