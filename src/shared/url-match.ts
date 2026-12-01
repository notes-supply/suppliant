export type UrlPattern = string | RegExp

/**
 * Match a URL against a glob pattern (`*` matches any chars) or RegExp.
 * Examples:
 * - `"https://www.figma.com/*"`
 * - `"*://excalidraw.com/*"`
 * - `/^https:\/\/.*\.monkeytype\.com\//`
 */
export function compileUrlPattern(pattern: UrlPattern): RegExp {
	if (pattern instanceof RegExp) return pattern
	const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*")
	return new RegExp(`^${escaped}$`, "i")
}

export class UrlMatcher {
	private readonly regexes: RegExp[]

	constructor(patterns: UrlPattern[]) {
		this.regexes = patterns.map(compileUrlPattern)
	}

	matches(url: string): boolean {
		for (let i = 0; i < this.regexes.length; i++) {
			if (this.regexes[i]!.test(url)) return true
		}
		return false
	}
}
