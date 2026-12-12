"use client";

import * as Lightbox from "@ramka/react/lightbox";
import { Download, Minus, Play, Plus, X } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useId, useState } from "react";
import { cn } from "../lib/utils.ts";
import styles from "./media-lightbox.module.css";

/**
 * Every word the viewer shows or announces. The host app passes them in its
 * own language (web `tl()`, the docs copy tables, the chat app's strings), so
 * this component ships no copy of its own.
 */
export interface MediaLightboxLabels {
	/** The close control. */
	close: string;
	/** The viewer dialog's accessible name. */
	dialog: string;
	/** The download link. Leave out to show no download link. */
	download?: string;
	/** The inline trigger's accessible name. */
	trigger: string;
	/** Image zoom controls. */
	zoomIn: string;
	zoomOut: string;
}

export interface MediaSize {
	height: number;
	width: number;
}

export interface MediaLightboxProps {
	/** Describes the image for the copy shown in the viewer. */
	alt: string;
	/** Shown under the media in the viewer. */
	caption?: ReactNode;
	/**
	 * What the trigger shows inline. Leave out for the media itself; pass your
	 * own (a themed cover, say) when the page needs a different element.
	 */
	children?: ReactNode;
	/** Classes for the trigger button. */
	className?: string;
	/** Reading direction for the viewer's keyboard and swipe navigation. */
	dir?: "ltr" | "rtl";
	/** File name the download link saves as. */
	downloadName?: string;
	/** Intrinsic height. Read from the media when left out. */
	height?: number;
	kind?: "image" | "video";
	labels: MediaLightboxLabels;
	/** Classes for the default inline media element. */
	mediaClassName?: string;
	/** Video poster frame. */
	poster?: string;
	/** The image or video shown inline and in the viewer. */
	src: string;
	/** `data-slot` for the trigger, so hosts and tests can find their own. */
	triggerSlot?: string;
	/** Intrinsic width. Read from the media when left out. */
	width?: number;
}

/** The intrinsic size of a loaded image or video element, if it has one yet. */
export function naturalMediaSize(
	node: HTMLImageElement | HTMLVideoElement | null
): MediaSize | null {
	if (!node) {
		return null;
	}
	const width =
		node instanceof HTMLVideoElement ? node.videoWidth : node.naturalWidth;
	const height =
		node instanceof HTMLVideoElement ? node.videoHeight : node.naturalHeight;
	return width > 0 && height > 0 ? { height, width } : null;
}

/**
 * Inline media that opens full screen in the ramka lightbox: Escape, the close
 * control, a click outside the media or a swipe down closes it; images zoom by
 * pinch, double tap, ctrl+wheel or the zoom controls. Colors come from the
 * host theme's tokens, so it follows light and dark.
 */
export function MediaLightbox({
	alt,
	caption,
	children,
	className,
	dir,
	downloadName,
	height,
	kind = "image",
	labels,
	mediaClassName,
	poster,
	src,
	triggerSlot = "media-lightbox-trigger",
	width,
}: MediaLightboxProps) {
	const itemId = useId();
	const [measured, setMeasured] = useState<MediaSize | null>(null);
	const measure = useCallback(
		(node: HTMLImageElement | HTMLVideoElement | null) => {
			const next = naturalMediaSize(node);
			if (next) {
				setMeasured((current) =>
					current?.width === next.width && current.height === next.height
						? current
						: next
				);
			}
		},
		[]
	);
	const size = width && height ? { height, width } : (measured ?? undefined);

	return (
		<Lightbox.Root dir={dir}>
			<Lightbox.Trigger
				aria-label={labels.trigger}
				className={cn(styles.trigger, className)}
				crossfade={kind === "video" ? "both" : undefined}
				data-slot={triggerSlot}
				itemId={itemId}
			>
				{({ imageRef, morphRef }) =>
					children ??
					(kind === "video" ? (
						<span className={styles.videoFrame}>
							<video
								aria-hidden="true"
								className={mediaClassName}
								muted
								onLoadedMetadata={(event) => measure(event.currentTarget)}
								playsInline
								poster={poster}
								preload="metadata"
								ref={(node) => {
									morphRef(node);
									measure(node);
								}}
								src={src}
								tabIndex={-1}
							/>
							<span aria-hidden="true" className={styles.play}>
								<Play />
							</span>
						</span>
					) : (
						<img
							alt={alt}
							className={mediaClassName}
							onLoad={(event) => measure(event.currentTarget)}
							ref={(node) => {
								imageRef(node);
								morphRef(node);
								measure(node);
							}}
							src={src}
						/>
					))
				}
			</Lightbox.Trigger>
			<Lightbox.Portal>
				<Lightbox.Backdrop className={styles.backdrop} />
				<Lightbox.Content
					aria-label={labels.dialog}
					className={styles.content}
					data-slot="media-lightbox"
				>
					<Lightbox.Item
						caption={caption}
						className={styles.item}
						index={0}
						itemId={itemId}
					>
						{kind === "video" ? (
							<Lightbox.Media
								className={styles.media}
								height={size?.height}
								width={size?.width}
							>
								<video
									autoPlay
									className={styles.video}
									controls
									onLoadedMetadata={(event) => measure(event.currentTarget)}
									playsInline
									poster={poster}
									src={src}
								/>
							</Lightbox.Media>
						) : (
							<Lightbox.Zoom className={styles.zoom}>
								<Lightbox.Media
									className={styles.media}
									height={size?.height}
									width={size?.width}
								>
									<img
										alt={alt}
										draggable={false}
										height={size?.height}
										onLoad={(event) => measure(event.currentTarget)}
										src={src}
										width={size?.width}
									/>
								</Lightbox.Media>
							</Lightbox.Zoom>
						)}
					</Lightbox.Item>
					<div className={styles.toolbar}>
						{labels.download ? (
							<a
								aria-label={labels.download}
								className={styles.button}
								download={downloadName ?? ""}
								href={src}
								rel="noopener noreferrer"
							>
								<Download aria-hidden="true" />
							</a>
						) : null}
						<Lightbox.Close aria-label={labels.close} className={styles.button}>
							<X aria-hidden="true" />
						</Lightbox.Close>
					</div>
					<div className={styles.footer}>
						{caption ? <Lightbox.Caption className={styles.caption} /> : null}
						{kind === "image" ? (
							<div className={styles.zoomBar}>
								<Lightbox.ZoomOut
									aria-label={labels.zoomOut}
									className={styles.zoomButton}
								>
									<Minus aria-hidden="true" />
								</Lightbox.ZoomOut>
								<Lightbox.ZoomIn
									aria-label={labels.zoomIn}
									className={styles.zoomButton}
								>
									<Plus aria-hidden="true" />
								</Lightbox.ZoomIn>
							</div>
						) : null}
					</div>
				</Lightbox.Content>
			</Lightbox.Portal>
		</Lightbox.Root>
	);
}
