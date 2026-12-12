// The layout mount for the deploy version watcher: it renders nothing and only
// watches production builds that know their build id.

import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
	DeployVersionWatcher,
	shouldWatchDeployVersion,
} from "./deploy-version-watcher.tsx";

describe("DeployVersionWatcher", () => {
	test("renders no markup", () => {
		expect(renderToStaticMarkup(<DeployVersionWatcher buildId="abc-1" />)).toBe(
			""
		);
	});

	test("watches only production builds with a build id", () => {
		expect(shouldWatchDeployVersion("abc-1", "production")).toBe(true);
		expect(shouldWatchDeployVersion("abc-1", "development")).toBe(false);
		expect(shouldWatchDeployVersion("", "production")).toBe(false);
		expect(shouldWatchDeployVersion(undefined, "production")).toBe(false);
	});
});
