import type { LiteralMessage } from "@ryu/i18n/react";
import { toast } from "@ryu/ui/components/sileo.tsx";
import { sileo } from "sileo";
import {
	type AppUpdateOptions,
	isEligibleForAppUpdate,
	prepareUpdate,
} from "@/src/components/updater/AutoUpdater-source.ts";
import { notifyUpdateOutsideWindow } from "@/src/components/updater/AutoUpdater-window-notices.ts";
import {
	BUSY_POLL_MS,
	installGate,
} from "@/src/components/updater/app-update-cadence.ts";
import {
	openUpdateDownload,
	updateDownloadUrl,
	updateFailureDescription,
} from "@/src/components/updater/app-update-download.tsx";
import { updateErrorSentence } from "@/src/components/updater/app-update-error.ts";
import { APP_UPDATE_INSTALL_ACTION } from "@/src/components/updater/app-update-policy.ts";
import {
	updateToastBody,
	updateToastId,
} from "@/src/components/updater/ReleaseNotes.tsx";
import type { UpdateCheck } from "@/src/lib/api/update.ts";
import {
	clearPreparedAppUpdate,
	getActiveLocalRunCount,
	getPreparedAppUpdate,
	installPreparedAppUpdate,
} from "@/src/lib/app-update-preparation.ts";
import { prepareUpdateResume } from "@/src/lib/update-resume.ts";

export function showPreparedUpdatePrompt(
	verdict: UpdateCheck,
	tl: LiteralMessage,
	options?: AppUpdateOptions
): void {
	toast.info({
		title: tl("Update ready — v{latest}", { latest: verdict.latest }),
		description: updateToastBody({
			notes: verdict.notes,
			htmlUrl: verdict.html_url,
			fallback: "Downloaded and verified. Install when you're ready.",
			footnote: verdict.cutoff_waived_for_security
				? "This is a security update, included regardless of your updates window."
				: undefined,
		}),
		id: updateToastId(verdict.latest),
		duration: null,
		button: {
			title: APP_UPDATE_INSTALL_ACTION,
			onClick: () => {
				// The click is the consent: no native dialog follows. installUpdate
				// shows its own failure toast; nothing reaches here.
				installUpdate(verdict, tl, options).catch(() => undefined);
			},
		},
	});
}

export function showDownloadUpdatePrompt(
	verdict: UpdateCheck,
	tl: LiteralMessage,
	options?: AppUpdateOptions
): void {
	toast.info({
		title: tl("Update available — v{latest}", { latest: verdict.latest }),
		description: updateToastBody({
			notes: verdict.notes,
			htmlUrl: verdict.html_url,
			fallback: "Download it now and install when you're ready.",
		}),
		id: updateToastId(verdict.latest),
		duration: null,
		button: {
			title: "Download update",
			onClick: () => {
				prepareAndPrompt(verdict, tl, options).catch((error) => {
					showPreparationFailure(verdict, tl, options, error);
				});
			},
		},
	});
}

/**
 * Prepare an update from a toast button and show what comes next.
 *
 * `prepareUpdate` answers `null` when the update is outside the updates window
 * (it already said so), or when no signed feed could serve it, a missing source,
 * or a release whose feed is not up yet. The second case must still leave the
 * user a way forward; otherwise "Download update" is a button that does nothing.
 */
export async function prepareAndPrompt(
	verdict: UpdateCheck,
	tl: LiteralMessage,
	options: AppUpdateOptions | undefined
): Promise<void> {
	const prepared = await prepareUpdate(verdict, tl, options);
	if (prepared) {
		showPreparedUpdatePrompt(verdict, tl, options);
		return;
	}
	if (isEligibleForAppUpdate(verdict)) {
		offerManualDownload(verdict, tl, updateDownloadUrl(verdict));
	}
}

export function showPreparationFailure<TError>(
	verdict: UpdateCheck,
	tl: LiteralMessage,
	options: AppUpdateOptions | undefined,
	error: TError
): void {
	toast.error({
		// A ReactNode body needs its own slot (see `updateToastId`).
		id: `ryu-app-update-download-error-${verdict.latest}`,
		title: "Update download failed",
		description: updateFailureDescription(
			updateErrorSentence(
				error,
				tl,
				tl("Check your connection and try again.")
			),
			updateDownloadUrl(verdict)
		),
		duration: null,
		button: {
			title: "Retry download",
			onClick: () => {
				prepareAndPrompt(verdict, tl, options).catch((retryError) => {
					showPreparationFailure(verdict, tl, options, retryError);
				});
			},
		},
	});
}

/**
 * The universal fallback: point the user at the release page and let them run
 * the installer by hand. Used whenever we know an update exists but cannot drive
 * it ourselves, no signed feed, a failed native install, or a pin we refused.
 */
export function offerManualDownload(
	verdict: UpdateCheck,
	tl: LiteralMessage,
	downloadsUrl: string
): void {
	sileo.info({
		title: tl("Update v{latest} available", { latest: verdict.latest }),
		description: "Open the download page to update manually.",
		duration: null,
		button: {
			title: "Open downloads",
			onClick: () => {
				openUpdateDownload(downloadsUrl);
			},
		},
	});
}
/** The restart waiting for local work to finish, if any. */
let busyWait: { timer: ReturnType<typeof setTimeout>; version: string } | null =
	null;

/** Whether a restart into `version` is already waiting for local work. */
export function isWaitingToInstall(version: string): boolean {
	return busyWait?.version === version;
}

function stopWaitingToInstall(): void {
	if (busyWait) {
		clearTimeout(busyWait.timer);
		busyWait = null;
	}
}

