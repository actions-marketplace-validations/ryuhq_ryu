// apps/desktop/src/components/chat/ImportSetupDialog.tsx
//
// Import agent *setup* into Ryu, the setup-side companion to
// `ImportThreadsDialog` (which imports conversations). The dialog looks for
// Claude Code, Codex, Cursor, OpenClaw, and Hermes on the node as soon as it
// opens and offers each setup it finds for a one-click import or a review;
// every other way in (a source that was not found, an export folder, any other
// folder, a Grok Bot zip) waits in one closed section. A reviewed or picked
// folder opens the item picker (instructions, skills, MCP servers, plugins,
// agents, slash commands, and memories).
//
// Read-only + additive against the source: imports never modify the folder they
// read from.
//
// The import itself runs on the node as an operation. The dialog keeps no
// progress or results of its own: it shows what the node reports, so it can be
// closed while the import runs and shows the same import when it is opened
// again. A node without the operations service still runs the batch inside
// the request, and those results are shown from component state as before.

import { RefreshIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { SvglIcon } from "@ryu/blocks/web/svgl-icon.tsx";
import { useLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button.tsx";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@ryu/ui/components/dialog.tsx";
import { Spinner } from "@ryu/ui/components/spinner.tsx";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	MigrationDetectionNotice,
	MigrationSourceList,
} from "@/src/components/onboarding/MigrationSourceList.tsx";
import { useImportOperations } from "@/src/hooks/useImportOperations.ts";
import { useMigrationDetection } from "@/src/hooks/useMigrationDetection.ts";
import {
	migrationSourceLabel,
	migrationSourceLogo,
	newMigrationItems,
	summarizeMigrationItems,
} from "@/src/lib/agent-migration.ts";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import {
	type ImportOutcome,
	type ScanItem,
	type ScanResult,
	scanImportFolder,
} from "@/src/lib/api/import.ts";
import { scanWarnings } from "@/src/lib/import-scan-text.ts";
import { useWorkspaceStore } from "@/src/store/useWorkspaceStore.ts";
import { GrokBotImportDialog } from "./GrokBotImportDialog.tsx";
import {
	ImportOperationActions,
	ImportOperationStatus,
	ImportOutcomeTotals,
} from "./ImportOperationStatus.tsx";
import { ImportSetupItemPicker } from "./ImportSetupItemPicker.tsx";
import { NodeFolderBrowser } from "./NodeFolderBrowser.tsx";

const PATH_SEP = /[\\/]/;

/** The key under which the operations store remembers this dialog's import. */
const IMPORT_SETUP_SURFACE = "import-setup";

/** A setup detection found: what it holds, Import for all of it, or Review. */
function DetectedSetupRow({
	disabled,
	onImport,
	onReview,
	scan,
}: {
	disabled: boolean;
	onImport: () => void;
	onReview: () => void;
	scan: ScanResult;
}) {
	const tl = useLiteralMessages();
	const pending = newMigrationItems(scan);
	const logo = migrationSourceLogo(scan.source);
	return (
		<div
			className="mb-2 flex flex-wrap items-center gap-3 rounded-xl bg-muted/40 p-3"
			data-import-detected={scan.source ?? "folder"}
		>
			<span aria-hidden="true" className="flex size-4 shrink-0 items-center">
				{logo ? <SvglIcon size={16} spec={logo} /> : null}
			</span>
			<span className="flex min-w-0 flex-1 basis-40 flex-col">
				<span className="font-medium text-sm">
					{migrationSourceLabel(scan.source)}
				</span>
				<span
					className="truncate text-muted-foreground/70 text-xs"
					title={scan.root}
				>
					{scan.root}
				</span>
				<span className="text-pretty text-detail text-muted-foreground">
					{pending.length > 0
						? summarizeMigrationItems(pending)
						: "Everything here is already in Ryu"}
				</span>
			</span>
			<span className="flex shrink-0 items-center gap-2">
				<Button
					disabled={disabled}
					onClick={onReview}
					size="sm"
					variant="ghost"
				>
					Review
				</Button>
				{pending.length > 0 ? (
					<Button disabled={disabled} onClick={onImport} size="sm">
						{tl("Import {selectedCount}", {
							selectedCount: String(pending.length),
						})}
					</Button>
				) : null}
			</span>
		</div>
	);
}

const idsOf = (items: readonly ScanItem[]) =>
	new Set(items.map((item) => item.id));

export function ImportSetupDialog({
	open,
	onOpenChange,
	target,
	onImported,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	target: ApiTarget;
	/** Called after an import that registered at least one project folder. */
	onImported?: () => void;
}) {
	const tl = useLiteralMessages();
	// Only the Grok Bot zip import registers its folders here; a folder import
	// registers them in `useImportOperations`.
	const addProjectFolder = useWorkspaceStore((s) => s.addProjectFolder);
	const imports = useImportOperations(target, IMPORT_SETUP_SURFACE);
	const startImports = imports.start;
	// An import the node runs (or ran) for this dialog. While there is one the
	// dialog shows it instead of the sources.
	const showOperation = imports.operations.length > 0;
	// Looks again every time the dialog opens, so a setup made meanwhile shows.
	const detection = useMigrationDetection(target, open);
	const [browseOpen, setBrowseOpen] = useState(false);
	const [grokOpen, setGrokOpen] = useState(false);
	const [folder, setFolder] = useState<string | null>(null);
	const [items, setItems] = useState<ScanItem[]>([]);
	const [scanNotes, setScanNotes] = useState<
		Pick<ScanResult, "warningNotices" | "warnings">
	>({ warnings: [] });
	const warnings = scanWarnings(scanNotes, tl);
	const [scanning, setScanning] = useState(false);
	const [importing, setImporting] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [selected, setSelected] = useState<Set<string>>(new Set());
	const [outcomes, setOutcomes] = useState<ImportOutcome[] | null>(null);

	useEffect(() => {
		if (!open) {
			return;
		}
		setFolder(null);
		setItems([]);
		setScanNotes({ warnings: [] });
		setError(null);
		setSelected(new Set());
		setOutcomes(null);
	}, [open]);

	// A detected setup was already scanned; reviewing it must not scan again.
	const showScan = useCallback((scan: ScanResult, chosen: Set<string>) => {
		setFolder(scan.root);
		setItems(scan.items);
		setScanNotes(scan);
		setSelected(chosen);
		setOutcomes(null);
		setError(null);
	}, []);

	// Reports its own failure in `error`, so callers can drop the promise.
	const scanFolder = useCallback(
		async (path: string) => {
			setScanning(true);
			setError(null);
			setItems([]);
			setSelected(new Set());
			setOutcomes(null);
			try {
				const result = await scanImportFolder(target, path);
				showScan(result, new Set());
			} catch (e) {
				setError(e instanceof Error ? e.message : "Failed to scan folder");
				setItems([]);
			} finally {
				setScanning(false);
			}
		},
		[showScan, target]
	);

	const handleBrowseSelect = useCallback(
		(path: string) => {
			setBrowseOpen(false);
			scanFolder(path).catch(() => undefined);
		},
		[scanFolder]
	);

	const runImport = useCallback(
		async (path: string, chosen: readonly ScanItem[]) => {
			setImporting(true);
			setError(null);
			try {
				// The node answers at once and runs the import as an operation; it
				// then shows up in `imports`. Only an older node answers with the
				// results of the whole batch. Imported instruction folders are
				// registered as workspace projects in both cases.
				const plain = await startImports([
					{ path, items: chosen.map((i) => ({ kind: i.kind, id: i.id })) },
				]);
				if (plain.length > 0) {
					setOutcomes(plain);
					if (plain.some((r) => r.folderPath)) {
						onImported?.();
					}
				}
			} catch (e) {
				setError(e instanceof Error ? e.message : "Failed to import");
			} finally {
				setImporting(false);
			}
		},
		[startImports, onImported]
	);

	const handleImport = useCallback(() => {
		if (!folder || importing || selected.size === 0) {
			return;
		}
		runImport(
			folder,
			items.filter((i) => selected.has(i.id))
		).catch(() => undefined);
	}, [folder, importing, selected, items, runImport]);

	// One click brings over everything Ryu does not have yet; the picker then
	// shows those items and their results, the same as after Review + Import.
	const importDetected = useCallback(
		(scan: ScanResult) => {
			const pending = newMigrationItems(scan);
			showScan(scan, idsOf(pending));
			runImport(scan.root, pending).catch(() => undefined);
		},
		[runImport, showScan]
	);

	// Tell the owner once when an import that ran as an operation brought in a
	// project folder. The folders themselves are registered by the hook.
	const announced = useRef<string | null>(null);
	useEffect(() => {
		if (!imports.settled) {
			return;
		}
		const key = imports.operations.map((o) => o.id).join("|");
		if (announced.current === key) {
			return;
		}
		announced.current = key;
		if (imports.outcomes.some((o) => o.folderPath)) {
			onImported?.();
		}
	}, [imports.settled, imports.operations, imports.outcomes, onImported]);

	const folderName = folder ? folder.split(PATH_SEP).at(-1) || folder : null;
	const busy = scanning || importing;

	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			{/* The open "Coming from somewhere else?" list is taller than a short
			    window, so the dialog scrolls inside the window instead of past it. */}
			<DialogContent className="max-h-[calc(100dvh-2rem)] max-w-lg overflow-y-auto">
				<DialogHeader>
					<DialogTitle>Import agent setup</DialogTitle>
					<DialogDescription>
						Bring instructions, skills, MCP servers, plugins, agents, slash
						commands, and memories into Ryu. Setups found on this node are
						listed first; anything else comes from a folder. Your files are
						never modified.
					</DialogDescription>
				</DialogHeader>

				{!(folder || scanning || showOperation) && (
					<div className="flex min-w-0 flex-col gap-3">
						<MigrationDetectionNotice
							detection={detection}
							disabled={busy}
							foundCount={detection.scans.length}
						/>
						<MigrationSourceList
							detecting={detection.status === "detecting"}
							disabled={busy}
							extraOptions={[
								{
									id: "grok-bot",
									label: tl("Import from Grok Bot"),
									onSelect: () => setGrokOpen(true),
								},
							]}
							found={detection.scans}
							onChooseFolder={() => setBrowseOpen(true)}
							renderFound={(scan) => (
								<DetectedSetupRow
									disabled={busy}
									onImport={() => importDetected(scan)}
									onReview={() =>
										showScan(scan, idsOf(newMigrationItems(scan)))
									}
									scan={scan}
								/>
							)}
						/>
					</div>
				)}

				{scanning && (
					<div
						className="flex h-48 items-center justify-center gap-3 text-muted-foreground text-sm"
						role="status"
					>
						<Spinner />
						Scanning…
					</div>
				)}

				{error && (
					<p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-status-destructive">
						{error}
					</p>
				)}

				{showOperation && (
					<>
						<p className="truncate font-medium text-sm">
							{imports.operations.map((o) => o.title).join(", ")}
						</p>
						<ImportOperationStatus view={imports} />
					</>
				)}

				{!(scanning || showOperation) && folder && (
					<>
						<div className="flex items-center justify-between gap-2">
							<p className="truncate font-medium text-sm" title={folder}>
								{folderName}
							</p>
							<Button
								disabled={importing}
								onClick={() => setBrowseOpen(true)}
								size="sm"
								variant="ghost"
							>
								<HugeiconsIcon className="size-4 shrink-0" icon={RefreshIcon} />
								Change
							</Button>
						</div>

						{warnings.length > 0 && (
							<p className="text-muted-foreground text-xs">
								{warnings.join(" · ")}
							</p>
						)}

						<ImportSetupItemPicker
							disabled={importing}
							items={items}
							onSelectedChange={setSelected}
							selected={selected}
						/>

						{outcomes && (
							<div className="flex flex-col gap-1 text-sm">
								<ImportOutcomeTotals outcomes={outcomes} />
							</div>
						)}
					</>
				)}

				<DialogFooter>
					<Button
						disabled={importing}
						onClick={() => onOpenChange(false)}
						variant="ghost"
					>
						Close
					</Button>
					{showOperation ? (
						<ImportOperationActions onError={setError} view={imports} />
					) : null}
					{!showOperation && folder ? (
						<Button
							disabled={selected.size === 0 || scanning}
							loading={importing}
							onClick={handleImport}
						>
							{selected.size > 0
								? tl("Import {selectedCount}", {
										selectedCount: String(selected.size),
									})
								: "Import"}
						</Button>
					) : null}
				</DialogFooter>
			</DialogContent>

			<NodeFolderBrowser
				onOpenChange={setBrowseOpen}
				onSelect={handleBrowseSelect}
				open={browseOpen}
			/>
			<GrokBotImportDialog
				onImported={onImported}
				onOpenChange={setGrokOpen}
				onProjectFolder={addProjectFolder}
				open={grokOpen}
				target={target}
			/>
		</Dialog>
	);
}
