// Public profiles (/u/<username>). Server-side only.
//
// A profile shows ONLY the display name, the @username and the Top 4. This
// query reads just those columns, so the email (or anything else private)
// can't reach the page even by mistake.

import { eq } from 'drizzle-orm';
import { getDb } from '../db';
import { user } from '../db/schema';
import { normalizeUsername, usernameProblem } from './username';

export type PublicProfile = { id: string; name: string; username: string };

/**
 * The profile for a username from the address, or undefined if there's none.
 * Odd addresses (not a valid username) are "not found" without asking the
 * database. Only CURRENT usernames match: an old, changed username finds
 * nothing (and is never given to someone else, see src/lib/auth.ts).
 * Reads 1 row (the username index).
 */
export async function getProfile(raw: string | undefined): Promise<PublicProfile | undefined> {
	const username = normalizeUsername(raw ?? '');
	if (usernameProblem(username) !== null) return undefined;
	const row = await getDb()
		.select({ id: user.id, name: user.name, username: user.username })
		.from(user)
		.where(eq(user.username, username))
		.get();
	return row?.username ? { id: row.id, name: row.name, username: row.username } : undefined;
}

/** Address of a profile: /u/anna */
export function profilePath(username: string): string {
	return `/u/${encodeURIComponent(username)}`;
}
