import { type LiteralMessage, useLiteralMessages } from "@ryu/i18n/react";
import { useEffect, useRef } from "react";
import { withNativeFeedFallback } from "@/src/components/updater/AutoUpdater-feed.ts";
import {
	installUpdate,
	isWaitingToInstall,
	offerManualDownload,
	showDownloadUpdatePrompt,
	showPreparationFailure,
	showPreparedUpdatePrompt,
} from "@/src/components/updater/AutoUpdater-install.ts";
import {
	type AppUpdateOptions,
	prepareUpdate,
} from "@/src/components/updater/AutoUpdater-source.ts";
import { notifyUpdatesWindowLapsed } from "@/src/components/updater/AutoUpdater-window-notices.ts";
import {
	downloadRetryDelay,
	isUpdateCheckDue,
	shouldInstallAtLaunch,
	UPDATE_HEARTBEAT_MS,
} from "@/src/components/updater/app-update-cadence.ts";
import { updateDownloadUrl } from "@/src/components/updater/app-update-download.tsx";
import { choosePreparedUpdateAction } from "@/src/components/updater/app-update-policy.ts";
import { useActiveNodeGetter } from "@/src/hooks/useActiveNode.ts";
import { toTarget } from "@/src/lib/api/client.ts";
import { checkForUpdate, type UpdateCheck } from "@/src/lib/api/update.ts";
import {
	clearPreparedAppUpdate,
	getActiveLocalRunCount,
	getAutomaticAppUpdateDownload,
	getPreparedAppUpdate,
} from "@/src/lib/app-update-preparation.ts";
import {
	clearPendingAppUpdate,
	dueAppUpdate,
	getPendingAppUpdate,
} from "@/src/lib/app-update-schedule.ts";
import { getAppVersion, verdictAppliesToApp } from "@/src/lib/app-version.ts";

export {
	installUpdate,
	showDownloadUpdatePrompt,
	showPreparedUpdatePrompt,
} from "@/src/components/updater/AutoUpdater-install.ts";
export {
	applyReleaseUpdate,
	scheduleReleaseUpdate,
} from "@/src/components/updater/AutoUpdater-node-update.ts";
export {
	canDeferAppUpdate,
	isEligibleForAppUpdate,
	prepareUpdate,
} from "@/src/components/updater/AutoUpdater-source.ts";
export { notifyUpdatesWindowLapsed } from "@/src/components/updater/AutoUpdater-window-notices.ts";

