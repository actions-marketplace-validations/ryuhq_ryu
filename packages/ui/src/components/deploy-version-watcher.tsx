"use client";

// Mount once in a Next.js root layout. Pass the build id the server rendered
// with; the watcher then reloads the tab quietly after a newer deploy goes live
// (see ../lib/deploy-version.ts). It renders nothing.

import { useEffect } from "react";
import { startDeployVersionWatcher } from "../lib/deploy-version.ts";

/** Development builds restart constantly, so only production builds watch. */
export function shouldWatchDeployVersion(
	buildId: string | undefined,
	nodeEnv: string | undefined
): buildId is string {
	return Boolean(buildId) && nodeEnv === "production";
}

export function DeployVersionWatcher({
	buildId,
}: {
	buildId: string | undefined;
}) {
	useEffect(() => {
		if (!shouldWatchDeployVersion(buildId, process.env.NODE_ENV)) {
			return;
		}
		const watcher = startDeployVersionWatcher({
			currentBuildId: buildId,
			fetch: (input, init) => window.fetch(input, init),
			host: window,
		});
		return () => watcher.stop();
	}, [buildId]);
	return null;
}
