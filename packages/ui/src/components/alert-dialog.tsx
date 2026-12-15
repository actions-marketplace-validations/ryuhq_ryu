"use client";

import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog";
import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer";
import { useLocalizedText } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button.tsx";
import { useDirection } from "@ryu/ui/components/direction.tsx";

import { cn } from "@ryu/ui/lib/utils.ts";
import type * as React from "react";
import { useIsMobile } from "../hooks/use-mobile.ts";
import {
	DrawerSurface,
	OverlayDrawerContext,
	useOverlayIsDrawer,
} from "./drawer-surface.tsx";
import { usePortalContainer } from "./portal-container.tsx";

/*
 * Credenza pattern: a centred alert dialog on desktop and iPad, a bottom
 * drawer on phones. A tap outside never dismisses it (an alert waits for an
 * answer); Escape, the cancel button and a swipe down still do. Every
 * AlertDialog part except Root is the Dialog part, so they all work under the
 * drawer root.
 */
function AlertDialog({
	onOpenChange,
	...props
}: AlertDialogPrimitive.Root.Props) {
	const isMobile = useIsMobile();
	if (isMobile) {
		return (
			<OverlayDrawerContext.Provider value={true}>
				<DrawerPrimitive.Root
					data-slot="alert-dialog"
					disablePointerDismissal
					onOpenChange={(open, details) => {
						// SAFETY: the drawer reports the alert dialog reasons plus
						// "swipe"; callers only read open, reason and event.
						onOpenChange?.(
							open,
							details as AlertDialogPrimitive.Root.ChangeEventDetails
						);
					}}
					{...props}
				/>
			</OverlayDrawerContext.Provider>
		);
	}
	return (
		<OverlayDrawerContext.Provider value={false}>
			<AlertDialogPrimitive.Root
				data-slot="alert-dialog"
				onOpenChange={onOpenChange}
				{...props}
			/>
		</OverlayDrawerContext.Provider>
	);
}

function AlertDialogTrigger({ ...props }: AlertDialogPrimitive.Trigger.Props) {
	return (
		<AlertDialogPrimitive.Trigger data-slot="alert-dialog-trigger" {...props} />
	);
}

function AlertDialogPortal({ ...props }: AlertDialogPrimitive.Portal.Props) {
	return (
		<AlertDialogPrimitive.Portal
			container={usePortalContainer()}
			data-slot="alert-dialog-portal"
			{...props}
		/>
	);
}

function AlertDialogOverlay({
	className,
	...props
}: AlertDialogPrimitive.Backdrop.Props) {
	return (
		<AlertDialogPrimitive.Backdrop
			className={cn(
				"ryu-dialog-overlay data-open:fade-in-0 data-closed:fade-out-0 fixed inset-0 isolate z-50 rounded-[var(--ryu-window-radius,0px)] duration-(--duration-slow) ease-(--ease-enter) data-closed:animate-out data-open:animate-in data-closed:duration-(--duration-fast) data-closed:ease-(--ease-exit)",
				className
			)}
			data-slot="alert-dialog-overlay"
			{...props}
		/>
	);
}

function AlertDialogContent({
	className,
	size = "default",
	children,
	...props
}: AlertDialogPrimitive.Popup.Props & {
	size?: "default" | "sm";
}) {
	const direction = useDirection();
	const isDrawer = useOverlayIsDrawer();
	if (isDrawer) {
		return (
			<DrawerSurface
				data-drawer-mode="true"
				data-size={size}
				data-slot="alert-dialog-content"
				role="alertdialog"
				// SAFETY: the alert dialog and drawer popups take the same element
				// props; only the state handed to style/render callbacks differs.
				{...(props as DrawerPrimitive.Popup.Props)}
			>
				<div
					className={cn(
						"group/alert-dialog-content grid w-full gap-4 p-4 pt-2",
						className
					)}
					data-size={size}
					data-slot="alert-dialog-body"
				>
					{children}
				</div>
			</DrawerSurface>
		);
	}
	return (
		<AlertDialogPortal>
			<AlertDialogOverlay />
			<AlertDialogPrimitive.Popup
				className={cn(
					"group/alert-dialog-content data-open:fade-in-0 data-open:zoom-in-95 data-closed:fade-out-0 data-closed:zoom-out-95 fixed top-1/2 left-1/2 z-50 grid w-full -translate-x-1/2 -translate-y-1/2 gap-4 rounded-2xl bg-popover p-4 text-popover-foreground shadow-xl outline-none duration-(--modal-open-dur) ease-(--modal-ease) data-[size=default]:max-w-xs data-[size=sm]:max-w-xs data-closed:animate-out data-open:animate-in data-closed:duration-(--modal-close-dur) data-[size=default]:sm:max-w-md",
					className
				)}
				data-size={size}
				data-slot="alert-dialog-content"
				{...props}
				dir={direction}
			>
				{children}
			</AlertDialogPrimitive.Popup>
		</AlertDialogPortal>
	);
}

