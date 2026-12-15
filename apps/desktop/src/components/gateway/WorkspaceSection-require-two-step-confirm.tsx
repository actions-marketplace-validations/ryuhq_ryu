import { useLiteralMessages } from "@ryu/i18n/react";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@ryu/ui/components/alert-dialog.tsx";
import { useQuery } from "@tanstack/react-query";

/** A `tl()`-shaped translator. */
type Translate = ReturnType<typeof useLiteralMessages>;

/**
 * How many members turning the policy on would block right now, as whole
 * sentences (an ICU plural) so no number is spliced into a translated fragment.
 */
export function membersWithoutTwoStepLine(
	tl: Translate,
	state:
		| { kind: "error" }
		| { kind: "loading" }
		| { count: number; kind: "ready" }
): string {
	if (state.kind === "loading") {
		return tl("Checking which members have two-step sign-in…");
	}
	if (state.kind === "error") {
		return tl("Couldn’t check which members have two-step sign-in.");
	}
	if (state.count === 0) {
		return tl("Every member already has two-step sign-in.");
	}
	return tl(
		"{count, plural, one {# member does not have two-step sign-in yet.} other {# members do not have two-step sign-in yet.}}",
		{ count: state.count }
	);
}

/**
 * The confirmation before an admin turns the policy on: what happens to whom,
 * with the live count of members it blocks. On phones the shared dialog is a
 * bottom drawer; the explanation scrolls inside it so the drawer stays within
 * half the screen and the buttons stay in reach.
 */
export function RequireTwoStepConfirm({
	onConfirm,
	onOpenChange,
	open,
	orgId,
	readMembersWithoutTwoStep,
}: {
	onConfirm: () => void;
	onOpenChange: (open: boolean) => void;
	open: boolean;
	orgId: string;
	readMembersWithoutTwoStep: (orgId: string) => Promise<number>;
}) {
	const tl = useLiteralMessages();
	const countQuery = useQuery({
		enabled: open,
		queryKey: ["workspace-members-without-two-step", orgId],
		queryFn: () => readMembersWithoutTwoStep(orgId),
	});
	const countLine = membersWithoutTwoStepLine(
		tl,
		countQuery.isError
			? { kind: "error" }
			: countQuery.data === undefined
				? { kind: "loading" }
				: { count: countQuery.data, kind: "ready" }
	);
	return (
		<AlertDialog onOpenChange={onOpenChange} open={open}>
			<AlertDialogContent>
				<div
					className="grid gap-3 overflow-y-auto max-sm:max-h-[calc(50dvh-10rem)]"
					data-testid="require-two-step-confirm-body"
				>
					<AlertDialogHeader>
						<AlertDialogTitle>Require two-step sign-in?</AlertDialogTitle>
						<AlertDialogDescription>
							Everyone in this workspace will need an authenticator app or a
							passkey to use it.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<ul className="grid list-disc gap-1.5 ps-5 text-muted-foreground text-sm">
						<li>
							Members without one are blocked from this workspace on every
							device until they add one.
						</li>
						<li>Members signed in without it have to sign in again with it.</li>
						<li aria-live="polite">{countLine}</li>
					</ul>
				</div>
				<AlertDialogFooter>
					<AlertDialogCancel>Cancel</AlertDialogCancel>
					<AlertDialogAction onClick={onConfirm}>
						Require two-step sign-in
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}
