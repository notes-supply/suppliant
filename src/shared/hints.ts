/**
 * Generate prefix-free hint labels using `chars` (no label is ever a prefix of another).
 * Pure, DOM-free so both content scripts and background coordinator can share it.
 */
export function generateHintLabels(count: number, chars: string): string[] {
	if (count <= 0) return []
	const alphabet = [...new Set(chars.toLowerCase())]
	const base = alphabet.length
	if (base === 0) return []
	if (count <= base) return alphabet.slice(0, count)

	const labels: string[] = [...alphabet]
	while (labels.length < count) {
		const prefix = labels.shift()!
		for (let i = 0; i < base; i++) {
			labels.push(prefix + alphabet[i]!)
		}
	}
	return labels.slice(0, count)
}
