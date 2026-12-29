import { painted } from '#lib/ui/painted.ts';

// The text of the page's one status region (rendered in the layout).
export const status = $state({ text: '' });

// Emptied first, so the same message twice in a row is announced twice.
export async function announce(text: string): Promise<void> {
	status.text = '';
	await painted();
	status.text = text;
}
