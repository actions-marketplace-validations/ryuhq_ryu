import type { StageProductSlug } from "../backgrounds/stage-routes.ts";
import type {
	ProductArchetypeId,
	ProductDocLink,
	ProductFact,
	ProductProfile,
	ProductSource,
} from "./profile-types.ts";
import {
	DEVICES_PROFILE,
	EARLY_ACCESS_FAQ,
	ISLAND_PROFILE,
	MOBILE_PROFILE,
} from "./profiles-preview-surfaces.ts";

/**
 * Product profiles for Compute, Share, Island, Mobile, Devices and Hire
 * (unit preview). Every entry is grounded: each item names its source, and
 * ./profile-grounding.ts checks the file and quote exist. Prices are computed
 * from `PUBLISHED_PRICING`, never typed by hand. What a page needs:
 * `ARCHETYPE_REQUIREMENTS` in ./archetypes.ts and `profileGaps` in ./profiles.ts.
 *
 * Compute, Share and Hire quote the code that defines them: the Desktop
 * exchange preview and its release gate for Compute and Share, and the catalog
 * and service-runtime notes for Hire. Their docs pages left the docs site with
 * the other unshipped surfaces (98cff06261), and Compute and Share are hidden
 * in Desktop for everyone in this release (653b0b8c86), so "Available today"
 * lists only what a visitor can do now. Hire states no price, credit or
 * receipt (it has none). Island, Mobile and Devices live in
 * ./profiles-preview-surfaces.ts.
 */
export const ARCHETYPE = "preview" satisfies ProductArchetypeId;

export const PROFILE_SLUGS = [
	"compute",
	"share",
	"island",
	"mobile",
	"devices",
	"hire",
] as const satisfies readonly StageProductSlug[];

export type ProfileSlug = (typeof PROFILE_SLUGS)[number];

const EXCHANGE_UI = "apps/desktop/src/components/exchange";
const EXCHANGE_SURFACE = `${EXCHANGE_UI}/ComputeShareSurface.tsx`;
const COMPUTE_FINDER = `${EXCHANGE_UI}/ComputeShareSurface-compute-finder.tsx`;
const SHARE_BUILDER = `${EXCHANGE_UI}/ComputeShareSurface-share-builder.tsx`;
const COMPUTE_MCP_CATALOG =
	"packages/blocks/src/web/data/catalog/compute-mcp.tsx";
const HIRE_CATALOG = "packages/blocks/src/web/data/catalog/notify-hire.tsx";

/** Neither exchange surface has a backend, let alone a public API. */
const NO_EXCHANGE_API: ProductFact = {
	label: "Public API",
	value: "None yet",
	source: {
		path: "apps/desktop/src/lib/compute-share-availability.ts",
		quote: "No lease, provider-enrollment, metering or payout backend exists",
	},
};

/** Both exchange pages offer a demo beside early access. */
const BOOK_A_DEMO: ProductSource = {
	path: COMPUTE_MCP_CATALOG,
	quote: "secondaryCta: BOOK_DEMO,",
};

const EXCHANGE_DOCS: readonly ProductDocLink[] = [
	{
		label: "Sandboxing and isolation",
		path: "/docs/security/sandboxing-isolation",
	},
	{
		label: "Nodes, presence, and private networking",
		path: "/docs/core/node-and-presence",
	},
	{
		label: "Ryu products, services, and infra",
		path: "/docs/start-here/architecture/three-products",
	},
];

const COMPUTE_PROFILE: ProductProfile = {
	facts: [
		{
			label: "Workload",
			value: "Any lane, CPU, or GPU",
			source: {
				path: COMPUTE_FINDER,
				quote:
					'{ label: "Any lane", value: "any" }, { label: "CPU", value: "cpu" }, { label: "GPU", value: "gpu" },',
			},
		},
		{
			label: "Lease lengths",
			value: "15 minutes, 1 hour, or 4 hours",
			source: {
				path: COMPUTE_FINDER,
				quote:
					'{ label: "15 minutes", value: "15m" }, { label: "1 hour", value: "1h" }, { label: "4 hours", value: "4h" },',
			},
		},
		NO_EXCHANGE_API,
	],
	status: {
		today: [
			{
				text: "Join early access to hear when it ships.",
				source: EARLY_ACCESS_FAQ,
			},
			{ text: "Book a demo", source: BOOK_A_DEMO },
		],
		planned: [
			{
				text: "Live provider search. Find capacity stays off until the provider network is up.",
				source: {
					path: COMPUTE_FINDER,
					quote: "Provider network is not enabled.",
				},
			},
			{
				text: "Each lease runs in a short-lived, scoped workspace on the host.",
				source: {
					path: EXCHANGE_SURFACE,
					quote:
						"A short-lived workcell, not a login to someone else's machine.",
				},
			},
			{
				text: "The lease owner gets the job result and a receipt for the measured work.",
				source: {
					path: EXCHANGE_SURFACE,
					quote:
						"The final lease receipt carries the measured duration and cost.",
				},
			},
		],
		notPlanned: [
			{
				text: "SSH, VNC, or a login to the provider's machine.",
				source: {
					path: EXCHANGE_SURFACE,
					quote: "The host supplies compute, not access to its machine.",
				},
			},
		],
	},
	docs: EXCHANGE_DOCS,
};

