"use client";

import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { useLocalizedString, useLocalizedText } from "@ryu/i18n/react";
import { useDirection } from "@ryu/ui/components/direction.tsx";
import { composeRefs } from "@ryu/ui/lib/compose-refs.ts";
import { isNativeFunction } from "@ryu/ui/lib/native-primitive-observation.ts";
import { cn } from "@ryu/ui/lib/utils.ts";
import {
	type ComponentProps,
	cloneElement,
	createContext,
	isValidElement,
	type ReactNode,
	type Ref,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useIsMobile } from "../hooks/use-mobile.ts";
import {
	DrawerSurface,
	OverlayDrawerContext,
	useOverlayIsDrawer,
} from "./drawer-surface.tsx";
import { usePortalContainer } from "./portal-container.tsx";

// Base UI's Popover has no standalone `Anchor` part (the Positioner anchors to
// the Trigger by default, or to an element passed via its `anchor` prop). To
// support a Radix-style `<PopoverAnchor>` (anchor the popup to an arbitrary or
// virtual element while opening is controlled elsewhere: the data grid's
// editable cells, the editor's floating toolbars), the anchor is registered in
// context and forwarded to the Positioner. With no `PopoverAnchor` the popup
// anchors to the Trigger as usual.
type AnchorValue = Element | { current: Element | null | undefined } | null;

interface PopoverAnchorContextValue {
	anchor: AnchorValue;
	setAnchor: (anchor: AnchorValue) => void;
}

const PopoverAnchorContext = createContext<PopoverAnchorContextValue | null>(
	null
);

interface LegacyFocusEvent {
	preventDefault: () => void;
}
type LegacyFocusHandler = (event: LegacyFocusEvent) => void;
type PopupKeyDownEvent = Parameters<
	NonNullable<PopoverPrimitive.Popup.Props["onKeyDown"]>
>[0];

/** Maps a Radix-style auto-focus handler to a Base UI focus target. */
function toFocusTarget(handler: LegacyFocusHandler | undefined) {
	if (!handler) {
		return undefined;
	}
	return () => {
		let prevented = false;
		handler({
			preventDefault: () => {
				prevented = true;
			},
		});
		return !prevented;
	};
}

/*
 * Credenza pattern: an anchored popover on desktop and iPad, a bottom drawer
 * on phones, same API. `mobile="anchored"` keeps the anchored popover on
 * phones; only floating toolbars pinned to a spot in a document use it (the
 * editor's selection and block toolbars), where a drawer would cover the very
 * text being edited.
 */
function Popover({
	mobile = "drawer",
	...props
}: PopoverPrimitive.Root.Props & {
	mobile?: "drawer" | "anchored" | undefined;
}) {
	const isMobile = useIsMobile();
	const [anchor, setAnchor] = useState<AnchorValue>(null);
	const value = useMemo<PopoverAnchorContextValue>(
		() => ({ anchor, setAnchor }),
		[anchor]
	);
	if (isMobile && mobile === "drawer") {
		const {
			open,
			defaultOpen,
			onOpenChange,
			onOpenChangeComplete,
			actionsRef,
			triggerId,
			defaultTriggerId,
			children,
		} = props;
		return (
			<PopoverAnchorContext.Provider value={value}>
				<OverlayDrawerContext.Provider value={true}>
					<DrawerPrimitive.Root
						actionsRef={actionsRef}
						data-slot="popover"
						defaultOpen={defaultOpen}
						defaultTriggerId={defaultTriggerId}
						onOpenChange={(nextOpen, details) => {
							// SAFETY: the drawer reports trigger, outside, escape, close,
							// focus and imperative reasons like the popover, plus "swipe";
							// callers only read open, reason and event.
							onOpenChange?.(
								nextOpen,
								details as PopoverPrimitive.Root.ChangeEventDetails
							);
						}}
						onOpenChangeComplete={onOpenChangeComplete}
						open={open}
						triggerId={triggerId}
					>
						{children}
					</DrawerPrimitive.Root>
				</OverlayDrawerContext.Provider>
			</PopoverAnchorContext.Provider>
		);
	}
	return (
		<PopoverAnchorContext.Provider value={value}>
			<OverlayDrawerContext.Provider value={false}>
				<PopoverPrimitive.Root data-slot="popover" {...props} />
			</OverlayDrawerContext.Provider>
		</PopoverAnchorContext.Provider>
	);
}

