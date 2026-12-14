import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NotificationBell } from "./notification-bell.tsx";

const ROLL_VARIABLE = "--notification-bell-3-y";
const ROLL_OFFSET = /--notification-bell-3-y:\s*([^;"]+)/g;
// translateY(-300%) lifts the tile placed at top 300% into the window.
const TILE_THREE_AT_300 = /--notification-digit-top:\s*300%[^>]*>3</;

function moduleRule(css: string, selector: string): string {
	const start = css.indexOf(`${selector} {`);
	return start === -1 ? "" : css.slice(start, css.indexOf("}", start));
}

function rollOffsets(count: number): string[] {
	const html = renderToStaticMarkup(<NotificationBell count={count} />);
	return [...html.matchAll(ROLL_OFFSET)].map((match) => match[1]?.trim() ?? "");
}

describe("NotificationBell count badge", () => {
	test("rolls each digit column to the tile of its value", () => {
		expect(rollOffsets(3)).toEqual(["-300%"]);
		// Tens then ones: the tens column sits on 1, the ones column on 12.
		expect(rollOffsets(12)).toEqual(["-100%", "-1200%"]);
	});

	test("draws the value's tile at the offset the roll moves to", () => {
		const html = renderToStaticMarkup(<NotificationBell count={3} />);
		expect(html).toMatch(TILE_THREE_AT_300);
	});

	test("moves the roll by the percentage offset as given", async () => {
		// The offset is a percentage. Any arithmetic with a length (such as
		// `* 1px`) makes the transform invalid, which leaves every badge on 0.
		const css = await Bun.file(
			new URL("./notification-bell.drawing.module.css", import.meta.url)
		).text();
		const roll = moduleRule(css, ".digitRoll");

		expect(roll).toContain(`transform: translateY(var(${ROLL_VARIABLE}`);
		expect(roll).not.toContain("calc(");
	});
});
