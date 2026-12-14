import { cn } from "@ryu/ui/lib/utils.ts";
import { type ComponentProps, useRef } from "react";
import { ShellBanners } from "./shell-overlays.tsx";
import { useCenterRegionInsets } from "./use-center-region-insets.ts";

/**
 * Status banners stack as inline strips just below the titlebar so they never
 * push the content down or break the under-the-bar scroll. When the titlebar
 * auto-hides, they sit at the top edge. z-40 lifts them above the workbench
 * chrome layer (z-30) that hosts the titlebar and its blur fade, and below
 * dialogs (z-50). They span the center region only, never an open side dock.
 *
 * The quiet app updater used to mount here, which limited it to the signed-in
 * console. It now runs from the app root on every screen
 * (`components/updater/app-update-host.ts`).
 */
export function ShellBannerOverlay({
	titleBarClearsContent,
	...banners
}: ComponentProps<typeof ShellBanners> & {
	titleBarClearsContent: boolean;
}) {
	const overlayRef = useRef<HTMLDivElement>(null);
	const insets = useCenterRegionInsets(overlayRef);
	return (
		<div
			className={cn(
				"pointer-events-none absolute inset-x-0 z-40 flex flex-col [&>*]:pointer-events-auto",
				titleBarClearsContent ? "top-14" : "top-0"
			)}
			ref={overlayRef}
			style={insets}
		>
			<ShellBanners {...banners} />
		</div>
	);
}
