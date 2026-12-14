// The desktop Sell tab mints a hosted Stripe onboarding link, and the server
// refuses that call without a fresh `billing.payout` step-up. These tests pin
// that <DesktopMarketplaceHost> binds the shared "confirm it's you" prompt to
// that scope, so the button asks for the code instead of toasting the refusal.

import { describe, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import {
	type MarketplaceHost,
	useMarketplaceHost,
} from "@ryu/marketplace/host";
import { startSellerPayouts } from "@ryu/marketplace/sell-tab";
import { renderToStaticMarkup } from "react-dom/server";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}

const calls: string[] = [];
let verified = true;

mock.module("@/src/components/StepUpDialog.tsx", () => ({
	useStepUp: () => ({
		dialog: null,
		guard: async <TValue,>(
			scope: string,
			action: () => Promise<TValue>
		): Promise<TValue | null> => {
			calls.push(`step-up:${scope}`);
			return verified ? await action() : null;
		},
	}),
}));

const { DesktopMarketplaceHost } = await import("./host.tsx");

function readHost(): MarketplaceHost {
	const seen: { host: MarketplaceHost | null } = { host: null };
	function Probe() {
		seen.host = useMarketplaceHost();
		return null;
	}
	renderToStaticMarkup(
		<DesktopMarketplaceHost>
			<Probe />
		</DesktopMarketplaceHost>
	);
	if (!seen.host) {
		throw new Error("DesktopMarketplaceHost did not provide a host");
	}
	return seen.host;
}

function hostedOnboarding(host: MarketplaceHost) {
	return startSellerPayouts({
		guardPayout: host.guardPayout,
		onboard: () => {
			calls.push("onboard");
			return Promise.resolve("https://connect.stripe.test/setup");
		},
		openExternal: (url) => {
			calls.push(`external:${url}`);
		},
		openSellerPayouts: host.openSellerPayouts,
	});
}

describe("DesktopMarketplaceHost seller payouts step-up", () => {
	test("onboarding asks for the billing.payout step-up before minting the link", async () => {
		calls.length = 0;
		verified = true;
		const host = readHost();
		expect(host.openSellerPayouts).toBeUndefined();
		expect(await hostedOnboarding(host)).toBe("hosted");
		expect(calls).toEqual([
			"step-up:billing.payout",
			"onboard",
			"external:https://connect.stripe.test/setup",
		]);
	});

	test("a dismissed step-up leaves onboarding unstarted", async () => {
		calls.length = 0;
		verified = false;
		const host = readHost();
		expect(await hostedOnboarding(host)).toBe("dismissed");
		expect(calls).toEqual(["step-up:billing.payout"]);
	});

	test("purchases keep the billing step-up scope", async () => {
		calls.length = 0;
		verified = true;
		const host = readHost();
		const guardPurchase = host.guardPurchase;
		if (!guardPurchase) {
			throw new Error("DesktopMarketplaceHost did not provide guardPurchase");
		}
		const result = await guardPurchase(() => Promise.resolve("checkout"));
		expect(result).toBe("checkout");
		expect(calls).toEqual(["step-up:billing"]);
	});
});
