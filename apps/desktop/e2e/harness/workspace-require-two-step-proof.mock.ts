// A fake control plane for the workspace "Require two-step sign-in" proof
// (`workspace-require-two-step-proof.tsx`).
//
// It answers the two organization routes the switch talks to, in the page
// itself, so the real desktop API client runs unchanged against it:
// `GET .../orgs/:orgId/access-requirements`, and `GET` / `PUT
// .../orgs/:orgId/security-settings`. It keeps the stored value and records
// every call, which is what the spec asserts on: a picture cannot show that
// nothing was saved.
//
// The scenario comes from the page URL:
//   ?role=admin|member     whether the caller holds `access.manage`
//   ?on=1                  the policy is already on
//   ?theme=dark

export interface ProofRequest {
	body: string | null;
	method: string;
	path: string;
}

const query = new URLSearchParams(window.location.search);

export const scenario = {
	dark: query.get("theme") === "dark",
	role: query.get("role") === "member" ? "member" : "admin",
};

export const ORG_ID = "6650aa11bb22cc33dd44ee55";

let requireMfa = query.get("on") === "1";
const requests: ProofRequest[] = [];

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
		status,
	});

function answer(method: string, path: string, body: string | null): Response {
	const base = `/api/control-plane/orgs/${ORG_ID}`;
	if (method === "GET" && path === `${base}/access-requirements`) {
		return json({ requireMfa });
	}
	if (path === `${base}/security-settings`) {
		// The server's own rule: only `access.manage` holders see or change it.
		if (scenario.role !== "admin") {
			return new Response("forbidden", { status: 403 });
		}
		if (method === "GET") {
			return json({ membersWithoutMfaTotal: 3, requireMfa });
		}
		if (method === "PUT") {
			const parsed: unknown = JSON.parse(body ?? "{}");
			if (
				parsed &&
				typeof parsed === "object" &&
				"requireMfa" in parsed &&
				typeof parsed.requireMfa === "boolean"
			) {
				requireMfa = parsed.requireMfa;
				return json({ requireMfa });
			}
			return json({ code: "invalid_body", error: "invalid body" }, 400);
		}
	}
	return new Response("not part of this proof", { status: 404 });
}

window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
	const url = new URL(
		input instanceof Request ? input.url : String(input),
		window.location.origin
	);
	const method = (
		init?.method ?? (input instanceof Request ? input.method : "GET")
	).toUpperCase();
	const body = typeof init?.body === "string" ? init.body : null;
	requests.push({ body, method, path: url.pathname });
	return Promise.resolve(answer(method, url.pathname, body));
};

declare global {
	interface Window {
		__twoStepProof?: {
			requests: () => ProofRequest[];
			stored: () => boolean;
		};
	}
}

window.__twoStepProof = {
	requests: () => requests.map((request) => ({ ...request })),
	stored: () => requireMfa,
};
