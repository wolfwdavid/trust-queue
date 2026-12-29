import { expect, it } from 'vitest';
import { sha256 } from './sha256.ts';

it('hashes the standard test strings', async () => {
	expect(await sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
	expect(await sha256('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

it('hashes the UTF-8 bytes of a non-ASCII string', async () => {
	const hash = await sha256('café');
	expect(hash).toMatch(/^[0-9a-f]{64}$/);
	expect(hash).not.toBe(await sha256('caf'));
	expect(hash).not.toBe(await sha256('cafe'));
});
