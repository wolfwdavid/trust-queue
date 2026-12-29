import process from 'node:process';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter({ fallback: '404.html' }),
			paths: {
				base: process.argv.includes('dev') ? '' : (process.env.BASE_PATH as `/${string}` | undefined)
			},
			csp: {
				directives: {
					'connect-src': ['self'],
					'script-src': ['self']
				}
			}
		})
	],
	test: {
		include: ['src/**/*.test.ts']
	}
});
