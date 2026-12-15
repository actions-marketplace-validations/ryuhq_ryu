"use client";

import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer";
import { useDirection } from "@ryu/ui/components/direction.tsx";
import { cn } from "@ryu/ui/lib/utils.ts";
import { createContext, type ReactNode, useContext } from "react";
import { usePortalContainer } from "./portal-container.tsx";

/*
 * The one bottom drawer surface. Dialog, AlertDialog, Sheet, Popover and
 * DropdownMenu all open as this drawer on phones (below 768px): the Credenza /
 * DropDrawer pattern, same API, a different surface. It is Base UI's Drawer,
 * which shares the Dialog store, so Trigger, Close, Title and Description are
 * the Dialog parts and a Dialog part inside a Drawer root just works.
 *
 * Kept apart from drawer.tsx so the overlays that switch to it do not import
 * the public Drawer module (tests stand that one in with a partial mock).
 */

/** True inside an overlay root that chose the phone drawer. */
const OverlayDrawerContext = createContext(false);

function useOverlayIsDrawer(): boolean {
	return useContext(OverlayDrawerContext);
}

function DrawerSurfacePortal({ ...props }: DrawerPrimitive.Portal.Props) {
	return (
		<DrawerPrimitive.Portal
			container={usePortalContainer()}
			data-slot="drawer-portal"
			{...props}
		/>
	);
}

function DrawerSurfaceOverlay({
	className,
	...props
}: DrawerPrimitive.Backdrop.Props) {
	return (
		<DrawerPrimitive.Backdrop
			className={cn(
				"ryu-dialog-overlay data-open:fade-in-0 data-closed:fade-out-0 fixed inset-0 z-50 rounded-[var(--ryu-window-radius,0px)] opacity-[calc(1-var(--drawer-swipe-progress,0))] duration-(--duration-slow) ease-(--ease-enter) data-closed:animate-out data-open:animate-in data-closed:duration-(--duration-fast) data-closed:ease-(--ease-exit)",
				className
			)}
			data-slot="drawer-overlay"
			{...props}
		/>
	);
}

/*
 * A card floating 8px off the bottom and side edges (4px from md up), lifted by
 * the home-indicator safe area, with all four corners rounded. On phones it
 * stops at half the screen (50dvh), never page-tall; from md up at 80vh.
 * Everything after the handle sits in one body that scrolls on its own
 * (`overscroll-behavior: contain`, so the page behind stays put); the header and
 * footer are sticky inside it, so the title and the actions stay in view while
 * the rest scrolls. `chrome` renders inside the card but outside the scrolling
 * body (a close button that must not scroll away).
 */
function DrawerSurface({
	className,
	bodyClassName,
	overlayClassName,
	viewportClassName,
	chrome,
	children,
	keepMounted,
	...props
}: DrawerPrimitive.Popup.Props & {
	/** Classes for the scrolling body that holds the children. */
	bodyClassName?: string | undefined;
	/** Classes for the dimmed backdrop. */
	overlayClassName?: string | undefined;
	/** Classes for the fixed layer that holds the card (its stacking order). */
	viewportClassName?: string | undefined;
	/** Rendered inside the card, outside the scrolling body. */
	chrome?: ReactNode | undefined;
	/** Keep the card mounted (hidden) while closed, so state inside survives. */
	keepMounted?: boolean | undefined;
}) {
	const direction = useDirection();
	return (
		<DrawerSurfacePortal keepMounted={keepMounted}>
			<DrawerSurfaceOverlay className={overlayClassName} />
			<DrawerPrimitive.Viewport
				className={cn(
					"fixed inset-0 z-50 flex items-end justify-center",
					viewportClassName
				)}
				data-slot="drawer-viewport"
			>
				<DrawerPrimitive.Popup
					className={cn(
						"group/drawer-content relative mx-2 mb-[calc(0.5rem+env(safe-area-inset-bottom))] flex max-h-[50dvh] w-[calc(100%-1rem)] min-w-0 flex-col rounded-2xl border border-border bg-popover text-popover-foreground text-sm shadow-(--shadow-popover) outline-none transition-transform duration-(--duration-slow) ease-(--ease-enter) [transform:translateY(var(--drawer-swipe-movement-y,0px))] data-swiping:select-none data-ending-style:duration-(--duration-fast) data-swiping:duration-0 data-ending-style:ease-(--ease-exit) md:mx-1 md:mb-[calc(0.25rem+env(safe-area-inset-bottom))] md:max-h-[80vh] md:w-[calc(100%-0.5rem)] data-ending-style:[transform:translateY(calc(100%+1rem))] data-starting-style:[transform:translateY(calc(100%+1rem))]",
						className
					)}
					data-slot="drawer-content"
					{...props}
					// Callers rename the slot (dialog-content, sheet-content, ...); this
					// mark stays, so page chrome and checks can tell a drawer is open.
					data-drawer-surface=""
					dir={direction}
				>
					<div
						aria-hidden="true"
						className="mx-auto mt-2.5 mb-1 h-1.5 w-12 shrink-0 rounded-full bg-foreground/15"
						data-slot="drawer-handle"
					/>
					<DrawerPrimitive.Content
						className={cn(
							"flex min-h-0 flex-auto flex-col overflow-y-auto overflow-x-hidden overscroll-contain rounded-b-[inherit] [gap:inherit]",
							bodyClassName
						)}
						// The site's smooth scroll would otherwise take the wheel and
						// touch scroll away from the drawer body.
						data-lenis-prevent=""
						data-slot="drawer-body"
					>
						{children}
					</DrawerPrimitive.Content>
					{chrome}
				</DrawerPrimitive.Popup>
			</DrawerPrimitive.Viewport>
		</DrawerSurfacePortal>
	);
}

export {
	DrawerSurface,
	DrawerSurfaceOverlay,
	DrawerSurfacePortal,
	OverlayDrawerContext,
	useOverlayIsDrawer,
};
