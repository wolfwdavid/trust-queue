export type Rgb = [number, number, number];

export const hexToRgb = (hex: string): Rgb =>
	[1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16)) as Rgb;

// WCAG 2.2 relative luminance: https://www.w3.org/TR/WCAG22/#dfn-relative-luminance
function luminance(colour: Rgb): number {
	const [r, g, b] = colour.map((channel) => {
		const c = channel / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// WCAG 2.2 contrast ratio, from 1 to 21. Used by the unit test over the theme tokens and by
// the browser test over the rendered page, so both apply one formula.
export function contrast(a: Rgb, b: Rgb): number {
	const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (lighter + 0.05) / (darker + 0.05);
}
