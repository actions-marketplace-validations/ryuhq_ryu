import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import {
	claimIpRequest,
	type IpLimitResult,
	limitIp,
} from "./client-ip-limit.ts";
import {
	DEVICE_FLOW_ACCOUNT_RULES,
	type DeviceFlowWindowRule,
} from "./device-flow-limits.ts";
import { resolveSessionForHook } from "./step-up-plugin.ts";

// The approving side of the device flow, limited per account when signed in
// and per client IP when not (the rules and the threat model are in
// device-flow-limits.ts). Better Auth's own per-IP ceilings
// (`DEVICE_FLOW_IP_RULES`) run first; this hook runs after them, before the
// endpoint.

export const DEVICE_FLOW_RATE_LIMITED = "DEVICE_FLOW_RATE_LIMITED";

const LOOKUP_PATHS: ReadonlySet<string> = new Set(["/device", "/device/info"]);
const DECISION_PATHS: ReadonlySet<string> = new Set([
	"/device/approve",
	"/device/deny",
]);

interface DeviceFlowLimit {
	/** Who the request is counted against: an account id or a client IP. */
	key: string;
	/** The `RateLimit-Policy` name the refusal reports. */
	policy: string;
	rule: DeviceFlowWindowRule;
	scope: string;
}

/**
 * The limit a device-flow request counts against, or null when none applies:
 * a path this module does not limit, or a signed-out approve or deny (Better
 * Auth refuses it without a session).
 */
export function deviceFlowLimitFor(
	path: string,
	userId: string | null,
	clientIp: () => string
): DeviceFlowLimit | null {
	if (LOOKUP_PATHS.has(path)) {
		return userId
			? {
					key: `account:${userId}`,
					policy: "device-lookup-account",
					rule: DEVICE_FLOW_ACCOUNT_RULES.signedInLookup,
					scope: "device-lookup-account",
				}
			: {
					key: clientIp(),
					policy: "device-lookup-ip",
					rule: DEVICE_FLOW_ACCOUNT_RULES.signedOutLookup,
					scope: "device-lookup-ip",
				};
	}
	if (DECISION_PATHS.has(path) && userId) {
		return {
			key: `account:${userId}`,
			policy: "device-decision-account",
			rule: DEVICE_FLOW_ACCOUNT_RULES.decision,
			scope: "device-decision-account",
		};
	}
	return null;
}

/**
 * The 429 for a refused device-flow request. The wait is in the body and in
 * `Retry-After`; `RateLimit-Policy` and `RateLimit` name this limit, so the
 * server's header pass (apps/server rate-limit-headers.ts) keeps them instead
 * of reporting Better Auth's per-IP ceiling.
 */
export function deviceFlowRefusal(
	retryAfter: number,
	limit: Pick<DeviceFlowLimit, "policy" | "rule">
): APIError {
	const seconds = Math.max(1, Math.ceil(retryAfter));
	const window = Math.ceil(limit.rule.windowMs / 1000);
	return new APIError(
		"TOO_MANY_REQUESTS",
		{
			code: DEVICE_FLOW_RATE_LIMITED,
			message: "Too many attempts. Try again in a minute.",
			retryAfter: seconds,
		},
		{
			RateLimit: `"${limit.policy}";r=0;t=${seconds}`,
			"RateLimit-Policy": `"${limit.policy}";q=${limit.rule.max};w=${window}`,
			"Retry-After": String(seconds),
		}
	);
}

export interface DeviceFlowRateLimitDeps {
	claim?: (
		scope: string,
		key: string,
		rule: DeviceFlowWindowRule,
		now: number
	) => Promise<IpLimitResult>;
	now?: () => number;
}

type DeviceFlowHookContext = Parameters<
	Parameters<typeof createAuthMiddleware>[0]
>[0];

async function sessionUserId(
	ctx: DeviceFlowHookContext
): Promise<string | null> {
	// SAFETY: a Better Auth middleware context carries the session, adapter,
	// option and header projection resolveSessionForHook reads.
	const session = await resolveSessionForHook(
		ctx as unknown as Parameters<typeof resolveSessionForHook>[0]
	);
	return session?.user.id ?? null;
}

/**
 * Per-account limits on the approving side of the device flow, per-IP for a
 * signed-out lookup. Windows are fixed and clock-aligned (`claimIpRequest`),
 * so a refused request is not counted and never moves the wait.
 */
export function deviceFlowRateLimitPlugin(
	deps: DeviceFlowRateLimitDeps = {}
): BetterAuthPlugin {
	const claim = deps.claim ?? claimIpRequest;
	const now = deps.now ?? Date.now;
	return {
		id: "ryu-device-flow-rate-limit",
		hooks: {
			before: [
				{
					matcher: (ctx: { path?: string }) =>
						Boolean(
							ctx.path &&
								(LOOKUP_PATHS.has(ctx.path) || DECISION_PATHS.has(ctx.path))
						),
					handler: createAuthMiddleware(async (ctx) => {
						const source = ctx.request ?? ctx.headers;
						if (!(source && ctx.path)) {
							// A server-side call (auth.api without headers), not a client.
							return;
						}
						const limit = deviceFlowLimitFor(
							ctx.path,
							await sessionUserId(ctx),
							() => limitIp(source, ctx.context.options)
						);
						if (!limit) {
							return;
						}
						const at = now();
						const result = await claim(limit.scope, limit.key, limit.rule, at);
						if (!result.allowed) {
							throw deviceFlowRefusal(result.retryAfter, limit);
						}
					}),
				},
			],
		},
	};
}
