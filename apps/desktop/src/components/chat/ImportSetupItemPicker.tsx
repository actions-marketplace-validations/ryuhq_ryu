// The item picker of Import agent setup: what one scanned folder holds,
// grouped by kind, with Select all and a per-group toggle. Selection lives in
// the dialog so it survives the folder being scanned again.

import { useLiteralMessages } from "@ryu/i18n/react";
import { Badge } from "@ryu/ui/components/badge.tsx";
import { Checkbox } from "@ryu/ui/components/checkbox.tsx";
import { Empty, EmptyDescription } from "@ryu/ui/components/empty.tsx";
import { ScrollArea } from "@ryu/ui/components/scroll-area.tsx";
import { groupScanItems, type ScanItem } from "@/src/lib/api/import.ts";
import { scanItemDetail, scanItemTitle } from "@/src/lib/import-scan-text.ts";

export function ImportSetupItemPicker({
	disabled,
	items,
	onSelectedChange,
	selected,
}: {
	disabled: boolean;
	items: readonly ScanItem[];
	onSelectedChange: (next: Set<string>) => void;
	selected: ReadonlySet<string>;
}) {
	const tl = useLiteralMessages();
	if (items.length === 0) {
		return (
			<Empty spacing="compact">
				<EmptyDescription>
					Nothing importable found in this folder.
				</EmptyDescription>
			</Empty>
		);
	}
	const allSelected = selected.size === items.length;
	const toggle = (ids: readonly string[]) => {
		const next = new Set(selected);
		const every = ids.every((id) => next.has(id));
		for (const id of ids) {
			if (every) {
				next.delete(id);
			} else {
				next.add(id);
			}
		}
		onSelectedChange(next);
	};
	return (
		<>
			<div className="flex items-center justify-between px-1">
				<button
					className="flex items-center gap-2.5 rounded-lg py-1 text-start text-muted-foreground text-xs transition-colors hover:text-foreground"
					disabled={disabled}
					onClick={() =>
						onSelectedChange(
							allSelected ? new Set() : new Set(items.map((item) => item.id))
						)
					}
					type="button"
				>
					<Checkbox
						checked={allSelected}
						className="pointer-events-none shrink-0"
						tabIndex={-1}
					/>
					{allSelected ? "Deselect all" : "Select all"}
				</button>
				<span className="text-muted-foreground text-xs tabular-nums">
					{tl("{selectedCount} of {totalCount} selected", {
						selectedCount: String(selected.size),
						totalCount: String(items.length),
					})}
				</span>
			</div>
			<ScrollArea className="h-72 min-w-0">
				<div className="flex flex-col gap-3 pe-2">
					{groupScanItems([...items]).map((group) => (
						<section key={group.kind}>
							<div className="flex items-center justify-between px-1 pb-1">
								<h4 className="font-medium text-foreground text-sm">
									{group.label}
								</h4>
								<button
									className="text-muted-foreground text-xs hover:text-foreground"
									disabled={disabled}
									onClick={() => toggle(group.items.map((item) => item.id))}
									type="button"
								>
									{group.items.every((item) => selected.has(item.id))
										? "Deselect"
										: "Select"}
								</button>
							</div>
							<ul className="flex flex-col gap-0.5">
								{group.items.map((item) => (
									<li key={item.id}>
										<button
											aria-pressed={selected.has(item.id)}
											className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-start transition-colors hover:bg-muted disabled:opacity-50"
											disabled={disabled}
											onClick={() => toggle([item.id])}
											type="button"
										>
											<Checkbox
												checked={selected.has(item.id)}
												className="pointer-events-none shrink-0"
												tabIndex={-1}
											/>
											<span className="flex min-w-0 flex-1 flex-col gap-0.5">
												<span
													className="truncate font-medium text-foreground text-sm"
													title={scanItemTitle(item, tl)}
												>
													{scanItemTitle(item, tl)}
												</span>
												{item.detail && (
													<span
														className="truncate text-muted-foreground text-xs"
														title={scanItemDetail(item, tl)}
													>
														{scanItemDetail(item, tl)}
													</span>
												)}
											</span>
											{item.alreadyExists && (
												<Badge variant="secondary">Already imported</Badge>
											)}
										</button>
									</li>
								))}
							</ul>
						</section>
					))}
				</div>
			</ScrollArea>
		</>
	);
}
