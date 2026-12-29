import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { contrast, hexToRgb } from './contrast.ts';

const src = fileURLToPath(new URL('../../', import.meta.url));
const themeFile = fileURLToPath(new URL('./theme.css', import.meta.url));
const DARK = '@media (prefers-color-scheme: dark)';
const TOKENS = ['--bg', '--surface', '--text', '--link', '--visited', '--border', '--focus'];

// Foreground, background, minimum ratio. WCAG 2.2: 4.5 for text (1.4.3), 3 for control
// boundaries and the focus indicator (1.4.11).
const PAIRS: [string, string, number][] = [
	['--text', '--bg', 4.5],
	['--text', '--surface', 4.5],
	['--link', '--bg', 4.5],
	['--visited', '--bg', 4.5],
	['--border', '--bg', 3],
	['--border', '--surface', 3],
	['--focus', '--bg', 3],
	['--focus', '--surface', 3]
];

// The base block comes before the dark media line, the dark block after it.
function themes(): Record<'light' | 'dark', Record<string, string>> {
	const parts = readFileSync(themeFile, 'utf8').split(DARK);
	expect(parts).toHaveLength(2);
	const read = (part: string) =>
		Object.fromEntries(
			[...part.matchAll(/(--[a-z-]+):\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()])
		);
	return { light: read(parts[0]), dark: read(parts[1]) };
}

function styleFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = `${dir}/${entry.name}`;
		if (entry.isDirectory()) return styleFiles(path);
		return /\.(svelte|css)$/.test(entry.name) ? [path] : [];
	});
}

describe('contrast', () => {
	it('gives 21 for black on white', () => {
		expect(contrast(hexToRgb('#000000'), hexToRgb('#ffffff'))).toBeCloseTo(21, 5);
	});

	it('rejects a known near miss', () => {
		const ratio = contrast(hexToRgb('#777777'), hexToRgb('#ffffff'));
		expect(ratio).toBeLessThan(4.5);
		expect(ratio).toBeGreaterThan(4.4);
	});
});

describe('theme colours', () => {
	it('defines the same seven six-digit tokens in both themes', () => {
		const { light, dark } = themes();
		expect(Object.keys(light).sort()).toEqual([...TOKENS].sort());
		expect(Object.keys(dark).sort()).toEqual([...TOKENS].sort());
		for (const value of [...Object.values(light), ...Object.values(dark)]) {
			expect(value).toMatch(/^#[0-9a-f]{6}$/);
		}
	});

	for (const theme of ['light', 'dark'] as const) {
		for (const [foreground, background, minimum] of PAIRS) {
			it(`${theme}: ${foreground} on ${background} is at least ${minimum}`, () => {
				const tokens = themes()[theme];
				expect(
					contrast(hexToRgb(tokens[foreground]), hexToRgb(tokens[background]))
				).toBeGreaterThanOrEqual(minimum);
			});
		}
	}

	it('uses only defined tokens, and no colour outside theme.css', () => {
		const files = styleFiles(src.replace(/[\\/]$/, ''));
		// The walk must reach the theme and the pages, or the checks below would pass on nothing.
		for (const name of ['ui/theme.css', 'routes/+layout.svelte', 'routes/+page.svelte']) {
			expect(files.some((file) => file.endsWith(name)), name).toBe(true);
		}
		for (const file of files) {
			const text = readFileSync(file, 'utf8');
			for (const [, name] of text.matchAll(/var\((--[a-z-]+)/g)) {
				expect(TOKENS, `${file} uses ${name}`).toContain(name);
			}
			if (file.endsWith('theme.css')) continue;
			// "#main" and "{#each" are not colours: neither is three or more hex digits ending at a word edge.
			expect(text, file).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|currentcolor/i);
		}
	});
});
