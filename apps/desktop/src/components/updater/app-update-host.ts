// Where the quiet app updater runs.
//
// It used to live in the console shell's banner overlay, so it only ran once
// someone had signed in AND landed in the console. Every other screen a desktop
// app can sit on never checked for updates: the sign-in page, the waitlist, the
// second-factor gate, the startup chooser, the Bot product, the OS desktop and
// the standalone apps. An install nobody signed into stayed on its first build
// forever, and so did every Bot install, signed in or not.
//
// Core answers `/api/update/check` without a session (`public_table.rs`) and
// the native updater needs none either, so nothing about the check depends on
// an account. The updater now mounts once at the app root instead, in the main
// window only, after the post-update startup health check has settled.

import type { UpdateStartupStatus } from "@/src/hooks/useUpdateStartupHealth.ts";

export interface AppUpdateHostInput {
	/** The host can replace its own bundle (the desktop app, not a browser). */
	canUpdateDesktopApp: boolean;
	/** The post-update health check (`useUpdateStartupHealth`). */
	startupStatus: UpdateStartupStatus;
	/** The Tauri window label. Only the main window owns the updater. */
	windowLabel: string;
}

/**
 * Whether this window runs the background app updater. Independent of sign-in
 * and of the product mode on purpose (see the file comment).
 */
export function shouldRunAppUpdater({
	canUpdateDesktopApp,
	startupStatus,
	windowLabel,
}: AppUpdateHostInput): boolean {
	return (
		canUpdateDesktopApp && windowLabel === "main" && startupStatus === "ready"
	);
}