function mergeMessageReadTriggerClasses(
	className: PopoverPrimitive.Trigger.Props["className"]
): PopoverPrimitive.Trigger.Props["className"] {
	const recipe =
		"inline-flex items-center gap-1 rounded-full outline-none transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background";
	if (isNativeFunction(className)) {
		return (state) => {
			const custom = className(state);
			return custom ? `${recipe} ${custom}` : recipe;
		};
	}
	return className ? `${recipe} ${className}` : recipe;
}

function mergeNativeTriggerPurposeClasses(
	className: PopoverPrimitive.Trigger.Props["className"],
	recipe: string
): PopoverPrimitive.Trigger.Props["className"] {
	if (isNativeFunction(className)) {
		return (state) => cn(recipe, className(state));
	}
	return cn(recipe, className);
}

function PopoverTrigger({
	className,
	variant = "default",
	size = "default",
	...props
}: PopoverPrimitive.Trigger.Props & {
	variant?:
		| "default"
		| "muted"
		| "date-range"
		| "marketplace-add"
		| "message-read-receipt"
		| "sessions"
		| "system-status"
		| "startup-wallpaper";
	size?: "default" | "compact";
}) {
	const nativePurposeRecipe =
		variant === "sessions"
			? "flex size-8 shrink-0 items-center justify-center rounded-xl text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
			: variant === "system-status"
				? "flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-muted-foreground text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
				: variant === "startup-wallpaper"
					? "flex h-9 items-center gap-2 rounded-full px-3.5 font-medium text-white text-xs border border-white/25 bg-white/[0.12] shadow-[inset_0_1px_0_rgba(255,255,255,0.55),inset_0_-1px_1px_rgba(255,255,255,0.12),inset_0_0_12px_rgba(255,255,255,0.08),0_10px_30px_rgba(0,0,0,0.25)] backdrop-blur-2xl backdrop-saturate-[1.8] transition-[background-color,transform,box-shadow] hover:bg-white/[0.2] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
					: undefined;
	const localizedChildren = useLocalizedText(props.children, { literal: true });
	const localizedAriaLabel = useLocalizedString(props["aria-label"]);
	const localizedTitle = useLocalizedString(props.title);
	const isDrawer = useOverlayIsDrawer();
	const triggerClassName =
		nativePurposeRecipe === undefined
			? variant === "message-read-receipt"
				? mergeMessageReadTriggerClasses(className)
				: variant === "default" && size === "default"
					? className
					: cn(
							variant === "muted" &&
								"rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
							size === "compact" && "px-2 py-1 text-xs",
							variant === "marketplace-add" &&
								"gap-1.5 rounded-md px-2 text-muted-foreground text-sm transition-colors hover:bg-accent hover:text-foreground",
							variant === "date-range" &&
								"inline-flex h-9 items-center gap-2 rounded-lg bg-input/50 px-3 text-sm outline-none transition-colors duration-150 ease-out hover:bg-input/80 hover:duration-0 focus-visible:ring-3 focus-visible:ring-ring aria-expanded:bg-input/80",
							className
						)
			: mergeNativeTriggerPurposeClasses(className, nativePurposeRecipe);
	if (isDrawer) {
		// A phone has no hover: the drawer trigger opens on a tap, so the hover
		// timing and the popover handle do not apply.
		const {
			openOnHover: _openOnHover,
			delay: _delay,
			closeDelay: _closeDelay,
			handle: _handle,
			payload: _payload,
			...triggerProps
		} = props;
		return (
			<DrawerPrimitive.Trigger
				className={triggerClassName}
				data-slot="popover-trigger"
				{...triggerProps}
				aria-label={localizedAriaLabel}
				title={localizedTitle}
			>
				{localizedChildren}
			</DrawerPrimitive.Trigger>
		);
	}
	return (
		<PopoverPrimitive.Trigger
			className={triggerClassName}
			data-slot="popover-trigger"
			{...props}
			aria-label={localizedAriaLabel}
			title={localizedTitle}
		>
			{localizedChildren}
		</PopoverPrimitive.Trigger>
	);
}

/*
 * Radix-style anchor. `virtualRef` registers a virtual anchor and renders
 * nothing; `asChild` makes the single child element the anchor; otherwise the
 * children render inside a span that becomes the anchor.
 */
