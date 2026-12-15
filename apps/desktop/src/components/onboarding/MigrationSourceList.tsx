// The setups a migration surface offers: what detection found sits up front,
// and every other way in (an agent home that was not found, an export
// download, any other folder, an extra importer) waits in one closed
// "Coming from somewhere else?" section. Shared by the onboarding migration
// step and the Import agent setup dialog, which each draw a found setup their
// own way.

import { FolderOpenIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { FoundFirstList } from "@ryu/blocks/desktop/found-first-list.tsx";
import { SvglIcon, type SvglSpec } from "@ryu/blocks/web/svgl-icon.tsx";
import { useLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button.tsx";
import { Spinner } from "@ryu/ui/components/spinner.tsx";
import type { ReactNode } from "react";
import type { MigrationDetection } from "@/src/hooks/useMigrationDetection.ts";
import { otherMigrationSources } from "@/src/lib/agent-migration.ts";
import type { ScanResult } from "@/src/lib/api/import.ts";

/** One more way in, such as an importer for a downloaded archive. */
export interface MigrationExtraOption {
	hint?: string;
	id: string;
	label: string;
	onSelect: () => void;
}

type SourceRow =
	| { kind: "found"; scan: ScanResult }
	| {
			hint?: string;
			id: string;
			kind: "other";
			label: string;
			logo: SvglSpec | null;
			onSelect: () => void;
	  };

function OtherOption({
	disabled,
	row,
}: {
	disabled: boolean;
	row: Extract<SourceRow, { kind: "other" }>;
}) {
	return (
		<button
			className="flex w-full min-w-0 items-center gap-3 rounded-lg px-3.5 py-2 text-start transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
			data-migration-option={row.id}
			disabled={disabled}
			onClick={row.onSelect}
			type="button"
		>
			<span aria-hidden="true" className="flex size-4 shrink-0 items-center">
				{row.logo ? (
					<SvglIcon size={16} spec={row.logo} />
				) : (
					<HugeiconsIcon
						className="size-4 text-muted-foreground"
						icon={FolderOpenIcon}
					/>
				)}
			</span>
			<span className="flex min-w-0 flex-1 flex-col">
				<span className="truncate font-medium text-sm">{row.label}</span>
				{row.hint ? (
					<span className="text-pretty text-detail text-muted-foreground">
						{row.hint}
					</span>
				) : null}
			</span>
		</button>
	);
}

/**
 * What detection is doing: looking, could not read the node (with Retry), or
 * found nothing. Silent once something was found, since the list says so.
 */
export function MigrationDetectionNotice({
	detection,
	disabled,
	foundCount,
}: {
	detection: Pick<MigrationDetection, "retry" | "status">;
	disabled: boolean;
	foundCount: number;
}) {
	const tl = useLiteralMessages();
	if (detection.status === "detecting") {
		return (
			<div
				className="flex items-center gap-2 text-muted-foreground text-sm"
				data-migration-detect="detecting"
				role="status"
			>
				<Spinner className="size-4" />
				Looking for Claude Code, Codex, Cursor, OpenClaw, and Hermes…
			</div>
		);
	}
	if (detection.status === "failed") {
		return (
			<div
				className="flex flex-wrap items-center justify-between gap-2"
				data-migration-detect="failed"
			>
				<p
					className="min-w-0 flex-1 text-sm text-status-destructive"
					role="alert"
				>
					{tl(
						"Couldn't look for existing setups on this node. Choose a folder instead."
					)}
				</p>
				<Button
					disabled={disabled}
					onClick={detection.retry}
					size="sm"
					variant="outline"
				>
					Retry
				</Button>
			</div>
		);
	}
	if (detection.status === "done" && foundCount === 0) {
		return (
			<p className="text-muted-foreground text-sm" data-migration-detect="none">
				No Claude Code, Codex, Cursor, OpenClaw, or Hermes setup was found on
				this node.
			</p>
		);
	}
	return null;
}

export function MigrationSourceList({
	detecting,
	disabled,
	extraOptions = [],
	found,
	onChooseFolder,
	renderFound,
}: {
	/** While detection runs the section stays closed, so it does not open and
	    then snap shut when the first setup turns up. */
	detecting: boolean;
	disabled: boolean;
	extraOptions?: readonly MigrationExtraOption[];
	/** The setups to show up front: detected homes and picked folders. */
	found: readonly ScanResult[];
	/** Opens the node's folder picker. */
	onChooseFolder: () => void;
	renderFound: (scan: ScanResult) => ReactNode;
}) {
	const tl = useLiteralMessages();
	const others: SourceRow[] = [
		...otherMigrationSources(found).map(
			(source): SourceRow => ({
				hint: source.hint,
				id: source.id,
				kind: "other",
				label: source.label,
				logo: source.logo,
				onSelect: onChooseFolder,
			})
		),
		{
			hint: tl(
				"A project folder, or any folder with SOUL.md, MEMORY.md, or skills"
			),
			id: "folder",
			kind: "other",
			label: tl("Choose a folder…"),
			logo: null,
			onSelect: onChooseFolder,
		},
		...extraOptions.map(
			(option): SourceRow => ({ ...option, kind: "other", logo: null })
		),
	];
	return (
		<FoundFirstList<SourceRow>
			ariaLabel={tl("Import agent setup")}
			// Closed whenever something was found; with nothing up front (none
			// found, or the node could not be read) the other ways in are the
			// only way forward, so the shared list opens them.
			defaultOpen={detecting ? false : undefined}
			others={others}
			othersLabel={tl("Coming from somewhere else?")}
			renderRow={(row) =>
				row.kind === "found" ? (
					renderFound(row.scan)
				) : (
					<OtherOption disabled={disabled} row={row} />
				)
			}
			rowKey={(row) => (row.kind === "found" ? row.scan.root : row.id)}
			upFront={found.map((scan): SourceRow => ({ kind: "found", scan }))}
		/>
	);
}
