// Build-time identity for `/version.json` (see deploy-version.ts). Plain ESM so
// both Next configs can import it: apps/web's next.config.ts and apps/fumadocs'
// next.config.mjs. It reads the commit from the environment or straight from
// the checkout's .git files, because the Docker build images carry no git
// binary.

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const FULL_COMMIT = /^[0-9a-f]{40}$/;
const COMMIT_ENV_NAMES = [
	"NEXT_PUBLIC_GIT_COMMIT",
	"SOURCE_COMMIT",
	"GITHUB_SHA",
];

function readText(path) {
	try {
		return readFileSync(path, "utf8");
	} catch {
		return null;
	}
}

/** The git directory for `start` or one of its parents, or null. */
export function findGitDir(start) {
	let dir = resolve(start);
	for (;;) {
		const candidate = join(dir, ".git");
		if (existsSync(candidate)) {
			if (statSync(candidate).isDirectory()) {
				return candidate;
			}
			// A `.git` file points at the real directory (`gitdir: <path>`).
			const pointer = /^gitdir:\s*(.+)$/m.exec(readText(candidate) ?? "");
			return pointer ? resolve(dir, pointer[1].trim()) : null;
		}
		const parent = dirname(dir);
		if (parent === dir) {
			return null;
		}
		dir = parent;
	}
}

/** The commit HEAD points at, read from the git files; null when unknown. */
export function readGitCommit(gitDir) {
	const head = readText(join(gitDir, "HEAD"))?.trim();
	if (!head) {
		return null;
	}
	if (FULL_COMMIT.test(head)) {
		return head;
	}
	const ref = /^ref:\s*(\S+)$/.exec(head)?.[1];
	if (!ref) {
		return null;
	}
	const loose = readText(join(gitDir, ref))?.trim();
	if (loose && FULL_COMMIT.test(loose)) {
		return loose;
	}
	const packed = readText(join(gitDir, "packed-refs")) ?? "";
	for (const line of packed.split("\n")) {
		const [sha, name] = line.trim().split(" ");
		if (name === ref && FULL_COMMIT.test(sha ?? "")) {
			return sha;
		}
	}
	return null;
}

/*
 * The repository-root `.deploy-commit` file holds `$Format:%H$`, and
 * .gitattributes marks it `export-subst`, so `git archive` writes the archived
 * commit into it. The production image builds from such an archive, which has
 * no .git directory to read. In a checkout the placeholder is left as is and
 * matches nothing.
 */
export const DEPLOY_COMMIT_FILE = ".deploy-commit";

/** The commit stamped into `.deploy-commit` in `start` or a parent, or null. */
export function findStampedCommit(start) {
	let dir = resolve(start);
	for (;;) {
		const text = readText(join(dir, DEPLOY_COMMIT_FILE));
		if (text !== null) {
			for (const line of text.split("\n")) {
				const value = line.trim().toLowerCase();
				if (FULL_COMMIT.test(value)) {
					return value;
				}
			}
			return null;
		}
		const parent = dirname(dir);
		if (parent === dir) {
			return null;
		}
		dir = parent;
	}
}

/**
 * The commit being built: from the environment, else from the checkout, else
 * from the commit `git archive` stamped into `.deploy-commit`.
 */
export function resolveBuildCommit(env, cwd) {
	for (const name of COMMIT_ENV_NAMES) {
		const value = env[name]?.trim().toLowerCase();
		if (value && FULL_COMMIT.test(value)) {
			return value;
		}
	}
	const gitDir = findGitDir(cwd);
	const fromGit = gitDir ? readGitCommit(gitDir) : null;
	return fromGit ?? findStampedCommit(cwd);
}

/**
 * The build's identity, inlined into the bundle through Next's `env` config.
 * The id and time are kept in `env`, so every worker that loads the config
 * again during the same build agrees on them.
 */
export function deployBuildEnv(
	env = process.env,
	cwd = process.cwd(),
	now = Date.now
) {
	const commit = resolveBuildCommit(env, cwd);
	if (!env.RYU_DEPLOY_BUILT_AT) {
		env.RYU_DEPLOY_BUILT_AT = new Date(now()).toISOString();
	}
	if (!env.RYU_DEPLOY_BUILD_ID) {
		const stamp = Date.parse(env.RYU_DEPLOY_BUILT_AT).toString(36);
		const prefix = commit ? commit.slice(0, 12) : "local";
		env.RYU_DEPLOY_BUILD_ID = `${prefix}-${stamp}`;
	}
	return {
		NEXT_PUBLIC_RYU_BUILD_ID: env.RYU_DEPLOY_BUILD_ID,
		NEXT_PUBLIC_RYU_BUILD_COMMIT: commit ?? "",
		NEXT_PUBLIC_RYU_BUILT_AT: env.RYU_DEPLOY_BUILT_AT,
	};
}
