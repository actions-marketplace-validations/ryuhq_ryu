export function findGitDir(start: string): string | null;
export function readGitCommit(gitDir: string): string | null;
export const DEPLOY_COMMIT_FILE: ".deploy-commit";
export function findStampedCommit(start: string): string | null;
export function resolveBuildCommit(
	env: Record<string, string | undefined>,
	cwd: string
): string | null;
export function deployBuildEnv(
	env?: Record<string, string | undefined>,
	cwd?: string,
	now?: () => number
): {
	NEXT_PUBLIC_RYU_BUILD_COMMIT: string;
	NEXT_PUBLIC_RYU_BUILD_ID: string;
	NEXT_PUBLIC_RYU_BUILT_AT: string;
};
