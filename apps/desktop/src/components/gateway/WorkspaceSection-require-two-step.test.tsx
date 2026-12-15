// The workspace "Require two-step sign-in" switch: who can change it, the
// confirmation before it goes on, the save behind step-up, and what each
// server refusal tells the person. The control-plane calls are a stub; the
// server side of the same contract is tested in packages/api.
import { afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { formatMessage, type MessageValuesInput } from "@ryu/i18n/core";
import type { Root } from "react-dom/client";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import(
	"@tanstack/react-query"
);
const { OrgSecurityRequestError } = await import(
	"@/src/lib/api/org-security.ts"
);
const { WorkspaceRequireTwoStep } = await import(
	"./WorkspaceSection-require-two-step.tsx"
);
const { membersWithoutTwoStepLine } = await import(
	"./WorkspaceSection-require-two-step-confirm.tsx"
);
type Props = Parameters<typeof WorkspaceRequireTwoStep>[0];

let root: Root | undefined;
afterEach(async () => {
	await act(async () => root?.unmount());
	root = undefined;
	document.body.innerHTML = "";
});

async function until(check: () => boolean) {
	for (let i = 0; i < 250; i++) {
		if (check()) {
			return;
		}
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 8));
		});
	}
	throw new Error("Timed out waiting for the condition");
}

const text = () => document.body.textContent ?? "";
const switchEl = () => document.querySelector<HTMLElement>('[role="switch"]');
const button = (label: string) =>
	[...document.querySelectorAll("button")].find(
		(candidate) => candidate.textContent?.trim() === label
	);

function fixture(options: {
	access?: Props["access"];
	guard?: (scope: string, action: () => Promise<unknown>) => Promise<unknown>;
	readRequirements?: () => Promise<{ requireMfa: boolean }>;
	save?: (requireMfa: boolean) => Promise<{ requireMfa: boolean }>;
	stored?: boolean;
}) {
	let stored = options.stored ?? false;
	const saves: boolean[] = [];
	const scopes: string[] = [];
	const api: NonNullable<Props["api"]> = {
		readMembersWithoutTwoStep: () => Promise.resolve(3),
		readRequirements:
			options.readRequirements ??
			(() => Promise.resolve({ requireMfa: stored })),
		save: async (_orgId, requireMfa) => {
			saves.push(requireMfa);
			const saved = options.save
				? await options.save(requireMfa)
				: { requireMfa };
			stored = saved.requireMfa;
			return saved;
		},
	};
	const stepUp: Props["stepUp"] = {
		dialog: <></>,
		guard: (async (scope: string, action: () => Promise<unknown>) => {
			scopes.push(scope);
			return await (options.guard ?? ((_s, run) => run()))(scope, action);
		}) as Props["stepUp"]["guard"],
		prompt: () => Promise.resolve(true),
	};
	return { api, saves, scopes, stepUp };
}

async function render(
	setup: ReturnType<typeof fixture>,
	access: Props["access"] = "manage"
) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	root = createRoot(document.body.appendChild(document.createElement("div")));
	await act(async () =>
		root?.render(
			<QueryClientProvider client={client}>
				<WorkspaceRequireTwoStep
					access={access}
					api={setup.api}
					onRetryAccess={() => undefined}
					orgId="org-1"
					stepUp={setup.stepUp}
				/>
			</QueryClientProvider>
		)
	);
	await until(() => switchEl() !== null || text().includes("requires"));
}

