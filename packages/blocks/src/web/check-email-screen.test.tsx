import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import CheckEmailScreen from "./check-email-screen.tsx";

interface RenderedButton {
	disabled: boolean;
	text: string;
}

function buttons(html: string): RenderedButton[] {
	return [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map((match) => ({
		disabled: /\sdisabled(=|\s|$)/.test(match[1] ?? ""),
		text: (match[2] ?? "").replace(/<[^>]+>/g, ""),
	}));
}

test("names the address and offers resend, a different email and sign in", () => {
	const html = renderToStaticMarkup(
		<CheckEmailScreen email="alice@example.test" />
	);

	expect(html).toContain("Check your email");
	expect(html).toMatch(
		/We sent a link to <span[^>]*data-testid="check-email-address"[^>]*>alice@example\.test<\/span>\. Open it to finish signing up\./
	);
	expect(buttons(html)).toEqual([
		{ disabled: false, text: "Resend email" },
		{ disabled: false, text: "Use a different email" },
		{ disabled: false, text: "Back to sign in" },
	]);
});

test("an address is shown as text, never as markup", () => {
	const html = renderToStaticMarkup(
		<CheckEmailScreen email="<b>x</b>@example.test" />
	);
	expect(html).not.toContain("<b>x</b>");
	expect(html).toContain("&lt;b&gt;x&lt;/b&gt;@example.test");
});

test("the cooldown counts down on a disabled resend button", () => {
	const html = renderToStaticMarkup(
		<CheckEmailScreen cooldownSeconds={42} email="alice@example.test" />
	);
	expect(buttons(html)[0]).toEqual({ disabled: true, text: "Resend in 42s" });
});

test("a resend in flight disables the button", () => {
	const html = renderToStaticMarkup(
		<CheckEmailScreen email="alice@example.test" sending />
	);
	expect(buttons(html)[0]).toEqual({ disabled: true, text: "Sending…" });
});

test("an error is announced as an alert, a success as a status", () => {
	const failed = renderToStaticMarkup(
		<CheckEmailScreen
			email="alice@example.test"
			notice={{ text: "Could not send.", tone: "error" }}
		/>
	);
	expect(failed).toContain('role="alert"');
	expect(failed).toContain("Could not send.");
	expect(failed).toContain('aria-describedby="check-email-notice"');

	const sent = renderToStaticMarkup(
		<CheckEmailScreen
			email="alice@example.test"
			notice={{ text: "On its way.", tone: "success" }}
		/>
	);
	expect(sent).toContain('role="status"');
	expect(sent).not.toContain('role="alert"');
});

test("the auto-continue line shows only where the page can detect it", () => {
	const line =
		"This page continues on its own once you open the link in this browser.";
	expect(
		renderToStaticMarkup(<CheckEmailScreen email="alice@example.test" />)
	).not.toContain(line);
	expect(
		renderToStaticMarkup(
			<CheckEmailScreen autoContinue email="alice@example.test" />
		)
	).toContain(line);
});