// Quiet auto-updater for the desktop. Core remains the source of truth for the
// verdict; the Tauri process downloads and durably verifies the artifact, and
// the webview decides when to download and when to restart.
//
// - Background checks run at launch, then every 4 hours while the app is open.
//   Window focus and waking the machine check again once the last check is
//   4 hours old (see `app-update-cadence.ts`).
// - Automatic download ON  → download and verify silently. A failed download
//   retries after 30 s, 2 min and 10 min; only when those fail too does the
//   person see the failure (with its own Retry). A verified update offers
//   **Restart to update** and is installed when Ryu quits with nothing running
//   (native `install_prepared_on_quit`), or on the next idle launch.
// - Automatic download OFF → offer the download; the person decides.
// - A restart never stops running local work: it waits until chats, agent runs
//   and workflows are done (`AutoUpdater-install.ts`).
// - After the restart, the updated app reopens the same window frame and tabs
//   (`lib/update-resume.ts`, `src-tauri/src/update_resume.rs`).
// - Lifetime owner past their updates window → Core offers the newest build the
//   window COVERS, and that build is installed pinned to its OWN signed feed
//   (the static feed always resolves to the absolute latest). Once the owner is
//   already at that ceiling they get one prompt per newly-published version,
//   rather than the silent "no update available" a bare clamp would produce.
//
// A missing signed feed degrades to the existing manual-download action.
export function AutoUpdater() {
	const getNode = useActiveNodeGetter();
	const tl = useLiteralMessages();
	const launchedRef = useRef(false);
	const lastCheckAtRef = useRef<number | null>(null);
	const checkingRef = useRef(false);

	useEffect(() => {
		const check = (launch: boolean) => {
			if (checkingRef.current) {
				return;
			}
			const now = Date.now();
			if (!(launch || isUpdateCheckDue(lastCheckAtRef.current, now))) {
				return;
			}
			checkingRef.current = true;
			lastCheckAtRef.current = now;
			// A background check the person did not ask for: a failure (Core not
			// reachable yet, say) has nothing to show, and the next check or
			// Settings tries again.
			runUpdateCheck(getNode(), tl, launch)
				.catch(() => undefined)
				.finally(() => {
					checkingRef.current = false;
				});
		};
		// One launch check per app start, even when React re-runs this effect.
		if (!launchedRef.current) {
			launchedRef.current = true;
			check(true);
		}
		// The heartbeat compares wall-clock time, so a laptop that slept through
		// the 4-hour mark checks as soon as it wakes.
		const heartbeat = setInterval(() => check(false), UPDATE_HEARTBEAT_MS);
		const onFocus = () => check(false);
		const onVisible = () => {
			if (document.visibilityState === "visible") {
				check(false);
			}
		};
		window.addEventListener("focus", onFocus);
		document.addEventListener("visibilitychange", onVisible);
		return () => {
			clearInterval(heartbeat);
			window.removeEventListener("focus", onFocus);
			document.removeEventListener("visibilitychange", onVisible);
		};
	}, [getNode, tl]);

	// OPPORTUNISTIC, not the mechanism. If the app happens to be open and the
	// machine awake when the window arrives, install then — that is the one case
	// where a desktop deferral can behave like the node's. It is a supplement to
	// the launch check above, never a replacement: a lid-shut laptop runs no
	// timers, and `dueAppUpdate` compares WALL CLOCK precisely so that a machine
	// which slept through the hour still reports the record as due.
	useEffect(() => {
		const timer = setInterval(
			() => {
				// installUpdate shows its own failures; a failed due-check simply
				// runs again on the next tick.
				installDeferredUpdate(getNode(), tl).catch(() => undefined);
			},
			10 * 60 * 1000
		);
		return () => clearInterval(timer);
	}, [getNode, tl]);

	return null;
}

/** The version a launch already tried to install silently (one try each). */
const LAUNCH_ATTEMPT_KEY = "ryu.appUpdate.launchAttempt";

function readLaunchAttempt(): string | null {
	try {
		return localStorage.getItem(LAUNCH_ATTEMPT_KEY);
	} catch {
		return null;
	}
}

function writeLaunchAttempt(version: string): void {
	try {
		localStorage.setItem(LAUNCH_ATTEMPT_KEY, version);
	} catch {
		// Without the marker a rolled-back build is offered, not retried silently
		// forever: `install_prepared` refuses a build that is not newer.
	}
}

/** The automatic download waiting to retry, if any. */
let downloadRetry: {
	failures: number;
	timer: ReturnType<typeof setTimeout> | null;
	version: string;
} | null = null;

/**
 * Download and verify `verdict` without asking, retrying a failure on the
 * `downloadRetryDelay` schedule. Only once the retries are used up does the
 * person see the failure, with a Retry of their own; the next 4-hourly check
 * starts a fresh round.
 */
async function prepareInBackground(
	verdict: UpdateCheck,
	tl: LiteralMessage,
	options: AppUpdateOptions
): Promise<void> {
	if (downloadRetry?.version !== verdict.latest) {
		if (downloadRetry?.timer) {
			clearTimeout(downloadRetry.timer);
		}
		downloadRetry = { failures: 0, timer: null, version: verdict.latest };
	}
	const attempt = downloadRetry;
	attempt.timer = null;
	try {
		const ready = await prepareUpdate(verdict, tl, options);
		if (downloadRetry === attempt) {
			downloadRetry = null;
		}
		if (ready) {
			showPreparedUpdatePrompt(verdict, tl, options);
		} else {
			offerManualDownload(verdict, tl, updateDownloadUrl(verdict));
		}
	} catch (error) {
		if (downloadRetry !== attempt) {
			return; // A newer release replaced this download.
		}
		attempt.failures += 1;
		const delay = downloadRetryDelay(attempt.failures);
		if (delay === null) {
			downloadRetry = null;
			showPreparationFailure(verdict, tl, options, error);
			return;
		}
		attempt.timer = setTimeout(() => {
			prepareInBackground(verdict, tl, options).catch(() => undefined);
		}, delay);
	}
}

