import { useLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button.tsx";
import { Skeleton } from "@ryu/ui/components/skeleton.tsx";
import { Switch } from "@ryu/ui/components/switch.tsx";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useId, useState } from "react";
import { CaptionInfo } from "@/src/components/gateway/quiet.tsx";
import type { useStepUp } from "@/src/components/StepUpDialog.tsx";
import {
	SettingsGroup,
	SettingsItem,
	SettingsSection,
} from "@/src/components/settings/shared/settings-items.tsx";
import {
	fetchAccessRequirements,
	fetchMembersWithoutTwoStepCount,
	OrgSecurityRequestError,
	saveRequireTwoStep,
} from "@/src/lib/api/org-security.ts";
import { useSettingsDialog } from "@/src/store/useSettingsDialog.ts";
import { RequireTwoStepConfirm } from "./WorkspaceSection-require-two-step-confirm.tsx";
import { LoadErrorRow } from "./WorkspaceSection-role-badge.tsx";

/** The control-plane calls behind the switch; tests pass their own. */
export interface RequireTwoStepApi {
	readMembersWithoutTwoStep: (orgId: string) => Promise<number>;
	readRequirements: (orgId: string) => Promise<{ requireMfa: boolean }>;
	save: (
		orgId: string,
		requireMfa: boolean
	) => Promise<{ requireMfa: boolean }>;
}

const CONTROL_PLANE_API: RequireTwoStepApi = {
	readMembersWithoutTwoStep: fetchMembersWithoutTwoStepCount,
	readRequirements: fetchAccessRequirements,
	save: saveRequireTwoStep,
};

/**
 * Whether the caller may change the policy, from their `access.manage`
 * permission. `unknown` is a failed permissions read: the switch stays off
 * limits and says so, the server decides either way.
 */
export type RequireTwoStepAccess = "manage" | "pending" | "unknown" | "view";

type Translate = ReturnType<typeof useLiteralMessages>;

/** What went wrong with a save, and whether setting up a factor fixes it. */
export function saveFailureCopy(
	tl: Translate,
	error: unknown
): { message: string; offerSetUp: boolean } {
	const code = error instanceof OrgSecurityRequestError ? error.code : null;
	if (code === "org_mfa_self_lockout") {
		return {
			message: tl(
				"Add an authenticator app or a passkey to your own account before you turn this on."
			),
			offerSetUp: true,
		};
	}
	if (code === "org_mfa_session_lockout") {
		return {
			message: tl(
				"Sign in again with your authenticator app or a passkey, then turn this on."
			),
			offerSetUp: false,
		};
	}
	if (
		error instanceof OrgSecurityRequestError &&
		error.status === 403 &&
		code === null
	) {
		return {
			message: tl("Only owners and admins can change this."),
			offerSetUp: false,
		};
	}
	return {
		message: tl("Couldn’t save the change. Try again."),
		offerSetUp: false,
	};
}

/**
 * The workspace's "Require two-step sign-in" switch: the same organization
 * policy as the web console's security page, enforced by the server on every
 * organization route. Every member sees it; only `access.manage` holders can
 * change it, and turning it on asks for confirmation first.
 */
