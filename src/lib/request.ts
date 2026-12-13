// Small checks on incoming requests, shared by forms and API routes.

/**
 * True if a POST came from a page on our own site. Browsers say where a
 * request comes from (Sec-Fetch-Site, or the Origin header), so another
 * website can't make a visitor's browser change their data while they're
 * logged in ("cross-site request forgery").
 * Astro has the same check built in, but only in the production build and
 * only for form posts; this one also runs in the dev server and for JSON.
 */
export function isSameSiteRequest(request: Request, url: URL): boolean {
	const site = request.headers.get('sec-fetch-site');
	if (site) return site === 'same-origin';
	return request.headers.get('origin') === url.origin;
}

/**
 * Where to go next (?next=/search?q=castle), but only addresses on our own
 * site, so a link can't send people to another website ("//evil.example").
 */
export function safeLocalPath(value: string | null | undefined, fallback = '/'): string {
	if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return fallback;
	return value;
}
