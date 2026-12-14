#!/usr/bin/env node
// scripts/release/update-recovery.mjs
//
// THE SUPERVISED-RECOVERY DECLARATION EVERY DESKTOP UPDATER FEED MUST CARRY.
//
// The installed desktop refuses an in-app install unless the feed's top-level
// `ryu_recovery` says the candidate build speaks the recovery protocol and IS
// this app (`update_handoff::prepare` in apps/desktop/src-tauri/src/). A feed
// without it makes every in-app update fail with "can't be installed
// automatically", which is what every release up to v0.5.4 shipped.
//
// The identifier is derived from the same config the build is stamped from, so
// a release never hand-writes it: Ryu takes `tauri.conf.json` through
// `applyProfileIdentity` for the channel its version belongs to (exactly what
// channel-brand.mjs does before bundling), and Ryu Bot takes the identifier of
// `tauri.bot.conf.json`, which is never channel-branded.
//
//   node scripts/release/update-recovery.mjs --product ryu --version 0.5.5
//   node scripts/release/update-recovery.mjs --product ryu --version 0.5.5 --stamp latest.json

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { applyProfileIdentity, channelOfVersion } from "./channel-brand.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const TAURI_DIR = resolve(HERE, "..", "..", "apps/desktop/src-tauri");

/** Version of the old-app/new-app handshake `update_recovery.rs` implements. */
export const RECOVERY_PROTOCOL = 1;

const PRODUCT_CONFIGS = {
	ryu: "tauri.conf.json",
	bot: "tauri.bot.conf.json",
};

function readConfig(product, tauriDir) {
	const file = PRODUCT_CONFIGS[product];
	if (!file) {
		throw new Error(`unknown desktop product '${product}' (ryu | bot)`);
	}
	return JSON.parse(readFileSync(join(tauriDir, file), "utf8"));
}

/** Bundle identifier of the build a feed for `product` at `version` serves. */
export function recoveryIdentifier(product, version, tauriDir = TAURI_DIR) {
	const config = readConfig(product, tauriDir);
	if (product === "ryu") {
		applyProfileIdentity(config, channelOfVersion(version));
	}
	if (typeof config.identifier !== "string" || config.identifier === "") {
		throw new Error(`${PRODUCT_CONFIGS[product]} has no identifier`);
	}
	return config.identifier;
}

export function recoveryDeclaration(product, version, tauriDir = TAURI_DIR) {
	return {
		protocol: RECOVERY_PROTOCOL,
		identifier: recoveryIdentifier(product, version, tauriDir),
	};
}

/** Returns `feed` declaring recovery; the version decides the identity. */
export function withRecovery(feed, product, tauriDir = TAURI_DIR) {
	if (typeof feed?.version !== "string" || feed.version === "") {
		throw new Error("updater feed has no version to derive its identity from");
	}
	return {
		...feed,
		ryu_recovery: recoveryDeclaration(product, feed.version, tauriDir),
	};
}

function argValue(argv, flag) {
	const at = argv.indexOf(flag);
	return at === -1 ? undefined : argv[at + 1];
}

function main() {
	const argv = process.argv.slice(2);
	const product = argValue(argv, "--product") ?? "ryu";
	const stampPath = argValue(argv, "--stamp");
	if (stampPath) {
		const feed = JSON.parse(readFileSync(stampPath, "utf8"));
		const stamped = withRecovery(feed, product);
		writeFileSync(stampPath, `${JSON.stringify(stamped, null, 2)}\n`);
		process.stdout.write(
			`update-recovery: ${stampPath} declares ${JSON.stringify(stamped.ryu_recovery)}\n`
		);
		return;
	}
	const version = argValue(argv, "--version");
	if (!version) {
		throw new Error("--version is required unless --stamp names a feed");
	}
	process.stdout.write(
		`${JSON.stringify(recoveryDeclaration(product, version))}\n`
	);
}

if (
	process.argv[1] &&
	resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
) {
	try {
		main();
	} catch (error) {
		process.stderr.write(
			`update-recovery: ${error instanceof Error ? error.message : String(error)}\n`
		);
		process.exit(1);
	}
}
