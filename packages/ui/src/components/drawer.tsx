"use client";

import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer";
import { useLocalizedText } from "@ryu/i18n/react";
import { cn } from "@ryu/ui/lib/utils.ts";
import type * as React from "react";
import {
	DrawerSurface,
	DrawerSurfaceOverlay,
	DrawerSurfacePortal,
} from "./drawer-surface.tsx";

/*
 * The shared bottom drawer (Base UI Drawer). Dialog, AlertDialog, Sheet,
 * Popover and DropdownMenu open as this same surface on phones; see
 * drawer-surface.tsx.
 */

function Drawer({ ...props }: DrawerPrimitive.Root.Props) {
	return <DrawerPrimitive.Root data-slot="drawer" {...props} />;
}

function DrawerTrigger({ children, ...props }: DrawerPrimitive.Trigger.Props) {
	const localizedChildren = useLocalizedText(children, { literal: true });
	return (
		<DrawerPrimitive.Trigger data-slot="drawer-trigger" {...props}>
			{localizedChildren}
		</DrawerPrimitive.Trigger>
	);
}

function DrawerClose({ ...props }: DrawerPrimitive.Close.Props) {
	return <DrawerPrimitive.Close data-slot="drawer-close" {...props} />;
}

function DrawerHeader({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			className={cn(
				"sticky top-0 z-10 flex flex-col gap-0.5 bg-popover p-4 text-center md:gap-1.5 md:text-start",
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
}: DrawerPrimitive.Title.Props) {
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
}: DrawerPrimitive.Description.Props) {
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

const DrawerContent = DrawerSurface;
const DrawerOverlay = DrawerSurfaceOverlay;
const DrawerPortal = DrawerSurfacePortal;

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