function PopoverAnchor({
	asChild = false,
	virtualRef,
	className,
	children,
	...props
}: ComponentProps<"span"> & {
	asChild?: boolean | undefined;
	virtualRef?: { current: Element | null | undefined } | undefined;
	className?: string | undefined;
	children?: ReactNode;
}) {
	const ctx = useContext(PopoverAnchorContext);
	const setAnchor = ctx?.setAnchor;
	const ref = useRef<HTMLElement | null>(null);
	// Register the element itself for virtual anchors: callers pass a fresh
	// `{ current }` object each render, which would re-run this effect forever.
	const target = virtualRef ? (virtualRef.current ?? null) : ref;
	useEffect(() => {
		if (!setAnchor) {
			return;
		}
		setAnchor(target);
		return () => setAnchor(null);
	}, [setAnchor, target]);
	if (virtualRef) {
		return null;
	}
	if (asChild && isValidElement<{ ref?: Ref<HTMLElement> }>(children)) {
		return cloneElement(children, {
			ref: composeRefs(ref, children.props.ref),
		});
	}
	return (
		<span className={className} data-slot="popover-anchor" ref={ref} {...props}>
			{children}
		</span>
	);
}

const POPOVER_SPACING = {
	default: "",
	compact: "gap-2 p-2",
	rail: "p-3",
	flush: "p-0",
	inset: "p-2",
	menu: "gap-0 p-2",
	"dense-menu": "gap-0 p-1.5",
	"small-inset": "p-1",
	"choice-grid": "gap-1 p-2",
	form: "gap-3",
} as const;

const POPOVER_APPEARANCE = {
	"message-read-list": "gap-3 bg-popover p-3",
	"composer-menu": "",
	"agent-recipient-list": "w-72 gap-1 bg-popover p-1.5",
} as const;

/*
 * In the phone drawer the caller's layout classes sit on a wrapper inside the
 * drawer card; these undo what belongs to an anchored popup (its width, its
 * own height and scroll, its frame and shadow).
 */
const DRAWER_BODY_RESET_CLASSES =
	"!h-auto !max-h-none !min-h-0 !w-full !min-w-0 !max-w-none !overflow-visible !rounded-none !border-0 !bg-transparent !shadow-none";

