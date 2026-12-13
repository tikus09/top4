// /api/top4: read or save the logged-in user's Top 4.
//
//   GET  /api/top4                         → { "picks": [ { position, setNum, name, … } ] }
//   POST /api/top4  {"sets": ["6080-1", "21310-1"]}
//                                          → { "picks": [...], "changed": true }
//   POST /api/top4  (HTML form: set=6080-1&set=21310-1&next=/me, optional expected=21310-1)
//                                          → back to `next` (works without JavaScript)
//
// POST replaces the whole Top 4 with the list, in that order, as one
// all-or-nothing batch (see src/lib/top4.ts). Empty list = clear the Top 4.
//
// Who can change what:
// - You must be logged in. The middleware (src/middleware.ts) reads the
//   session cookie and Better Auth looks the session up in D1; no valid
//   session → 401.
// - The user whose Top 4 changes is ALWAYS the logged-in user. The request
//   can't name a user: only "sets" (and "next" for forms) is accepted.
// - The request must come from our own site (403 otherwise), so another
//   website can't make a logged-in visitor's browser change their Top 4.
import type { APIRoute } from 'astro';
import { isSameSiteRequest, safeLocalPath } from '../../lib/request';
import { checkTop4List, getTop4, saveTop4, Top4Error } from '../../lib/top4';

export const prerender = false;

/** Biggest request we accept. 4 set numbers fit in well under 1 KB. */
const MAX_BODY_BYTES = 2048;

// Personal data: never stored by browsers or caches.
const PRIVATE = { 'Cache-Control': 'private, no-store' };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE });

export const GET: APIRoute = async ({ locals }) => {
	if (!locals.user) return json({ error: 'Log in to see your Top 4.' }, 401);
	return json({ picks: await getTop4(locals.user.id) });
};

export const POST: APIRoute = async ({ request, url, locals, redirect }) => {
	if (!isSameSiteRequest(request, url)) return json({ error: 'Requests from other websites are not allowed.' }, 403);
	if (!locals.user) return json({ error: 'Log in to save your Top 4.' }, 401);
	const userId = locals.user.id;

	const length = Number(request.headers.get('content-length') ?? 0);
	if (length > MAX_BODY_BYTES) return json({ error: 'Request too large.' }, 413);
	const type = request.headers.get('content-type') ?? '';

	// --- JSON (the picker, with JavaScript) ---
	if (type.startsWith('application/json')) {
		let body: unknown;
		try {
			body = await request.json();
		} catch {
			return json({ error: 'The request isn’t valid JSON.' }, 400);
		}
		// Exactly { "sets": [...] }. Anything else (like a "userId") is refused,
		// so nobody is misled into thinking they can choose whose Top 4 changes.
		if (typeof body !== 'object' || body === null || Array.isArray(body) || Object.keys(body).join() !== 'sets') {
			return json({ error: 'Send exactly one field: "sets", a list of up to 4 set numbers.' }, 400);
		}
		try {
			const { picks, changed } = await saveTop4(userId, checkTop4List((body as { sets: unknown }).sets));
			return json({ picks, changed });
		} catch (error) {
			if (error instanceof Top4Error) return json({ error: error.message, code: error.code }, 400);
			console.error('Saving a Top 4 failed', error);
			return json({ error: 'Your Top 4 couldn’t be saved. Please try again.' }, 500);
		}
	}

	// --- HTML form (works without JavaScript) ---
	if (type.startsWith('application/x-www-form-urlencoded') || type.startsWith('multipart/form-data')) {
		const form = await request.formData();
		const next = new URL(safeLocalPath(form.get('next')?.toString(), '/me'), url);
		// One "set" field per slot, in order. Empty slots are left out.
		const list = form
			.getAll('set')
			.map((value) => value.toString().trim())
			.filter((value) => value !== '');
		// Optional "expected": the Top 4 the page showed, as set numbers joined
		// by commas ("" = it was empty). If it changed since (another tab),
		// nothing is saved (error "out-of-date").
		const expectedField = form.get('expected');
		const expected =
			expectedField === null
				? undefined
				: expectedField
						.toString()
						.split(',')
						.map((value) => value.trim())
						.filter((value) => value !== '');
		try {
			await saveTop4(userId, checkTop4List(list), expected);
			next.searchParams.set('top4', 'saved');
		} catch (error) {
			if (!(error instanceof Top4Error)) console.error('Saving a Top 4 failed', error);
			// Only a short code goes in the address; the page shows its own message
			// for it, so a link can't put any text it likes on the page.
			next.searchParams.set('top4Error', error instanceof Top4Error ? error.code : 'failed');
		}
		// 303: after a form POST, the browser loads the page with a normal GET.
		return redirect(`${next.pathname}${next.search}${next.hash || '#your-top-4'}`, 303);
	}

	return json({ error: 'Send JSON or a form.' }, 415);
};
