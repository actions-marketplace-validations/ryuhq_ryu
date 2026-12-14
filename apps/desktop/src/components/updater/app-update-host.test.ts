import { describe, expect, it } from "bun:test";
import { shouldRunAppUpdater } from "./app-update-host.ts";

describe("where the quiet app updater runs", () => {
	it("runs in the desktop main window once startup is ready, signed in or not", () => {
		expect(
			shouldRunAppUpdater({
				canUpdateDesktopApp: true,
				startupStatus: "ready",
				windowLabel: "main",
			})
		).toBe(true);
	});

	it("waits for the post-update health check to settle", () => {
		for (const startupStatus of ["checking", "verifying", "failed"] as const) {
			expect(
				shouldRunAppUpdater({
					canUpdateDesktopApp: true,
					startupStatus,
					windowLabel: "main",
				})
			).toBe(false);
		}
	});

	it("never runs in a browser host or a secondary window", () => {
		expect(
			shouldRunAppUpdater({
				canUpdateDesktopApp: false,
				startupStatus: "ready",
				windowLabel: "main",
			})
		).toBe(false);
		for (const windowLabel of ["companion", "media-pip", "tab-2"]) {
			expect(
				shouldRunAppUpdater({
					canUpdateDesktopApp: true,
					startupStatus: "ready",
					windowLabel,
				})
			).toBe(false);
		}
	});
});
