// The onboarding privacy step. It is deliberately the same consent toggles the
// Settings → Privacy panel leads with (product analytics, community stats, crash
// reports, diagnostics export) driven through the *same* Core preferences and
// runtime gates, so whatever the user picks here is already persisted by the
// time onboarding finishes, there is no separate onboarding privacy state to
// reconcile later.
//
// Defaults match the §6 consent table: product analytics, community stats, and
// crash reports are opt-out (ON by default), diagnostics export is opt-in (OFF).
// Consent is still informed here (each row explains exactly what it sends) and
// every toggle flips the live runtime gate so a choice takes effect immediately.
//
// This unit owns the onboarding explanation and controls only, exactly like
// PrivacySettings: no analytics SDK, crash reporter, or OTLP exporter is wired
// here.
//
// The web build often has no node that can hold these preferences (no local
// node, and the shared Ryu Cloud Core is not the user's node). There the step
// never blocks on a node: when the prefs cannot be read or written it keeps the
// choices in the browser (`browser-privacy-choices.ts`), applies them to the
// live gates, and lets the user finish. The choices reach the node's
// preferences once one answers (`pending-privacy-sync.ts`).

import {
	OnboardingActions,
	OnboardingCta,
} from "@ryu/blocks/desktop/onboarding-shell.tsx";
import { useLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button.tsx";
import { toast } from "@ryu/ui/components/sileo.tsx";
import { Switch } from "@ryu/ui/components/switch.tsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DOCS_URL } from "@/lib/app-urls.ts";
import { openExternal } from "@/lib/tauri-bridge.ts";
import {
	acknowledgePrivacyDisclosure,
	PRIVACY_DOCS_PATH,
} from "@/src/components/settings/privacy-disclosure-state.ts";
import {
	SettingsGroup,
	SettingsItem,
} from "@/src/components/settings/shared/settings-items.tsx";
import { useActiveNode } from "@/src/hooks/useActiveNode.ts";
import { setAnalyticsEnabled } from "@/src/lib/analytics.ts";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import {
	getCommunityStatsEnabled,
	getCrashReportsEnabled,
	getDiagnosticsExportEnabled,
	getProductAnalyticsEnabled,
	setCommunityStatsEnabled,
	setCrashReportsEnabled,
	setDiagnosticsExportEnabled,
	setProductAnalyticsEnabled,
} from "@/src/lib/api/preferences.ts";
import {
	isWebSurface,
	type PrivacyChoice,
	type PrivacyChoices,
	readBrowserPrivacyChoices,
	readPendingPrivacyChoices,
	recordBrowserPrivacyChoice,
	syncPendingPrivacyChoices,
} from "@/src/lib/browser-privacy-choices.ts";
import { setCrashReportingEnabled } from "@/src/lib/crash.ts";
import { ActivationStepShell } from "./ActivationStepShell.tsx";
import { privacySaveFailureToast } from "./privacy-save-failure-copy.ts";

/**
 * How long the web build waits for a node to return the privacy prefs before it
 * keeps the choices in the browser instead. A missing local node usually fails
 * at once; this bounds a node that accepts the connection but never answers.
 */
export const WEB_PRIVACY_LOAD_TIMEOUT_MS = 4000;

interface PrivacyStepProps {
	/** Onboarding is finishing; the step locks so the user can't double-submit. */
	busy?: boolean;
	onContinue: () => void;
}

export function PrivacyStep({ busy = false, onContinue }: PrivacyStepProps) {
	const activeNode = useActiveNode();
	const tl = useLiteralMessages();
	// Memoize the target so it is stable across renders. A fresh object each
	// render would make the load effect (and every write callback) refire every
	// render, refetching all prefs and clobbering in-progress user input.
	const target: ApiTarget = useMemo(
		() => ({
			url: activeNode.url,
			token: activeNode.token ?? null,
			userJwt: activeNode.userJwt ?? null,
		}),
		[activeNode.url, activeNode.token, activeNode.userJwt]
	);

	const [productAnalytics, setProductAnalytics] = useState(true);
	const [communityStats, setCommunityStats] = useState(true);
	const [crashReports, setCrashReports] = useState(true);
	const [diagnosticsExport, setDiagnosticsExport] = useState(false);

	const [readyTarget, setReadyTarget] = useState<ApiTarget | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [loadAttempt, setLoadAttempt] = useState(0);
	const [saving, setSaving] = useState(false);
	// Web build only: no node holds the prefs, so the choices live in the
	// browser until one does. Nothing waits on a node in this mode.
	const [browserMode, setBrowserMode] = useState(false);
	const browser = useRef(false);
	type Choice = PrivacyChoice;
	const [failedWrite, setFailedWrite] = useState<{
		choice: Choice;
		next: boolean;
	} | null>(null);
	const acknowledged = useRef({
		analytics: true,
		community: true,
		crashes: true,
		export: false,
	});
	const currentTarget = useRef(target);
	currentTarget.current = target;
	const mounted = useRef(false);
	const pending = useRef<object | null>(null);
	const ready = useRef<ApiTarget | null>(null);
	const busyRef = useRef(busy);
	busyRef.current = busy;
	const failed = useRef<typeof failedWrite>(null);

	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
			ready.current = null;
			pending.current = null;
		};
	}, []);

	useEffect(() => {
		let cancelled = false;
		ready.current = null;
		pending.current = null;
		failed.current = null;
		setReadyTarget(null);
		setSaving(false);
		setFailedWrite(null);
		setLoadError(null);
		browser.current = false;
		setBrowserMode(false);
		const web = isWebSurface();
		const stale = () =>
			cancelled || !mounted.current || currentTarget.current !== target;
		let settled = false;
		const show = (choices: PrivacyChoices) => {
			acknowledged.current = { ...choices };
			setProductAnalytics(choices.analytics);
			setCommunityStats(choices.community);
			setCrashReports(choices.crashes);
			setDiagnosticsExport(choices.export);
			setAnalyticsEnabled(choices.analytics);
			setCrashReportingEnabled(choices.crashes);
		};
		// Web build: no node answered, so the step runs on the browser's choices.
		const fallBackToBrowser = () => {
			if (settled || stale()) {
				return;
			}
			settled = true;
			show(readBrowserPrivacyChoices());
			browser.current = true;
			setBrowserMode(true);
		};
		const timer = web
			? setTimeout(fallBackToBrowser, WEB_PRIVACY_LOAD_TIMEOUT_MS)
			: undefined;
		Promise.all([
			getProductAnalyticsEnabled(target),
			getCommunityStatsEnabled(target),
			getCrashReportsEnabled(target),
			getDiagnosticsExportEnabled(target),
		])
			.then(async ([analytics, community, crashes, exportOn]) => {
				let choices: PrivacyChoices = {
					analytics,
					community,
					crashes,
					export: exportOn,
				};
				if (web) {
					// Choices made earlier without a node go to this node first, so
					// the step shows what the user picked rather than the node's
					// defaults. Any the node refuses keep the browser running.
					const pending = readPendingPrivacyChoices();
					if (Object.keys(pending).length > 0) {
						const left = await syncPendingPrivacyChoices(target);
						if (Object.keys(left).length > 0) {
							fallBackToBrowser();
							return;
						}
						choices = { ...choices, ...pending };
					}
				}
				if (settled || stale()) {
					return;
				}
				settled = true;
				show(choices);
				ready.current = target;
				setReadyTarget(target);
			})
			.catch(() => {
				if (stale()) {
					return;
				}
				if (web) {
					fallBackToBrowser();
					return;
				}
				setLoadError(
					"Couldn't load your privacy choices. Check your connection and retry."
				);
			})
			.finally(() => {
				if (timer !== undefined) {
					clearTimeout(timer);
				}
			});
		return () => {
			cancelled = true;
			if (timer !== undefined) {
				clearTimeout(timer);
			}
		};
	}, [target, loadAttempt]);

	const saveChoice = useCallback(
		async (choice: Choice, next: boolean, retry = false) => {
			if (browser.current) {
				if (!mounted.current || busyRef.current) {
					return;
				}
				const setters = {
					analytics: setProductAnalytics,
					community: setCommunityStats,
					crashes: setCrashReports,
					export: setDiagnosticsExport,
				};
				setters[choice](next);
				if (choice === "analytics") {
					setAnalyticsEnabled(next);
				}
				if (choice === "crashes") {
					setCrashReportingEnabled(next);
				}
				acknowledged.current[choice] = next;
				recordBrowserPrivacyChoice(choice, next);
				return;
			}
			if (
				!mounted.current ||
				currentTarget.current !== target ||
				ready.current !== target ||
				pending.current ||
				busyRef.current ||
				(failed.current && !retry)
			) {
				return;
			}
			const operation = {};
			pending.current = operation;
			setSaving(true);
			failed.current = null;
			setFailedWrite(null);
			const previous = acknowledged.current[choice];
			const setters = {
				analytics: setProductAnalytics,
				community: setCommunityStats,
				crashes: setCrashReports,
				export: setDiagnosticsExport,
			};
			const writes = {
				analytics: setProductAnalyticsEnabled,
				community: setCommunityStatsEnabled,
				crashes: setCrashReportsEnabled,
				export: setDiagnosticsExportEnabled,
			};
			const apply = (value: boolean) => {
				setters[choice](value);
				// Opt-out stops the live gate immediately, before Core acknowledges.
				if (choice === "analytics") {
					setAnalyticsEnabled(value);
				}
				if (choice === "crashes") {
					setCrashReportingEnabled(value);
				}
			};
			const current = () =>
				mounted.current &&
				currentTarget.current === target &&
				pending.current === operation;
			apply(next);
			try {
				await writes[choice](target, next);
				if (current()) {
					acknowledged.current[choice] = next;
					if (isWebSurface()) {
						recordBrowserPrivacyChoice(choice, next, { pending: false });
					}
				}
			} catch {
				if (!current()) {
					return;
				}
				if (isWebSurface()) {
					// The node stopped answering. Keep the choice in the browser and
					// carry on without it rather than block the step on a node.
					acknowledged.current[choice] = next;
					recordBrowserPrivacyChoice(choice, next);
					browser.current = true;
					setBrowserMode(true);
					return;
				}
				apply(previous);
				const receipt = { choice, next };
				failed.current = receipt;
				setFailedWrite(receipt);
				toast.error(privacySaveFailureToast(tl, choice));
			} finally {
				if (current()) {
					pending.current = null;
					setSaving(false);
				}
			}
		},
		[target, tl]
	);
	const handleProductAnalytics = useCallback(
		(next: boolean) => saveChoice("analytics", next),
		[saveChoice]
	);
	const handleCommunityStats = useCallback(
		(next: boolean) => saveChoice("community", next),
		[saveChoice]
	);
	const handleCrashReports = useCallback(
		(next: boolean) => saveChoice("crashes", next),
		[saveChoice]
	);
	const handleDiagnosticsExport = useCallback(
		(next: boolean) => saveChoice("export", next),
		[saveChoice]
	);
	const locked = browserMode
		? busy
		: busy || readyTarget !== target || saving || failedWrite !== null;

	// Open the published privacy/data page in the browser so the reference is a
	// real, followable link rather than a dead file path.
	const openDocs = useCallback(() => {
		Promise.resolve(openExternal(`${DOCS_URL}${PRIVACY_DOCS_PATH}`)).catch(
			() => undefined
		);
	}, []);

	const handleContinue = useCallback(() => {
		if (busyRef.current) {
			return;
		}
		if (
			!browser.current &&
			(ready.current !== target ||
				currentTarget.current !== target ||
				pending.current ||
				failed.current)
		) {
			return;
		}
		acknowledgePrivacyDisclosure();
		onContinue();
	}, [onContinue, target]);

	return (
		<ActivationStepShell
			subtitle="Change these choices any time in Settings."
			title="Your privacy choices"
		>
			<div className="flex flex-col gap-4" data-testid="onboarding-final-step">
				{loadError ? (
					<div className="flex items-center justify-between gap-6" role="alert">
						<p className="text-sm">{loadError}</p>
						<Button
							onClick={() => {
								ready.current = null;
								setReadyTarget(null);
								setLoadError(null);
								setLoadAttempt((attempt) => attempt + 1);
							}}
							size="sm"
							variant="outline"
						>
							Retry
						</Button>
					</div>
				) : readyTarget === target || browserMode ? null : (
					<p aria-live="polite" className="text-muted-foreground text-sm">
						Loading privacy choices…
					</p>
				)}
				{failedWrite ? (
					<div className="flex items-center justify-between gap-6" role="alert">
						<p className="text-sm">
							Couldn't save your privacy choice. Your previous choice is
							restored.
						</p>
						<Button
							disabled={busy || saving}
							onClick={() =>
								void saveChoice(failedWrite.choice, failedWrite.next, true)
							}
							size="sm"
							variant="outline"
						>
							Retry saving
						</Button>
					</div>
				) : null}
				{saving && !browserMode ? (
					<p aria-live="polite" className="text-muted-foreground text-sm">
						Saving privacy choice…
					</p>
				) : null}

				<SettingsGroup>
					<SettingsItem
						actions={
							<Switch
								aria-label="Product analytics"
								checked={productAnalytics}
								disabled={locked}
								id="onboarding-product-analytics"
								onCheckedChange={handleProductAnalytics}
							/>
						}
						description="Anonymous product events; no prompts or agent content."
						title="Product analytics"
					/>
					<SettingsItem
						actions={
							<Switch
								aria-label="Community stats"
								checked={communityStats}
								disabled={locked}
								id="onboarding-community-stats"
								onCheckedChange={handleCommunityStats}
							/>
						}
						description="Anonymous token-savings totals for the community."
						title="Community stats"
					/>
					<SettingsItem
						actions={
							<Switch
								aria-label="Crash reports"
								checked={crashReports}
								disabled={locked}
								id="onboarding-crash-reports"
								onCheckedChange={handleCrashReports}
							/>
						}
						description="Scrubbed error stacks; no prompts or content."
						title="Crash reports"
					/>
					<SettingsItem
						actions={
							<Switch
								aria-label="Diagnostics export"
								checked={diagnosticsExport}
								disabled={locked}
								id="onboarding-diagnostics-export"
								onCheckedChange={handleDiagnosticsExport}
							/>
						}
						description="Off by default. With an endpoint set, redacted traces go there. The same opt-in sends a small Core/Gateway summary from Ryu Cloud-enrolled nodes to Ryu Axiom."
						title="Diagnostics export"
					/>
				</SettingsGroup>

				<OnboardingActions>
					<OnboardingCta
						data-testid="onboarding-privacy-details"
						onClick={openDocs}
						tone="secondary"
					>
						Full privacy details
					</OnboardingCta>
					<OnboardingCta
						data-testid="onboarding-final-continue"
						disabled={locked}
						onClick={handleContinue}
					>
						{busy ? "Finishing…" : "Get started"}
					</OnboardingCta>
				</OnboardingActions>
			</div>
		</ActivationStepShell>
	);
}
