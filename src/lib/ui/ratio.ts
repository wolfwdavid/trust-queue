// The one way a ratio is written, on the pages and in the tests that check them.
export function ratioText(ratio: { count: number; of: number }): string {
	if (ratio.of === 0) return 'not defined (0 of 0)';
	return `${ratio.count} of ${ratio.of} (${Math.round((ratio.count * 100) / ratio.of)}%)`;
}
