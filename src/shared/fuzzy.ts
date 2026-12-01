/**
 * Zero-dependency, low-allocation fuzzy subsequence scorer.
 * Returns null if `query` is not a subsequence of `target`, else a higher-is-better score.
 */
export function fuzzyScore(query: string, target: string): number | null {
	const qLen = query.length
	if (qLen === 0) return 0
	const tLen = target.length
	if (qLen > tLen) return null

	const q = query.toLowerCase()
	const t = target.toLowerCase()

	// Fast-path exact substring bonus
	const exactIdx = t.indexOf(q)
	if (exactIdx !== -1) {
		let score = 200 + qLen * 12 - exactIdx * 0.5
		if (exactIdx === 0) score += 80
		else if (isBoundary(target.charCodeAt(exactIdx - 1))) score += 45
		if (qLen === tLen) score += 120
		return score
	}

	let qi = 0
	let score = 0
	let consecutive = 0
	let lastMatch = -2

	for (let ti = 0; ti < tLen && qi < qLen; ti++) {
		if (t.charCodeAt(ti) !== q.charCodeAt(qi)) continue

		let charScore = 10
		if (ti === 0) {
			charScore += 30
		} else {
			const prev = target.charCodeAt(ti - 1)
			const curr = target.charCodeAt(ti)
			if (isBoundary(prev)) {
				charScore += 24
			} else if (curr >= 65 && curr <= 90 && prev >= 97 && prev <= 122) {
				// camelCase boundary
				charScore += 18
			}
		}

		if (ti === lastMatch + 1) {
			consecutive++
			charScore += 14 * consecutive
		} else {
			consecutive = 0
			if (lastMatch >= 0) {
				score -= Math.min(12, (ti - lastMatch - 1) * 0.6)
			}
		}

		score += charScore
		lastMatch = ti
		qi++
	}

	if (qi !== qLen) return null
	// Slight preference for shorter targets
	return score - tLen * 0.1
}

function isBoundary(code: number): boolean {
	// space, /, -, _, ., :, ?, &, =
	return (
		code === 32 ||
		code === 47 ||
		code === 45 ||
		code === 95 ||
		code === 46 ||
		code === 58 ||
		code === 63 ||
		code === 38 ||
		code === 61
	)
}
