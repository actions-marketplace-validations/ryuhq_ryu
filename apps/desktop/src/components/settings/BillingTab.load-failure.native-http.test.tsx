import { expect, mock, test } from "bun:test";

// The low-balance alert and automatic recharge cards keep their "off" defaults
// when their load fails. A refusal the account explains (403) is expected; any
// other failure is a fault those defaults would hide, so it must be reported.
const reports: { area?: string; error: unknown }[] = [];
const crash = await import("@/src/lib/crash.ts");
mock.module("@/src/lib/crash.ts", () => ({
	...crash,
	reportError: (
		error: unknown,
		context?: { tags?: Record<string, string> }
	) => {
		reports.push({ area: context?.tags?.area, error });
		return null;
	},
}));

const { calls, input, mount, refusals, settle, until } = await import(
	"./BillingTab.native-http.harness.ts"
);

const LOADS = ["/api/credits/alert", "/api/credits/autotopup"];

function billingReports() {
	return reports
		.map((report) => report.area ?? "")
		.filter((area) => area.startsWith("billing-"))
		.sort();
}

function refused(status: number) {
	return LOADS.every((path) =>
		calls.some(
			(call) =>
				call.method === "GET" && call.path === path && call.status === status
		)
	);
}

test("a failed alert or recharge load is reported while the cards keep their defaults", async () => {
	reports.length = 0;
	// A 500 explains nothing. A 503 would not do here: `credits.ts` reads it as
	// "billing is not configured", a refusal the deployment explains.
	refusals.set("GET /api/credits/alert", 500);
	refusals.set("GET /api/credits/autotopup", 500);
	await mount();
	await until(() => refused(500), "card loads were not refused");
	await until(() => billingReports().length >= 2, "load failures not reported");

	expect([...new Set(billingReports())]).toEqual([
		"billing-auto-recharge",
		"billing-low-balance-alert",
	]);
	expect(input("#credit-alert-threshold").value).toBe("5");
});

test("a refusal the account explains is not reported", async () => {
	reports.length = 0;
	refusals.set("GET /api/credits/alert", 403);
	refusals.set("GET /api/credits/autotopup", 403);
	await mount();
	await until(() => refused(403), "card loads were not refused");
	await settle(100);

	expect(billingReports()).toEqual([]);
});