function showWaitingNotice(
	verdict: UpdateCheck,
	tl: LiteralMessage,
	options: AppUpdateOptions | undefined
): void {
	toast.info({
		title: "Restarts when your work finishes",
		description: tl(
			"Ryu installs v{latest} once local chats, agent runs, and workflows are done.",
			{ latest: verdict.latest }
		),
		id: updateToastId(verdict.latest),
		duration: null,
		button: {
			title: "Not now",
			onClick: () => {
				stopWaitingToInstall();
				showPreparedUpdatePrompt(verdict, tl, options);
			},
		},
	});
}

/**
 * Hold the restart while local chats, agent runs or workflows are running, and
 * start it once they are done. Restarting stops Core, so starting under running
 * work would end it. The notice replaces the ready prompt (same toast id), and
 * "Not now" puts the prompt back.
 */
function waitForIdleThenInstall(
	verdict: UpdateCheck,
	tl: LiteralMessage,
	options: AppUpdateOptions | undefined
): void {
	// A poll that finds work still running keeps the notice already on screen.
	const showing = isWaitingToInstall(verdict.latest);
	stopWaitingToInstall();
	if (!showing) {
		showWaitingNotice(verdict, tl, options);
	}
	const poll = async () => {
		const activeRuns = await getActiveLocalRunCount();
		if (busyWait !== wait) {
			return; // "Not now", or a newer wait replaced this one.
		}
		if (installGate(activeRuns).kind === "wait") {
			waitForIdleThenInstall(verdict, tl, options);
			return;
		}
		busyWait = null;
		sileo.dismiss(updateToastId(verdict.latest));
		await installUpdate(verdict, tl, options);
	};
	const wait = {
		// installUpdate shows its own failures.
		timer: setTimeout(() => {
			poll().catch(() => undefined);
		}, BUSY_POLL_MS),
		version: verdict.latest,
	};
	busyWait = wait;
}

// Install only through the native prepared-artifact boundary. An explicit click
// may download first when no verified artifact exists; background checks call
// `prepareUpdate` instead and never enter this function.
let installFailureToastId: string | undefined;
let installFailureToastSequence = 0;

export async function installUpdate(
	verdict: UpdateCheck,
	tl: LiteralMessage,
	options?: AppUpdateOptions
): Promise<void> {
	if (!isEligibleForAppUpdate(verdict)) {
		notifyUpdateOutsideWindow(verdict, tl);
		return;
	}

	// Both the Settings action and the notification's Retry enter here. Retire
	// only this install's previous failure before starting another eligible try;
	// native cancellation must not leave an obsolete persistent error behind.
	if (installFailureToastId !== undefined) {
		sileo.dismiss(installFailureToastId);
		installFailureToastId = undefined;
	}

	const downloadsUrl = updateDownloadUrl(verdict);
	let progressId: ReturnType<typeof sileo.info> | undefined;
	try {
		// An unreadable prepared artifact counts as none: the install below
		// downloads and verifies a fresh one, so nothing is lost.
		const prepared = await getPreparedAppUpdate().catch(() => null);
		if (prepared?.version !== verdict.latest) {
			if (prepared) {
				await clearPreparedAppUpdate();
			}
			progressId = sileo.info({
				title: tl("Downloading update v{latest}…", { latest: verdict.latest }),
				description: "Ryu restarts once the download is verified.",
				duration: null,
			});
			const downloaded = await prepareUpdate(verdict, tl, options);
			if (progressId !== undefined) {
				sileo.dismiss(progressId);
				progressId = undefined;
			}
			if (!downloaded) {
				offerManualDownload(verdict, tl, downloadsUrl);
				return;
			}
		}

		if (installGate(await getActiveLocalRunCount()).kind === "wait") {
			waitForIdleThenInstall(verdict, tl, options);
			return;
		}
		stopWaitingToInstall();
		progressId = sileo.info({
			title: tl("Preparing to install v{latest}…", { latest: verdict.latest }),
			description: "Checking the runtime release before restarting.",
			duration: null,
		});
		const installed = await installPreparedAppUpdate(prepareUpdateResume());
		sileo.dismiss(progressId);
		progressId = undefined;
		if (installed === null) {
			// Local work started after the check above; nothing was stopped.
			waitForIdleThenInstall(verdict, tl, options);
			return;
		}
		if (!installed) {
			offerManualDownload(verdict, tl, downloadsUrl);
			return;
		}
		sileo.success({
			title: "Update installer finished",
			description: "Restarting Ryu to load the new release…",
			duration: 2000,
		});
		const { relaunch } = await import("@tauri-apps/plugin-process");
		setTimeout(() => {
			relaunch().catch((error) => {
				sileo.error({
					title: "Couldn't restart Ryu",
					description: updateErrorSentence(
						error,
						tl,
						tl("Close and reopen Ryu to finish loading the update.")
					),
					duration: null,
				});
			});
		}, 1500);
	} catch (error) {
		if (progressId !== undefined) {
			sileo.dismiss(progressId);
		}
		installFailureToastId = toast.error({
			// Sileo removes dismissed IDs after their exit animation. A failed
			// retry needs a fresh ID so the older dismissal cannot remove it.
			id: `ryu-app-update-install-error-${++installFailureToastSequence}`,
			title: "Update failed",
			// Retry keeps the button; the body links the same version's release
			// page, so no failure leaves the user without a way to update.
			description: updateFailureDescription(
				updateErrorSentence(
					error,
					tl,
					tl("Ryu couldn't install the update. Try again.")
				),
				downloadsUrl
			),
			duration: null,
			button: {
				title: "Retry",
				onClick: () => {
					// A failed retry raises this same toast again from the catch above.
					installUpdate(verdict, tl, options).catch(() => undefined);
				},
			},
		});
	}
}