/** Whether an automatic download of `version` is waiting to retry. */
function isRetryingDownload(version: string): boolean {
	return downloadRetry?.version === version && downloadRetry.timer !== null;
}

/**
 * At launch, install a prepared, verified, newer update right away when nothing
 * is running (the quit that should have installed it did not get the chance:
 * an OS shutdown, a crash, or a quit with work still running). Each version
 * gets one silent attempt. Returns whether the install was started.
 */
async function installPreparedAtLaunch(
	verdict: UpdateCheck,
	tl: LiteralMessage,
	options: AppUpdateOptions,
	preparedVersion: string | null
): Promise<boolean> {
	const [activeRuns, appVersion, booked] = await Promise.all([
		getActiveLocalRunCount(),
		getAppVersion(),
		getPendingAppUpdate(),
	]);
	const attemptedVersion = readLaunchAttempt();
	if (
		!shouldInstallAtLaunch({
			activeRuns,
			appVersion,
			attemptedVersion,
			bookedVersion: booked?.version ?? null,
			preparedVersion:
				preparedVersion === verdict.latest ? preparedVersion : null,
		})
	) {
		return false;
	}
	writeLaunchAttempt(verdict.latest);
	await installUpdate(verdict, tl, options);
	return true;
}

/** One background check: launch, the 4-hourly cadence, focus or wake. */
async function runUpdateCheck(
	node: Parameters<typeof toTarget>[0],
	tl: LiteralMessage,
	launch: boolean
): Promise<void> {
	const target = toTarget(node);
	// A deferred install the user already agreed to comes FIRST, before any
	// check. This is the primary execution path for a desktop deferral, not
	// a fallback: the app is normally asleep or quit at 03:00, so "the next
	// launch after the window" is when the promise is actually kept. See
	// `lib/app-update-schedule.ts` for why that is the only promise this
	// surface may make.
	if (await installDeferredUpdate(node, tl)) {
		return;
	}
	// ALWAYS clamped, regardless of which node answers. This verdict has
	// exactly one consumer — `installUpdate`, which drives THIS APP'S OWN
	// bundle — so the window that governs it is this user's, not the queried
	// node's. Keying the clamp on `isLocalNode` instead meant a lapsed owner
	// whose active node was a cloud Core got an unclamped verdict, failed the
	// eligibility guard, and so never reached the pinned branch: the feature
	// would nag them every launch while never delivering the build their
	// window does cover.
	//
	// This does NOT withhold updates from a remote node. Clamping is a query
	// parameter, not a mutation, and the surfaces that update a NODE's own
	// Core/Gateway binaries (the node selector, the Download Center,
	// Preflight) call `checkForUpdate` without it — see
	// `CheckForUpdateOptions.clamp`.
	//
	// A failed check (no Core running yet, as on a fresh install before
	// onboarding) falls back to the signed native feed (`AutoUpdater-feed.ts`).
	const verdict = await withNativeFeedFallback(
		await checkForUpdate(target, { clamp: true })
	);
	if (!verdict.update_available) {
		// Already at the ceiling their window covers, but a newer Ryu exists.
		await notifyUpdatesWindowLapsed(verdict, tl);
		return;
	}
	// Core answered about ITSELF — `verdict.current` is the answering Core
	// binary's version, and Core is a SEPARATE install from this app bundle
	// (on macOS the desktop downloads `ryu-core` into `~/.ryu/bin`). A Core
	// left behind at an older version therefore reported a perfectly true
	// "0.0.14 → 0.1.3" that this app, already on 0.1.3, presented as
	// "Update available — v0.1.3". Everything below drives THIS APP'S bundle,
	// so the app's own version is what the release has to beat.
	if (!(await verdictAppliesToApp(verdict))) {
		return;
	}
	// A restart already waiting for local work, or a download waiting to
	// retry, owns this release; a later check must not stack a second one.
	if (
		isWaitingToInstall(verdict.latest) ||
		isRetryingDownload(verdict.latest)
	) {
		return;
	}

	// An install this user already BOOKED for tonight must not be started
	// now, and must not be nagged about again — they made the decision once.
	// Anything still pending here is not yet due, since a due record was
	// installed and cleared above.
	const booked = await getPendingAppUpdate();
	if (booked) {
		if (booked.version === verdict.latest) {
			// "Install later" already pins and authorizes this release. Prepare
			// it now so the quiet-window handoff does not spend that window
			// downloading, but do not install before the booked instant. A failed
			// prepare is safe to drop: the booked install downloads it then.
			await prepareUpdate(verdict, tl, { node, pinned: true }).catch(
				() => undefined
			);
			return;
		}
		// A newer release superseded the booked one. Leaving the stale record
		// would install an older build at the window — which the native
		// updater refuses anyway, so the deferral would silently do nothing
		// forever. Drop it and treat the new release as a fresh decision.
		await clearPendingAppUpdate();
	}

	// An unreadable prepared artifact counts as none, so the switch below
	// prepares or offers a fresh download instead.
	const [automaticDownload, prepared] = await Promise.all([
		getAutomaticAppUpdateDownload(),
		getPreparedAppUpdate().catch(() => null),
	]);
	if (
		launch &&
		automaticDownload &&
		(await installPreparedAtLaunch(
			verdict,
			tl,
			{ node },
			prepared?.version ?? null
		))
	) {
		return;
	}
	const action = choosePreparedUpdateAction({
		automaticDownload,
		latest: verdict.latest,
		preparedVersion: prepared?.version ?? null,
	});
	switch (action.kind) {
		case "prompt_install":
			showPreparedUpdatePrompt(verdict, tl, { node });
			return;
		case "clear_and_notify":
			await clearPreparedAppUpdate();
			showDownloadUpdatePrompt(verdict, tl, { node });
			return;
		case "notify_download":
			showDownloadUpdatePrompt(verdict, tl, { node });
			return;
		case "replace":
			await clearPreparedAppUpdate();
			break;
		case "prepare":
			break;
		default: {
			const exhaustive: never = action;
			return exhaustive;
		}
	}
	await prepareInBackground(verdict, tl, { node });
}

