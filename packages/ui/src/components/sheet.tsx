"use client";

import { Dialog as SheetPrimitive } from "@base-ui/react/dialog";
import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@ryu/ui/components/button.tsx";
import { useDirection } from "@ryu/ui/components/direction.tsx";
import { cancelToastDismissal } from "@ryu/ui/lib/toast-press.ts";
import { cn } from "@ryu/ui/lib/utils.ts";
import type * as React from "react";
import { useIsMobile } from "../hooks/use-mobile.ts";
import {
	DrawerSurface,
	OverlayDrawerContext,
	useOverlayIsDrawer,
} from "./drawer-surface.tsx";
import { usePortalContainer } from "./portal-container.tsx";
import { resolveSheetSide, type SheetSide } from "./sheet-side.ts";

/*
 * Credenza pattern: a side sheet on desktop and iPad, a bottom drawer on
 * phones whatever its side. `mobile="side"` keeps the side panel on phones;
 * only the app's navigation sidebar uses it, since it is the page's own
 * navigation rather than a panel over it.
 */
function Sheet({
	onOpenChange,
	mobile = "drawer",
	...props
}: SheetPrimitive.Root.Props & {
	mobile?: "drawer" | "side" | undefined;
}) {
	const isMobile = useIsMobile();
	if (isMobile && mobile === "drawer") {
		return (
			<OverlayDrawerContext.Provider value={true}>
				<DrawerPrimitive.Root
					data-slot="sheet"
					onOpenChange={(open, details) => {
						if (!cancelToastDismissal(open, details)) {
							// SAFETY: the drawer reports the Dialog reasons plus "swipe";
							// callers only read open, reason and event, which both share.
							onOpenChange?.(
								open,
								details as SheetPrimitive.Root.ChangeEventDetails
							);
						}
					}}
					{...props}
				/>
			</OverlayDrawerContext.Provider>
		);
	}
	return (
		<OverlayDrawerContext.Provider value={false}>
			<SheetPrimitive.Root
				data-slot="sheet"
				onOpenChange={(open, details) => {
					if (!cancelToastDismissal(open, details)) {
						onOpenChange?.(open, details);
					}
				}}
				{...props}
			/>
		</OverlayDrawerContext.Provider>
	);
}

