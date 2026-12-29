import process from 'node:process';
import { defineConfig, devices } from '@playwright/test';

// Default is http://localhost:4173/trust-queue/. E2E_PORT lets a local run avoid a port another project holds.
const port = process.env.E2E_PORT ?? '4173';
const url = `http://localhost:${port}/trust-queue/`;

export default defineConfig({
	testDir: 'e2e',
	forbidOnly: !!process.env.CI,
	reporter: 'list',
	// Generous, so a slow CI runner does not fail an assertion that would pass a moment later.
	expect: { timeout: 10000 },
	use: {
		// The trailing slash matters: tests navigate with relative URLs ('./').
		baseURL: url
	},
	projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
	webServer: {
		command: `pnpm build && pnpm preview --port ${port} --strictPort`,
		url,
		env: { BASE_PATH: '/trust-queue' },
		reuseExistingServer: !process.env.CI,
		timeout: 120000
	}
});
