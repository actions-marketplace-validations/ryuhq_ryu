"use client";

import { useLiteralMessages, useRichLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button";
import PageHeader from "@ryu/ui/components/page-header";
import { StaggerReveal } from "@ryu/ui/components/stagger-reveal";

export interface CheckEmailNotice {
	text: string;
	tone: "error" | "success";
}

export interface CheckEmailScreenProps {
	/** The page moves on by itself once the link is opened in this browser. */
	autoContinue?: boolean;
	/** Seconds before another email may be requested; 0 when it may. */
	cooldownSeconds?: number;
	/** The address the sign-up used. */
	email: string;
	/** The outcome of the last resend, if any. */
	notice?: CheckEmailNotice | null;
	onBackToSignIn?: () => void;
	onResend?: () => void | Promise<void>;
	onUseDifferentEmail?: () => void;
	/** A resend request is in flight. */
	sending?: boolean;
}

const noop = () => {
	// presentational default; the live app injects real handlers
};

/**
 * The step after an email sign-up, presentational. It reads the same for a new
 * address and for one that already has an account: the server answers both
 * alike, so nothing here may say which it was.
 */
export default function CheckEmailScreen({
	autoContinue = false,
	cooldownSeconds = 0,
	email,
	notice = null,
	onBackToSignIn = noop,
	onResend = noop,
	onUseDifferentEmail = noop,
	sending = false,
}: CheckEmailScreenProps) {
	const tl = useLiteralMessages();
	const tlRich = useRichLiteralMessages();
	const coolingDown = cooldownSeconds > 0;

	return (
		<div className="mx-auto flex w-full max-w-md flex-col gap-6">
			{/* Single reveal for the column, see the note in sign-in-form.tsx. */}
			<StaggerReveal>
				<PageHeader
					stagger={false}
					subtitle={tlRich(
						"We sent a link to <email>{email}</email>. Open it to finish signing up.",
						{ email },
						{
							email: (chunks) => (
								<span
									className="break-words font-medium text-foreground"
									data-testid="check-email-address"
								>
									{chunks}
								</span>
							),
						}
					)}
					title="Check your email"
				/>

				<div className="flex flex-col gap-3">
					<Button
						aria-describedby={notice ? "check-email-notice" : undefined}
						className="w-full"
						disabled={sending || coolingDown}
						onClick={() => {
							onResend();
						}}
						size="lg"
						type="button"
					>
						{sending
							? "Sending…"
							: coolingDown
								? tl("Resend in {cooldown}s", {
										cooldown: String(cooldownSeconds),
									})
								: "Resend email"}
					</Button>
					{notice ? (
						<p
							className={
								notice.tone === "error"
									? "text-center text-destructive text-sm"
									: "text-center text-muted-foreground text-sm"
							}
							id="check-email-notice"
							role={notice.tone === "error" ? "alert" : "status"}
						>
							{notice.text}
						</p>
					) : null}
					{autoContinue ? (
						<p className="text-center text-muted-foreground text-sm">
							This page continues on its own once you open the link in this
							browser.
						</p>
					) : null}
				</div>

				<div className="flex flex-col items-center gap-2 text-center">
					<Button
						onClick={onUseDifferentEmail}
						type="button"
						variant="ghost-muted"
					>
						Use a different email
					</Button>
					<Button onClick={onBackToSignIn} type="button" variant="ghost-muted">
						Back to sign in
					</Button>
				</div>
			</StaggerReveal>
		</div>
	);
}
