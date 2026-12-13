// Server-side username helpers for /welcome/username and /me/username.
// The rules and the suggestion itself are in username.ts (shared with the browser).

import { APIError } from 'better-auth/api';
import { inArray } from 'drizzle-orm';
import { getDb } from '../db';
import { user } from '../db/schema';
import { auth } from './auth';
import { safeLocalPath } from './request';
import { normalizeUsername, suggestionCandidates, suggestUsername, usernameProblem } from './username';

/**
 * A free username made from the display name's first name: "anna", or
 * "anna2", "anna3", … if that's taken. One query that looks up 10 names in
 * the username index (reads about 10 rows).
 */
export async function suggestFreeUsername(displayName: string): Promise<string> {
	const candidates = suggestionCandidates(suggestUsername(displayName));
	const taken = new Set(
		(await getDb().select({ username: user.username }).from(user).where(inArray(user.username, candidates)).all()).map(
			(row) => row.username,
		),
	);
	// All 10 taken (unlikely): add a random number instead.
	return candidates.find((name) => !taken.has(name)) ?? `${candidates[0]}${Math.floor(100 + Math.random() * 900)}`;
}

export type SaveResult = { ok: true; username: string } | { ok: false; username: string; error: string };

/**
 * Saves the logged-in user's username (sent from a form). Checks the rules
 * first, then lets Better Auth save it; it checks the rules again and
 * refuses a username that someone else has. Writes 2 rows (row + index).
 */
export async function saveUsername(headers: Headers, raw: FormDataEntryValue | null): Promise<SaveResult> {
	const username = normalizeUsername(typeof raw === 'string' ? raw : '');
	const problem = usernameProblem(username);
	if (problem) return { ok: false, username, error: problem };
	try {
		// POST /update-user, run on the server with the visitor's session cookie.
		await auth.api.updateUser({ body: { username }, headers });
		return { ok: true, username };
	} catch (error) {
		if (error instanceof APIError && error.body?.code === 'USERNAME_IS_ALREADY_TAKEN') {
			const suggestion = await suggestFreeUsername(username);
			return { ok: false, username, error: `“${username}” is already taken. How about “${suggestion}”?` };
		}
		if (error instanceof APIError && error.status === 'BAD_REQUEST') {
			return { ok: false, username, error: 'That username can’t be used. Please choose another one.' };
		}
		console.error('Saving a username failed', error);
		return { ok: false, username, error: 'Something went wrong while saving. Please try again.' };
	}
}

/**
 * Where to go after choosing a username: the page the visitor was on
 * (?next=/search?q=castle), only on our own site, and never back here.
 */
export function safeNextPath(value: string | null | undefined, fallback = '/'): string {
	const path = safeLocalPath(value, fallback);
	return path.startsWith('/welcome/username') ? fallback : path;
}
