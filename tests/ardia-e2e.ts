import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawn, spawnSync } from "bun"

const ardiaLaunch = process.env.ARDIA_LAUNCH ?? "/usr/lib/ardia/ardia-launch"
const sway = Bun.which("sway")
const ardiaCli = Bun.which("ardia")
if (!existsSync(ardiaLaunch) || !sway || !ardiaCli) {
	console.log("skipped Ardia E2E: needs Ardia, the ardia command and sway")
	process.exit(0)
}

const root = join(import.meta.dir, "..")
const port = 19451
const scratch = mkdtempSync(join(tmpdir(), "suppliant-ardia-e2e-"))
const home = join(scratch, "home")
const data = join(scratch, "data")
const userConfigDir = join(home, ".config", "suppliant")
const runtimeDir = process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.()}`

function assert(cond: unknown, msg: string): void {
	if (!cond) throw new Error(`Ardia E2E assertion failed: ${msg}`)
}

const build = spawnSync(["bun", "run", "build.ts", "--ardia", "--release"], { cwd: root, stdout: "pipe", stderr: "pipe" })
if (build.exitCode !== 0) throw new Error(`plugin build failed: ${build.stderr}`)

mkdirSync(join(data, "config", "plugins"), { recursive: true })
mkdirSync(join(data, "PluginsV3"), { recursive: true })
mkdirSync(userConfigDir, { recursive: true })
cpSync(join(root, "release", "ardia", "suppliant"), join(data, "config", "plugins", "suppliant"), { recursive: true })
const grant = Object.fromEntries(
	["subprocesses", "ardiaData", "engine", "uiOverrides", "windowRoot", "tabViewport", "webviewOrigins", "extensions", "scripts"].map((k) => [k, true]),
)
writeFileSync(
	join(data, "PluginsV3", "grants.json"),
	JSON.stringify({ version: 1, plugins: { suppliant: { approved: "e2e", enabled: true, privateWindows: false, ...grant } } }),
)
writeFileSync(join(userConfigDir, "config.json"), JSON.stringify({ scrollStepPx: 111 }))
writeFileSync(join(userConfigDir, "theme.json"), JSON.stringify({ accent: "#123456" }))

const pages = Bun.serve({
	port: 0,
	fetch(req) {
		const name = new URL(req.url).pathname.slice(1) || "index"
		return new Response(`<!doctype html><title>${name}</title><body style="height:4000px"><a href="#x">${name}</a></body>`, {
			headers: { "content-type": "text/html" },
		})
	},
})
const pageUrl = (name: string) => new URL(`/${name}`, pages.url).href

const socketsBefore = new Set(readdirSync(runtimeDir))
const swayConf = join(scratch, "sway.conf")
writeFileSync(swayConf, "output HEADLESS-1 resolution 1280x900\n")
const compositor = spawn([sway, "-c", swayConf], {
	env: { ...process.env, WLR_BACKENDS: "headless", WLR_LIBINPUT_NO_DEVICES: "1", WLR_RENDERER: "pixman" },
	stdout: "ignore",
	stderr: "ignore",
})

let browser: ReturnType<typeof spawn> | undefined
const ardiaEnv = { ...process.env, ARDIA_DATA_DIR: data }

function cli(...args: string[]): string {
	const res = spawnSync([ardiaCli!, ...args], { env: ardiaEnv, stdout: "pipe", stderr: "pipe" })
	if (res.exitCode !== 0) throw new Error(`ardia ${args.join(" ")} failed: ${res.stderr}`)
	return res.stdout.toString()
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
	const evaluate = async <T>(expression: string, contextId?: number): Promise<T> => {
		const res = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, contextId })
		if (res.result?.exceptionDetails) throw new Error(JSON.stringify(res.result.exceptionDetails))
		return res.result?.result?.value as T
	}
	return { ws, call, evaluate }
}

type Target = { id: string; type: string; url: string; webSocketDebuggerUrl: string }
const targets = async (): Promise<Target[]> => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Target[]

async function waitFor<T>(what: string, check: () => Promise<T | undefined | null | false>, timeoutMs = 15000): Promise<T> {
	const until = Date.now() + timeoutMs
	let last: unknown
	while (Date.now() < until) {
		try {
			const value = await check()
			if (value) return value
		} catch (err) {
			last = err
		}
		await Bun.sleep(150)
	}
	throw new Error(`timed out waiting for ${what}${last ? `: ${last}` : ""}`)
}

type Tab = { id: string; url: string; active: boolean; lastActiveAt: number }

async function run(): Promise<void> {
	const display = await waitFor("the headless display", async () =>
		readdirSync(runtimeDir).find((name) => /^wayland-\d+$/.test(name) && !socketsBefore.has(name)),
	)
	browser = spawn([ardiaLaunch, `--remote-debugging-port=${port}`], {
		env: { ...ardiaEnv, HOME: home, WAYLAND_DISPLAY: display },
		stdout: "ignore",
		stderr: "ignore",
	})

	const worker = await waitFor("Suppliant's service worker in Ardia", async () => {
		for (const target of (await targets()).filter((t) => t.type === "service_worker")) {
			const candidate = await cdp(target.webSocketDebuggerUrl)
			if ((await candidate.evaluate<string>("chrome.runtime.getManifest().name")) === "Suppliant") return candidate
			candidate.ws.close()
		}
		return null
	})
	assert(await worker.evaluate<boolean>("Boolean(globalThis.ardiaPluginBridge)"), "expected the plugin bridge in the background")

	const live = () => worker.evaluate<Record<string, any>>("chrome.storage.local.get(['suppliant_config_live', 'suppliant_theme_live'])")
	await waitFor("the plugin's settings in storage", async () => (await live()).suppliant_config_live?.scrollStepPx === 111)
	assert((await live()).suppliant_theme_live?.accent === "#123456", "expected the plugin to send ~/.config/suppliant/theme.json")

	writeFileSync(join(userConfigDir, "config.json"), JSON.stringify({ scrollStepPx: 222 }))
	await waitFor("a config.json edit to reach the extension", async () => (await live()).suppliant_config_live?.scrollStepPx === 222)

	const tabListener = await worker.evaluate<boolean>("chrome.tabs.onActivated.hasListeners?.() ?? false")
	assert(!tabListener, "expected no chrome.tabs listeners inside Ardia")

	const extensions = JSON.parse(cli("call", "extensions.list", "--json")) as Array<{ id: string; name: string; enabled: boolean }>
	for (const extension of extensions.filter((e) => e.name !== "Suppliant" && e.enabled)) {
		cli("call", "extensions.setEnabled", "--params", JSON.stringify({ id: extension.id, enabled: false }))
	}
	await Bun.sleep(1000)
	const strays = JSON.parse(cli("tabs", "--flat", "--json")) as Array<{ id: string }>
	cli("tabs", "open", pageUrl("one"), pageUrl("two"), pageUrl("three"))
	for (const stray of strays) cli("call", "close_tab", "--params", JSON.stringify({ tab: stray.id }))
	const bridgeTabs = () => worker.evaluate<Tab[]>("globalThis.ardiaPluginBridge.request('tabs')")
	const ours = (tabs: Tab[]) => tabs.filter((t) => t.url.startsWith(pages.url.href))
	await waitFor("three Ardia tabs", async () => ours(await bridgeTabs()).length === 3)

	const tabByName = async (name: string) => (await bridgeTabs()).find((t) => t.url === pageUrl(name))!
	await worker.evaluate(`globalThis.ardiaPluginBridge.request('tab', { action: 'activate', id: ${JSON.stringify((await tabByName("one")).id)} })`)
	await waitFor("tab one to be active", async () => (await tabByName("one")).active)

	await worker.evaluate("globalThis.ardiaPluginBridge.request('tab', { action: 'step', delta: 1 })")
	await waitFor("next tab in sidebar order", async () => (await tabByName("two")).active)

	cli("run", "suppliant.tabNext")
	await waitFor("the plugin command to step tabs", async () => (await tabByName("three")).active)

	await worker.evaluate("globalThis.ardiaPluginBridge.request('tab', { action: 'alternate' })")
	await waitFor("alternate to go back to the previous tab", async () => (await tabByName("two")).active)

	const pageTarget = await waitFor("tab two's page", async () => (await targets()).find((t) => t.type === "page" && t.url === pageUrl("two")))
	const page = await cdp(pageTarget.webSocketDebuggerUrl)
	const contexts: Array<{ id: number; name: string; auxData?: { type?: string } }> = []
	page.ws.addEventListener("message", (e) => {
		const d = JSON.parse(String(e.data))
		if (d.method === "Runtime.executionContextCreated") contexts.push(d.params.context)
	})
	await page.call("Runtime.enable")
	const isolated = await waitFor("Suppliant's content script", async () =>
		contexts.find((c) => c.auxData?.type === "isolated" && c.name === "Suppliant"),
	)
	const palette = await page.evaluate<{ items?: Array<{ kind: string; tabId?: unknown; url?: string }> }>(
		"chrome.runtime.sendMessage({ type: 'palette.query', mode: 'tabs' })",
		isolated.id,
	)
	const paletteTabs = (palette.items ?? []).filter((item) => item.kind === "tab" && item.url?.startsWith(pages.url.href))
	assert(paletteTabs.length === 3, `expected the tab palette to list Ardia's tabs, got ${JSON.stringify(palette.items)}`)
	assert(paletteTabs.every((item) => typeof item.tabId === "string"), "expected Ardia tab ids in the palette")

	await page.evaluate("window.scrollTo(0, 0)")
	await page.call("Input.dispatchKeyEvent", { type: "keyDown", key: "j", code: "KeyJ", text: "j" })
	await page.call("Input.dispatchKeyEvent", { type: "keyUp", key: "j", code: "KeyJ" })
	const scrolled = await waitFor("j to scroll with the pushed config", async () => {
		const y = await page.evaluate<number>("window.scrollY")
		return y > 0 ? y : null
	})
	assert(scrolled === 222, `expected j to scroll 222px from config.json, got ${scrolled}`)

	assert((await worker.evaluate<string | null>("chrome.runtime.getManifest().action?.default_popup ?? null")) === null, "expected no popup in the Ardia build")
	assert(Array.isArray(await worker.evaluate<unknown>("globalThis.ardiaPluginBridge.request('bookmarks')")), "expected the plugin to serve Ardia's bookmarks")
	const omni = await page.evaluate<{ items?: Array<{ kind: string; tabId?: unknown; url?: string }> }>(
		"chrome.runtime.sendMessage({ type: 'palette.omni', query: 'three', suggest: false })",
		isolated.id,
	)
	assert(
		omni.items?.some((item) => item.kind === "tab" && typeof item.tabId === "string" && item.url === pageUrl("three")),
		`expected omni search to offer Ardia's open tab, got ${JSON.stringify(omni.items)}`,
	)

	await worker.evaluate("globalThis.ardiaPluginBridge.request('tab', { action: 'step', delta: 1 })")
	await waitFor("a step to tab three", async () => (await tabByName("three")).active)
	await worker.evaluate("globalThis.ardiaPluginBridge.request('tab', { action: 'heldStep', delta: 1 })")
	await waitFor("a held step right after a step to continue", async () => (await tabByName("one")).active)
	await Bun.sleep(1200)
	const stale = await worker.evaluate<{ ok: boolean }>("globalThis.ardiaPluginBridge.request('tab', { action: 'heldStep', delta: 1 })")
	await Bun.sleep(300)
	assert(!stale.ok && (await tabByName("one")).active, "expected a held step long after the last step to be refused")
	await worker.evaluate(`globalThis.ardiaPluginBridge.request('tab', { action: 'activate', id: ${JSON.stringify((await tabByName("two")).id)} })`)
	await waitFor("tab two to be active", async () => (await tabByName("two")).active)

	const step = "globalThis.ardiaPluginBridge.request('tab', { action: 'step', delta: 1 })"
	await worker.evaluate(`Promise.all([${step}, ${step}])`)
	await waitFor("two concurrent steps to move two tabs", async () => (await tabByName("one")).active)

	cli("tabs", "open", pageUrl("four"))
	await waitFor("a background tab", async () => ours(await bridgeTabs()).length === 4)
	await worker.evaluate("globalThis.ardiaPluginBridge.request('tab', { action: 'alternate' })")
	await waitFor("alternate to skip the never-viewed background tab", async () => (await tabByName("three")).active)
	await worker.evaluate(`globalThis.ardiaPluginBridge.request('tab', { action: 'activate', id: ${JSON.stringify((await tabByName("two")).id)} })`)
	await waitFor("tab two to be active", async () => (await tabByName("two")).active)
	for (const name of ["one", "three"]) cli("call", "close_tab", "--params", JSON.stringify({ tab: (await tabByName(name)).id }))
	await waitFor("only tab two and the background tab", async () => ours(await bridgeTabs()).length === 2)
	const lonely = await worker.evaluate<{ ok: boolean }>("globalThis.ardiaPluginBridge.request('tab', { action: 'alternate' })")
	await Bun.sleep(300)
	assert(!lonely.ok && (await tabByName("two")).active, "expected alternate to refuse a never-viewed background tab")

	const newTab = await page.evaluate<{ ok: boolean }>(
		"chrome.runtime.sendMessage({ type: 'tab.open', url: chrome.runtime.getURL('newtab.html'), newTab: true, active: true })",
		isolated.id,
	)
	assert(newTab.ok, "expected t to open a new tab through Ardia")
	const afterNewTab = await waitFor("Ardia's new tab", async () => {
		const tabs = await bridgeTabs()
		return tabs.some((t) => t.active && !t.url.startsWith(pages.url.href)) ? tabs : null
	})
	assert(!afterNewTab.some((t) => t.url.includes("newtab.html")), `expected Ardia's own new tab page, got ${JSON.stringify(afterNewTab)}`)
	for (const tab of afterNewTab.filter((t) => !t.url.startsWith(pages.url.href))) cli("call", "close_tab", "--params", JSON.stringify({ tab: tab.id }))
	await waitFor("the new tab to close", async () => (await bridgeTabs()).every((t) => t.url.startsWith(pages.url.href)))

	const second = JSON.parse(cli("call", "profiles.create", "--params", JSON.stringify({ name: "Second" }), "--json")) as { id?: string; profile?: { id?: string } }
	const secondId = second.id ?? second.profile?.id
	if (secondId) cli("call", "windows.create", "--params", JSON.stringify({ profile: secondId, url: pageUrl("second") }))
	const workerCount = async () => {
		let count = 0
		for (const target of (await targets()).filter((t) => t.type === "service_worker")) {
			const candidate = await cdp(target.webSocketDebuggerUrl)
			if ((await candidate.evaluate<string>("chrome.runtime.getManifest().name")) === "Suppliant") count++
			candidate.ws.close()
		}
		return count
	}
	await waitFor("Suppliant in a second profile", async () => ((await workerCount()) >= 2 ? true : null), 20000)
	await worker.evaluate(`globalThis.ardiaPluginBridge.request('tab', { action: 'activate', id: ${JSON.stringify((await tabByName("two")).id)} })`)
	await waitFor("tab two to be active again", async () => (await tabByName("two")).active)
	cli("run", "suppliant.tabNext")
	await Bun.sleep(800)
	assert((await tabByName("four")).active, "expected one Ctrl+J to move exactly one tab with two profiles loaded")

	cli("call", "activate_tab", "--params", JSON.stringify({ tab: (await tabByName("two")).id }))
	await waitFor("tab two to be active for the reinstall check", async () => (await tabByName("two")).active)
	await page.call("Page.bringToFront")
	await page.evaluate(
		"(() => { const old = document.createElement('div'); old.setAttribute('data-suppliant-hud', ''); old.attachShadow({ mode: 'open' }).innerHTML = '<div class=\"pill visible warn\">IGNORE (Alt+i)</div>'; document.documentElement.appendChild(old); return 0 })()",
	)
	const copiesBefore = contexts.filter((c) => c.auxData?.type === "isolated" && c.name === "Suppliant").length
	writeFileSync(join(data, "config", "plugins", "suppliant", "extension", "reinstall.txt"), String(Date.now()))
	await waitFor(
		"Ardia to reinstall the extension and inject a new copy",
		async () => contexts.filter((c) => c.auxData?.type === "isolated" && c.name === "Suppliant").length > copiesBefore || null,
		30000,
	)
	await Bun.sleep(1500)
	await page.evaluate("(document.body.insertAdjacentHTML('afterbegin', '<input id=reinstall-input>'), document.getElementById('reinstall-input').focus(), 0)")
	await Bun.sleep(400)
	type DomNode = { nodeName: string; attributes?: string[]; children?: DomNode[]; shadowRoots?: DomNode[] }
	const badgeLabels: string[] = []
	const walk = (node: DomNode) => {
		const at = node.attributes?.indexOf("class") ?? -1
		const cls = at >= 0 ? (node.attributes?.[at + 1] ?? "") : ""
		if (/\bpill\b/.test(cls) && /\bvisible\b/.test(cls)) badgeLabels.push(cls)
		for (const child of [...(node.shadowRoots ?? []), ...(node.children ?? [])]) walk(child)
	}
	walk((await page.call("DOM.getDocument", { depth: -1, pierce: true })).result.root as DomNode)
	assert(badgeLabels.length === 1, `expected one mode badge after a reinstall, including none left by an older build, got ${badgeLabels.length}`)

	page.ws.close()
	worker.ws.close()
	console.log(
		"✓ Ardia E2E passed: plugin loads the extension, pushes config.json and theme.json live, no chrome.tabs listeners, tab step/alternate/command in sidebar order, concurrent steps, alternate skips background tabs, palette lists Ardia tabs, keys use the pushed config, held steps, omni search with Ardia tabs and bookmarks, no popup, t opens Ardia's new tab, one step per command across profiles, alternate never picks unviewed tabs, one copy after a reinstall",
	)
}

try {
	await run()
} finally {
	try {
		cli("call", "quit")
	} catch {}
	await Bun.sleep(1500)
	browser?.kill()
	compositor.kill()
	pages.stop()
	rmSync(scratch, { recursive: true, force: true })
}
