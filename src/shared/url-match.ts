export type UrlPattern = string | RegExp

const REGEX_STRING = /^\/(.+)\/([dgimsuvy]*)$/

/**
 * Match a URL against a glob pattern (`*` matches any chars) or RegExp.
 * Examples:
 * - `"https://www.figma.com/*"`
 * - `"*://excalidraw.com/*"`
 * - `/^https:\/\/.*\.monkeytype\.com\//`
 */
export function compileUrlPattern(pattern: UrlPattern): RegExp {
	if (pattern instanceof RegExp) return pattern
	const regex = REGEX_STRING.exec(pattern)
	if (regex) return new RegExp(regex[1]!, regex[2]!.replace(/[gy]/g, ""))
	const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*")
	return new RegExp(`^${escaped}$`, "i")
}

export function regexToPattern(re: RegExp): string {
	return `/${re.source}/${re.flags}`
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
