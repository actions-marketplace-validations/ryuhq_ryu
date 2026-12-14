// scripts/release/update-recovery.test.mjs
//
//   node --test scripts/release/update-recovery.test.mjs
//
// The installed desktop refuses an in-app install unless the feed declares
// `ryu_recovery: { protocol: 1, identifier: <its own identifier> }`. These pin the
// declaration to the protocol the desktop speaks and to the identifiers the
// release configs actually build.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	RECOVERY_PROTOCOL,
	recoveryDeclaration,
	withRecovery,
} from "./update-recovery.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "update-recovery.mjs");
const TAURI_DIR = join(HERE, "..", "..", "apps/desktop/src-tauri");
const HANDOFF = join(TAURI_DIR, "src/update_handoff.rs");

test("the declared protocol is the one the desktop handoff accepts", () => {
	const handoff = readFileSync(HANDOFF, "utf8");
	assert.match(handoff, /raw_json\s*\.get\("ryu_recovery"\)/);
	assert.match(
		handoff,
		new RegExp(`as_u64\\)\\s*!= Some\\(${RECOVERY_PROTOCOL}\\)`)
	);
});

test("a stable Ryu feed declares the stable app identity from tauri.conf.json", () => {
	const config = JSON.parse(
		readFileSync(join(TAURI_DIR, "tauri.conf.json"), "utf8")
	);
	assert.deepEqual(recoveryDeclaration("ryu", "0.5.5"), {
		protocol: 1,
		identifier: config.identifier,
	});
	assert.equal(config.identifier, "ai.amajor.ryu.desktop");
});

test("a channel build's feed declares that channel's branded identity", () => {
	assert.equal(
		recoveryDeclaration("ryu", "0.0.18-nightly.20260802.23").identifier,
		"ai.amajor.ryu.desktop.nightly"
	);
	assert.equal(
		recoveryDeclaration("ryu", "v0.6.0-canary.4").identifier,
		"ai.amajor.ryu.desktop.canary"
	);
});

test("a Bot feed declares the Bot bundle identity, never Ryu's", () => {
	const bot = JSON.parse(
		readFileSync(join(TAURI_DIR, "tauri.bot.conf.json"), "utf8")
	);
	assert.deepEqual(recoveryDeclaration("bot", "0.5.5"), {
		protocol: 1,
		identifier: bot.identifier,
	});
	assert.equal(bot.identifier, "ai.amajor.ryu.bot");
});

test("withRecovery keeps the feed and adds the declaration", () => {
	const feed = { version: "0.5.5", pub_date: "x", platforms: { a: {} } };
	assert.deepEqual(withRecovery(feed, "ryu"), {
		...feed,
		ryu_recovery: { protocol: 1, identifier: "ai.amajor.ryu.desktop" },
	});
	assert.throws(() => withRecovery({ platforms: {} }, "ryu"), /no version/);
	assert.throws(() => recoveryDeclaration("other", "0.5.5"), /unknown/);
});

test("--stamp rewrites a feed file in place", () => {
	const dir = mkdtempSync(join(tmpdir(), "recovery-test-"));
	try {
		const file = join(dir, "latest.json");
		writeFileSync(
			file,
			JSON.stringify({ version: "0.5.5", platforms: { w: { url: "u" } } })
		);
		const result = spawnSync(
			process.execPath,
			[SCRIPT, "--product", "ryu", "--stamp", file],
			{ encoding: "utf8" }
		);
		assert.equal(result.status, 0, result.stderr);
		const feed = JSON.parse(readFileSync(file, "utf8"));
		assert.deepEqual(feed.ryu_recovery, {
			protocol: 1,
			identifier: "ai.amajor.ryu.desktop",
		});
		assert.deepEqual(feed.platforms, { w: { url: "u" } });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
