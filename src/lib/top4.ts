// Reading and saving a user's Top 4. Server-side only.
//
// The whole Top 4 is always saved at once, as an ordered list of set numbers
// (first = number 1). That one operation covers everything the picker needs:
//   add      ["21310-1"]                        → ["21310-1", "6080-1"]
//   replace  ["21310-1", "6080-1"]              → ["21310-1", "10283-1"]
//   reorder  ["21310-1", "6080-1"]              → ["6080-1", "21310-1"]
//   remove   ["21310-1", "6080-1", "10283-1"]   → ["21310-1", "10283-1"] (the rest move up)
//   clear    → []
//
// Saving = delete the user's picks + insert the new list, sent to D1 as ONE
// batch. D1 runs a batch as a single transaction: if any statement fails,
// none of them count, so a Top 4 is never left half-saved. (Changing rows one
// by one could break the database rules halfway through a swap: two picks
// can't share a position, and the same set can't be picked twice.)

import { eq, inArray } from 'drizzle-orm';
import { getDb } from '../db';
import { sets, top4Picks } from '../db/schema';
import { isValidSetNumber } from './sets';

/** At most this many picks. The database also refuses positions outside 1–4. */
export const TOP4_SIZE = 4;

export type Top4Pick = {
	position: number;
	setNum: string;
	name: string;
	year: number;
	imgUrl: string | null;
	/** The set has left Rebrickable's data. It stays in the Top 4 until replaced. */
	removed: boolean;
};

/**
 * A user's Top 4, in order, with each set's details.
 * One query: the picks by user (primary key), joined to their sets. Reads about 8 rows.
 */
export async function getTop4(userId: string): Promise<Top4Pick[]> {
	const rows = await getDb()
		.select({
			position: top4Picks.position,
			setNum: sets.setNum,
			name: sets.name,
			year: sets.year,
			imgUrl: sets.imgUrl,
			removedAt: sets.removedAt,
		})
		.from(top4Picks)
		.innerJoin(sets, eq(sets.setNum, top4Picks.setNum))
		.where(eq(top4Picks.userId, userId))
		.orderBy(top4Picks.position)
		.all();
	return rows.map(({ removedAt, ...pick }) => ({ ...pick, removed: removedAt !== null }));
}

/** Why a list can't be saved: a short code, plus a message for people. */
export type Top4ErrorCode =
	| 'not-a-list'
	| 'too-many'
	| 'invalid-number'
	| 'duplicate'
	| 'unknown-set'
	| 'removed-set'
	| 'out-of-date';

export class Top4Error extends Error {
	constructor(
		readonly code: Top4ErrorCode,
		message: string,
	) {
		super(message);
	}
}

/** Messages for the codes, for pages that get only the code (no set numbers). */
export const TOP4_ERROR_MESSAGES: Record<Top4ErrorCode | 'failed', string> = {
	'not-a-list': 'Your Top 4 couldn’t be read. Please try again.',
	'too-many': `A Top 4 has at most 4 sets.`,
	'invalid-number': 'One of the set numbers isn’t valid.',
	duplicate: 'The same set can’t be in your Top 4 twice.',
	'unknown-set': 'One of the sets doesn’t exist.',
	'removed-set': 'One of the sets is no longer in the catalogue, so it can’t be added.',
	'out-of-date': 'Your Top 4 changed since this page was loaded (maybe in another tab), so nothing was saved. Here it is as it is now: please try again.',
	failed: 'Your Top 4 couldn’t be saved. Please try again.',
};

/**
 * Checks the shape of a list before touching the database: at most 4 set
 * numbers, each in the right format, no set twice.
 */
export function checkTop4List(list: unknown): string[] {
	if (!Array.isArray(list)) throw new Top4Error('not-a-list', 'Send the picks as a list of set numbers.');
	if (list.length > TOP4_SIZE) throw new Top4Error('too-many', `A Top 4 has at most ${TOP4_SIZE} sets.`);
	for (const item of list) {
		if (!isValidSetNumber(typeof item === 'string' ? item : undefined)) {
			throw new Top4Error('invalid-number', 'One of the set numbers isn’t valid.');
		}
	}
	if (new Set(list).size !== list.length) throw new Top4Error('duplicate', 'The same set is in the list twice.');
	return list as string[];
}

/**
 * Saves `userId`'s Top 4 as exactly `setNums` (already checked by checkTop4List).
 * The user id comes from the login session, never from the request, so a
 * user can only ever change their own picks.
 *
 * Checks every set in one read: it must exist, and must not be marked
 * removed, unless it's already in this user's Top 4 (they may keep a set
 * that has left Rebrickable's data while moving other picks around).
 *
 * `expected` (optional): the Top 4 the request was made from, e.g. the list a
 * set page showed. If the saved Top 4 is different now (changed in another
 * tab), nothing is saved, so a page loaded earlier can't quietly undo newer
 * changes. The /me picker sends its whole draft instead, so it doesn't use this.
 *
 * Returns the saved Top 4, and whether anything changed (false = same as
 * before, nothing written).
 */
export async function saveTop4(
	userId: string,
	setNums: string[],
	expected?: string[],
): Promise<{ picks: Top4Pick[]; changed: boolean }> {
	const db = getDb();

	// The current picks (by user id, through the primary key), and the sets
	// asked for (by set number, through the sets primary key). Both reads go
	// to D1 in one round trip. An empty list ("clear my Top 4") skips the second.
	const currentQuery = db
		.select({ position: top4Picks.position, setNum: top4Picks.setNum })
		.from(top4Picks)
		.where(eq(top4Picks.userId, userId));
	const [current, found] =
		setNums.length > 0
			? await db.batch([
					currentQuery,
					db
						.select({ setNum: sets.setNum, name: sets.name, year: sets.year, imgUrl: sets.imgUrl, removedAt: sets.removedAt })
						.from(sets)
						.where(inArray(sets.setNum, setNums)),
				])
			: [await currentQuery, []];

	const currentOrder = [...current].sort((a, b) => a.position - b.position).map((pick) => pick.setNum);
	if (expected && expected.join('\n') !== currentOrder.join('\n')) {
		throw new Top4Error('out-of-date', 'Your Top 4 changed since this page was loaded. Nothing was saved.');
	}

	const byNum = new Map(found.map((set) => [set.setNum, set]));
	const alreadyPicked = new Set(current.map((pick) => pick.setNum));
	for (const setNum of setNums) {
		const set = byNum.get(setNum);
		if (!set) throw new Top4Error('unknown-set', `There’s no set ${setNum}.`);
		if (set.removedAt !== null && !alreadyPicked.has(setNum)) {
			throw new Top4Error('removed-set', `Set ${setNum} is no longer in the catalogue, so it can’t be added.`);
		}
	}

	const picks: Top4Pick[] = setNums.map((setNum, i) => {
		const { removedAt, ...set } = byNum.get(setNum)!;
		return { position: i + 1, ...set, removed: removedAt !== null };
	});

	// Same list in the same order as now: nothing to write.
	if (currentOrder.join('\n') === setNums.join('\n')) return { picks, changed: false };

	// One batch = one transaction: all of it is saved, or none of it.
	const removeAll = db.delete(top4Picks).where(eq(top4Picks.userId, userId));
	if (picks.length === 0) {
		await db.batch([removeAll]);
	} else {
		await db.batch([
			removeAll,
			db.insert(top4Picks).values(picks.map((pick) => ({ userId, position: pick.position, setNum: pick.setNum }))),
		]);
	}
	return { picks, changed: true };
}
