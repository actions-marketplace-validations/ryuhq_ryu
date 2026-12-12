"use client";

import { InternetIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { LiteralMessage } from "@ryu/i18n/react";
import {
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
} from "@ryu/ui/components/dropdown-menu";
import { cn } from "@ryu/ui/lib/utils";
import { ArrowUpRight, BookOpen, History } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { DOCS_URL } from "./data/resources.tsx";
import {
	type DownloadOS,
	type DownloadState,
	detectDownloadOS,
	loadReleases,
	osName,
	RELEASES_PAGE,
	type Release,
	WEBAPP_URL,
} from "./download.tsx";
import {
	CHAT_INSTALLERS,
	type ChatInstaller,
	chatInstallerOsOrder,
	findChatInstaller,
} from "./download-assets.ts";
import { announceDownloadStarted } from "./download-started.ts";
import { OS_SVGL, SvglIcon } from "./svgl-icon.tsx";

/**
 * One installer row: a direct link to the file when the release list has it,
 * the releases page while the list is loading or GitHub did not answer.
 */
function InstallerItem({
	installer,
	releases,
}: {
	installer: ChatInstaller;
	releases: Release[];
}) {
	const found = findChatInstaller(releases, installer);
	const body = (
		<>
			<SvglIcon spec={OS_SVGL[installer.os]} />
			{osName(installer.os)}
			<span className="ms-auto text-muted-foreground text-xs">
				{found
					? `${installer.extension} · ${found.release.tag_name}`
					: installer.extension}
			</span>
		</>
	);
	if (!found) {
		return (
			<DropdownMenuItem
				render={
					<a href={RELEASES_PAGE} rel="noopener noreferrer" target="_blank" />
				}
			>
				{body}
			</DropdownMenuItem>
		);
	}
	const { asset } = found;
	return (
		<DropdownMenuItem
			onClick={() =>
				announceDownloadStarted({
					arch: null,
					assetName: asset.name,
					href: asset.browser_download_url,
					os: installer.os,
				})
			}
			render={
				<a
					download={asset.name}
					href={asset.browser_download_url}
					rel="noopener noreferrer"
				/>
			}
		>
			{body}
		</DropdownMenuItem>
	);
}

/** What the "Desktop App" header says after the section name. */
export function sectionNote(state: DownloadState, tl: LiteralMessage): string {
	if (state.kind === "ready") {
		return state.servedVersion;
	}
	if (state.kind === "building") {
		return tl("{version} is still building", { version: state.version });
	}
	// "unavailable" and "unknown" are already spelled out on the row itself;
	// repeating them in the header would just be noise.
	return "";
}

function SectionLabel({ children }: { children: React.ReactNode }) {
	return <DropdownMenuLabel>{children}</DropdownMenuLabel>;
}

export function DownloadDropdownContent({
	align = "start",
	className,
	side = "bottom",
	siteOrigin = "",
}: {
	align?: "center" | "end" | "start";
	className?: string;
	side?: "bottom" | "left" | "right" | "top";
	/** Prefix for site-relative links when the menu renders off ryuhq.com
	 * (the docs site passes the main site URL). */
	siteOrigin?: string;
}) {
	const [os, setOs] = useState<DownloadOS | null>(null);
	const [releases, setReleases] = useState<Release[]>([]);

	useEffect(() => {
		setOs(detectDownloadOS());
	}, []);

	useEffect(() => {
		let active = true;
		// Shared across every download menu on the page, see loadReleases().
		loadReleases()
			.then((data) => {
				if (active) {
					setReleases(data);
				}
			})
			.catch(() => {
				// Best-effort; rows still link to the GitHub releases page.
			});
		return () => {
			active = false;
		};
	}, []);

	// The visitor's own OS first; Windows leads with the .exe, the .msi after it.
	const installers = useMemo(
		() =>
			chatInstallerOsOrder(os).flatMap((installerOs) =>
				CHAT_INSTALLERS.filter((installer) => installer.os === installerOs)
			),
		[os]
	);

	return (
		<DropdownMenuContent
			align={align}
			className={cn("min-w-72 max-w-sm", className)}
			side={side}
		>
			<DropdownMenuGroup>
				<DropdownMenuItem
					render={<a href={WEBAPP_URL} rel="noopener noreferrer" />}
				>
					<HugeiconsIcon className="size-4" icon={InternetIcon} />
					Open Web App
				</DropdownMenuItem>
			</DropdownMenuGroup>

			<DropdownMenuSeparator />

			<DropdownMenuGroup>
				<SectionLabel>Desktop App</SectionLabel>
				{installers.map((installer) => (
					<InstallerItem
						installer={installer}
						key={installer.id}
						releases={releases}
					/>
				))}
				<DropdownMenuItem
					render={
						siteOrigin ? (
							<a href={`${siteOrigin}/download`} />
						) : (
							<Link href="/download" />
						)
					}
				>
					<History className="size-4" />
					All downloads
				</DropdownMenuItem>
			</DropdownMenuGroup>

			<DropdownMenuGroup>
				<SectionLabel>Developers</SectionLabel>
				<DropdownMenuItem
					render={
						<a href={DOCS_URL} rel="noopener noreferrer" target="_blank" />
					}
				>
					<BookOpen className="size-4" />
					Documentation
					<ArrowUpRight className="ms-auto size-3.5 text-muted-foreground rtl:-scale-x-100" />
				</DropdownMenuItem>
			</DropdownMenuGroup>
		</DropdownMenuContent>
	);
}
