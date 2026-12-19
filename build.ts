import { copyFileSync, existsSync, lstatSync, mkdirSync, unlinkSync, watch, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { shareSiteMatches } from "./src/shared/share-sites"

const root = import.meta.dir
const dist = join(root, "dist")
const isDev = process.argv.includes("--dev")

const configHome = process.env.XDG_CONFIG_HOME || join(homedir(), ".config")
const stateHome = process.env.XDG_STATE_HOME || join(homedir(), ".local", "state")
const userConfigDir = join(configHome, "suppliant")
const userConfigFile = process.env.SUPPLIANT_CONFIG || join(userConfigDir, "config.ts")
const userThemeFile = join(userConfigDir, "theme.json")
const omarchyThemeFile = join(stateHome, "omarchy", "current", "theme", "suppliant-theme.json")

const entrypoints = [
	{ in: join(root, "src", "background", "index.ts"), out: "background.js", format: "esm" as const },
	{ in: join(root, "src", "content", "index.ts"), out: "content.js", format: "iife" as const },
	{ in: join(root, "src", "content", "share-buttons.ts"), out: "share-buttons.js", format: "iife" as const },
	{ in: join(root, "src", "newtab", "newtab.ts"), out: "newtab.js", format: "esm" as const },
	{ in: join(root, "src", "popup", "popup.ts"), out: "popup.js", format: "esm" as const },
]

// Swaps `./user-config` for `$XDG_CONFIG_HOME/suppliant/config.ts` (or `$SUPPLIANT_CONFIG`)
// when present, falling back cleanly to the empty `src/user-config.ts` stub on fresh clones.
const xdgUserConfigPlugin: Bun.BunPlugin = {
	name: "suppliant-xdg-config",
	setup(build) {
		build.onResolve({ filter: /^\.\/user-config$/ }, () => {
			if (existsSync(userConfigFile)) return { path: userConfigFile }
			return { path: join(root, "src", "user-config.ts") }
		})
		// Allow user config files under ~/.config/suppliant/ to `import type { ... } from "suppliant"`
		build.onResolve({ filter: /^suppliant$/ }, () => ({
			path: join(root, "src", "config.defaults.ts"),
		}))
	},
}

function resolveThemeSource(): string | null {
	if (existsSync(userThemeFile)) return userThemeFile
	if (existsSync(omarchyThemeFile)) return omarchyThemeFile
	return null
}

function ensureThemeFile(): string {
	const dest = join(dist, "theme.json")
	try {
		if (lstatSync(dest)) unlinkSync(dest)
	} catch {
		// Destination does not exist yet.
	}
	// Always copy (never symlink): Chromium blocks extension fetches to symlink targets outside dist/.
	const liveSource = resolveThemeSource()
	if (liveSource) {
		copyFileSync(liveSource, dest)
		return liveSource
	}
	copyFileSync(join(root, "src", "shared", "default-theme.json"), dest)
	return "built-in default"
}

function syncUserConfigTypes(): void {
	if (!existsSync(userConfigDir)) return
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

async function writeManifest(): Promise<boolean> {
	const raw = await Bun.file(join(root, "manifest.json")).text()
	const manifest = JSON.parse(raw) as {
		host_permissions?: string[]
		content_scripts?: Array<Record<string, unknown> & { matches?: string[] }>
	}
	let enableChromeUrls = process.env.SUPPLIANT_CHROME_URLS === "1"
	if (!enableChromeUrls && existsSync(userConfigFile)) {
		try {
			const mod = await import(`${userConfigFile}?t=${Date.now()}`)
			enableChromeUrls = Boolean(mod?.default?.enableChromeUrls)
		} catch {
			// ignore
		}
	}
	if (enableChromeUrls) {
		if (manifest.host_permissions && !manifest.host_permissions.includes("chrome://*/*")) {
			manifest.host_permissions.push("chrome://*/*")
		}
		const first = manifest.content_scripts?.[0]
		if (first?.matches && !first.matches.includes("chrome://*/*")) {
			first.matches.push("chrome://*/*")
		}
	}
	manifest.content_scripts?.push({
		matches: shareSiteMatches(),
		js: ["share-buttons.js"],
		run_at: "document_start",
		all_frames: true,
		world: "MAIN",
	})
	writeFileSync(join(dist, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`)
	return enableChromeUrls
}

async function buildOnce() {
	const started = performance.now()
	mkdirSync(dist, { recursive: true })

	for (const entry of entrypoints) {
		const result = await Bun.build({
			entrypoints: [entry.in],
			outdir: dist,
			naming: entry.out,
			target: "browser",
			format: entry.format,
			minify: !isDev,
			sourcemap: isDev ? "inline" : "none",
			plugins: [xdgUserConfigPlugin],
		})
		if (!result.success) {
			for (const log of result.logs) console.error(log)
			throw new Error(`Failed to bundle ${entry.in}`)
		}
	}

	const chromeUrlsEnabled = await writeManifest()
	copyFileSync(join(root, "src", "newtab", "newtab.html"), join(dist, "newtab.html"))
	copyFileSync(join(root, "src", "popup", "popup.html"), join(dist, "popup.html"))
	copyFileSync(join(root, "vendor", "sharing-links", "links_bg.wasm"), join(dist, "links_bg.wasm"))
	const themeSource = ensureThemeFile()
	syncUserConfigTypes()

	const elapsed = (performance.now() - started).toFixed(1)
	const modeLabel = isDev ? "dev" : "release/minified"
	const cfgLabel = existsSync(userConfigFile) ? userConfigFile : "defaults"
	console.log(`[suppliant] built ${entrypoints.length} bundles (${modeLabel}) in ${elapsed}ms`)
	console.log(`  config: ${cfgLabel} (chrome:// URLs: ${chromeUrlsEnabled ? "on" : "off"})`)
	console.log(`  theme:  ${themeSource}`)
	console.log(`  output: ${resolve(dist)}`)
}

await buildOnce()

if (process.argv.includes("--watch")) {
	console.log("[suppliant] watching src/, manifest.json, and user config...")
	let timer: ReturnType<typeof setTimeout> | undefined
	const schedule = () => {
		if (timer) clearTimeout(timer)
		timer = setTimeout(() => {
			buildOnce().catch((error) => console.error("[suppliant] rebuild error:", error))
		}, 40)
	}
	watch(join(root, "src"), { recursive: true }, schedule)
	watch(join(root, "manifest.json"), schedule)
	if (existsSync(dirname(userConfigFile))) {
		watch(dirname(userConfigFile), schedule)
	}
}
