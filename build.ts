import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, watch, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { shareSiteMatches } from "./src/shared/share-sites"
import { regexToPattern } from "./src/shared/url-match"

const root = import.meta.dir
const isDev = process.argv.includes("--dev")
const isRelease = process.argv.includes("--release")
const forArdia = process.argv.includes("--ardia")
const pluginDir = isRelease ? join(root, "release", "ardia", "suppliant") : join(root, "dist-ardia", "suppliant")
const dist = forArdia ? join(pluginDir, "extension") : isRelease ? join(root, "release", "chromium") : join(root, "dist")

const configHome = process.env.XDG_CONFIG_HOME || join(homedir(), ".config")
const stateHome = process.env.XDG_STATE_HOME || join(homedir(), ".local", "state")
const userConfigDir = join(configHome, "suppliant")
const userConfigFiles = process.env.SUPPLIANT_CONFIG
	? [process.env.SUPPLIANT_CONFIG]
	: [join(userConfigDir, "config.json"), join(userConfigDir, "config.ts")]
const userThemeFile = join(userConfigDir, "theme.json")
const omarchyThemeFile = join(stateHome, "omarchy", "current", "theme", "suppliant-theme.json")

const entrypoints = [
	{ in: join(root, "src", "background", "index.ts"), out: "background.js", format: "esm" as const },
	{ in: join(root, "src", "content", "index.ts"), out: "content.js", format: "iife" as const },
	{ in: join(root, "src", "content", "frame.ts"), out: "frame.js", format: "iife" as const },
	{ in: join(root, "src", "content", "share-buttons.ts"), out: "share-buttons.js", format: "iife" as const },
	{ in: join(root, "src", "content", "share-frame.ts"), out: "share-frame.js", format: "iife" as const },
	...(forArdia ? [] : [{ in: join(root, "src", "newtab", "newtab.ts"), out: "newtab.js", format: "esm" as const }]),
	{ in: join(root, "src", "popup", "popup.ts"), out: "popup.js", format: "esm" as const },
]

interface UserConfig {
	file: string
	value: Record<string, unknown>
}

async function readUserConfig(): Promise<UserConfig | null> {
	if (isRelease) return null
	const file = userConfigFiles.find((candidate) => existsSync(candidate))
	if (!file) return null
	if (file.endsWith(".json")) return { file, value: JSON.parse(readFileSync(file, "utf8")) }
	const mod = await import(`${file}?t=${Date.now()}`)
	return { file, value: (mod.default ?? {}) as Record<string, unknown> }
}

function writeJson(path: string, value: unknown): void {
	const text = JSON.stringify(value, (_key, v: unknown) => (v instanceof RegExp ? regexToPattern(v) : v), 2)
	writeFileSync(path, `${text}\n`)
}

function writeConfigFile(userConfig: UserConfig | null): void {
	const dest = join(dist, "config.json")
	if (userConfig) writeJson(dest, userConfig.value)
	else rmSync(dest, { force: true })
}

function writeThemeFile(): string {
	const dest = join(dist, "theme.json")
	rmSync(dest, { force: true })
	if (isRelease) return "built-in default"
	// Always copy (never symlink): Chromium blocks extension fetches to symlink targets outside dist/.
	for (const source of [userThemeFile, omarchyThemeFile]) {
		if (existsSync(source)) {
			copyFileSync(source, dest)
			return source
		}
	}
	return "built-in default"
}

function syncUserConfigTypes(): void {
	if (!existsSync(join(userConfigDir, "config.ts"))) return
	const tsconfigPath = join(userConfigDir, "tsconfig.json")
	const tsconfig = {
		compilerOptions: {
			target: "ES2023",
			module: "ESNext",
			moduleResolution: "Bundler",
			strict: true,
			noEmit: true,
			paths: {
				suppliant: [join(root, "src", "config.defaults.ts")],
			},
		},
		include: ["config.ts"],
	}
	const next = `${JSON.stringify(tsconfig, null, "\t")}\n`
	try {
		if (!existsSync(tsconfigPath) || Bun.file(tsconfigPath).size !== next.length) {
			writeFileSync(tsconfigPath, next)
		}
	} catch {
		// Non-fatal if user config dir is read-only.
	}
}

interface Manifest {
	version: string
	host_permissions?: string[]
	content_scripts?: Array<Record<string, unknown> & { matches?: string[]; js?: string[] }>
	chrome_url_overrides?: unknown
	commands?: Record<string, unknown>
	action?: { default_popup?: string; default_title?: string }
}

