// The quiet updater's answer when Core cannot give one.
//
// The background check asks the active node's Core. Signed out, that node is
// the local fallback, and on a fresh install Core does not run until onboarding
// starts it, so every check failed and the app stayed on its first build. The
// native side needs no Core to update the app: it reads the same signed feed
// `prepare_app_update` downloads from. So when Core's check fails, ask that
// feed instead (`check_app_update_feed` in `src-tauri/src/app_update.rs`).
//
// The verdict carries no `tag`, so the install resolves the unpinned feed,
// exactly what `prepare_app_update` then downloads and verifies. Its
// `html_url` is the release page the native side derives from the app's own
// release base, so a failed install can still link the manual download.

import { safeHttpUrl } from "@ryu/marketplace/catalog/safe-url";
import {
	type AppResponseValue,
	appResponseValueSchema,
} from "@ryuhq/core-client/app-request-json.ts";
import { invoke } from "@tauri-apps/api/core";
import { z } from "zod";
import { resolveAppUpdateSource } from "@/src/components/updater/app-update-policy.ts";
import { type UpdateCheck, updateCheckFailed } from "@/src/lib/api/update.ts";
import type { AppUpdateSource } from "@/src/lib/app-update-preparation.ts";
import { getAppVersion, isNewerVersion } from "@/src/lib/app-version.ts";
import {
	getReleaseChannel,
	type ReleaseChannel,
} from "@/src/lib/release-channel.ts";
import { getUpdatesCutoff } from "@/src/lib/updates-window.ts";

const feedReleaseSchema = z
	.object({
		date: z.string().nullable(),
		notes: z.string().nullable(),
		releaseUrl: z.string().nullish(),
		version: z.string().min(1),
	})
	.nullable();
type FeedReplyInput = Parameters<typeof appResponseValueSchema.parse>[0];

export interface NativeFeedDeps {
	appVersion: () => Promise<string | null>;
	channel: () => ReleaseChannel;
	checkFeed: (source: AppUpdateSource) => Promise<AppResponseValue>;
	updatesCutoff: () => string | null;
}

const nativeFeedDeps: NativeFeedDeps = {
	appVersion: getAppVersion,
	channel: getReleaseChannel,
	checkFeed: (source) =>
		invoke<FeedReplyInput>("check_app_update_feed", { source }).then(
			appResponseValueSchema.parse
		),
	updatesCutoff: getUpdatesCutoff,
};

/**
 * The signed feed's verdict for `channel`: an available update when the feed
 * offers a release newer than this app, else `null`. Never throws; a failed
 * feed check has nothing to show, like a failed Core check.
 */
export async function nativeFeedVerdict(
	channel: ReleaseChannel,
	deps: NativeFeedDeps = nativeFeedDeps
): Promise<UpdateCheck | null> {
	// Stable and beta have an unpinned feed; nightly and canary only publish
	// on versioned tags, which only Core can name.
	const source = resolveAppUpdateSource({ channel, pin: { kind: "none" } });
	if (!source) {
		return null;
	}
	try {
		const [appVersion, reply] = await Promise.all([
			deps.appVersion(),
			deps.checkFeed(source),
		]);
		const release = feedReleaseSchema.parse(reply);
		if (
			!(release && appVersion && isNewerVersion(appVersion, release.version))
		) {
			return null;
		}
		return {
			asset: null,
			channel,
			current: appVersion,
			html_url: safeHttpUrl(release.releaseUrl),
			latest: release.version,
			notes: release.notes,
			published_at: release.date,
			update_available: true,
		};
	} catch {
		return null;
	}
}

/**
 * `verdict` as is, unless Core's check failed: then the signed feed's verdict
 * when it offers a newer release. A lapsed lifetime owner keeps Core's answer,
 * because the feed knows nothing of their updates window and would offer a
 * build it does not cover.
 */
export async function withNativeFeedFallback(
	verdict: UpdateCheck,
	deps: NativeFeedDeps = nativeFeedDeps
): Promise<UpdateCheck> {
	if (!updateCheckFailed(verdict) || deps.updatesCutoff() !== null) {
		return verdict;
	}
	return (await nativeFeedVerdict(deps.channel(), deps)) ?? verdict;
}
