/**
 * Automated end-to-end Chromium CDP test suite for Suppliant.
 * Run via: `bun run test:e2e`
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawn } from "bun"

const distDir = join(import.meta.dir, "..", "dist")
const port = 19331
const profileDir = mkdtempSync(join(tmpdir(), "suppliant-e2e-"))

function resolveChromiumBinary(): string {
	if (process.env.SUPPLIANT_BROWSER) return process.env.SUPPLIANT_BROWSER
	// Prefer the raw binary over distro flag-wrapper scripts so user chromium-flags.conf cannot interfere.
	const candidates = [
		"/usr/lib/chromium/chromium",
		"/usr/lib64/chromium-browser/chromium-browser",
		"/opt/google/chrome/chrome",
		"/Applications/Chromium.app/Contents/MacOS/Chromium",
		"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	]
	for (const bin of candidates) {
		if (existsSync(bin)) return bin
	}
	for (const name of ["chromium", "chromium-browser", "google-chrome-stable", "google-chrome"]) {
		const found = Bun.which(name)
		if (found) return found
	}
	throw new Error("No Chromium/Chrome binary found. Set SUPPLIANT_BROWSER=/path/to/chromium.")
}

const browserBin = resolveChromiumBinary()

const server = Bun.serve({
	port: 0,
	fetch(req) {
		const url = new URL(req.url)
		if (url.pathname === "/iframe") {
			return new Response(
				`<!doctype html><html><body><a id="iframe-link" href="#from-iframe">Iframe Link</a></body></html>`,
				{ headers: { "content-type": "text/html" } },
			)
		}
		return new Response(
			`<!doctype html><html><body style="height:2400px;margin:0;padding:16px">
				<div style="position:fixed;top:16px;left:16px">
					<a id="link1" href="#clicked">Top Link</a>
					<button id="btn1" type="button">Action</button>
					<div id="child-scroller" style="height:30px;overflow:auto"><div style="height:200px">child</div></div>
					<iframe src="/iframe" width="240" height="80"></iframe>
				</div>
			</body></html>`,
			{ headers: { "content-type": "text/html" } },
		)
	},
})

function assert(cond: unknown, msg: string): void {
	if (!cond) throw new Error(`E2E assertion failed: ${msg}`)
}

const proc = spawn(
	[
		browserBin,
		"--headless=new",
		`--remote-debugging-port=${port}`,
		`--user-data-dir=${profileDir}`,
		"--no-first-run",
		"--disable-gpu",
		"--allow-chrome-scheme-url",
		`--load-extension=${distDir}`,
		"--extensions-on-chrome-urls",
		"about:blank",
	],
	{ stderr: "ignore", stdout: "ignore" },
)

async function waitForTargets(): Promise<Array<{ type: string; url: string; webSocketDebuggerUrl: string }>> {
	for (let i = 0; i < 60; i++) {
		try {
			const res = await fetch(`http://127.0.0.1:${port}/json`)
			const list = (await res.json()) as Array<{ type: string; url: string; webSocketDebuggerUrl: string }>
			if (list.some((t) => t.type === "page")) return list
		} catch {
			// wait for DevTools
		}
		await Bun.sleep(150)
	}
	throw new Error("Chromium DevTools did not start in time")
}

async function run(): Promise<void> {
	const targets = await waitForTargets()
	const page = targets.find((t) => t.type === "page")!
	const ws = new WebSocket(page.webSocketDebuggerUrl)
	await new Promise((r) => (ws.onopen = r))

	let id = 1
	const exceptions: unknown[] = []
	ws.addEventListener("message", (e) => {
		const d = JSON.parse(String(e.data))
		if (d.method === "Runtime.exceptionThrown") exceptions.push(d.params)
	})

	const call = (method: string, params: Record<string, unknown> = {}) =>
		new Promise<Record<string, any>>((resolve) => {
			const cid = id++
			const handler = (e: MessageEvent) => {
				const d = JSON.parse(String(e.data))
				if (d.id === cid) {
					ws.removeEventListener("message", handler)
					resolve(d)
				}
			}
			ws.addEventListener("message", handler)
			ws.send(JSON.stringify({ id: cid, method, params }))
		})

	const tapKey = async (key: string, code: string, mods = 0) => {
		await call("Input.dispatchKeyEvent", {
			type: "keyDown",
			key,
			code,
			text: mods === 0 && key.length === 1 ? key : undefined,
			modifiers: mods,
		})
		await call("Input.dispatchKeyEvent", { type: "keyUp", key, code, modifiers: mods })
	}

	const evalExpr = async <T>(expression: string): Promise<T> => {
		const res = await call("Runtime.evaluate", { expression, returnByValue: true })
		return res.result?.result?.value as T
	}

	await call("Runtime.enable")
	await call("Page.enable")

	// 1. Navigate to HTTP page with iframe, verify hints (cross-frame!), scroll-dismiss, counts, ignore mode, and palette.
	await call("Page.navigate", { url: server.url.href })
	await Bun.sleep(900)

	// Test numeric count scroll: `5j`
	await tapKey("5", "Digit5")
	await tapKey("j", "KeyJ")
	await Bun.sleep(100)
	const scrollY = await evalExpr<number>("window.scrollY")
	assert(scrollY >= 300, `expected 5j to scroll >=300px, got ${scrollY}`)

	// Test cross-frame hints (`f`), child scroll resilience, viewport scroll auto-dismiss, and re-opening `f`!
	await tapKey("f", "KeyF")
	await Bun.sleep(150)
	const hintOverlayCount = await evalExpr<number>("document.querySelectorAll('[data-suppliant-overlay=hints]').length")
	assert(hintOverlayCount === 1, `expected hints overlay mounted, got ${hintOverlayCount}`)

	// Scrolling an unrelated child widget must NOT dismiss hints.
	await evalExpr("document.getElementById('child-scroller').scrollTop = 40")
	await Bun.sleep(80)
	const afterChildScroll = await evalExpr<number>("document.querySelectorAll('[data-suppliant-overlay=hints]').length")
	assert(afterChildScroll === 1, `expected hints to survive child-element scroll, got ${afterChildScroll}`)

	// Real viewport scroll SHOULD dismiss hints cleanly, and `f` must work again right after.
	await evalExpr("window.scrollBy(0, 40)")
	await Bun.sleep(120)
	const afterWinScroll = await evalExpr<number>("document.querySelectorAll('[data-suppliant-overlay=hints]').length")
	assert(afterWinScroll === 0, `expected viewport scroll to dismiss hints, got ${afterWinScroll}`)

	await tapKey("f", "KeyF")
	await Bun.sleep(150)
	const reopenedHints = await evalExpr<number>("document.querySelectorAll('[data-suppliant-overlay=hints]').length")
	assert(reopenedHints === 1, `expected f to reopen hints cleanly after dismiss, got ${reopenedHints}`)
	await tapKey("Escape", "Escape")
	await Bun.sleep(100)
	const hintAfterEsc = await evalExpr<number>("document.querySelectorAll('[data-suppliant-overlay=hints]').length")
	assert(hintAfterEsc === 0, `expected Esc to dismiss hints, got ${hintAfterEsc}`)

	// Test Ignore mode (`Alt+i`, modifier bit 1 = Alt) passes keys through cleanly
	await tapKey("i", "KeyI", 1)
	await Bun.sleep(120)
	const yBeforeIgnore = await evalExpr<number>("window.scrollY")
	await tapKey("j", "KeyJ")
	await Bun.sleep(80)
	const yAfterIgnore = await evalExpr<number>("window.scrollY")
	assert(yAfterIgnore === yBeforeIgnore, `expected j to be ignored in IGNORE mode (${yBeforeIgnore} vs ${yAfterIgnore})`)
	await tapKey("i", "KeyI", 1)
	await Bun.sleep(120)

	// Test palette (`<Space><Space>`) on HTTP page
	await tapKey(" ", "Space")
	await tapKey(" ", "Space")
	await Bun.sleep(250)
	const httpPalette = await evalExpr<number>("document.querySelectorAll('[data-suppliant-overlay=palette]').length")
	assert(httpPalette === 1, `expected palette on HTTP page, got ${httpPalette}`)
	await tapKey("Escape", "Escape")
	await Bun.sleep(100)

	// 2. Navigate to `chrome://downloads` and verify palette works there too!
	await call("Page.navigate", { url: "chrome://downloads" })
	await Bun.sleep(1000)
	await tapKey(" ", "Space")
	await tapKey(" ", "Space")
	await Bun.sleep(250)
	const dlPalette = await evalExpr<number>("document.querySelectorAll('[data-suppliant-overlay=palette]').length")
	assert(dlPalette === 1, `expected palette on chrome://downloads, got ${dlPalette}`)

	// 3. Verify theme.json is actually fetchable from chrome://newtab (catches symlink-outside-dist bugs!)
	await call("Page.navigate", { url: "chrome://newtab" })
	await Bun.sleep(600)
	const themeCheck = await call("Runtime.evaluate", {
		awaitPromise: true,
		returnByValue: true,
		expression: `(async () => { const r = await fetch("theme.json"); return { ok: r.ok, status: r.status, mode: (await r.json()).mode }; })()`,
	})
	const themeVal = themeCheck.result?.result?.value as { ok?: boolean; status?: number; mode?: string } | undefined
	assert(themeVal?.ok === true && themeVal?.status === 200, `expected theme.json 200 OK, got ${JSON.stringify(themeVal)}`)

	assert(exceptions.length === 0, `expected 0 runtime exceptions, got ${JSON.stringify(exceptions)}`)

	ws.close()
	console.log("✓ E2E passed: 5j count scroll, cross-frame hints + Esc, Alt+i ignore mode, palette on HTTP & chrome://downloads (0 exceptions)")
}

try {
	await run()
} finally {
	proc.kill()
	server.stop()
	try {
		rmSync(profileDir, { recursive: true, force: true })
	} catch {
		// ignore cleanup race
	}
}
