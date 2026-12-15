// Proof page for the workspace "Require two-step sign-in" switch.
//
// It mounts the REAL row from workspace settings (`WorkspaceRequireTwoStep`)
// with its real control-plane client; only the server is fake (see
// `workspace-require-two-step-proof.mock.ts`), and it records every call.
//
// What stands in for the rest: the caller's permission (`?role=`), which the
// live settings page reads from `/control-plane/me/permissions`, and the
// step-up prompt, which here passes straight through to the save so the proof
// shows the save itself. The step-up and server refusals are covered by the
// unit tests beside the component and by the packages/api route tests.

import { I18nProvider } from "@ryu/i18n/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { WorkspaceRequireTwoStep } from "../../src/components/gateway/WorkspaceSection-require-two-step.tsx";
import type { useStepUp } from "../../src/components/StepUpDialog.tsx";
// The fake server replaces `fetch` when its module is evaluated, before this
// page renders anything; no module here calls `fetch` on import.
import { ORG_ID, scenario } from "./workspace-require-two-step-proof.mock.ts";
import "../../src/index.css";

// Dialogs render in a portal on <body>, so the theme goes on the root element.
document.documentElement.classList.toggle("dark", scenario.dark);

const queryClient = new QueryClient({
	defaultOptions: { queries: { retry: false } },
});

const passThroughStepUp: ReturnType<typeof useStepUp> = {
	dialog: <></>,
	guard: async (_scope, action) => await action(),
	prompt: () => Promise.resolve(true),
};

function WorkspaceSettings() {
	return (
		<main
			className="min-h-screen bg-background p-4 text-foreground sm:p-8"
			data-testid="two-step-proof"
		>
			<div className="mx-auto flex max-w-2xl flex-col gap-6">
				<h1 className="font-semibold text-lg">Workspace</h1>
				<WorkspaceRequireTwoStep
					access={scenario.role === "admin" ? "manage" : "view"}
					onRetryAccess={() => undefined}
					orgId={ORG_ID}
					stepUp={passThroughStepUp}
				/>
			</div>
		</main>
	);
}

const root = document.getElementById("root");
if (!root) {
	throw new Error("The two-step sign-in proof has no root element.");
}
createRoot(root).render(
	<QueryClientProvider client={queryClient}>
		<I18nProvider initialPackId={null}>
			<WorkspaceSettings />
		</I18nProvider>
	</QueryClientProvider>
);