async function writeManifest(userConfig: UserConfig | null): Promise<{ manifest: Manifest; chromeUrls: boolean }> {
	const manifest = JSON.parse(await Bun.file(join(root, "manifest.json")).text()) as Manifest
	const chromeUrls = !forArdia && (process.env.SUPPLIANT_CHROME_URLS === "1" || Boolean(userConfig?.value.enableChromeUrls))
	if (chromeUrls) {
		manifest.host_permissions?.push("chrome://*/*")
		for (const script of manifest.content_scripts ?? []) script.matches?.push("chrome://*/*")
	}
	if (forArdia) {
		delete manifest.chrome_url_overrides
		delete manifest.action?.default_popup
		delete manifest.commands?.["tab-next"]
		delete manifest.commands?.["tab-prev"]
	}
	manifest.content_scripts?.push(
		{
			matches: shareSiteMatches(),
			js: ["share-frame.js"],
			run_at: "document_start",
			all_frames: true,
		},
		{
			matches: shareSiteMatches(),
			js: ["share-buttons.js"],
			run_at: "document_start",
			all_frames: true,
			world: "MAIN",
		},
	)
	writeFileSync(join(dist, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`)
	return { manifest, chromeUrls }
}

async function bundle(entry: string, outdir: string, naming: string, format: "esm" | "iife", external: string[] = []) {
	const result = await Bun.build({
		entrypoints: [entry],
		outdir,
		naming,
		target: "browser",
		format,
		minify: !isDev,
		sourcemap: isDev ? "inline" : "none",
		external,
	})
	if (!result.success) {
		for (const log of result.logs) console.error(log)
		throw new Error(`Failed to bundle ${entry}`)
	}
}

async function writePlugin(version: string): Promise<void> {
	await bundle(join(root, "ardia", "main.ts"), pluginDir, "main.js", "esm", ["ardia/*"])
	const plugin = JSON.parse(readFileSync(join(root, "ardia", "plugin.json"), "utf8")) as { version: string }
	plugin.version = version
	writeFileSync(join(pluginDir, "plugin.json"), `${JSON.stringify(plugin, null, 2)}\n`)
}

async function buildOnce() {
	const started = performance.now()
	rmSync(dist, { recursive: true, force: true })
	mkdirSync(dist, { recursive: true })

	for (const entry of entrypoints) await bundle(entry.in, dist, entry.out, entry.format)

	const userConfig = await readUserConfig()
	const { manifest, chromeUrls } = await writeManifest(userConfig)
	if (!forArdia) copyFileSync(join(root, "src", "newtab", "newtab.html"), join(dist, "newtab.html"))
	copyFileSync(join(root, "src", "popup", "popup.html"), join(dist, "popup.html"))
	copyFileSync(join(root, "vendor", "sharing-links", "links_bg.wasm"), join(dist, "links_bg.wasm"))
	writeConfigFile(userConfig)
	const themeSource = writeThemeFile()
	syncUserConfigTypes()
	if (forArdia) await writePlugin(manifest.version)

	const elapsed = (performance.now() - started).toFixed(1)
	const modeLabel = `${isDev ? "dev" : "minified"}${isRelease ? ", release" : ""}${forArdia ? ", Ardia plugin" : ""}`
	console.log(`[suppliant] built ${entrypoints.length} bundles (${modeLabel}) in ${elapsed}ms`)
	console.log(`  config: ${userConfig?.file ?? "defaults"} (chrome:// URLs: ${chromeUrls ? "on" : "off"})`)
	console.log(`  theme:  ${themeSource}`)
	console.log(`  output: ${resolve(forArdia ? pluginDir : dist)}`)
}

await buildOnce()

if (process.argv.includes("--watch")) {
	console.log("[suppliant] watching src/, ardia/, manifest.json, and user config...")
	let timer: ReturnType<typeof setTimeout> | undefined
	const schedule = () => {
		if (timer) clearTimeout(timer)
		timer = setTimeout(() => {
			buildOnce().catch((error) => console.error("[suppliant] rebuild error:", error))
		}, 40)
	}
	watch(join(root, "src"), { recursive: true }, schedule)
	watch(join(root, "ardia"), { recursive: true }, schedule)
	watch(join(root, "manifest.json"), schedule)
	const watchedNames = new Set([...userConfigFiles, userThemeFile, omarchyThemeFile].map((file) => basename(file)))
	for (const dir of new Set([userConfigDir, dirname(omarchyThemeFile), ...userConfigFiles.map((file) => dirname(file))])) {
		if (!existsSync(dir)) continue
		watch(dir, (_event, name) => {
			if (name && watchedNames.has(String(name))) schedule()
		})
	}
}
