// Build-time identity for /version.json: the commit comes from the environment
// or the checkout's .git files (no git binary in the Docker build), and the
// build id stays the same for every config load in one build.

import { afterEach, describe, expect, test } from "bun:test";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	DEPLOY_COMMIT_FILE,
	deployBuildEnv,
	findGitDir,
	findStampedCommit,
	readGitCommit,
	resolveBuildCommit,
} from "./deploy-build-id.mjs";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const OTHER_SHA = "fedcba9876543210fedcba9876543210fedcba98";

const roots: string[] = [];

function checkout(files: Record<string, string>): string {
	const root = mkdtempSync(join(tmpdir(), "ryu-deploy-build-"));
	roots.push(root);
	for (const [path, content] of Object.entries(files)) {
		const full = join(root, path);
		mkdirSync(join(full, ".."), { recursive: true });
		writeFileSync(full, content);
	}
	mkdirSync(join(root, "apps", "web"), { recursive: true });
	return root;
}

afterEach(() => {
	for (const root of roots.splice(0)) {
		rmSync(root, { force: true, recursive: true });
	}
});

describe("readGitCommit", () => {
	test("follows HEAD to a loose branch ref", () => {
		const root = checkout({
			".git/HEAD": "ref: refs/heads/main\n",
			".git/refs/heads/main": `${SHA}\n`,
		});
		expect(readGitCommit(join(root, ".git"))).toBe(SHA);
	});

	test("falls back to packed-refs when the branch is packed", () => {
		const root = checkout({
			".git/HEAD": "ref: refs/heads/main\n",
			".git/packed-refs": `# pack-refs with: peeled fully-peeled sorted\n${OTHER_SHA} refs/remotes/origin/dev\n${SHA} refs/heads/main\n`,
		});
		expect(readGitCommit(join(root, ".git"))).toBe(SHA);
	});

	test("reads a detached HEAD directly", () => {
		const root = checkout({ ".git/HEAD": `${SHA}\n` });
		expect(readGitCommit(join(root, ".git"))).toBe(SHA);
	});

	test("is null when the branch cannot be resolved", () => {
		const root = checkout({ ".git/HEAD": "ref: refs/heads/missing\n" });
		expect(readGitCommit(join(root, ".git"))).toBeNull();
	});
});

describe("findGitDir", () => {
	test("walks up from an app directory to the checkout root", () => {
		const root = checkout({ ".git/HEAD": `${SHA}\n` });
		expect(findGitDir(join(root, "apps", "web"))).toBe(join(root, ".git"));
	});

	test("follows a .git file that points at the real git directory", () => {
		const root = checkout({
			".git": "gitdir: ../real-git\n",
		});
		expect(findGitDir(join(root, "apps", "web"))).toBe(
			join(root, "..", "real-git")
		);
	});
});

describe("resolveBuildCommit", () => {
	test("prefers a full commit from the environment", () => {
		const root = checkout({ ".git/HEAD": `${SHA}\n` });
		expect(
			resolveBuildCommit(
				{ SOURCE_COMMIT: OTHER_SHA.toUpperCase() },
				join(root, "apps", "web")
			)
		).toBe(OTHER_SHA);
	});

	test("ignores a malformed environment value and reads the checkout", () => {
		const root = checkout({ ".git/HEAD": `${SHA}\n` });
		expect(
			resolveBuildCommit(
				{ NEXT_PUBLIC_GIT_COMMIT: "main" },
				join(root, "apps", "web")
			)
		).toBe(SHA);
	});

	test("reads the commit git archive stamped when there is no .git", () => {
		const root = checkout({
			".deploy-commit": `# stamped by git archive\n${SHA}\n`,
		});
		expect(resolveBuildCommit({}, join(root, "apps", "web"))).toBe(SHA);
	});

	test("ignores the unsubstituted placeholder of a plain checkout", () => {
		const root = checkout({
			".deploy-commit": `# stamped by git archive\n$Format:%H$\n`,
		});
		expect(resolveBuildCommit({}, join(root, "apps", "web"))).toBeNull();
	});

	test("prefers the checkout's HEAD over a stamp", () => {
		const root = checkout({
			".deploy-commit": `${OTHER_SHA}\n`,
			".git/HEAD": `${SHA}\n`,
		});
		expect(resolveBuildCommit({}, join(root, "apps", "web"))).toBe(SHA);
	});
});

describe("findStampedCommit", () => {
	test("walks up from an app directory to the stamp", () => {
		const root = checkout({ ".deploy-commit": `${SHA.toUpperCase()}\n` });
		expect(findStampedCommit(join(root, "apps", "web"))).toBe(SHA);
	});

	test("is wired for git archive at the repository root", () => {
		const repo = fileURLToPath(new URL("../../../../", import.meta.url));
		const stamp = readFileSync(join(repo, DEPLOY_COMMIT_FILE), "utf8");
		// A checkout holds the placeholder; a `git archive` (the build pool) already
		// carries the substituted commit.
		expect(stamp).toMatch(/^(\$Format:%H\$|[0-9a-f]{40})$/m);
		const attributes = readFileSync(join(repo, ".gitattributes"), "utf8");
		expect(attributes).toMatch(/^\/\.deploy-commit\s+export-subst$/m);
	});
});

describe("deployBuildEnv", () => {
	test("derives the build id from the commit and build time", () => {
		const root = checkout({ ".git/HEAD": `${SHA}\n` });
		const env: Record<string, string | undefined> = {};
		const built = Date.UTC(2026, 11, 12, 1, 0, 0);
		const result = deployBuildEnv(env, join(root, "apps", "web"), () => built);
		expect(result).toEqual({
			NEXT_PUBLIC_RYU_BUILD_COMMIT: SHA,
			NEXT_PUBLIC_RYU_BUILD_ID: `${SHA.slice(0, 12)}-${built.toString(36)}`,
			NEXT_PUBLIC_RYU_BUILT_AT: "2026-12-12T01:00:00.000Z",
		});
	});

	test("keeps one id for every config load in the same build", () => {
		const root = checkout({ ".git/HEAD": `${SHA}\n` });
		const env: Record<string, string | undefined> = {};
		const cwd = join(root, "apps", "web");
		const first = deployBuildEnv(env, cwd, () => 1000);
		const second = deployBuildEnv(env, cwd, () => 999_999);
		expect(second).toEqual(first);
	});

	test("labels a build outside a checkout as local", () => {
		const root = mkdtempSync(join(tmpdir(), "ryu-deploy-nogit-"));
		roots.push(root);
		const result = deployBuildEnv({}, root, () => 0);
		expect(result.NEXT_PUBLIC_RYU_BUILD_COMMIT).toBe("");
		expect(result.NEXT_PUBLIC_RYU_BUILD_ID).toBe("local-0");
	});
});