function AlertDialogHeader({
	className,
	...props
}: React.ComponentProps<"div">) {
	return (
		<div
			className={cn(
				"grid grid-rows-[auto_1fr] place-items-center gap-1.5 text-center has-data-[slot=alert-dialog-media]:grid-rows-[auto_auto_1fr] has-data-[slot=alert-dialog-media]:gap-x-6 sm:group-data-[size=default]/alert-dialog-content:place-items-start sm:group-data-[size=default]/alert-dialog-content:text-start sm:group-data-[size=default]/alert-dialog-content:has-data-[slot=alert-dialog-media]:grid-rows-[auto_1fr]",
				className
			)}
			data-slot="alert-dialog-header"
			{...props}
		/>
	);
}

function AlertDialogFooter({
	className,
	...props
}: React.ComponentProps<"div">) {
	return (
		<div
			className={cn(
				"flex flex-col-reverse gap-2 group-data-[size=sm]/alert-dialog-content:grid group-data-[size=sm]/alert-dialog-content:grid-cols-2 sm:flex-row sm:justify-end",
				className
			)}
			data-slot="alert-dialog-footer"
			{...props}
		/>
	);
}

function AlertDialogMedia({
	className,
	...props
}: React.ComponentProps<"div">) {
	return (
		<div
			className={cn(
				"mb-2 inline-flex size-16 items-center justify-center rounded-full bg-muted sm:group-data-[size=default]/alert-dialog-content:row-span-2 *:[svg:not([class*='size-'])]:size-8",
				className
			)}
			data-slot="alert-dialog-media"
			{...props}
		/>
	);
}

function AlertDialogTitle({
	children,
	className,
	...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Title>) {
	const localizedChildren = useLocalizedText(children, { literal: true });
	return (
		<AlertDialogPrimitive.Title
			className={cn(
				"font-heading font-medium text-lg sm:group-data-[size=default]/alert-dialog-content:group-has-data-[slot=alert-dialog-media]/alert-dialog-content:col-start-2",
				className
			)}
			data-slot="alert-dialog-title"
			{...props}
		>
			{localizedChildren}
		</AlertDialogPrimitive.Title>
	);
}

function AlertDialogDescription({
	children,
	className,
	...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Description>) {
	const localizedChildren = useLocalizedText(children, { literal: true });
	return (
		<AlertDialogPrimitive.Description
			className={cn(
				"text-balance text-muted-foreground text-sm md:text-pretty *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
				className
			)}
			data-slot="alert-dialog-description"
			{...props}
		>
			{localizedChildren}
		</AlertDialogPrimitive.Description>
	);
}

function AlertDialogAction({
	className,
	...props
}: React.ComponentProps<typeof Button>) {
	return (
		<Button
			className={cn(className)}
			data-slot="alert-dialog-action"
			{...props}
		/>
	);
}

function AlertDialogCancel({
	className,
	variant = "outline",
	size = "default",
	...props
}: AlertDialogPrimitive.Close.Props &
	Pick<React.ComponentProps<typeof Button>, "variant" | "size">) {
	return (
		<AlertDialogPrimitive.Close
			className={cn(className)}
			data-slot="alert-dialog-cancel"
			render={<Button size={size} variant={variant} />}
			{...props}
		/>
	);
}

export {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogMedia,
	AlertDialogOverlay,
	AlertDialogPortal,
	AlertDialogTitle,
	AlertDialogTrigger,
};
