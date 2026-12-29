// Resolves once the browser has painted a frame. A status region is only announced when its
// text changes, and without this a second identical run could go from the old final text to
// the same final text with nothing painted in between.
export function painted(): Promise<void> {
	return new Promise((resolve) => {
		requestAnimationFrame(() => setTimeout(resolve, 0));
		// A hidden tab gets no frames; the run must still start.
		setTimeout(resolve, 100);
	});
}
