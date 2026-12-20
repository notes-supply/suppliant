/**
 * Automated end-to-end Chromium CDP test suite for Suppliant.
 * Run via: `bun run test:e2e`
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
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
		if (url.pathname === "/nested") {
			return new Response(
				`<!doctype html><html><body><a href="#top">Top</a><iframe id="outer" src="/outer" width="320" height="200"></iframe><iframe id="sibling" src="/iframe" width="240" height="80"></iframe></body></html>`,
				{ headers: { "content-type": "text/html" } },
			)
		}
		if (url.pathname === "/outer") {
			return new Response(`<!doctype html><html><body style="height:180px"><a href="#outer">Outer</a><iframe src="/iframe" width="200" height="80"></iframe></body></html>`, {
				headers: { "content-type": "text/html" },
			})
		}
		if (url.pathname === "/slow") {
			const body = new ReadableStream({
				async start(controller) {
					controller.enqueue(new TextEncoder().encode("<!doctype html><html><body><a href='#slow'>Slow</a>"))
					await Bun.sleep(3000)
					controller.enqueue(new TextEncoder().encode("</body></html>"))
					controller.close()
				},
			})
			return new Response(body, { headers: { "content-type": "text/html" } })
		}
		if (url.pathname === "/slowpage") {
			return new Response(
				`<!doctype html><html><body><a href="#top">Top</a><iframe src="/iframe" width="240" height="80"></iframe><iframe src="/slow" width="240" height="80"></iframe></body></html>`,
				{ headers: { "content-type": "text/html" } },
			)
		}
		if (url.pathname === "/share-embed") {
			return new Response(`<!doctype html><html><body><iframe src="https://x.com/jack/status/20" width="240" height="80"></iframe></body></html>`, {
				headers: { "content-type": "text/html" },
			})
		}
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
		`--disable-extensions-except=${distDir}`,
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

async function cdp(url: string) {
	const ws = new WebSocket(url)
	await new Promise((r) => (ws.onopen = r))
	let id = 1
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
	const evaluate = async <T>(expression: string): Promise<T> => {
		const res = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })
		return res.result?.result?.value as T
	}
	const tapKey = async (key: string, code: string, mods = 0) => {
		await call("Input.dispatchKeyEvent", { type: "keyDown", key, code, text: mods === 0 && key.length === 1 ? key : undefined, modifiers: mods })
		await call("Input.dispatchKeyEvent", { type: "keyUp", key, code, modifiers: mods })
	}
	return { ws, call, evaluate, tapKey }
}

async function connectWorker() {
	for (let attempt = 0; attempt < 50; attempt++) {
		const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{ type: string; webSocketDebuggerUrl: string }>
		for (const target of list.filter((t) => t.type === "service_worker")) {
			const worker = await cdp(target.webSocketDebuggerUrl)
			if ((await worker.evaluate<string>("chrome.runtime.getManifest().name")) === "Suppliant") return worker
			worker.ws.close()
		}
		await Bun.sleep(100)
	}
	throw new Error("Suppliant's service worker did not start")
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

	const worker = await connectWorker()
	await Bun.sleep(300)
	const packagedConfigFile = join(distDir, "config.json")
	const packagedConfig = existsSync(packagedConfigFile) ? JSON.parse(readFileSync(packagedConfigFile, "utf8")) : null
	const storedConfig = await worker.evaluate<unknown>("chrome.storage.local.get('suppliant_config').then((v) => v.suppliant_config ?? null)")
	assert(Bun.deepEquals(storedConfig, packagedConfig), `expected the packaged config.json in storage, got ${JSON.stringify(storedConfig)}`)
	await worker.evaluate("globalThis.__e2eMessages = 0; chrome.runtime.onMessage.addListener(() => { globalThis.__e2eMessages++ }); 0")

	// 1. Navigate to HTTP page with iframe, verify hints (cross-frame!), scroll-dismiss, counts, ignore mode, and palette.
	await call("Page.navigate", { url: server.url.href })
	await Bun.sleep(900)
	const loadMessages = await worker.evaluate<number>("globalThis.__e2eMessages")
	assert(loadMessages === 0, `expected frames to load without messaging the background, got ${loadMessages} messages`)

	// Test numeric count scroll: `5j`
	await tapKey("5", "Digit5")
	await tapKey("j", "KeyJ")
	await Bun.sleep(100)
	const scrollY = await evalExpr<number>("window.scrollY")
	assert(scrollY >= 300, `expected 5j to scroll >=300px, got ${scrollY}`)

	await worker.evaluate("chrome.storage.local.set({ suppliant_config_live: { scrollStepPx: 300 } })")
	await Bun.sleep(150)
	const beforeLiveStep = await evalExpr<number>("window.scrollY")
	await tapKey("j", "KeyJ")
	await Bun.sleep(100)
	const liveStep = (await evalExpr<number>("window.scrollY")) - beforeLiveStep
	assert(liveStep === 300, `expected a live config change to apply to the open page (j = 300px), got ${liveStep}px`)
	await worker.evaluate("chrome.storage.local.set({ suppliant_config_live: { ignoreToggleKeys: {} } })")
	await Bun.sleep(150)
	await call("Page.reload")
	await Bun.sleep(900)
	const beforeBadConfig = await evalExpr<number>("window.scrollY")
	await tapKey("j", "KeyJ")
	await Bun.sleep(100)
	assert((await evalExpr<number>("window.scrollY")) > beforeBadConfig, "expected keys to keep working with a malformed config")
	await worker.evaluate("chrome.storage.local.set({ suppliant_config_live: null })")
	await Bun.sleep(150)

	// Test cross-frame hints (`f`), child scroll resilience, viewport scroll auto-dismiss, and re-opening `f`!
	await tapKey("f", "KeyF")
	await Bun.sleep(150)
	const hintOverlayCount = await evalExpr<number>("document.querySelectorAll('[data-suppliant-overlay=hints]').length")
	assert(hintOverlayCount === 1, `expected hints overlay mounted, got ${hintOverlayCount}`)
	const iframeHintCount = await evalExpr<number>(
		"document.querySelector('iframe').contentDocument.querySelectorAll('[data-suppliant-overlay=hints]').length",
	)
	assert(iframeHintCount === 1, `expected the iframe to get hints after on-demand injection, got ${iframeHintCount}`)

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
	await call("Page.reload")
	await Bun.sleep(900)
	const yAfterReload = await evalExpr<number>("window.scrollY")
	await tapKey("j", "KeyJ")
	await Bun.sleep(80)
	const yAfterReloadKey = await evalExpr<number>("window.scrollY")
	assert(yAfterReloadKey === yAfterReload, `expected IGNORE mode to survive a reload (${yAfterReload} vs ${yAfterReloadKey})`)
	await tapKey("i", "KeyI", 1)
	await Bun.sleep(120)
	const overrides = await worker.evaluate<Record<string, boolean>>("chrome.storage.local.get('suppliant_ignore_overrides').then((v) => v.suppliant_ignore_overrides ?? {})")
	assert(Object.keys(overrides).length === 0, `expected Alt+i on then off to leave no override, got ${JSON.stringify(overrides)}`)

	const frameSpot = await evalExpr<{ x: number; y: number }>(
		"(() => { const r = document.querySelector('iframe').getBoundingClientRect(); return { x: r.right - 12, y: r.bottom - 12 } })()",
	)
	await call("Input.dispatchMouseEvent", { type: "mousePressed", ...frameSpot, button: "left", clickCount: 1 })
	await call("Input.dispatchMouseEvent", { type: "mouseReleased", ...frameSpot, button: "left", clickCount: 1 })
	await Bun.sleep(400)
	await tapKey("f", "KeyF")
	await Bun.sleep(250)
	const hintsFromFrame = await evalExpr<number>("document.querySelectorAll('[data-suppliant-overlay=hints]').length")
	assert(hintsFromFrame === 1, `expected f pressed inside a focused iframe to start hints, got ${hintsFromFrame}`)
	await tapKey("Escape", "Escape")
	await Bun.sleep(150)
	const hintsAfterFrameEsc = await evalExpr<number>("document.querySelectorAll('[data-suppliant-overlay=hints]').length")
	assert(hintsAfterFrameEsc === 0, `expected Esc inside the iframe to dismiss hints, got ${hintsAfterFrameEsc}`)

	await evalExpr("document.querySelector('iframe').src = '/iframe?navigated'")
	await Bun.sleep(500)
	await tapKey("f", "KeyF")
	await Bun.sleep(300)
	const navigatedFrameHints = await evalExpr<number>(
		"document.querySelector('iframe').contentDocument.querySelectorAll('[data-suppliant-overlay=hints]').length",
	)
	assert(navigatedFrameHints === 1, `expected f in a focused iframe that navigated to start hints there, got ${navigatedFrameHints}`)
	await tapKey("Escape", "Escape")
	await Bun.sleep(150)
	await evalExpr("(document.activeElement?.blur(), window.focus(), 0)")

	const nestedTarget = await call("Target.createTarget", { url: `${server.url.href}nested` })
	await Bun.sleep(900)
	const nestedTargets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{ id: string; webSocketDebuggerUrl: string }>
	const nested = await cdp(nestedTargets.find((t) => t.id === nestedTarget.result.targetId)!.webSocketDebuggerUrl)
	const outerDoc = "document.getElementById('outer').contentDocument"
	const innerDoc = `${outerDoc}.querySelector('iframe').contentDocument`
	const overlays = (doc: string) => nested.evaluate<number>(`${doc}.querySelectorAll('[data-suppliant-overlay=hints]').length`)
	const navigateInner = (to: string) => nested.evaluate(`${outerDoc}.querySelector('iframe').src = '${to}'`)
	await nested.tapKey("f", "KeyF")
	await navigateInner("/iframe?during-injection")
	await Bun.sleep(500)
	await nested.tapKey("Escape", "Escape")
	await Bun.sleep(150)
	await nested.tapKey("f", "KeyF")
	await Bun.sleep(300)
	assert((await overlays(innerDoc)) === 1, "expected hints to reach a nested iframe that navigated while being injected")
	await nested.tapKey("Escape", "Escape")
	await Bun.sleep(150)
	await nested.evaluate(`${outerDoc}.querySelector('iframe').src = '/iframe?inner-navigated'`)
	await Bun.sleep(500)
	await nested.tapKey("f", "KeyF")
	await Bun.sleep(300)
	assert((await overlays(innerDoc)) === 1, "expected hints to reach a nested iframe that navigated")
	await nested.tapKey("Escape", "Escape")
	await Bun.sleep(150)
	const outerSpot = await nested.evaluate<{ x: number; y: number }>(
		"(() => { const r = document.getElementById('outer').getBoundingClientRect(); return { x: r.right - 12, y: r.bottom - 12 } })()",
	)
	await nested.call("Input.dispatchMouseEvent", { type: "mousePressed", ...outerSpot, button: "left", clickCount: 1 })
	await nested.call("Input.dispatchMouseEvent", { type: "mouseReleased", ...outerSpot, button: "left", clickCount: 1 })
	await Bun.sleep(400)
	await nested.tapKey("f", "KeyF")
	await Bun.sleep(300)
	assert((await overlays(outerDoc)) === 1, "expected f inside the outer iframe to start hints")
	await nested.evaluate("document.getElementById('sibling').src = '/iframe?sibling-navigated'")
	await Bun.sleep(500)
	assert((await overlays(outerDoc)) === 1, "expected a sibling iframe loading to leave the focused frame's hints alone")
	await nested.tapKey("Escape", "Escape")
	await Bun.sleep(200)
	const leftover = (await overlays("document")) + (await overlays(outerDoc)) + (await overlays(innerDoc))
	assert(leftover === 0, `expected Esc to dismiss every hint overlay, got ${leftover}`)

	const clickAt = async (spot: { x: number; y: number }) => {
		await nested.call("Input.dispatchMouseEvent", { type: "mousePressed", ...spot, button: "left", clickCount: 1 })
		await nested.call("Input.dispatchMouseEvent", { type: "mouseReleased", ...spot, button: "left", clickCount: 1 })
	}
	const siblingSpot = () =>
		nested.evaluate<{ x: number; y: number }>(
			"(() => { const r = document.getElementById('sibling').getBoundingClientRect(); return { x: r.right - 12, y: r.bottom - 12 } })()",
		)
	await clickAt(outerSpot)
	await Bun.sleep(300)
	await clickAt({ x: 4, y: 4 })
	await Bun.sleep(200)
	await nested.evaluate("document.getElementById('sibling').src = '/iframe?while-top-focused'")
	await Bun.sleep(500)
	await clickAt(outerSpot)
	await Bun.sleep(300)
	await clickAt(await siblingSpot())
	await Bun.sleep(400)
	await nested.tapKey("f", "KeyF")
	await Bun.sleep(300)
	assert((await overlays("document.getElementById('sibling').contentDocument")) === 1, "expected f in a sibling that navigated while unfocused to start hints")
	await nested.tapKey("Escape", "Escape")
	await Bun.sleep(150)

	await clickAt(await siblingSpot())
	await Bun.sleep(300)
	await navigateInner("/iframe?while-sibling-focused")
	await Bun.sleep(500)
	await clickAt(
		await nested.evaluate<{ x: number; y: number }>(
			`(() => { const o = document.getElementById('outer').getBoundingClientRect(); const i = ${outerDoc}.querySelector('iframe').getBoundingClientRect(); return { x: o.left + i.right - 12, y: o.top + i.bottom - 12 } })()`,
		),
	)
	await Bun.sleep(400)
	await nested.tapKey("f", "KeyF")
	await Bun.sleep(300)
	assert((await overlays(innerDoc)) === 1, "expected f inside a nested iframe clicked straight into after it navigated to start hints")
	await nested.tapKey("Escape", "Escape")
	await Bun.sleep(150)
	nested.ws.close()
	await call("Target.closeTarget", { targetId: nestedTarget.result.targetId })
	await Bun.sleep(300)
	await call("Page.bringToFront")

	const slowTarget = await call("Target.createTarget", { url: `${server.url.href}slowpage` })
	await Bun.sleep(500)
	const slowTargets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{ id: string; webSocketDebuggerUrl: string }>
	const slow = await cdp(slowTargets.find((t) => t.id === slowTarget.result.targetId)!.webSocketDebuggerUrl)
	const pressed = performance.now()
	await slow.tapKey("f", "KeyF")
	let hintDelay = -1
	while (performance.now() - pressed < 2500) {
		if ((await slow.evaluate<number>("document.querySelectorAll('[data-suppliant-overlay=hints]').length")) > 0) {
			hintDelay = performance.now() - pressed
			break
		}
		await Bun.sleep(25)
	}
	assert(hintDelay >= 0 && hintDelay < 1000, `expected hints within a second while an iframe is still loading, got ${Math.round(hintDelay)}ms`)
	slow.ws.close()
	await call("Target.closeTarget", { targetId: slowTarget.result.targetId })
	await Bun.sleep(300)
	await call("Page.bringToFront")

	const ignoredUrl = `${server.url.href}ignored`
	const ignoredTarget = await call("Target.createTarget", { url: ignoredUrl })
	await Bun.sleep(900)
	const ignoredTargets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{ id: string; webSocketDebuggerUrl: string }>
	const ignored = await cdp(ignoredTargets.find((t) => t.id === ignoredTarget.result.targetId)!.webSocketDebuggerUrl)
	const setRule = (rule: unknown) => worker.evaluate(`chrome.storage.local.set({ suppliant_config_live: ${JSON.stringify(rule)} })`)
	const scrollAfterJ = async () => {
		const before = await ignored.evaluate<number>("window.scrollY")
		await ignored.tapKey("j", "KeyJ")
		await Bun.sleep(120)
		return (await ignored.evaluate<number>("window.scrollY")) - before
	}
	await setRule({ extraSiteRules: [{ match: ignoredUrl, mode: "ignore" }] })
	await Bun.sleep(250)
	assert((await scrollAfterJ()) === 0, "expected a live ignore rule to apply to the open page")
	await ignored.evaluate("(window.__jDowns = 0, document.addEventListener('keydown', (e) => { if (e.code === 'KeyJ') window.__jDowns++ }), 0)")
	await ignored.call("Input.dispatchKeyEvent", { type: "keyDown", key: "j", code: "KeyJ", text: "j", autoRepeat: true })
	await ignored.call("Input.dispatchKeyEvent", { type: "keyUp", key: "j", code: "KeyJ" })
	await Bun.sleep(150)
	assert((await ignored.evaluate<number>("window.__jDowns")) === 1, "expected an ignored page to get held j repeats")
	const ignoredSpot = await ignored.evaluate<{ x: number; y: number }>(
		"(() => { const r = document.querySelector('iframe').getBoundingClientRect(); return { x: r.right - 12, y: r.bottom - 12 } })()",
	)
	await ignored.call("Input.dispatchMouseEvent", { type: "mousePressed", ...ignoredSpot, button: "left", clickCount: 1 })
	await ignored.call("Input.dispatchMouseEvent", { type: "mouseReleased", ...ignoredSpot, button: "left", clickCount: 1 })
	await Bun.sleep(400)
	await ignored.tapKey("f", "KeyF")
	await Bun.sleep(250)
	const ignoredFrameHints = await ignored.evaluate<number>(
		"document.querySelectorAll('[data-suppliant-overlay=hints]').length + document.querySelector('iframe').contentDocument.querySelectorAll('[data-suppliant-overlay=hints]').length",
	)
	assert(ignoredFrameHints === 0, `expected an ignore rule to keep Suppliant's keys out of the page's iframes, got ${ignoredFrameHints} hint overlays`)
	await ignored.tapKey("i", "KeyI", 1)
	await Bun.sleep(300)
	await ignored.tapKey("f", "KeyF")
	await Bun.sleep(300)
	const unignoredFrameHints = await ignored.evaluate<number>(
		"document.querySelector('iframe').contentDocument.querySelectorAll('[data-suppliant-overlay=hints]').length",
	)
	assert(unignoredFrameHints === 1, `expected Alt+i inside the focused iframe to leave ignore mode, got ${unignoredFrameHints}`)
	await ignored.tapKey("Escape", "Escape")
	await Bun.sleep(150)
	await ignored.tapKey("i", "KeyI", 1)
	await Bun.sleep(200)
	await ignored.evaluate("(document.activeElement?.blur(), window.focus(), 0)")
	await setRule(null)
	await Bun.sleep(300)
	assert((await scrollAfterJ()) > 0, "expected removing the live ignore rule to restore keys")
	ignored.ws.close()
	await call("Target.closeTarget", { targetId: ignoredTarget.result.targetId })
	await Bun.sleep(300)
	await call("Page.bringToFront")

	// Test palette (`<Space><Space>`) on HTTP page
	await tapKey(" ", "Space")
	await tapKey(" ", "Space")
	await Bun.sleep(250)
	const httpPalette = await evalExpr<number>("document.querySelectorAll('[data-suppliant-overlay=palette]').length")
	assert(httpPalette === 1, `expected palette on HTTP page, got ${httpPalette}`)
	await tapKey("Escape", "Escape")
	await Bun.sleep(100)

	await tapKey(" ", "Space")
	await tapKey(" ", "Space")
	await Bun.sleep(250)
	const coverTab = await call("Target.createTarget", { url: "about:blank" })
	await Bun.sleep(400)
	const hiddenPalette = await evalExpr<number>("document.querySelectorAll('[data-suppliant-overlay=palette]').length")
	assert(hiddenPalette === 0, `expected the palette to close when its tab is hidden, got ${hiddenPalette}`)
	await call("Target.closeTarget", { targetId: coverTab.result.targetId })
	await Bun.sleep(200)
	await call("Page.bringToFront")

	const embedMessages = await worker.evaluate<number>("globalThis.__e2eMessages")
	const embedTarget = await call("Target.createTarget", { url: `${server.url.href}share-embed` })
	await Bun.sleep(1200)
	const afterEmbed = (await worker.evaluate<number>("globalThis.__e2eMessages")) - embedMessages
	assert(afterEmbed === 0, `expected a page with a share-site iframe to load without messaging the background, got ${afterEmbed}`)
	await call("Target.closeTarget", { targetId: embedTarget.result.targetId })
	await Bun.sleep(200)
	await call("Page.bringToFront")

	const activeTab = () => worker.evaluate<number>("chrome.tabs.query({ active: true, lastFocusedWindow: true }).then((t) => t[0]?.id ?? -1)")
	const firstTab = await activeTab()
	const created = await call("Target.createTarget", { url: server.url.href })
	await Bun.sleep(900)
	const secondTargets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{ id: string; webSocketDebuggerUrl: string }>
	const second = await cdp(secondTargets.find((t) => t.id === created.result.targetId)!.webSocketDebuggerUrl)
	assert((await activeTab()) !== firstTab, "expected the new tab to be active")
	const secondTab = await activeTab()
	await second.tapKey("6", "Digit6", 2)
	await Bun.sleep(300)
	assert((await activeTab()) === firstTab, `expected <C-6> to switch back to the previous tab (${firstTab})`)
	const backgroundTab = await worker.evaluate<number>(`chrome.tabs.create({ url: ${JSON.stringify(server.url.href)}, active: false }).then((t) => t.id)`)
	await Bun.sleep(600)
	await tapKey("6", "Digit6", 2)
	await Bun.sleep(300)
	assert((await activeTab()) === secondTab, `expected <C-6> to skip the never-viewed background tab ${backgroundTab}`)
	second.ws.close()
	await worker.evaluate(`chrome.tabs.remove(${backgroundTab})`)
	await call("Target.closeTarget", { targetId: created.result.targetId })
	await Bun.sleep(300)
	await call("Page.bringToFront")

	const heldTarget = await call("Target.createTarget", { url: server.url.href })
	await Bun.sleep(900)
	const heldTargets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{ id: string; webSocketDebuggerUrl: string }>
	const held = await cdp(heldTargets.find((t) => t.id === heldTarget.result.targetId)!.webSocketDebuggerUrl)
	await call("Page.bringToFront")
	await Bun.sleep(300)
	const tabA = await activeTab()
	await tapKey("j", "KeyJ", 2)
	await Bun.sleep(300)
	const tabB = await activeTab()
	assert(tabB !== tabA, "expected Ctrl+J to switch tabs")
	const heldRepeat = (cdpTab: typeof held) =>
		cdpTab
			.call("Input.dispatchKeyEvent", { type: "keyDown", key: "j", code: "KeyJ", text: "j", autoRepeat: true })
			.then(() => cdpTab.call("Input.dispatchKeyEvent", { type: "keyUp", key: "j", code: "KeyJ" }))
	const heldScroll = await held.evaluate<number>("window.scrollY")
	await heldRepeat(held)
	await Bun.sleep(300)
	assert((await activeTab()) === tabA, "expected a held j repeat that lost Ctrl after a tab switch to keep stepping tabs")
	assert((await held.evaluate<number>("window.scrollY")) === heldScroll, "expected the held repeat not to reach the page as j")
	await Bun.sleep(1200)
	const staleScroll = await evalExpr<number>("window.scrollY")
	await heldRepeat({ call } as typeof held)
	await Bun.sleep(300)
	assert((await activeTab()) === tabA, "expected a stray repeat long after the last step not to switch tabs")
	assert((await evalExpr<number>("window.scrollY")) === staleScroll, "expected the stray repeat not to scroll")
	await call("Input.dispatchKeyEvent", { type: "keyDown", key: "j", code: "KeyJ", text: "j", autoRepeat: true })
	await Bun.sleep(300)
	await call("Input.dispatchKeyEvent", { type: "keyDown", key: "j", code: "KeyJ", text: "j", autoRepeat: true })
	await call("Input.dispatchKeyEvent", { type: "keyUp", key: "j", code: "KeyJ" })
	await Bun.sleep(200)
	assert((await evalExpr<number>("window.scrollY")) > staleScroll, "expected held j to scroll again once the background refused a stale step")
	await evalExpr("window.scrollTo(0, 0)")
	held.ws.close()
	await call("Target.closeTarget", { targetId: heldTarget.result.targetId })
	await Bun.sleep(300)
	await call("Page.bringToFront")

	await worker.evaluate(
		"(async () => { for (let i = 0; i < 5; i++) await chrome.history.addUrl({ url: 'https://omni-test.example/docs' }); await chrome.history.addUrl({ url: 'https://omni-other.example/' }); return 0 })()",
	)
	const contexts: Array<{ id: number; name: string }> = []
	const onContext = (e: MessageEvent) => {
		const d = JSON.parse(String(e.data))
		if (d.method === "Runtime.executionContextCreated") contexts.push(d.params.context)
	}
	ws.addEventListener("message", onContext)
	await call("Runtime.disable")
	await call("Runtime.enable")
	await Bun.sleep(200)
	ws.removeEventListener("message", onContext)
	const suppliantContext = contexts.filter((c) => c.name === "Suppliant").at(-1)
	assert(suppliantContext, "expected Suppliant's content script context")
	const omni = await call("Runtime.evaluate", {
		contextId: suppliantContext!.id,
		awaitPromise: true,
		returnByValue: true,
		expression: "chrome.runtime.sendMessage({ type: 'palette.omni', query: 'omni-t', suggest: false })",
	})
	const omniResult = omni.result?.result?.value as { complete?: string; items?: Array<{ url?: string; kind: string }> }
	assert(omniResult?.complete === "omni-test.example", `expected the omni palette to complete to the visited site, got ${JSON.stringify(omniResult)}`)
	assert(omniResult.items?.[0]?.url === "https://omni-test.example/", `expected the completed site first, got ${JSON.stringify(omniResult.items)}`)
	assert(omniResult.items?.[1]?.kind === "search", "expected the search row second")
	const omniIn = async <T>(expression: string) =>
		(await call("Runtime.evaluate", { contextId: suppliantContext!.id, awaitPromise: true, returnByValue: true, expression })).result?.result?.value as T
	await call("Target.createTarget", { url: `${server.url.href}?omni-close`, background: true })
	await Bun.sleep(600)
	type OmniItems = { items?: Array<{ kind: string; tabId?: number }> }
	const openTabsFor = async () =>
		((await omniIn<OmniItems>("chrome.runtime.sendMessage({ type: 'palette.omni', query: 'omni-close', suggest: false })")).items ?? []).filter(
			(item) => item.kind === "tab",
		)
	await omniIn("chrome.runtime.sendMessage({ type: 'palette.query', mode: 'omni' })")
	const closableTab = (await openTabsFor())[0]
	assert(closableTab?.tabId !== undefined, "expected omni search to list the open tab")
	await omniIn(`chrome.runtime.sendMessage({ type: 'tab.close', tabId: ${closableTab!.tabId} })`)
	assert((await openTabsFor()).every((item) => item.tabId !== closableTab!.tabId), "expected a closed tab to drop out of omni search right away")

	const enterTarget = await call("Target.createTarget", { url: `${server.url.href}?omni-enter` })
	await Bun.sleep(900)
	const enterTargets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{ id: string; webSocketDebuggerUrl: string }>
	const enterPage = await cdp(enterTargets.find((t) => t.id === enterTarget.result.targetId)!.webSocketDebuggerUrl)
	await worker.evaluate(
		`chrome.storage.local.set({ suppliant_config_live: { defaultSearchEngine: "loc", searchSuggestions: false, searchEngines: { loc: { name: "Local", url: ${JSON.stringify(`${server.url.href}search?q=%s`)} } } } })`,
	)
	await Bun.sleep(300)
	const pathBase = `${server.url.host}/omni-path`
	await worker.evaluate(
		`(async () => { for (let i = 0; i < 3; i++) await chrome.history.addUrl({ url: ${JSON.stringify(`${server.url.href}omni-path/foobar`)} }); return 0 })()`,
	)
	await enterPage.tapKey("o", "KeyO")
	await Bun.sleep(500)
	await enterPage.call("Input.insertText", { text: `${pathBase}/foo` })
	await Bun.sleep(500)
	type DomNode = { nodeId: number; backendNodeId: number; nodeName: string; children?: DomNode[]; shadowRoots?: DomNode[] }
	const findShadowInput = (node: DomNode, inShadow: boolean): DomNode | undefined => {
		if (inShadow && node.nodeName === "INPUT") return node
		for (const child of node.shadowRoots ?? []) {
			const found = findShadowInput(child, true)
			if (found) return found
		}
		for (const child of node.children ?? []) {
			const found = findShadowInput(child, inShadow)
			if (found) return found
		}
		return undefined
	}
	const domRoot = (await enterPage.call("DOM.getDocument", { depth: -1, pierce: true })).result.root as DomNode
	const paletteInput = findShadowInput(domRoot, false)
	const inputObject = (await enterPage.call("DOM.resolveNode", { backendNodeId: paletteInput?.backendNodeId })).result?.object?.objectId
	const ghost = (
		await enterPage.call("Runtime.callFunctionOn", {
			objectId: inputObject,
			functionDeclaration: "function () { return this.value.slice(this.selectionStart, this.selectionEnd) }",
			returnByValue: true,
		})
	).result?.result?.value
	assert(ghost === "bar", `expected inline completion ghost text, got ${JSON.stringify(ghost)}`)
	await enterPage.call("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 })
	await enterPage.call("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 })
	await Bun.sleep(400)
	await enterPage.call("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" })
	await enterPage.call("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 })
	await Bun.sleep(900)
	const typedUrl = ((await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{ id: string; url: string }>).find(
		(t) => t.id === enterTarget.result.targetId,
	)?.url
	assert(typedUrl === `${server.url.href}omni-path/foo`, `expected Enter after rejecting the completion to open the typed address, got ${typedUrl}`)
	await enterPage.call("Page.navigate", { url: `${server.url.href}?omni-enter` })
	await Bun.sleep(900)

	await enterPage.tapKey("o", "KeyO")
	await Bun.sleep(500)
	await enterPage.call("Input.insertText", { text: "zzqq unmatched" })
	await enterPage.call("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" })
	await enterPage.call("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 })
	await Bun.sleep(900)
	const enteredUrl = ((await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{ id: string; url: string }>).find(
		(t) => t.id === enterTarget.result.targetId,
	)?.url
	assert(enteredUrl === `${server.url.href}search?q=zzqq%20unmatched`, `expected Enter right after typing to search for what was typed, got ${enteredUrl}`)
	await worker.evaluate("chrome.storage.local.set({ suppliant_config_live: null })")
	enterPage.ws.close()
	await call("Target.closeTarget", { targetId: enterTarget.result.targetId })
	await Bun.sleep(300)
	await call("Page.bringToFront")
	await Bun.sleep(200)

	// 2. Navigate to `chrome://downloads` and verify palette works there too!
	await call("Page.navigate", { url: "chrome://downloads" })
	await Bun.sleep(1000)
	await tapKey(" ", "Space")
	await tapKey(" ", "Space")
	await Bun.sleep(250)
	const dlPalette = await evalExpr<number>("document.querySelectorAll('[data-suppliant-overlay=palette]').length")
	assert(dlPalette === 1, `expected palette on chrome://downloads, got ${dlPalette}`)

	// 3. Verify theme.json is actually fetchable from chrome://newtab (catches symlink-outside-dist bugs!)
	if (existsSync(join(distDir, "theme.json"))) {
		await call("Page.navigate", { url: "chrome://newtab" })
		await Bun.sleep(600)
		const themeCheck = await call("Runtime.evaluate", {
			awaitPromise: true,
			returnByValue: true,
			expression: `(async () => { const r = await fetch("theme.json"); return { ok: r.ok, status: r.status, mode: (await r.json()).mode }; })()`,
		})
		const themeVal = themeCheck.result?.result?.value as { ok?: boolean; status?: number; mode?: string } | undefined
		assert(themeVal?.ok === true && themeVal?.status === 200, `expected theme.json 200 OK, got ${JSON.stringify(themeVal)}`)
		const storedTheme = await worker.evaluate<{ mode?: string } | null>("chrome.storage.local.get('suppliant_theme').then((v) => v.suppliant_theme ?? null)")
		assert(storedTheme?.mode === themeVal?.mode, `expected the packaged theme in storage, got ${JSON.stringify(storedTheme)}`)
	}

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
	worker.ws.close()
	console.log(
		"✓ E2E passed: runtime settings + live config, frames load without waking the background, 5j count scroll, on-demand cross-frame hints + Esc, iframe keys after focus, nested and navigated iframes, Alt+i ignore mode across reloads, <C-6> alternate tab, held Ctrl+J across tabs, Ardia-style omni ranking, palette on HTTP & chrome://downloads, sharing.sh yy + share buttons (0 exceptions)",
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
