"use client";

import { formatPercent } from "@ryu/i18n/format-percent";
import { useContext } from "react";
import { createPortal } from "react-dom";
import { ReleaseMark } from "../release-mark.tsx";
import { headerMarkIn } from "./bus.ts";
import {
	EXIT,
	MovieClockContext,
	useMoviePlaying,
	useMovieTime,
} from "./clock.ts";
import { Planet } from "./planet.tsx";
import styles from "./release-movie.module.css";
import {
	activeCard,
	catchStars,
	constellationFade,
	constellationGlow,
	constellationLines,
	dawn,
	doomAt,
	foomFlash,
	LOOP,
	NODES,
	RYU_ENTER,
	ramp,
	ryuPose,
} from "./timeline.ts";

// The movie's pieces over the sky: the constellation Ryu builds, the stars it
// catches, the feature cards, Ryu itself, the p(doom) gauge, and the full-hero
// light of impact and dawn.

/** The caught stars, the lines between them, and their glow. */
export function MovieConstellation() {
	const t = useMovieTime() ?? 0;
	const glow = constellationGlow(t);
	const lines = constellationLines(t);
	const stars = catchStars(t);
	return (
		<div aria-hidden="true" className={styles.layer}>
			<svg
				className={styles.lines}
				preserveAspectRatio="none"
				viewBox="0 0 100 100"
			>
				<title>Constellation</title>
				{lines.map((drawn, index) => {
					const from = NODES[index];
					const to = NODES[index + 1];
					if (!(from && to) || drawn <= 0) {
						return null;
					}
					return (
						<line
							key={`${from.x}-${to.x}`}
							opacity={(0.35 + glow * 0.65) * constellationFade(t)}
							vectorEffect="non-scaling-stroke"
							x1={from.x}
							x2={from.x + (to.x - from.x) * drawn}
							y1={from.y}
							y2={from.y + (to.y - from.y) * drawn}
						/>
					);
				})}
			</svg>
			{stars.map((star) => (
				<span
					className={styles.caughtStar}
					data-movie-caught={star.label}
					data-placed={star.placed ? "" : undefined}
					key={star.key}
					style={{
						left: `${star.x}%`,
						opacity: star.placed
							? (0.55 + glow * 0.45) * constellationFade(t)
							: 1,
						top: `${star.y}%`,
					}}
				>
					<Planet piece={star.label} size="1.9rem" />
					<span className={styles.caughtLabel}>{star.label}</span>
				</span>
			))}
		</div>
	);
}

/** The card for the piece Ryu just placed: what Ryu does with it. */
export function MovieCard() {
	const t = useMovieTime() ?? 0;
	const card = activeCard(t);
	const node = card ? NODES[card.index] : null;
	if (!(card && node)) {
		return null;
	}
	// Cards open below their star, toward the middle of the hero.
	const leftSide = node.x < 50;
	return (
		<div
			aria-hidden="true"
			className={styles.card}
			data-movie-card={card.feature.title}
			style={{
				left: leftSide ? `${node.x}%` : undefined,
				right: leftSide ? undefined : `${100 - node.x}%`,
				opacity: card.shown,
				top: `calc(${node.y}% + 1.5rem)`,
				transform: `translateY(${(1 - card.shown) * 10}px) scale(${0.96 + card.shown * 0.04})`,
			}}
		>
			<span className={styles.cardTitle}>{card.feature.title}</span>
			<span className={styles.cardBody}>{card.feature.body}</span>
		</div>
	);
}

const RYU_SIZE = 88;
/** How long Ryu takes to fly down from the header when the movie starts. */
const ENTER = 1.4;

/** Ryu, the movie's lead. It is the header's mark, flown down into the hero
 * when the movie starts (the header hides its own while it is away) and flown
 * home when it stops. It renders into <body>, above the fixed header and its
 * blur, placed in page coordinates over the hero, so the flight is seamless. */
