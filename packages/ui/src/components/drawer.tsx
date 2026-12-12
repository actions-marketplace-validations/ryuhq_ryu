"use client";

import { useLocalizedText } from "@ryu/i18n/react";
import { useDirection } from "@ryu/ui/components/direction.tsx";
import { cn } from "@ryu/ui/lib/utils.ts";
import type * as React from "react";
import { Drawer as DrawerPrimitive } from "vaul";

function Drawer({
	...props
}: React.ComponentProps<typeof DrawerPrimitive.Root>) {
	return <DrawerPrimitive.Root data-slot="drawer" {...props} />;
}

function DrawerTrigger({
	children,
	...props
}: React.ComponentProps<typeof DrawerPrimitive.Trigger>) {
	const localizedChildren = useLocalizedText(children, { literal: true });
	return (
		<DrawerPrimitive.Trigger data-slot="drawer-trigger" {...props}>
			{localizedChildren}
		</DrawerPrimitive.Trigger>
	);
}

function DrawerPortal({
	...props
}: React.ComponentProps<typeof DrawerPrimitive.Portal>) {
	return <DrawerPrimitive.Portal data-slot="drawer-portal" {...props} />;
}

function DrawerClose({
	...props
}: React.ComponentProps<typeof DrawerPrimitive.Close>) {
	return <DrawerPrimitive.Close data-slot="drawer-close" {...props} />;
}

function DrawerOverlay({
	className,
	...props
}: React.ComponentProps<typeof DrawerPrimitive.Overlay>) {
	return (
		<DrawerPrimitive.Overlay
			className={cn(
				"ryu-dialog-overlay data-open:fade-in-0 data-closed:fade-out-0 fixed inset-0 z-50 rounded-[var(--ryu-window-radius,0px)] duration-(--duration-slow) ease-(--ease-enter) data-closed:animate-out data-open:animate-in data-closed:duration-(--duration-fast) data-closed:ease-(--ease-exit)",
				className
			)}
			data-slot="drawer-overlay"
			{...props}
		/>
	);
}

/*
 * Floats as a card on every side. The content box stays transparent: Vaul paints
 * an `::after` strip in the content's own background past its open edge (it
 * covers an over-drag), so a filled box would also fill the gap under the card.
 * The card is the `::before`, 8px inside the box. The box sits on the screen
 * edge on phones (8px gap) and 4px in from md up (12px gap), and lifts by the
 * home-indicator safe area on every side that reaches the bottom.
 *
 * On phones a bottom drawer stops at half the screen (50dvh); from md up, and
 * for a top drawer, the cap stays 80vh. Left and right drawers keep their full
 * height. Everything after the handle sits in one body that scrolls on its own
 * (`overscroll-behavior: contain`, so the page behind stays put); the header
 * and footer are sticky inside it, so the title and the action buttons stay in
 * view while the rest scrolls, even when a caller wraps them in a form.
 */
