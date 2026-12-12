"use client";

import { useLiteralMessages } from "@ryu/i18n/react";
import { Fragment, type ReactNode, useEffect, useState } from "react";
// Imported from the JSX-free asset module, not `./download.tsx`: that page
// module re-exports these constants but would pull the whole download page
// (hero, sections, motion) into every page's footer bundle.
import {
	CHAT_RELEASE_TAG_PREFIX,
	chatReleases,
	GITHUB_REPO,
	loadReleases,
	RELEASES_PAGE,
} from "./download-assets.ts";
import { GitHubStars } from "./github-stars.tsx";
import { GITHUB_SVGL, SvglIcon } from "./svgl-icon.tsx";
import { whenBrowserIdle } from "./when-browser-idle.ts";

const siteVersion = process.env.NEXT_PUBLIC_APP_VERSION;
const gitCommit = process.env.NEXT_PUBLIC_GIT_COMMIT;

function shortSha(sha: string) {
	return sha.length > 7 ? sha.slice(0, 7) : sha;
}

const linkClass =
	"transition-colors hover:text-foreground underline-offset-4 hover:underline";

interface FooterRelease {
	href: string;
	/** "v0.1.0" for the `chat-v0.1.0` tag. */
	version: string;
}

export default function FooterBuildInfo({
	githubStargazersCount,
}: {
	githubStargazersCount?: number | null;
}) {
	const tl = useLiteralMessages();
	// The newest chat app release, the one the download buttons hand out. It
	// stays hidden until the shared release list answers.
	const [latestRelease, setLatestRelease] = useState<FooterRelease | null>(
		null
	);

	// The footer is below the fold and already shows the build version, so the
	// release lookup waits for an idle moment instead of competing with the
	// page's first load.
	useEffect(() => {
		let cancelled = false;
		const cancelIdle = whenBrowserIdle(() => {
			loadReleases()
				.then((releases) => {
					const newest = chatReleases(releases)[0];
					if (!cancelled && newest) {
						setLatestRelease({
							href: newest.html_url || RELEASES_PAGE,
							version: newest.tag_name.replace(CHAT_RELEASE_TAG_PREFIX, "v"),
						});
					}
				})
				.catch(() => {
					// Best-effort; deploy version + commit still render without it.
				});
		});
		return () => {
			cancelled = true;
			cancelIdle();
		};
	}, []);

	const commit = gitCommit ? shortSha(gitCommit) : null;
	const commitUrl = gitCommit
		? `${GITHUB_REPO}/commit/${gitCommit}`
		: GITHUB_REPO;

	const parts: { className?: string; key: string; node: ReactNode }[] = [];
	if (latestRelease) {
		parts.push({
			key: "release",
			node: (
				<a
					className={linkClass}
					href={latestRelease.href}
					rel="noopener noreferrer"
					target="_blank"
				>
					{tl("Release {latestRelease}", {
						latestRelease: latestRelease.version,
					})}
				</a>
			),
		});
	}
	if (siteVersion) {
		parts.push({
			key: "site",
			node: <span>{tl("Site {siteVersion}", { siteVersion })}</span>,
		});
	}
	if (commit) {
		parts.push({
			// The commit hash is build detail; below md it only crowds the line.
			className: "hidden md:inline",
			key: "commit",
			node: (
				<a
					className={linkClass}
					href={commitUrl}
					rel="noopener noreferrer"
					target="_blank"
				>
					{commit}
				</a>
			),
		});
	}

	return (
		<p className="flex flex-wrap items-center gap-2 text-muted-foreground text-sm">
			<a
				aria-label="Ryu on GitHub"
				className="text-muted-foreground transition-colors hover:text-foreground"
				href={GITHUB_REPO}
				rel="noopener noreferrer"
				target="_blank"
			>
				{githubStargazersCount != null && githubStargazersCount > 0 ? (
					<GitHubStars stargazersCount={githubStargazersCount} />
				) : (
					<SvglIcon size={16} spec={GITHUB_SVGL} />
				)}
			</a>
			{parts.map((part, index) => (
				<Fragment key={part.key}>
					{index > 0 ? (
						<span aria-hidden="true" className={part.className}>
							·
						</span>
					) : null}
					{part.className ? (
						<span className={part.className}>{part.node}</span>
					) : (
						part.node
					)}
				</Fragment>
			))}
		</p>
	);
}
