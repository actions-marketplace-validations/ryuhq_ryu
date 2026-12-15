// Proof page for the engine list of the bot editor.
//
// It mounts the REAL pieces: the desktop hook that owns the list and its one
// install call (`useAgentProviderSetup`), the shared section that renders it
// (`AgentProviderSection` from `@ryu/blocks`), and the editor's own rule for
// when saving is off (`saveBlockedMessage`). Only the node is fake (see
// `agent-provider-list-proof.mock.ts`), and it counts the calls it gets.
//
// What stands in for the rest of the editor: the `chatModel` state and the
// Save button under the list. The live editor shows this section on the
// Behavior tab, under the "Instructions & model" composer.
//
// The page is themed and translated the way the app is. The official catalogs
// load first, as `LanguagePackBridge.tsx` loads them: without them only the
// built-in pack's few words change language and every `tl()` state word of the
// list stays English. The `dark` class goes on `<html>`, where next-themes puts
// it in the app: theme tokens derived on `:root` (the settings card's
// `--grouped-card`) only take their dark values there.

import "@ryu/i18n/official-catalog";
import type { AgentSettingsFormProps } from "@ryu/blocks/desktop/agent-edit-form-types.ts";
import { AgentProviderSection } from "@ryu/blocks/desktop/agent-edit-model-panel.tsx";
import { I18nProvider } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button.tsx";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useMemo, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { useAgentProviderSetup } from "../../src/hooks/useAgentProviderSetup.tsx";
import { saveBlockedMessage } from "../../src/pages/AgentEditPage-options.ts";
import { useNodeStore } from "../../src/store/useNodeStore.ts";
// The fake node replaces `fetch` when its module is evaluated, which is before
// this page renders anything; no desktop module calls `fetch` on import.
import {
	capabilitiesBody,
	fakeNode,
	scenario,
} from "./agent-provider-list-proof.mock.ts";
import "../../src/index.css";

document.documentElement.classList.toggle("dark", scenario.dark);
document.documentElement.style.colorScheme = scenario.dark ? "dark" : "light";

const node = {
	name: "Engine list proof",
	token: null,
	url: window.location.origin,
};
useNodeStore.setState({
	defaultNode: node.name,
	getActiveNode: () => node,
	nodes: [node],
});

const queryClient = new QueryClient({
	defaultOptions: { queries: { retry: false } },
});
// The permission is known from the first render (the hook reads it again on
// mount), so a pick in the spec never races the first answer.
queryClient.setQueryData(
	["plugins", "lifecycle-capabilities", node.url],
	capabilitiesBody
);

function Editor() {
	const roster = useSyncExternalStore(fakeNode.subscribe, fakeNode.getRoster);
	const [chatModel, setChatModel] = useState(scenario.opens);
	const target = useMemo(
		() => ({ token: node.token, url: node.url, userJwt: null }),
		[]
	);
	const setup = useAgentProviderSetup({
		chosenId: chatModel,
		disabled: false,
		onChoose: setChatModel,
		roster,
		target,
	});
	const notAdded =
		Boolean(chatModel) && !roster.some((option) => option.id === chatModel);
	const saveBlock = saveBlockedMessage(
		roster.length,
		notAdded,
		setup.providerSaveBlock
	);
	// SAFETY: the section reads only the engine fields given here; every other
	// editor prop belongs to panels this proof does not mount.
	const props = {
		chatModel,
		chatSlotDisabled: false,
		engineOptions: roster,
		onAddMoreAgentProviders: () => undefined,
		onProviderPick: setup.pickProvider,
		onProviderSetUp: setup.setUpProvider,
		providerRows: setup.providerRows,
		providerStatus: setup.providerStatus,
	} as unknown as AgentSettingsFormProps;
	return (
		<main
			className="min-h-screen bg-background p-4 text-foreground"
			data-testid="provider-proof"
		>
			<div className="mx-auto flex max-w-xl flex-col gap-4">
				<AgentProviderSection props={props} />
				<div className="flex flex-wrap items-center justify-end gap-3">
					<p
						className="min-w-0 flex-1 text-detail text-muted-foreground"
						data-testid="save-block"
					>
						{saveBlock}
					</p>
					<Button
						data-testid="save"
						disabled={roster.length === 0 || notAdded}
						type="button"
					>
						Save
					</Button>
				</div>
			</div>
		</main>
	);
}

const root = document.getElementById("root");
if (!root) {
	throw new Error("The engine list proof has no root element.");
}
createRoot(root).render(
	<QueryClientProvider client={queryClient}>
		<I18nProvider
			initialPackId={scenario.locale ? `official/${scenario.locale}` : null}
		>
			<Editor />
		</I18nProvider>
	</QueryClientProvider>
);
