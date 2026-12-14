// The way out of a failed app update: the release page that offers the same
// version's installers, opened in the user's browser.
//
// An update that cannot be installed in-app (an older build's feed without the
// recovery declaration, a failed download, a refused handoff) must still leave
// the user one click from the installer. sileo's `button` slot is already spent
// on Retry, so the link lives in the toast body.

import { safeHttpUrl } from "@ryu/marketplace/catalog/safe-url";
import type { MouseEvent, PointerEvent, ReactNode } from "react";
import { openExternal } from "@/lib/tauri-bridge.ts";
import type { UpdateCheck } from "@/src/lib/api/update.ts";

/** The public download page, for a verdict that names no release page. */
export const UPDATE_DOWNLOADS_URL = "https://ryuhq.com/download?ref=ryu-app";

/** The release page for `verdict`'s version, else the public download page. */
export function updateDownloadUrl(
	verdict: Pick<UpdateCheck, "html_url">
): string {
	return safeHttpUrl(verdict.html_url) ?? UPDATE_DOWNLOADS_URL;
}

/** Open `url` in the system browser; the webview never navigates away. */
export function openUpdateDownload(
	url: string,
	openNative: (url: string) => Promise<void> = openExternal
): void {
	openNative(url).catch((error: unknown) => {
		console.warn("[app-update] could not open the download page:", error);
		window.open(url, "_blank", "noopener");
	});
}

interface UpdateFailureBodyProps {
	onOpen: (url: string) => void;
	sentence: string;
	url: string;
}

function UpdateFailureBody({ onOpen, sentence, url }: UpdateFailureBodyProps) {
	const open = (event: MouseEvent<HTMLAnchorElement>) => {
		// The toast must not treat the click as its own, and the webview must
		// not load the page in place of the app.
		event.preventDefault();
		event.stopPropagation();
		onOpen(url);
	};
	// sileo's toast is a <button> that captures the pointer on pointerdown for
	// swipe-to-dismiss. A captured pointer sends the click to that button, so
	// the link's own click handler never runs and nothing opens.
	const keepPointer = (event: PointerEvent<HTMLAnchorElement>) => {
		event.stopPropagation();
	};
	return (
		<div className="space-y-1.5">
			<p>{sentence}</p>
			<a
				className="inline-block font-medium underline underline-offset-2"
				data-update-download-link=""
				href={url}
				onClick={open}
				onPointerDown={keepPointer}
				rel="noopener"
				target="_blank"
			>
				Open downloads
			</a>
		</div>
	);
}

/** A failure toast body: the sentence, then a link to download by hand. */
export function updateFailureDescription(
	sentence: string,
	url: string,
	onOpen: (url: string) => void = openUpdateDownload
): ReactNode {
	return <UpdateFailureBody onOpen={onOpen} sentence={sentence} url={url} />;
}