export function MovieRyu() {
	const clock = useContext(MovieClockContext);
	const playing = useMoviePlaying();
	const t = useMovieTime() ?? 0;
	if (!(clock && playing)) {
		return null;
	}
	const frame = document.querySelector('[data-testid="hero-surface"]');
	if (!frame) {
		return null;
	}
	const pose = ryuPose(t);
	// Between the header and the hero, Ryu travels from the header mark's spot
	// and grows to its hero size; it shrinks back on the way home.
	// It also flies home at the end of every loop and back down as the next
	// one starts, so the loop begins and ends as the page does: Ryu in the header.
	const exiting = clock.exiting();
	if (t < RYU_ENTER && exiting === null) {
		return null;
	}
	const away =
		exiting === null
			? Math.max(1 - ramp(t, RYU_ENTER, ENTER), ramp(t, LOOP - ENTER, ENTER))
			: Math.max(ramp(exiting, 0, EXIT), 1 - ramp(t, RYU_ENTER, ENTER));
	const home = away > 0 ? headerMarkIn(frame) : null;
	const x = home ? pose.x + (home.x - pose.x) * away : pose.x;
	const y = home ? pose.y + (home.y - pose.y) * away : pose.y;
	const scale = home ? 1 + (home.size / RYU_SIZE - 1) * away : 1;
	const box = frame.getBoundingClientRect();
	return createPortal(
		<div
			aria-hidden="true"
			className={styles.ryu}
			data-movie-ryu=""
			ref={markAway}
			style={{
				left: box.left + window.scrollX + (box.width * x) / 100,
				opacity: pose.opacity,
				top: box.top + window.scrollY + (box.height * y) / 100,
				transform: `translate(-50%, -50%) rotate(${pose.rotate * (1 - away)}deg) scale(${scale})`,
			}}
		>
			<ReleaseMark size={RYU_SIZE} />
		</div>,
		document.body
	);
}

/** While Ryu is down in the hero, the header hides its own (release-theme.module.css). */
function markAway(node: HTMLDivElement | null) {
	if (node) {
		document.documentElement.dataset.releaseRyuAway = "";
		return () => {
			delete document.documentElement.dataset.releaseRyuAway;
		};
	}
}

/** The p(doom) gauge: a half dial and the percentage. */
export function MovieGauge() {
	const playing = useMoviePlaying();
	const t = useMovieTime() ?? 0;
	if (!playing) {
		return null;
	}
	const doom = doomAt(t);
	const angle = -90 + (doom / 100) * 180;
	const hot = doom > 60;
	return (
		<div
			aria-hidden="true"
			className={styles.gauge}
			data-hot={hot ? "" : undefined}
			data-movie-gauge=""
		>
			<svg className={styles.dial} viewBox="0 0 64 36">
				<title>p(doom)</title>
				<path className={styles.dialTrack} d="M6 32 A26 26 0 0 1 58 32" />
				<path
					className={styles.dialFill}
					d="M6 32 A26 26 0 0 1 58 32"
					pathLength={100}
					strokeDasharray={`${doom} 100`}
				/>
				<line
					className={styles.needle}
					transform={`rotate(${angle} 32 32)`}
					x1="32"
					x2="32"
					y1="32"
					y2="11"
				/>
			</svg>
			<span className={styles.gaugeText}>
				<span className={styles.gaugeLabel}>p(doom)</span>
				<span className={styles.gaugeValue}>
					{formatPercent(Math.round(doom) / 100)}
				</span>
			</span>
		</div>
	);
}

/** The flash of the big impact and the dawn after, over the whole hero. */
export function MovieScreenLight() {
	const t = useMovieTime() ?? 0;
	const flash = foomFlash(t);
	const morning = dawn(t);
	return (
		<>
			{flash > 0 ? (
				<div
					aria-hidden="true"
					className={styles.screenFlash}
					style={{ opacity: flash * 0.85 }}
				/>
			) : null}
			{morning > 0 ? (
				<div
					aria-hidden="true"
					className={styles.dawn}
					style={{ opacity: morning }}
				/>
			) : null}
		</>
	);
}