function DrawerContent({
	className,
	children,
	...props
}: React.ComponentProps<typeof DrawerPrimitive.Content>) {
	const direction = useDirection();
	return (
		<DrawerPortal data-slot="drawer-portal">
			<DrawerOverlay />
			<DrawerPrimitive.Content
				className={cn(
					"group/drawer-content fixed z-50 flex h-auto flex-col bg-transparent p-4 text-sm before:absolute before:inset-2 before:-z-10 before:rounded-2xl before:border before:border-border before:bg-popover before:shadow-(--shadow-popover) data-[vaul-drawer-direction=bottom]:inset-x-0 data-[vaul-drawer-direction=top]:inset-x-0 data-[vaul-drawer-direction=left]:top-0 data-[vaul-drawer-direction=right]:top-0 data-[vaul-drawer-direction=top]:top-0 data-[vaul-drawer-direction=right]:right-0 data-[vaul-drawer-direction=bottom]:bottom-[env(safe-area-inset-bottom)] data-[vaul-drawer-direction=left]:bottom-[env(safe-area-inset-bottom)] data-[vaul-drawer-direction=right]:bottom-[env(safe-area-inset-bottom)] data-[vaul-drawer-direction=left]:left-0 data-[vaul-drawer-direction=bottom]:mt-24 data-[vaul-drawer-direction=top]:mb-24 data-[vaul-drawer-direction=bottom]:max-h-[50dvh] data-[vaul-drawer-direction=top]:max-h-[80vh] data-[vaul-drawer-direction=left]:w-3/4 data-[vaul-drawer-direction=right]:w-3/4 data-[vaul-drawer-direction=left]:sm:max-w-sm data-[vaul-drawer-direction=right]:sm:max-w-sm md:data-[vaul-drawer-direction=bottom]:max-h-[80vh] md:data-[vaul-drawer-direction=bottom]:inset-x-1 md:data-[vaul-drawer-direction=top]:inset-x-1 md:data-[vaul-drawer-direction=left]:top-1 md:data-[vaul-drawer-direction=right]:top-1 md:data-[vaul-drawer-direction=top]:top-1 md:data-[vaul-drawer-direction=right]:right-1 md:data-[vaul-drawer-direction=bottom]:bottom-[calc(0.25rem+env(safe-area-inset-bottom))] md:data-[vaul-drawer-direction=left]:bottom-[calc(0.25rem+env(safe-area-inset-bottom))] md:data-[vaul-drawer-direction=right]:bottom-[calc(0.25rem+env(safe-area-inset-bottom))] md:data-[vaul-drawer-direction=left]:left-1",
					className
				)}
				data-slot="drawer-content"
				{...props}
				dir={direction}
			>
				<div className="mx-auto mt-4 hidden h-1.5 w-[100px] shrink-0 rounded-full bg-foreground/15 group-data-[vaul-drawer-direction=bottom]/drawer-content:block" />
				<div
					className="flex min-h-0 flex-auto flex-col overflow-x-hidden overflow-y-auto overscroll-contain [gap:inherit]"
					// The site's smooth scroll would otherwise take the wheel and
					// touch scroll away from the drawer body.
					data-lenis-prevent=""
					data-slot="drawer-body"
				>
					{children}
				</div>
			</DrawerPrimitive.Content>
		</DrawerPortal>
	);
}

function DrawerHeader({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			className={cn(
				"sticky top-0 z-10 flex flex-col gap-0.5 bg-popover p-4 group-data-[vaul-drawer-direction=bottom]/drawer-content:text-center group-data-[vaul-drawer-direction=top]/drawer-content:text-center md:gap-1.5 md:text-start",
				className
			)}
			data-slot="drawer-header"
			{...props}
		/>
	);
}

function DrawerFooter({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			className={cn(
				"sticky bottom-0 z-10 mt-auto flex flex-col gap-2 bg-popover p-4",
				className
			)}
			data-slot="drawer-footer"
			{...props}
		/>
	);
}

function DrawerTitle({
	children,
	className,
	...props
}: React.ComponentProps<typeof DrawerPrimitive.Title>) {
	const localizedChildren = useLocalizedText(children, { literal: true });
	return (
		<DrawerPrimitive.Title
			className={cn(
				"font-heading font-medium text-foreground text-xl",
				className
			)}
			data-slot="drawer-title"
			{...props}
		>
			{localizedChildren}
		</DrawerPrimitive.Title>
	);
}

function DrawerDescription({
	children,
	className,
	...props
}: React.ComponentProps<typeof DrawerPrimitive.Description>) {
	const localizedChildren = useLocalizedText(children, { literal: true });
	return (
		<DrawerPrimitive.Description
			className={cn("text-muted-foreground text-sm", className)}
			data-slot="drawer-description"
			{...props}
		>
			{localizedChildren}
		</DrawerPrimitive.Description>
	);
}

export {
	Drawer,
	DrawerClose,
	DrawerContent,
	DrawerDescription,
	DrawerFooter,
	DrawerHeader,
	DrawerOverlay,
	DrawerPortal,
	DrawerTitle,
	DrawerTrigger,
};
