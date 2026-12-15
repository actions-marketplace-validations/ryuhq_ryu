// Proof page for importing an existing agent setup.
//
// It mounts the REAL surfaces: the onboarding migration step
// (`MigrationSetup` inside the onboarding step frame, with the step's own
// title) and the Import agent setup dialog (`ImportSetupDialog`). Both run
// the real detection hook and the real scan and import clients; only the
// node is fake (see `migration-import-proof.mock.ts`), and it records the
// calls it gets.

import { I18nProvider } from "@ryu/i18n/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ImportSetupDialog } from "../../src/components/chat/ImportSetupDialog.tsx";
import { MigrationSetup } from "../../src/components/onboarding/MigrationSetup.tsx";
import { Shell } from "../../src/components/onboarding/OnboardingSetupStep.parts.tsx";
// The fake node replaces `fetch` when its module is evaluated, which is before
// this page renders anything; no desktop module calls `fetch` on import.
import { scenario } from "./migration-import-proof.mock.ts";
import "../../src/index.css";

const target = { token: null, url: window.location.origin, userJwt: null };

const queryClient = new QueryClient({
	defaultOptions: { queries: { retry: false } },
});

function Onboarding() {
	const [moved, setMoved] = useState<string | null>(null);
	return (
		<main
			className="relative min-h-screen bg-background text-foreground"
			data-testid="migration-proof"
		>
			{moved ? (
				<p className="p-6 text-sm" data-testid="moved-on">
					{moved}
				</p>
			) : (
				<Shell
					subtitle="Bring your chats, agents, memory, and skills with you."
					title="Coming from another agent?"
				>
					<MigrationSetup
						onContinue={() => setMoved("continued")}
						onSkip={() => setMoved("skipped")}
						target={target}
					/>
				</Shell>
			)}
		</main>
	);
}

function Dialog() {
	const [open, setOpen] = useState(true);
	return (
		<main
			className="min-h-screen bg-background p-6 text-foreground"
			data-testid="migration-proof"
		>
			<button
				className="rounded-lg border border-border px-3 py-1.5 text-sm"
				data-testid="open-import"
				onClick={() => setOpen(true)}
				type="button"
			>
				Import agent setup…
			</button>
			<ImportSetupDialog onOpenChange={setOpen} open={open} target={target} />
		</main>
	);
}

const root = document.getElementById("root");
if (!root) {
	throw new Error("The migration import proof has no root element.");
}
createRoot(root).render(
	<I18nProvider>
		<ThemeProvider
			attribute="class"
			enableSystem={false}
			forcedTheme={scenario.dark ? "dark" : "light"}
		>
			<QueryClientProvider client={queryClient}>
				{scenario.surface === "dialog" ? <Dialog /> : <Onboarding />}
			</QueryClientProvider>
		</ThemeProvider>
	</I18nProvider>
);
