import { afterAll, afterEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

// A bottom sheet stops at half the screen and scrolls its body; the title and
// the actions stay pinned, and the close button sits outside the scroll.
const ownsDom = typeof document === "undefined";
if (ownsDom) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
const { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } =
	await import("./sheet.tsx");

let root: Root | undefined;
let container: HTMLElement | undefined;
afterEach(async () => {
	await act(async () => {
		root?.unmount();
	});
	container?.remove();
	root = undefined;
	container = undefined;
});
afterAll(async () => {
	if (ownsDom) {
		await GlobalRegistrator.unregister();
	}
});

test("a bottom sheet caps at half height and scrolls its body", async () => {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () => {
		root?.render(
			<Sheet open>
				<SheetContent side="bottom">
					<SheetHeader>
						<SheetTitle>Sections</SheetTitle>
					</SheetHeader>
					<p>Body</p>
					<SheetFooter>
						<button type="button">Done</button>
					</SheetFooter>
				</SheetContent>
			</Sheet>
		);
	});
	const popup = document.querySelector<HTMLElement>(
		'[data-slot="sheet-content"]'
	);
	const body = document.querySelector<HTMLElement>('[data-slot="sheet-body"]');
	expect(popup?.className).toContain("data-[side=bottom]:max-h-[50dvh]");
	// Phones only: from md up a bottom sheet stops at 80vh, as a drawer does.
	expect(popup?.className).toContain("md:data-[side=bottom]:max-h-[80vh]");
	expect(popup?.className).not.toMatch(/data-\[side=(left|right)\]:max-h/);
	expect(body?.parentElement).toBe(popup ?? null);
	expect(body?.className).toContain("overflow-y-auto");
	expect(body?.className).toContain("overscroll-contain");
	expect(body?.hasAttribute("data-lenis-prevent")).toBe(true);
	expect(
		document.querySelector('[data-slot="sheet-header"]')?.className
	).toContain("sticky top-0");
	expect(
		document.querySelector('[data-slot="sheet-footer"]')?.className
	).toContain("sticky bottom-0");
	// The close button is not inside the scrolling body.
	const close = popup?.querySelector('[data-slot="sheet-close"]');
	expect(close?.parentElement).toBe(popup ?? null);
});

test("a side sheet keeps its full height on its own side", async () => {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	await act(async () => {
		root?.render(
			<Sheet open>
				<SheetContent side="left">
					<SheetHeader>
						<SheetTitle>Chats</SheetTitle>
					</SheetHeader>
					<p>Body</p>
				</SheetContent>
			</Sheet>
		);
	});
	const popup = document.querySelector<HTMLElement>(
		'[data-slot="sheet-content"]'
	);
	expect(popup?.getAttribute("data-side")).toBe("left");
	// Pinned to the top and the bottom edge, so it runs the full height.
	expect(popup?.className).toContain("data-[side=left]:top-2");
	expect(popup?.className).toContain("data-[side=left]:bottom-[");
	expect(popup?.className).not.toMatch(/(^|\s)max-h-/);
});
