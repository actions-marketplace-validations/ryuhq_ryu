import { z } from "zod";

/**
 * Where the paid managed nodes (packages/api lib/cloud-provision-*) are made.
 * Every name is optional and the default changes nothing: with
 * `RYU_MANAGED_NODE_BACKEND` unset (or `hetzner`), nodes are made by the
 * direct Hetzner adapter behind `RYU_HETZNER_LIVE`, as before.
 *
 * With `RYU_MANAGED_NODE_BACKEND=alchemy`, new nodes are made through
 * Alchemy's node API instead (the same client, image, tunnel and gateway
 * settings as the free trial in cloud-trial.ts), on the cloud that
 * `RYU_MANAGED_NODE_PROVIDER` names. The switch is the operator's arm for
 * that path: it does not read `RYU_HETZNER_LIVE`, and a missing Alchemy,
 * image, tunnel or gateway setting fails every create closed.
 *
 * test-exempt: an env schema table; its values are read and tested by
 * packages/api src/lib/managed-node-config.test.ts.
 */
export const managedNodesServerEnv = {
	// `hetzner` (default): the direct Hetzner adapter. `alchemy`: Alchemy's
	// node API. Anything else reads as the default.
	RYU_MANAGED_NODE_BACKEND: z.string().optional(),
	// The Alchemy provider a node is made on: `azure` (the Azure credits) or
	// `hetzner`. Unset: Alchemy's default provider (its first configured one).
	RYU_MANAGED_NODE_PROVIDER: z.string().optional(),
	// Azure size of a node whose type has no entry in
	// `RYU_MANAGED_NODE_AZURE_SIZES`. Unset: Standard_B2als_v2 (2 vCPU, 4 GiB,
	// the shape of the included cx23).
	RYU_MANAGED_NODE_AZURE_SIZE: z.string().optional(),
	// Per-type Azure sizes, `type=size` pairs separated by commas, for example
	// `cx33=Standard_B4als_v2,cx43=Standard_B8als_v2`.
	RYU_MANAGED_NODE_AZURE_SIZES: z.string().optional(),
	// Azure region of a new node. Unset: Alchemy's default Azure region.
	RYU_MANAGED_NODE_AZURE_REGION: z.string().optional(),
};