function PopoverContent({
	className,
	appearance,
	spacing = "default",
	corners = "default",
	positionerClassName,
	align = "center",
	alignOffset = 0,
	side = "bottom",
	sideOffset = 4,
	initialFocus,
	finalFocus,
	onKeyDown,
	onOpenAutoFocus,
	onCloseAutoFocus,
	onEscapeKeyDown,
	...props
}: PopoverPrimitive.Popup.Props &
	Pick<
		PopoverPrimitive.Positioner.Props,
		"align" | "alignOffset" | "side" | "sideOffset"
	> & {
		positionerClassName?: string | undefined;
		appearance?: keyof typeof POPOVER_APPEARANCE | undefined;
		spacing?: keyof typeof POPOVER_SPACING | undefined;
		corners?: "default" | "rounded" | undefined;
		/** Radix-style: call `preventDefault()` to keep focus where it is on open. */
		onOpenAutoFocus?: LegacyFocusHandler | undefined;
		/** Radix-style: call `preventDefault()` to keep focus where it is on close. */
		onCloseAutoFocus?: LegacyFocusHandler | undefined;
		onEscapeKeyDown?: ((event: PopupKeyDownEvent) => void) | undefined;
	}) {
	const ctx = useContext(PopoverAnchorContext);
	const direction = useDirection();
	const isDrawer = useOverlayIsDrawer();
	const localizedChildren = useLocalizedText(props.children, { literal: true });
	const handleKeyDown = onEscapeKeyDown
		? (event: PopupKeyDownEvent) => {
				if (event.key === "Escape") {
					onEscapeKeyDown(event);
				}
				onKeyDown?.(event);
			}
		: onKeyDown;
	const resolvedInitialFocus = initialFocus ?? toFocusTarget(onOpenAutoFocus);
	const resolvedFinalFocus = finalFocus ?? toFocusTarget(onCloseAutoFocus);
	const layoutClasses = cn(
		POPOVER_SPACING[spacing],
		corners === "rounded" && "rounded-xl",
		appearance !== undefined && POPOVER_APPEARANCE[appearance],
		className
	);
	if (isDrawer) {
		const { children: _children, ...popupProps } = props;
		return (
			<DrawerSurface
				data-drawer-mode="true"
				data-slot="popover-content"
				finalFocus={resolvedFinalFocus}
				initialFocus={resolvedInitialFocus}
				// SAFETY: the popover and drawer popups take the same element props;
				// only the state handed to style/render callbacks differs.
				onKeyDown={handleKeyDown as DrawerPrimitive.Popup.Props["onKeyDown"]}
				// The positioner's stacking layer (a popover inside a high-layer host
				// such as Ask Ryu) carries over to the drawer, or it opens behind it.
				overlayClassName={positionerClassName}
				viewportClassName={positionerClassName}
				// SAFETY: as above, the same element props on a different popup.
				{...(popupProps as DrawerPrimitive.Popup.Props)}
			>
				<div
					className={cn(
						"flex flex-col gap-4 p-4 pt-2 text-sm",
						layoutClasses,
						DRAWER_BODY_RESET_CLASSES
					)}
					data-slot="popover-body"
				>
					{localizedChildren}
				</div>
			</DrawerSurface>
		);
	}
	return (
		<PopoverPrimitive.Portal container={usePortalContainer()}>
			<PopoverPrimitive.Backdrop
				className="ryu-popup-overlay"
				data-slot="popover-overlay"
			/>
			<PopoverPrimitive.Positioner
				align={align}
				alignOffset={alignOffset}
				anchor={
					// SAFETY: Base UI's positioning resolver treats a ref whose current
					// value is missing as no anchor; its declared ref slot omits
					// undefined, so the native ref object is passed through as is.
					(ctx?.anchor ??
						undefined) as PopoverPrimitive.Positioner.Props["anchor"]
				}
				className={cn("isolate z-50", positionerClassName)}
				side={side}
				sideOffset={sideOffset}
			>
				<PopoverPrimitive.Popup
					className={cn(
						"data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-start-2 data-[side=inline-start]:slide-in-from-end-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:fade-in-0 data-open:zoom-in-95 data-closed:fade-out-0 data-closed:zoom-out-95 relative z-50 flex w-72 origin-(--transform-origin) flex-col gap-4 rounded-xl border border-border bg-popover p-4 text-popover-foreground text-sm shadow-(--shadow-popover) outline-hidden duration-(--dropdown-open-dur) ease-(--dropdown-ease) data-closed:animate-out data-open:animate-in data-closed:duration-(--dropdown-close-dur)",
						layoutClasses
					)}
					data-slot="popover-content"
					finalFocus={resolvedFinalFocus}
					initialFocus={resolvedInitialFocus}
					onKeyDown={handleKeyDown}
					{...props}
					dir={direction}
				>
					{localizedChildren}
				</PopoverPrimitive.Popup>
			</PopoverPrimitive.Positioner>
		</PopoverPrimitive.Portal>
	);
}

function PopoverHeader({ className, ...props }: ComponentProps<"div">) {
	return (
		<div
			className={cn("flex flex-col gap-1 text-sm", className)}
			data-slot="popover-header"
			{...props}
		/>
	);
}

function PopoverTitle({
	className,
	children,
	...props
}: PopoverPrimitive.Title.Props) {
	const localizedChildren = useLocalizedText(children, { literal: true });
	const isDrawer = useOverlayIsDrawer();
	if (isDrawer) {
		return (
			<DrawerPrimitive.Title
				className={cn("font-medium text-base", className)}
				data-slot="popover-title"
				{...props}
			>
				{localizedChildren}
			</DrawerPrimitive.Title>
		);
	}
	return (
		<PopoverPrimitive.Title
			className={cn("font-medium text-base", className)}
			data-slot="popover-title"
			{...props}
		>
			{localizedChildren}
		</PopoverPrimitive.Title>
	);
}

function PopoverDescription({
	className,
	children,
	...props
}: PopoverPrimitive.Description.Props) {
	const localizedChildren = useLocalizedText(children, { literal: true });
	const isDrawer = useOverlayIsDrawer();
	if (isDrawer) {
		return (
			<DrawerPrimitive.Description
				className={cn("text-muted-foreground", className)}
				data-slot="popover-description"
				{...props}
			>
				{localizedChildren}
			</DrawerPrimitive.Description>
		);
	}
	return (
		<PopoverPrimitive.Description
			className={cn("text-muted-foreground", className)}
			data-slot="popover-description"
			{...props}
		>
			{localizedChildren}
		</PopoverPrimitive.Description>
	);
}

export {
	Popover,
	PopoverAnchor,
	PopoverContent,
	PopoverDescription,
	PopoverHeader,
	PopoverTitle,
	PopoverTrigger,
};
