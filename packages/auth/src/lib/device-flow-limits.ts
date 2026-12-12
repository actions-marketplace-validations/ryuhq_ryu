/**
 * Rate limits on the device authorization flow (RFC 8628): the requesting
 * device's `/device/code` and `/device/token`, and the approving browser's
 * `/device` lookup, Ryu's `/device/info` lookup and `/device/approve` and
 * `/device/deny` decisions.
 *
 * Two layers, both on one-minute windows so no refusal asks for more than a
 * minute:
 *
 * - `DEVICE_FLOW_IP_RULES`, Better Auth `rateLimit.customRules` (per client
 *   IP, every request). These are flood ceilings only. The one for `/device`
 *   replaces the device-authorization plugin's built-in rule, which is 5
 *   lookups per IP per code lifetime (`expiresIn`, 30 minutes by default) and
 *   locked people out for up to 30 minutes after a few sign-ins.
 * - `DEVICE_FLOW_ACCOUNT_RULES`, enforced by `deviceFlowRateLimitPlugin()`
 *   (`device-flow-rate-limit.ts`): a signed-in lookup or decision is counted
 *   per account, a signed-out lookup per client IP, on clock-aligned windows
 *   so a refused retry never pushes the wait further out.
 *
 * Pure data, no imports: `base-options.ts` and the tests read it without the
 * database.
 */

/** A Better Auth rate limit rule: `max` requests per `window` seconds. */
export interface DeviceFlowIpRule {
	max: number;
	window: number;
}

/**
 * Per-IP ceilings, Better Auth `customRules` keys. A Ryu chat or CLI device
 * polls `/device/token` every 5 seconds (12 a minute); the ceiling leaves room
 * for several devices behind one address. Guessing a device code is not a
 * concern there (40 random characters, and Better Auth answers `slow_down` to
 * a code polled faster than its interval).
 */
export const DEVICE_FLOW_IP_RULES = {
	"/device/code": { window: 60, max: 10 },
	"/device/token": { window: 60, max: 120 },
	"/device": { window: 60, max: 120 },
	"/device/info": { window: 60, max: 120 },
	"/device/approve": { window: 60, max: 30 },
	"/device/deny": { window: 60, max: 30 },
} as const satisfies Record<string, DeviceFlowIpRule>;

/** A clock-aligned window rule for `claimIpRequest`. */
export interface DeviceFlowWindowRule {
	max: number;
	windowMs: number;
}

/**
 * Per-account and signed-out limits on the approving side:
 *
 * - `signedInLookup`: `/device` and `/device/info` together, per account. A
 *   signed-in `/device` lookup claims a pending code for that account, so this
 *   is the guessing surface that matters; it is keyed by the account so people
 *   behind one address (an office, a carrier NAT) do not share it.
 * - `signedOutLookup`: the same lookups without a session, per client IP. They
 *   only tell whether a code exists, and nobody needs many.
 * - `decision`: `/device/approve` and `/device/deny`, per account. Both need a
 *   session; a signed-out call is refused by Better Auth itself.
 */
export const DEVICE_FLOW_ACCOUNT_RULES = {
	signedInLookup: { max: 30, windowMs: 60_000 },
	signedOutLookup: { max: 10, windowMs: 60_000 },
	decision: { max: 20, windowMs: 60_000 },
} as const satisfies Record<string, DeviceFlowWindowRule>;