function SheetTrigger({ ...props }: SheetPrimitive.Trigger.Props) {
	return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

function SheetClose({ ...props }: SheetPrimitive.Close.Props) {
	return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}

function SheetPortal({ ...props }: SheetPrimitive.Portal.Props) {
	return (
		<SheetPrimitive.Portal
			container={usePortalContainer()}
			data-slot="sheet-portal"
			{...props}
		/>
	);
}

function SheetOverlay({ className, ...props }: SheetPrimitive.Backdrop.Props) {
	return (
		<SheetPrimitive.Backdrop
			className={cn(
				"ryu-dialog-overlay fixed inset-0 z-50 rounded-[var(--ryu-window-radius,0px)] transition-opacity duration-(--duration-slow) ease-(--ease-enter) data-ending-style:opacity-0 data-starting-style:opacity-0 data-ending-style:duration-(--duration-fast) data-ending-style:ease-(--ease-exit)",
				className
			)}
			data-slot="sheet-overlay"
			{...props}
		/>
	);
}

/*
 * Floats as a card, like the Drawer: 8px off its own edge and the two edges
 * beside it on phones, 12px from md up, lifted by the home-indicator safe area,
 * with a full hairline and all four corners rounded.
 *
 * On phones a bottom sheet stops at half the screen (50dvh); from md up, and for
 * a top sheet, it stops at 80vh so a long one still scrolls instead of running
 * off the screen. Side sheets keep their full height. The children sit in
 * one body that scrolls on its own (`overscroll-behavior: contain`); the header
 * and footer are sticky inside it and the close button sits outside it, so the
 * title, the actions and the way out stay in view while the rest scrolls.
 */
function SheetContent({
	className,
	children,
	side = "inline-end",
	showCloseButton = true,
	...props
}: SheetPrimitive.Popup.Props & {
	/** A window edge, or a reading-direction edge ("inline-end" by default). */
	side?: SheetSide;
	showCloseButton?: boolean;
}) {
	const direction = useDirection();
	const isDrawer = useOverlayIsDrawer();
	const closeButton = showCloseButton ? (
		<SheetPrimitive.Close
			data-slot="sheet-close"
			render={
				<Button
					className={cn(
						"absolute bg-secondary",
						isDrawer ? "end-3 top-3 z-20" : "end-4 top-4"
					)}
					size="icon-sm"
					variant="ghost"
				/>
			}
		>
			<HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
			<span className="sr-only">Close</span>
		</SheetPrimitive.Close>
	) : null;
	if (isDrawer) {
		return (
			<DrawerSurface
				chrome={closeButton}
				className={cn(
					className,
					// The drawer card owns the size; a side sheet's width and height
					// do not apply at the bottom of a phone.
					"!w-[calc(100%-1rem)] !h-auto !max-h-[50dvh] !max-w-none"
				)}
				data-drawer-mode="true"
				data-side="bottom"
				data-slot="sheet-content"
				// SAFETY: the Dialog and Drawer popups take the same element props;
				// only the state handed to style/render callbacks differs.
				{...(props as DrawerPrimitive.Popup.Props)}
			>
				{children}
			</DrawerSurface>
		);
	}
	return (
		<SheetPortal>
			<SheetOverlay />
			<SheetPrimitive.Popup
				className={cn(
					"fixed z-50 flex h-auto flex-col rounded-2xl border border-border bg-popover bg-clip-padding text-popover-foreground text-sm shadow-(--shadow-popover) transition duration-(--duration-slow) ease-(--ease-enter) data-[side=left]:data-ending-style:translate-x-[-2.5rem] data-[side=left]:data-starting-style:translate-x-[-2.5rem] data-[side=right]:data-ending-style:translate-x-[2.5rem] data-[side=right]:data-starting-style:translate-x-[2.5rem] data-[side=bottom]:data-ending-style:translate-y-[2.5rem] data-[side=bottom]:data-starting-style:translate-y-[2.5rem] data-[side=top]:data-ending-style:translate-y-[-2.5rem] data-[side=top]:data-starting-style:translate-y-[-2.5rem] data-[side=bottom]:inset-x-2 data-[side=top]:inset-x-2 data-[side=left]:top-2 data-[side=right]:top-2 data-[side=top]:top-2 data-[side=right]:right-2 data-[side=bottom]:bottom-[calc(0.5rem+env(safe-area-inset-bottom))] data-[side=left]:bottom-[calc(0.5rem+env(safe-area-inset-bottom))] data-[side=right]:bottom-[calc(0.5rem+env(safe-area-inset-bottom))] data-[side=left]:left-2 data-[side=bottom]:max-h-[50dvh] data-[side=top]:max-h-[80vh] data-[side=left]:w-3/4 data-[side=right]:w-3/4 data-ending-style:opacity-0 data-starting-style:opacity-0 data-[side=left]:sm:max-w-sm data-[side=right]:sm:max-w-sm md:data-[side=bottom]:inset-x-3 md:data-[side=top]:inset-x-3 md:data-[side=left]:top-3 md:data-[side=right]:top-3 md:data-[side=top]:top-3 md:data-[side=right]:right-3 md:data-[side=bottom]:bottom-[calc(0.75rem+env(safe-area-inset-bottom))] md:data-[side=left]:bottom-[calc(0.75rem+env(safe-area-inset-bottom))] md:data-[side=right]:bottom-[calc(0.75rem+env(safe-area-inset-bottom))] md:data-[side=left]:left-3 md:data-[side=bottom]:max-h-[80vh]",
					className
				)}
				data-side={resolveSheetSide(side, direction)}
				data-slot="sheet-content"
				{...props}
				dir={direction}
			>
				<div
					className="flex min-h-0 flex-auto flex-col overflow-y-auto overflow-x-hidden overscroll-contain rounded-[inherit] [gap:inherit]"
					// The site's smooth scroll would otherwise take the wheel and
					// touch scroll away from the sheet body.
					data-lenis-prevent=""
					data-slot="sheet-body"
				>
					{children}
				</div>
				{closeButton}
			</SheetPrimitive.Popup>
		</SheetPortal>
	);
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			className={cn(
				"sticky top-0 z-10 flex flex-col gap-1.5 bg-popover p-4",
				className
			)}
			data-slot="sheet-header"
			{...props}
		/>
	);
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			className={cn(
				"sticky bottom-0 z-10 mt-auto flex flex-col gap-2 bg-popover p-4",
				className
			)}
			data-slot="sheet-footer"
			{...props}
		/>
	);
}

function SheetTitle({ className, ...props }: SheetPrimitive.Title.Props) {
	return (
		<SheetPrimitive.Title
			className={cn(
				"font-heading font-medium text-foreground text-xl",
				className
			)}
			data-slot="sheet-title"
			{...props}
		/>
	);
}

function SheetDescription({
	className,
	...props
}: SheetPrimitive.Description.Props) {
	return (
		<SheetPrimitive.Description
			className={cn("text-muted-foreground text-sm", className)}
			data-slot="sheet-description"
			{...props}
		/>
	);
}

export {
	Sheet,
	SheetClose,
	SheetContent,
	SheetDescription,
	SheetFooter,
	SheetHeader,
	SheetTitle,
	SheetTrigger,
};