const SHARE_PROFILE: ProductProfile = {
	facts: [
		{
			label: "Offers",
			value: "A compute lane or a hosted agent",
			source: {
				path: SHARE_BUILDER,
				quote:
					'{ label: "Compute lane", value: "compute" }, { label: "Hosted agent", value: "agent" },',
			},
		},
		{
			label: "Schedule",
			value: "When idle, or on a schedule",
			source: {
				path: SHARE_BUILDER,
				quote:
					'{ label: "When idle", value: "idle" }, { label: "On a schedule", value: "schedule" },',
			},
		},
		{
			label: "Active work",
			value: "Protect active work refuses leases",
			source: {
				path: SHARE_BUILDER,
				quote: "Only accept leases when this node is idle.",
			},
		},
		NO_EXCHANGE_API,
	],
	status: {
		today: [
			{
				text: "Join early access to hear when it ships.",
				source: EARLY_ACCESS_FAQ,
			},
			{ text: "Book a demo", source: BOOK_A_DEMO },
		],
		planned: [
			{
				text: "Publish a listing, once enrollment, metering, and payout controls exist.",
				source: {
					path: EXCHANGE_SURFACE,
					quote:
						"This deployment cannot publish a node yet. Provider enrollment, metering, and payout controls must land before sharing goes live.",
				},
			},
			{
				text: "Usage will be metered before a provider payout is released.",
				source: {
					path: EXCHANGE_SURFACE,
					quote: "Usage will be metered before a provider payout is released.",
				},
			},
		],
		notPlanned: [
			{
				text: "Giving a renter your node token or host files.",
				source: {
					path: EXCHANGE_SURFACE,
					quote:
						'{ description: "Never sent to a renter.", title: "Node token" }, { description: "Stay on the provider node.", title: "Host files" },',
				},
			},
			{
				text: "Offering a Ryu-managed node as your own.",
				source: {
					path: SHARE_BUILDER,
					quote:
						"activeNode.managed ? [] : shareOriginsForNode(activeNode, null)",
				},
			},
		],
	},
	docs: EXCHANGE_DOCS,
};

/** What Hire's own page sends a visitor to today. */
const MARKETPLACE_TODAY: ProductSource = {
	path: HIRE_CATALOG,
	quote:
		"Install apps and plugins from the Marketplace and run them in Ryu Desktop.",
};

const HIRE_PROFILE: ProductProfile = {
	facts: [
		{
			label: "Status",
			value: "Not yet available",
			source: {
				path: "packages/blocks/src/web/data/standalone-pricing.ts",
				quote: "there is no self-serve way to start a specialist run today",
			},
		},
		{
			label: "Planned",
			value: "Run one specialist once, with nothing to install",
			source: {
				path: HIRE_CATALOG,
				quote:
					"Bring in a specialist agent for one task, with nothing to install.",
			},
		},
		{
			label: "API or self-hosted service",
			value: "None published",
			source: {
				path: "docs/standalone-services-runtime.md",
				quote: "There is no runtime, API or checkout yet.",
			},
		},
		{
			label: "Use today",
			value: "Ryu Apps in OS or Agent",
			source: {
				path: "apps/fumadocs/content/docs/surfaces/desktop/ryu-os.mdx",
				quote:
					"when you need to operate nodes, models, tools, permissions, and Apps.",
			},
		},
	],
	status: {
		today: [
			{
				text: "Install apps and plugins from the Marketplace and run them in Ryu Desktop.",
				source: MARKETPLACE_TODAY,
			},
			{
				text: "Runs sandboxed, with only the permissions you approved.",
				source: {
					path: "apps/desktop/src/contributions/host/PluginHostPanel.tsx",
					quote: "Runs sandboxed, with only the permissions you approved.",
				},
			},
		],
		planned: [
			{
				text: "Find an agent by the outcome you need, not the runtime it uses.",
				source: {
					path: HIRE_CATALOG,
					quote:
						"Find an agent by the outcome you need, not the runtime it uses.",
				},
			},
			{
				text: "See the connections and context the run asks for before you approve.",
				source: {
					path: HIRE_CATALOG,
					quote:
						"See the connections and context the run asks for before you approve.",
				},
			},
			{
				text: "The agent runs with only the access you approved, then returns the result.",
				source: {
					path: HIRE_CATALOG,
					quote:
						"The agent runs with only the access you approved, then returns the result.",
				},
			},
		],
	},
	docs: [
		{ label: "Apps", path: "/docs/surfaces/desktop/user-guide/apps" },
		{ label: "Agent", path: "/docs/surfaces/desktop/agent" },
		{ label: "Ryu Apps", path: "/docs/extend/develop/extensions/ryu-apps" },
	],
};

export const PROFILES: Partial<Record<ProfileSlug, ProductProfile>> = {
	compute: COMPUTE_PROFILE,
	share: SHARE_PROFILE,
	island: ISLAND_PROFILE,
	mobile: MOBILE_PROFILE,
	devices: DEVICES_PROFILE,
	hire: HIRE_PROFILE,
};