export function WorkspaceRequireTwoStep({
	access,
	api = CONTROL_PLANE_API,
	onRetryAccess,
	orgId,
	stepUp,
}: {
	access: RequireTwoStepAccess;
	api?: RequireTwoStepApi;
	onRetryAccess: () => void;
	orgId: string;
	stepUp: ReturnType<typeof useStepUp>;
}) {
	const tl = useLiteralMessages();
	const noteId = useId();
	const queryClient = useQueryClient();
	const openSettings = useSettingsDialog((state) => state.openSettings);
	const [confirmOpen, setConfirmOpen] = useState(false);
	const [saving, setSaving] = useState(false);
	const [saveError, setSaveError] = useState<unknown>(null);
	const queryKey = ["workspace-access-requirements", orgId];
	const requirements = useQuery({
		queryKey,
		queryFn: () => api.readRequirements(orgId),
	});

	const save = async (requireMfa: boolean) => {
		setSaveError(null);
		setSaving(true);
		try {
			// `null`: the step-up prompt was dismissed and nothing was sent.
			const saved = await stepUp.guard("org.members", () =>
				api.save(orgId, requireMfa)
			);
			if (saved) {
				queryClient.setQueryData(queryKey, { requireMfa: saved.requireMfa });
			}
		} catch (error) {
			setSaveError(error);
		} finally {
			setSaving(false);
			await queryClient.invalidateQueries({ queryKey });
			await queryClient.invalidateQueries({
				queryKey: ["workspace-members-without-two-step", orgId],
			});
		}
	};

	const section = (body: ReactNode) => (
		<SettingsSection
			caption={
				<CaptionInfo
					detail={
						"The server enforces it on every device and on the web console."
					}
				>
					{"How members sign in to this workspace."}
				</CaptionInfo>
			}
			title="Sign-in security"
		>
			<SettingsGroup>{body}</SettingsGroup>
		</SettingsSection>
	);

	if (requirements.isError) {
		const code =
			requirements.error instanceof OrgSecurityRequestError
				? requirements.error.code
				: null;
		if (code === "org_mfa_required" || code === "org_mfa_session_required") {
			// The policy itself refused this read: the member is locked out until
			// they meet it, so say how instead of offering a retry that cannot work.
			return section(
				<SettingsItem
					actions={
						code === "org_mfa_required" ? (
							<Button
								onClick={() => openSettings("account")}
								size="sm"
								variant="outline"
							>
								Set up two-step sign-in
							</Button>
						) : null
					}
					description={
						code === "org_mfa_required"
							? tl(
									"Add an authenticator app or a passkey to your account to use this workspace again."
								)
							: tl(
									"Sign in again with your authenticator app or a passkey to use this workspace again."
								)
					}
					title={
						<span role="alert">This workspace requires two-step sign-in</span>
					}
				/>
			);
		}
		return section(
			<LoadErrorRow
				detail={requirements.error.message}
				message="Couldn’t load the sign-in requirement."
				onRetry={() => void requirements.refetch()}
				retryLabel="Retry sign-in requirement"
			/>
		);
	}

	if (requirements.data === undefined || access === "pending") {
		return section(
			<SettingsItem
				actions={<Skeleton className="h-5 w-11 rounded-full" />}
				title="Require two-step sign-in"
			/>
		);
	}

	const requireMfa = requirements.data.requireMfa;
	const canManage = access === "manage";
	const failure = saveError ? saveFailureCopy(tl, saveError) : null;
	return section(
		<>
			<SettingsItem
				actions={
					<span className="flex items-center gap-2">
						{saving ? (
							<span
								aria-live="polite"
								className="text-muted-foreground text-xs"
							>
								Saving…
							</span>
						) : null}
						<Switch
							aria-busy={saving}
							aria-describedby={access === "view" ? noteId : undefined}
							aria-label="Require two-step sign-in"
							checked={requireMfa}
							disabled={!canManage || saving}
							onCheckedChange={(checked) => {
								if (checked) {
									setSaveError(null);
									setConfirmOpen(true);
									return;
								}
								void save(false);
							}}
						/>
					</span>
				}
				description={
					<>
						{requireMfa
							? tl(
									"Members need an authenticator app or a passkey to use this workspace."
								)
							: tl(
									"When on, members without an authenticator app or a passkey are blocked from this workspace until they add one."
								)}
						{access === "view" ? (
							<span className="mt-1 block" id={noteId}>
								{tl("Only owners and admins can change this.")}
							</span>
						) : null}
					</>
				}
				title="Require two-step sign-in"
			>
				{failure ? (
					<div className="mt-2 flex flex-wrap items-center justify-between gap-2">
						<p
							className="text-status-destructive text-xs"
							role="alert"
							title={saveError instanceof Error ? saveError.message : undefined}
						>
							{failure.message}
						</p>
						{failure.offerSetUp ? (
							<Button
								onClick={() => openSettings("account")}
								size="sm"
								variant="outline"
							>
								Set up two-step sign-in
							</Button>
						) : null}
					</div>
				) : null}
			</SettingsItem>
			{access === "unknown" ? (
				<LoadErrorRow
					message="Couldn’t check whether you can change this."
					onRetry={onRetryAccess}
					retryLabel="Retry permissions"
				/>
			) : null}
			{canManage ? (
				<RequireTwoStepConfirm
					onConfirm={() => {
						setConfirmOpen(false);
						void save(true);
					}}
					onOpenChange={setConfirmOpen}
					open={confirmOpen}
					orgId={orgId}
					readMembersWithoutTwoStep={api.readMembersWithoutTwoStep}
				/>
			) : null}
		</>
	);
}
