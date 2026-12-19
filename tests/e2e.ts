/**
 * Automated end-to-end Chromium CDP test suite for Suppliant.
 * Run via: `bun run test:e2e`
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawn, spawnSync } from "bun"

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

const certDir = mkdtempSync(join(tmpdir(), "suppliant-e2e-tls-"))
const certFile = join(certDir, "cert.pem")
const keyFile = join(certDir, "key.pem")
const openssl = spawnSync([
	"openssl",
	"req",
	"-x509",
	"-newkey",
	"rsa:2048",
	"-nodes",
	"-days",
	"1",
	"-subj",
	"/CN=x.com",
	"-keyout",
	keyFile,
	"-out",
	certFile,
])
if (openssl.exitCode !== 0) throw new Error(`openssl failed: ${openssl.stderr}`)

const previews: string[] = []
const sharePage = `<!doctype html><html><body>
	<button id="write-text" onclick="navigator.clipboard.writeText('https://x.com/jack/status/20?s=20')">Copy link</button>
	<button id="write-other" onclick="navigator.clipboard.writeText('https://youtu.be/jNQXAC9IVRw?si=abc')">Copy video</button>
	<button id="write-item" onclick="navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob(['https://twitter.com/jack/status/22'], { type: 'text/plain' }) })])">Copy item</button>
	<button id="exec-copy" onclick="copyWithSelection('https://mobile.x.com/jack/status/21?t=abc')">Copy fallback</button>
	<button id="permalink" onclick="navigator.clipboard.writeText('https://github.com/notes-supply/sharing-is-caring/blob/main/README.md#L2-L4')">Copy permalink</button>
	<button id="clone-url" onclick="navigator.clipboard.writeText('https://github.com/notes-supply/sharing-is-caring.git')">Copy clone URL</button>
	<script>
		function copyWithSelection(text) {
			const mark = document.createElement("span")
			mark.textContent = text
			mark.addEventListener("copy", (event) => event.stopPropagation())
			document.body.appendChild(mark)
			const range = document.createRange()
			range.selectNodeContents(mark)
			getSelection().removeAllRanges()
			getSelection().addRange(range)
			document.execCommand("copy")
			getSelection().removeAllRanges()
			mark.remove()
		}
	</script>
</body></html>`

const shareServer = Bun.serve({
	port: 0,
	tls: { cert: Bun.file(certFile), key: Bun.file(keyFile) },
	async fetch(req) {
		const url = new URL(req.url)
		if (url.hostname === "sharing.sh" && url.pathname === "/preview") {
			previews.push(await req.text())
			return new Response(null, { status: 204 })
		}
		return new Response(sharePage, { headers: { "content-type": "text/html" } })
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
		"--ignore-certificate-errors",
		`--host-resolver-rules=MAP x.com 127.0.0.1:${shareServer.port}, MAP github.com 127.0.0.1:${shareServer.port}, MAP sharing.sh 127.0.0.1:${shareServer.port}`,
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

	await call("Emulation.setFocusEmulationEnabled", { enabled: true })

	const readClipboard = async (): Promise<string> => {
		await evalExpr(
			"(() => { const area = document.createElement('textarea'); area.id = 'paste-target'; document.body.appendChild(area); area.focus() })()",
		)
		await call("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "v", code: "KeyV", modifiers: 2, commands: ["paste"] })
		await call("Input.dispatchKeyEvent", { type: "keyUp", key: "v", code: "KeyV", modifiers: 2 })
		const text = await evalExpr<string>("(() => { const area = document.getElementById('paste-target'); area.remove(); return area.value })()")
		await tapKey("Escape", "Escape")
		return text
	}
	const clickAndRead = async (id: string): Promise<string> => {
		await call("Runtime.evaluate", { userGesture: true, expression: "navigator.clipboard.writeText('cleared')" })
		await call("Runtime.evaluate", { userGesture: true, expression: `document.getElementById(${JSON.stringify(id)}).click()` })
		await Bun.sleep(400)
		return readClipboard()
	}

	await call("Page.navigate", { url: "https://x.com/jack/status/20?s=19" })
	await Bun.sleep(900)

	await tapKey("y", "KeyY")
	await tapKey("y", "KeyY")
	await Bun.sleep(400)
	const yanked = await readClipboard()
	assert(yanked === "https://sharing.sh/en/x/jack/20", `expected yy to copy the sharing.sh link, got ${yanked}`)

	const shareCases: Array<[string, string]> = [
		["write-text", "https://sharing.sh/en/x/jack/20"],
		["write-item", "https://sharing.sh/en/x/jack/22"],
		["exec-copy", "https://sharing.sh/en/x/jack/21"],
		["write-other", "https://youtu.be/jNQXAC9IVRw?si=abc"],
		["permalink", "https://github.com/notes-supply/sharing-is-caring/blob/main/README.md#L2-L4"],
	]
	for (const [id, expected] of shareCases) {
		const copied = await clickAndRead(id)
		assert(copied === expected, `expected #${id} to copy ${expected}, got ${copied}`)
	}

	const newerCopyWins = async (expression: string): Promise<string> => {
		await call("Runtime.evaluate", { userGesture: true, expression })
		await Bun.sleep(400)
		return readClipboard()
	}
	const afterExecCopy = await newerCopyWins("document.getElementById('exec-copy').click(); navigator.clipboard.writeText('newer')")
	assert(afterExecCopy === "newer", `expected a newer copy to win over the delayed sharing.sh link, got ${afterExecCopy}`)
	const afterWriteText = await newerCopyWins("document.getElementById('write-text').click(); navigator.clipboard.writeText('newer')")
	assert(afterWriteText === "newer", `expected a newer copy to win over a pending sharing.sh link, got ${afterWriteText}`)

	await call("Page.navigate", { url: "https://github.com/notes-supply/sharing-is-caring" })
	await Bun.sleep(900)
	const githubCases: Array<[string, string]> = [
		["permalink", "https://sharing.sh/gh/notes-supply/sharing-is-caring/b/main/README.md?L2-L4"],
		["clone-url", "https://github.com/notes-supply/sharing-is-caring.git"],
	]
	for (const [id, expected] of githubCases) {
		const copied = await clickAndRead(id)
		assert(copied === expected, `expected #${id} on GitHub to copy ${expected}, got ${copied}`)
	}
	assert(previews.includes("/en/x/jack/20"), `expected sharing.sh to prepare the copied preview, got ${JSON.stringify(previews)}`)

	assert(exceptions.length === 0, `expected 0 runtime exceptions, got ${JSON.stringify(exceptions)}`)

	ws.close()
	console.log(
		"✓ E2E passed: 5j count scroll, cross-frame hints + Esc, Alt+i ignore mode, palette on HTTP & chrome://downloads, sharing.sh yy + share buttons (0 exceptions)",
	)
}

try {
	await run()
} finally {
	proc.kill()
	server.stop()
	shareServer.stop()
	try {
		rmSync(profileDir, { recursive: true, force: true })
		rmSync(certDir, { recursive: true, force: true })
	} catch {
		// ignore cleanup race
	}
}
