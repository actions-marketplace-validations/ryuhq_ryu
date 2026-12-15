import { formatPercent } from "@ryu/i18n/format-percent";
import { useLiteralMessages } from "@ryu/i18n/react";
import {
	HoverCard,
	HoverCardContent,
	HoverCardTrigger,
} from "@ryu/ui/components/hover-card";
import { isNativeNumber } from "@ryu/ui/lib/native-primitive-observation.ts";
import { formatCount } from "@ryu/ui/lib/number-format.ts";
import { cn } from "@ryu/ui/lib/utils";
import { useEffect, useState } from "react";
import { useContextBreakdownHost } from "../context-breakdown-host-context.tsx";
import { contextKindPieces } from "../context-breakdown-model.ts";
import {
	ContextAction,
	ContextChip,
	ContextStackBar,
	formatCompactTokens,
	type MeterSegment,
	ROOM_KEY,
	RollingFigure,
} from "../context-meter-visual.tsx";
import {
	CONTEXT_CRITICAL_PCT,
	CONTEXT_WARN_PCT,
	ContextRing,
	type ContextUsage,
} from "../context-usage.tsx";
import {
	isNonPositiveContextCount,
	isPositiveContextCount,
	nativeContextPct,
	nativeContextRemaining,
} from "../native-context-usage.mjs";
import type { NativeTokenOperand } from "../native-token-count.mjs";
import { PromptCacheSummary } from "../prompt-cache-summary.tsx";

/** A finite token count, or undefined for anything else. */
function count(value: NativeTokenOperand | undefined): number | undefined {
	if (typeof value === "bigint" || typeof value === "string") {
		const n = Number(value);
		return Number.isFinite(n) ? n : undefined;
	}
	return isNativeNumber(value) && Number.isFinite(value) ? value : undefined;
}

/* The hover card's pieces. The same hues as the Context panel's bands
 * (`SEGMENT_STYLES`), so blue reads as "the conversation" on both. */
const FILL = {
	cached: "bg-[#2a78d6] dark:bg-[#3987e5]",
	written: "bg-[#eda100] dark:bg-[#c98500]",
	input: "bg-[#4a3aa7] dark:bg-[#9085e9]",
	output: "bg-[#1baf7a] dark:bg-[#199e70]",
	other: "bg-muted-foreground/50",
} as const;

/**
 * Split what the window holds into the pieces the last turn reported: prompt
 * cache reads, cache writes, fresh input, and the reply. When those do not add
 * up to the window's own count the gap is drawn as "Other" (or the pieces are
 * scaled down to fit), so the bar always ends where the percentage says.
 */
export function usageSegments(usage: ContextUsage, used: number) {
	const prompt = count(usage.promptTokens);
	const read = count(usage.cacheReadTokens ?? usage.cachedTokens) ?? 0;
	const written = count(usage.cacheWriteTokens) ?? 0;
	const hasCache = read > 0 || written > 0;
	const fresh =
		count(usage.cacheMissTokens) ??
		(prompt === undefined
			? undefined
			: Math.max(0, prompt - (hasCache ? read + written : 0)));
	const output = count(usage.completionTokens) ?? 0;
	const pieces: MeterSegment[] = [];
	if (read > 0) {
		pieces.push({
			className: FILL.cached,
			key: "cached",
			label: "Cached",
			tokens: read,
		});
	}
	if (written > 0) {
		pieces.push({
			className: FILL.written,
			key: "written",
			label: "Cache write",
			tokens: written,
		});
	}
	if (fresh && fresh > 0) {
		pieces.push({
			className: FILL.input,
			key: "input",
			label: hasCache ? "New input" : "Input",
			tokens: fresh,
		});
	}
	if (output > 0) {
		pieces.push({
			className: FILL.output,
			key: "output",
			label: "Output",
			tokens: output,
		});
	}
	const sum = pieces.reduce((a, s) => a + s.tokens, 0);
	if (sum === 0) {
		return [
			{ className: FILL.cached, key: "used", label: "Used", tokens: used },
		];
	}
	if (sum < used) {
		pieces.push({
			className: FILL.other,
			key: "other",
			label: "Other",
			tokens: used - sum,
		});
		return pieces;
	}
	const scale = used / sum;
	return pieces.map((s) => ({ ...s, weight: s.tokens * scale }));
}

/**
 * The card the composer's meter opens on hover. Bencho's Context meter block
 * and nothing more: the name and the one action up top, a big rolling figure,
 * one stacked bar, and chips. Pointing at a chip or a piece lights it, dims the
 * rest, and rolls the figure to its share; leaving puts the total back.
 *
 * The pieces are the KINDS of content in the window (chat, files, tools…) when
 * the shell can supply Core's breakdown, and the turn's own usage (cached, new
 * input, output) when it cannot. The prompt cache and reasoning figures live in
 * the Context panel behind Details; a surface with no panel to open keeps them
 * here, since they would otherwise be nowhere.
 */