/**
 * Install a deferred update whose window has passed. Returns whether one was
 * taken over, so the caller can skip its own check.
 *
 * THE RECORD IS CLEARED BEFORE THE INSTALL, NEVER AFTER — installing replaces
 * this bundle and relaunches, so no line after `installUpdate` is guaranteed to
 * run. A record that survived its own install would come due again on the next
 * launch and reinstall forever. Clearing first costs a genuine failure one
 * missed window instead of a restart loop, which is the same trade Core's
 * scheduler makes.
 *
 * `pinned` is what keeps the promise honest: the stored verdict is the one the
 * user was shown, and re-checking now would resolve the static feed to whatever
 * is newest at THIS moment — a different build, with different release notes,
 * on a machine they deliberately chose not to touch during the day.
 */
async function installDeferredUpdate(
	node: { url: string },
	tl: LiteralMessage
): Promise<boolean> {
	const due = await dueAppUpdate();
	if (!due) {
		return false;
	}
	// The booking may already have been satisfied — by the toast's "Update now",
	// by an auto-install, or by the user installing a build by hand. Nothing else
	// clears the record, so without this the stale one replays forever: the
	// native updater refuses a version that is not newer, we fall back to a
	// "v0.1.5 available" toast shown to someone already on v0.1.5, and the real
	// check for that launch is skipped behind it.
	if (!(await verdictAppliesToApp(due.verdict))) {
		await clearPendingAppUpdate();
		return false;
	}
	// Clearing FIRST, and refusing to install when it fails. Installing replaces
	// this bundle and relaunches, so no line after `installUpdate` is guaranteed
	// to run — a record that survived its own install comes due again next launch
	// and reinstalls forever. If the record cannot be removed at all (a locked or
	// read-only file), the honest move is to leave the normal check to run rather
	// than start a loop nothing can break out of.
	if (!(await clearPendingAppUpdate())) {
		return false;
	}
	await installUpdate(due.verdict, tl, { node, pinned: true });
	return true;
}
