import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

// Lints a short probe as if it were the named file, with the project's own config.
const eslint = new ESLint({ cwd: fileURLToPath(new URL('../../../', import.meta.url)) });

async function banned(source: string, filePath: string, ruleId: string): Promise<boolean> {
	const [result] = await eslint.lintText(source + '\n', { filePath });
	return result.messages.some((message) => message.ruleId === ruleId && message.severity === 2);
}

const importOf = (specifier: string) => `import { x } from '${specifier}';`;
const probe = { timeout: 30000 };

describe('pages reach the logic only through the service', () => {
	for (const filePath of ['src/routes/probe.ts', 'src/lib/ui/probe.ts']) {
		for (const specifier of [
			'#lib/core/engine.ts',
			'#lib/core/generator.ts',
			'#lib/core/metrics.ts',
			'#lib/core/schemas.ts',
			'#lib/data/rules.ts',
			'#lib/data/results.json'
		]) {
			it(`${filePath} may not import ${specifier}`, probe, async () => {
				expect(await banned(importOf(specifier), filePath, 'no-restricted-imports')).toBe(true);
			});
		}

		it(`${filePath} may import the service`, probe, async () => {
			expect(await banned(importOf('#lib/core/service.ts'), filePath, 'no-restricted-imports')).toBe(
				false
			);
		});
	}
});

const ENGINE = 'src/lib/core/engine.ts';
const SERVICE = 'src/lib/core/service.ts';
const METRICS = 'src/lib/core/metrics.ts';

describe('only the metric code reads the hidden classes', () => {
	for (const source of ['const labels = 1;', "import type { Label } from './schemas.ts';"]) {
		for (const filePath of [ENGINE, SERVICE]) {
			it(`${filePath} may not hold: ${source}`, probe, async () => {
				expect(await banned(source, filePath, 'no-restricted-syntax')).toBe(true);
			});
		}

		it(`${METRICS} may hold: ${source}`, probe, async () => {
			expect(await banned(source, METRICS, 'no-restricted-syntax')).toBe(false);
		});
	}

	for (const specifier of ['./generator.ts', './metrics.ts']) {
		it(`the engine may not import ${specifier}`, probe, async () => {
			expect(await banned(importOf(specifier), ENGINE, 'no-restricted-imports')).toBe(true);
		});
	}

	it('the engine may import the schemas', probe, async () => {
		expect(await banned(importOf('./schemas.ts'), ENGINE, 'no-restricted-imports')).toBe(false);
	});

	const ask = "<script lang=\"ts\">\n\tconst request = { op: 'metrics' };\n</script>";
	it('the queue page may not ask for the measured results', probe, async () => {
		expect(await banned(ask, 'src/routes/+page.svelte', 'no-restricted-syntax')).toBe(true);
	});
	it('the rules page may ask for them', probe, async () => {
		expect(await banned(ask, 'src/routes/rules/+page.svelte', 'no-restricted-syntax')).toBe(false);
	});
});

// Adding a rule for one file replaces the options of the same rule set for all of core.
// These show the earlier bans are still in force where rules were added.
describe('the earlier bans still hold', () => {
	const CORE_ONLY: [string, string][] = [
		['Math.random();', 'no-restricted-properties'],
		['Date.now();', 'no-restricted-properties'],
		['new Date();', 'no-restricted-syntax'],
		['const y = 2 ** 3;', 'no-restricted-syntax'],
		['(1).toLocaleString();', 'no-restricted-syntax'],
		["import { x } from 'svelte';", 'no-restricted-imports'],
		["import { x } from '../ui/ratio.ts';", 'no-restricted-imports']
	];
	const EVERYWHERE: [string, string][] = [
		["eval('1');", 'no-eval'],
		["new Function('return 1');", 'no-new-func'],
		["localStorage.getItem('a');", 'no-restricted-globals'],
		["sessionStorage.getItem('a');", 'no-restricted-globals'],
		["console.log('a');", 'no-console']
	];

	for (const filePath of [ENGINE, SERVICE, METRICS]) {
		for (const [source, ruleId] of [...CORE_ONLY, ...EVERYWHERE]) {
			it(`${filePath}: ${source}`, probe, async () => {
				expect(await banned(source, filePath, ruleId)).toBe(true);
			});
		}
	}

	for (const filePath of ['src/routes/+page.svelte', 'src/routes/rules/+page.svelte']) {
		for (const [source, ruleId] of EVERYWHERE) {
			it(`${filePath}: ${source}`, probe, async () => {
				const page = `<script lang="ts">\n\t${source}\n</script>`;
				expect(await banned(page, filePath, ruleId)).toBe(true);
			});
		}
		it(`${filePath} may not import the generator`, probe, async () => {
			const page = `<script lang="ts">\n\t${importOf('#lib/core/generator.ts')}\n</script>`;
			expect(await banned(page, filePath, 'no-restricted-imports')).toBe(true);
		});
	}
});
