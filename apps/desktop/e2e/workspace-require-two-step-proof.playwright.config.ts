import { defineConfig, devices } from "@playwright/test";

const PROOF_URL = "http://127.0.0.1:5673/";

export default defineConfig({
	testDir: ".",
	testMatch: /workspace-require-two-step-proof\.spec\.ts$/,
	fullyParallel: false,
	retries: 0,
	timeout: 120_000,
	reporter: "list",
	use: {
		baseURL: PROOF_URL,
		navigationTimeout: 120_000,
		trace: "retain-on-failure",
	},
	projects: [
		{
			name: "chromium",
			use: { ...devices["Desktop Chrome"] },
		},
	],
	webServer: {
		command:
			"bun x vite --config harness/vite.workspace-require-two-step-proof.config.ts --host 127.0.0.1 --port 5673 --strictPort",
		url: `${PROOF_URL}workspace-require-two-step-proof.html`,
		// A runner that started and probed the server itself (shots.sh) says so,
		// so a server that never answers stops the run at once.
		reuseExistingServer: process.env.PROOF_SERVER_STARTED === "1",
		timeout: 120_000,
	},
});