describe("require two-step sign-in switch", () => {
	test("a member sees the server's value read-only, with who can change it", async () => {
		const setup = fixture({ stored: true });
		await render(setup, "view");
		expect(switchEl()?.getAttribute("aria-checked")).toBe("true");
		expect(switchEl()?.hasAttribute("data-disabled")).toBe(true);
		expect(text()).toContain("Only owners and admins can change this.");
		await act(async () => switchEl()?.click());
		expect(setup.saves).toEqual([]);
		expect(text()).not.toContain("Require two-step sign-in?");
	});

	test("an admin confirms before it goes on, then it saves behind step-up", async () => {
		const setup = fixture({});
		await render(setup);
		expect(switchEl()?.getAttribute("aria-checked")).toBe("false");
		await act(async () => switchEl()?.click());
		await until(() =>
			text().includes("3 members do not have two-step sign-in yet.")
		);
		expect(text()).toContain("Require two-step sign-in?");
		expect(setup.saves).toEqual([]);
		await act(async () => button("Require two-step sign-in")?.click());
		await until(() => switchEl()?.getAttribute("aria-checked") === "true");
		expect(setup.saves).toEqual([true]);
		expect(setup.scopes).toEqual(["org.members"]);
		expect(text()).toContain(
			"Members need an authenticator app or a passkey to use this workspace."
		);
	});

	test("cancelling the confirmation saves nothing", async () => {
		const setup = fixture({});
		await render(setup);
		await act(async () => switchEl()?.click());
		await until(() => button("Cancel") !== undefined);
		await act(async () => button("Cancel")?.click());
		await until(() => !text().includes("Require two-step sign-in?"));
		expect(setup.saves).toEqual([]);
		expect(switchEl()?.getAttribute("aria-checked")).toBe("false");
	});

	test("turning it off saves without a confirmation", async () => {
		const setup = fixture({ stored: true });
		await render(setup);
		await act(async () => switchEl()?.click());
		await until(() => switchEl()?.getAttribute("aria-checked") === "false");
		expect(setup.saves).toEqual([false]);
		expect(text()).not.toContain("Require two-step sign-in?");
	});

	test("an admin without two-factor is told to set it up and the switch stays off", async () => {
		const setup = fixture({
			save: () =>
				Promise.reject(
					new OrgSecurityRequestError(
						409,
						"org_mfa_self_lockout",
						"Add an authenticator app or a passkey first."
					)
				),
		});
		await render(setup);
		await act(async () => switchEl()?.click());
		await until(() => button("Require two-step sign-in") !== undefined);
		await act(async () => button("Require two-step sign-in")?.click());
		await until(() => document.querySelector('[role="alert"]') !== null);
		expect(text()).toContain(
			"Add an authenticator app or a passkey to your own account before you turn this on."
		);
		expect(button("Set up two-step sign-in")).toBeDefined();
		expect(switchEl()?.getAttribute("aria-checked")).toBe("false");
	});

	test("a dismissed step-up prompt sends nothing and shows no error", async () => {
		const setup = fixture({ guard: () => Promise.resolve(null) });
		await render(setup);
		await act(async () => switchEl()?.click());
		await until(() => button("Require two-step sign-in") !== undefined);
		await act(async () => button("Require two-step sign-in")?.click());
		await until(() => !text().includes("Require two-step sign-in?"));
		expect(setup.saves).toEqual([]);
		expect(document.querySelector('[role="alert"]')).toBeNull();
		expect(switchEl()?.getAttribute("aria-checked")).toBe("false");
	});

	test("a member the policy blocks is told how to get back in", async () => {
		const setup = fixture({
			readRequirements: () =>
				Promise.reject(
					new OrgSecurityRequestError(
						403,
						"org_mfa_required",
						"This organization requires two-factor authentication."
					)
				),
		});
		await render(setup, "view");
		await until(() =>
			text().includes("This workspace requires two-step sign-in")
		);
		expect(switchEl()).toBeNull();
		expect(button("Set up two-step sign-in")).toBeDefined();
	});
});

describe("members without two-step sign-in line", () => {
	test("reads as one whole sentence per case", () => {
		const tl = (source: string, values?: MessageValuesInput) =>
			formatMessage(source, values ?? {}, "en");
		expect(membersWithoutTwoStepLine(tl, { count: 0, kind: "ready" })).toBe(
			"Every member already has two-step sign-in."
		);
		expect(membersWithoutTwoStepLine(tl, { count: 1, kind: "ready" })).toBe(
			"1 member does not have two-step sign-in yet."
		);
		expect(membersWithoutTwoStepLine(tl, { count: 12, kind: "ready" })).toBe(
			"12 members do not have two-step sign-in yet."
		);
		expect(membersWithoutTwoStepLine(tl, { kind: "error" })).toBe(
			"Couldn’t check which members have two-step sign-in."
		);
	});
});