function ContextMeterCard({
	onOpen,
	total,
	usage,
	used,
}: {
	onOpen?: () => void;
	total: number;
	usage: ContextUsage;
	used: number;
}) {
	const tl = useLiteralMessages();
	const [hot, setHot] = useState<string | null>(null);
	const host = useContextBreakdownHost();
	const requestBreakdown = host?.request;
	// The card mounts when it opens: that is the moment the breakdown is wanted.
	useEffect(() => {
		requestBreakdown?.();
	}, [requestBreakdown]);
	const kinds = host?.breakdown
		? contextKindPieces(host.breakdown, used, tl)
		: null;
	const segments: MeterSegment[] = kinds ?? usageSegments(usage, used);
	const room = Math.max(0, total - used);
	const hotSegment = segments.find((s) => s.key === hot);
	const figure =
		hot === ROOM_KEY ? room : hotSegment ? hotSegment.tokens : used;
	const caption =
		hot === ROOM_KEY
			? "Free"
			: hotSegment
				? hotSegment.label
				: tl("of {total}", { total: formatCompactTokens(total) });
	const reasoning = count(usage.reasoningTokens);
	return (
		<div className="flex flex-col" onPointerLeave={() => setHot(null)}>
			<div className="flex h-7 items-center justify-between gap-4">
				<span className="font-medium text-comfortable text-foreground leading-5 tracking-[-0.01em]">
					Context
				</span>
				{onOpen ? (
					<ContextAction onClick={onOpen}>Details</ContextAction>
				) : null}
			</div>
			<div className="mt-3 mb-4 flex items-baseline gap-1.5">
				<RollingFigure
					className="font-medium text-3xl text-foreground leading-8"
					text={formatCompactTokens(figure)}
					value={figure}
				/>
				<span className="text-(length:--text-detail) text-muted-foreground">
					{caption}
				</span>
			</div>
			<ContextStackBar
				height={40}
				hot={hot}
				onHot={setHot}
				room={room}
				segments={segments}
			/>
			<div className="mt-4 flex flex-wrap gap-1.5">
				{segments.map((s) => (
					<ContextChip hot={hot} key={s.key} onHot={setHot} segment={s} />
				))}
			</div>
			{onOpen ? null : (
				<>
					{reasoning ? (
						<div className="mt-3 flex items-center justify-between gap-6 text-xs">
							<span className="text-muted-foreground">Reasoning</span>
							<span className="tabular-nums">
								{formatCount(reasoning) ?? "—"}
							</span>
						</div>
					) : null}
					<PromptCacheSummary
						className="mt-3.5 border-border border-t pt-3"
						usage={usage}
					/>
				</>
			)}
		</div>
	);
}

/**
 * Persistent context-window meter for the composer toolbar. Shows how full the
 * model's context window is BEFORE the user sends: a donut ring that shifts
 * muted → amber → red as the conversation grows, with the used percentage
 * beside it. Hovering opens the context card (what the window holds, as one
 * stacked bar) and the prompt cache's hit rate and estimated warmth.
 *
 * With `onOpen` the meter also becomes a button that opens the full Context
 * panel, and the card gets a Details action for the same thing. Without it the
 * meter stays a non-interactive readout, so surfaces with no workspace docks
 * (the island, the extension) are unaffected.
 *
 * Renders nothing until the window size is known AND a turn has reported usage
 * (usage is live-only), so a fresh/reloaded chat shows no meter rather than a
 * misleading empty ring.
 */
export function ContextMeter({
	usage,
	className,
	onOpen,
}: {
	usage: ContextUsage;
	className?: string;
	/** Open the full breakdown. Omit to leave the meter non-interactive. */
	onOpen?: () => void;
}) {
	const tl = useLiteralMessages();
	const { used, total } = usage;
	if (!isPositiveContextCount(total) || isNonPositiveContextCount(used)) {
		return null;
	}
	const pct = nativeContextPct(used, total);
	const remaining = nativeContextRemaining(
		() => total,
		() => used
	);
	const usedCount = count(used) ?? 0;
	const totalCount = count(total) ?? usedCount + remaining;
	const near = pct >= CONTEXT_WARN_PCT;
	const over = pct >= CONTEXT_CRITICAL_PCT;
	// Delays live on the TRIGGER in Base UI (`delay`/`closeDelay`); on the root
	// they were unknown props and silently ignored.
	//
	// Clickability arrives through `render`, NOT by nesting a <button> child:
	// a Base UI trigger renders its own element and wrapping a button inside one
	// crashes. `render` swaps the element the trigger IS, which keeps the hover
	// card and the click on the same node.
	return (
		<HoverCard mobile={onOpen ? "hover" : "drawer"}>
			<HoverCardTrigger
				appearance="context-meter"
				aria-label={
					onOpen
						? tl("Context {percent}% used — open breakdown", {
								percent: String(Math.round(pct)),
							})
						: tl("Context {percent}% used", {
								percent: String(Math.round(pct)),
							})
				}
				className={cn(className)}
				closeDelay={80}
				contextTone={over ? "destructive" : near ? "warning" : undefined}
				delay={120}
				interactive={!!onOpen}
				onClick={onOpen}
				// A real <button> only when it does something: rendering one with no
				// handler would put an empty stop in the composer's tab order.
				render={onOpen ? <button type="button" /> : undefined}
			>
				<ContextRing pct={pct} />
				<span>{formatPercent(pct / 100)}</span>
			</HoverCardTrigger>
			<HoverCardContent
				className="w-[309px] rounded-[20px] p-4"
				typography="compact"
			>
				<ContextMeterCard
					onOpen={onOpen}
					total={totalCount}
					usage={usage}
					used={usedCount}
				/>
			</HoverCardContent>
		</HoverCard>
	);
}
