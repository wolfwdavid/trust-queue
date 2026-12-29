import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

// Lints a one-line probe as if it were a page or UI file, with the project's own config.
const eslint = new ESLint({ cwd: fileURLToPath(new URL('../../../', import.meta.url)) });

async function banned(specifier: string, filePath: string): Promise<boolean> {
	const [result] = await eslint.lintText(`import { x } from '${specifier}';\n`, { filePath });
	return result.messages.some(
		(message) => message.ruleId === 'no-restricted-imports' && message.severity === 2
	);
}

describe('pages reach the logic only through the service', () => {
	for (const filePath of ['src/routes/probe.ts', 'src/lib/ui/probe.ts']) {
		for (const specifier of [
			'#lib/core/engine.ts',
			'#lib/core/generator.ts',
			'#lib/core/schemas.ts',
			'#lib/data/rules.ts'
		]) {
			it(`${filePath} may not import ${specifier}`, { timeout: 30000 }, async () => {
				expect(await banned(specifier, filePath)).toBe(true);
			});
		}

		it(`${filePath} may import the service`, { timeout: 30000 }, async () => {
			expect(await banned('#lib/core/service.ts', filePath)).toBe(false);
		});
	}
});
