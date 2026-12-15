import { tmpdir } from "node:os";
import path from "node:path";
import { defineConfig } from "@playwright/test";
import { proofBuildHeapEnv } from "./proof-build-heap.ts";

// The shared files list of a group chat and of a project against a fake node
// (populated over two pages, empty, from before the route, refusing). The
// webServer is a built preview (no dev server), and Playwright stops at once
// when it does not answer within the timeout.
export default defineConfig({
	testDir: ".",
	testMatch: /shared-files-route-proof\.spec\.ts$/,
	workers: 1,
	timeout: 60_000,
	outputDir: path.join(tmpdir(), "ryu-shared-files-route-proof-results"),
	reporter: "list",
	use: {
		baseURL: "http://127.0.0.1:5372",
		trace: "off",
		screenshot: "only-on-failure",
	},
	webServer: {
		command:
			"bunx vite build --config harness/vite.shared-files-route-proof.config.ts && bunx vite preview --config harness/vite.shared-files-route-proof.config.ts --host 127.0.0.1 --strictPort --port 5372",
		env: proofBuildHeapEnv(6144),
		url: "http://127.0.0.1:5372/shared-files-route-proof.html",
		reuseExistingServer: false,
		timeout: 300_000,
	},
});
