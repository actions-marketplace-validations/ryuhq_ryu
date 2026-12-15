// apps/desktop/src/lib/api/org-security.ts
//
// The organization's "require two-step sign-in" policy, on the same
// control-plane routes as the web console's security page:
//
//   GET /api/control-plane/orgs/:orgId/access-requirements -> { requireMfa } (any member)
//   GET /api/control-plane/orgs/:orgId/security-settings   -> admin view (access.manage)
//   PUT /api/control-plane/orgs/:orgId/security-settings   -> { requireMfa } (access.manage, step-up)
//
// The server decides who may change the policy and enforces it on every org
// route; the desktop only shows it. Failures keep the server's `code` (for
// example `org_mfa_self_lockout`) so the settings row can say what to do.

import { z } from "zod";
import { BACKEND_URL, getActiveToken } from "@/lib/auth-client.ts";

const BASE = `${BACKEND_URL.replace(/\/$/, "")}/api/control-plane`;

/** A refused or failed control-plane request, with the server's reason. */
export class OrgSecurityRequestError extends Error {
	readonly code: string | null;
	readonly status: number;

	constructor(status: number, code: string | null, message: string) {
		super(message);
		this.name = "OrgSecurityRequestError";
		this.code = code;
		this.status = status;
	}
}

const errorBodySchema = z.object({
	code: z.string().optional(),
	error: z.string().optional(),
	message: z.string().optional(),
});

const requirementsSchema = z.object({ requireMfa: z.boolean() });
const adminSettingsSchema = z.object({
	membersWithoutMfaTotal: z.number().int().nonnegative(),
});

function authHeaders(): Record<string, string> {
	let token: string | null = null;
	try {
		token = getActiveToken();
	} catch {
		// Unreadable storage reads as signed out; the server answers 401.
	}
	return token ? { Authorization: `Bearer ${token}` } : {};
}

/** The server's reason for a failed response: a JSON body or plain text. */
async function failure(response: Response): Promise<OrgSecurityRequestError> {
	const text = await response.text().catch(() => "");
	let code: string | null = null;
	let message = text.trim();
	try {
		const parsed = errorBodySchema.safeParse(JSON.parse(text));
		if (parsed.success) {
			code = parsed.data.code ?? null;
			message = parsed.data.error ?? parsed.data.message ?? message;
		}
	} catch {
		// A plain-text refusal (Hono's HTTPException) keeps its text.
	}
	return new OrgSecurityRequestError(
		response.status,
		code,
		message || `Request failed: ${response.status}`
	);
}

async function call<T>(
	path: string,
	schema: z.ZodType<T>,
	init: { body?: string; method?: "GET" | "PUT" } = {}
): Promise<T> {
	const headers = authHeaders();
	if (init.body !== undefined) {
		headers["Content-Type"] = "application/json";
	}
	const response = await fetch(`${BASE}${path}`, {
		body: init.body,
		headers,
		method: init.method ?? "GET",
	});
	if (!response.ok) {
		throw await failure(response);
	}
	return schema.parse(await response.json());
}

const orgPath = (orgId: string, rest: string) =>
	`/orgs/${encodeURIComponent(orgId)}/${rest}`;

/** Whether the organization requires two-step sign-in. Any member may read it. */
export async function fetchAccessRequirements(
	orgId: string
): Promise<{ requireMfa: boolean }> {
	return await call(orgPath(orgId, "access-requirements"), requirementsSchema);
}

/** How many members have no second factor yet (owners and admins only). */
export async function fetchMembersWithoutTwoStepCount(
	orgId: string
): Promise<number> {
	const settings = await call(
		orgPath(orgId, "security-settings"),
		adminSettingsSchema
	);
	return settings.membersWithoutMfaTotal;
}

/**
 * Turn the policy on or off. The server refuses a caller without
 * `access.manage`, asks for step-up, and refuses to turn it on for an admin
 * who has no second factor (409 `org_mfa_self_lockout`) or whose session did
 * not use one (409 `org_mfa_session_lockout`).
 */
export async function saveRequireTwoStep(
	orgId: string,
	requireMfa: boolean
): Promise<{ requireMfa: boolean }> {
	return await call(orgPath(orgId, "security-settings"), requirementsSchema, {
		body: JSON.stringify({ requireMfa }),
		method: "PUT",
	});
}
