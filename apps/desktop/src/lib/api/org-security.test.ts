// The require two-step sign-in client is a contract with the control-plane
// routes in `packages/api/src/routers/org-admin-security-settings.ts` and
// `org-admin-access-requirements.ts`: the same paths, the PUT body the web
// console sends, and the server's refusal codes kept for the settings row.
import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
localStorage.setItem("ryu_session_token", "org-security-session");

const {
	fetchAccessRequirements,
	fetchMembersWithoutTwoStepCount,
	OrgSecurityRequestError,
	saveRequireTwoStep,
} = await import("./org-security.ts");

interface Call {
	authorization: string | null;
	body: string | null;
	method: string;
	path: string;
}

const nativeFetch = globalThis.fetch;
let calls: Call[] = [];
let reply: () => Response = () => Response.json({});

beforeEach(() => {
	calls = [];
	globalThis.fetch = Object.assign(
		async (input: RequestInfo | URL, init?: RequestInit) => {
			const headers = new Headers(init?.headers);
			calls.push({
				authorization: headers.get("authorization"),
				body: typeof init?.body === "string" ? init.body : null,
				method: init?.method ?? "GET",
				path: new URL(String(input)).pathname,
			});
			return await Promise.resolve(reply());
		},
		{ preconnect: nativeFetch.preconnect }
	);
});

afterAll(() => {
	globalThis.fetch = nativeFetch;
	localStorage.removeItem("ryu_session_token");
});

describe("require two-step sign-in client", () => {
	it("reads the member view of the policy with the session bearer", async () => {
		reply = () => Response.json({ requireMfa: true });
		expect(await fetchAccessRequirements("org/1")).toEqual({
			requireMfa: true,
		});
		expect(calls).toEqual([
			{
				authorization: "Bearer org-security-session",
				body: null,
				method: "GET",
				path: "/api/control-plane/orgs/org%2F1/access-requirements",
			},
		]);
	});

	it("reads the count of members without a second factor from the admin view", async () => {
		reply = () =>
			Response.json({ membersWithoutMfaTotal: 3, requireMfa: false });
		expect(await fetchMembersWithoutTwoStepCount("org-1")).toBe(3);
		expect(calls[0]?.path).toBe(
			"/api/control-plane/orgs/org-1/security-settings"
		);
	});

	it("saves only the requireMfa field and returns the saved value", async () => {
		reply = () =>
			Response.json({
				ipAllowlist: [],
				oauthMailClientIds: [],
				requireMfa: true,
				sessionMaxAgeMinutes: null,
			});
		expect(await saveRequireTwoStep("org-1", true)).toEqual({
			requireMfa: true,
		});
		expect(calls[0]).toMatchObject({
			body: JSON.stringify({ requireMfa: true }),
			method: "PUT",
			path: "/api/control-plane/orgs/org-1/security-settings",
		});
	});

	it("keeps the server's code and message on a JSON refusal", async () => {
		reply = () =>
			Response.json(
				{
					code: "org_mfa_self_lockout",
					error: "Add an authenticator app or a passkey first.",
				},
				{ status: 409 }
			);
		const error = await saveRequireTwoStep("org-1", true).catch(
			(caught: unknown) => caught
		);
		expect(error).toBeInstanceOf(OrgSecurityRequestError);
		expect(error).toMatchObject({
			code: "org_mfa_self_lockout",
			message: "Add an authenticator app or a passkey first.",
			status: 409,
		});
	});

	it("keeps a plain-text refusal as the message with no code", async () => {
		reply = () =>
			new Response("requires access.manage permission", { status: 403 });
		const error = await saveRequireTwoStep("org-1", true).catch(
			(caught: unknown) => caught
		);
		expect(error).toMatchObject({
			code: null,
			message: "requires access.manage permission",
			status: 403,
		});
	});
});
