// The header's link shape and the small rules both header variants share:
// where an external link opens, which links hide on narrow screens, and when
// a link counts as the current page.

export interface HeaderLink {
	external?: boolean;
	label: string;
	/**
	 * Hide the top-bar link below this breakpoint. Only set it on a link that
	 * stays reachable another way at narrower widths (Docs is in Resources).
	 */
	minBreakpoint?: "lg";
	/** Open an external link in this tab (the docs share this header's chrome). */
	sameTab?: boolean;
	to: string;
}

export function externalLinkTarget(link: HeaderLink) {
	return link.sameTab
		? {}
		: { rel: "noopener noreferrer", target: "_blank" as const };
}

/** Classes that hide a top-bar link below its `minBreakpoint`. */
export const MIN_BREAKPOINT_CLASS: Record<
	NonNullable<HeaderLink["minBreakpoint"]>,
	string
> = {
	lg: "hidden lg:inline-flex",
};

export function isHeaderLinkActive(pathname: string, link: HeaderLink) {
	return (
		!link.external &&
		(pathname === link.to || pathname.startsWith(`${link.to}/`))
	);
}
