// Reading the set catalogue (themes and sets) from D1. Server-side only.
//
// Every query here only READS. On the free plan D1 allows 5 million rows
// read per day, so each query is written to read as few rows as possible
// (it uses an index instead of scanning the whole table).

import { and, asc, desc, eq, gt, isNull, lte, ne, sql } from 'drizzle-orm';
import { getDb } from '../db';
import { sets } from '../db/schema';

export type SetRow = typeof sets.$inferSelect;
export type ThemeStep = { id: number; name: string };

/** One set by its number, or undefined if there's no such set. Reads 1 row. */
export async function getSet(setNum: string): Promise<SetRow | undefined> {
	return getDb().select().from(sets).where(eq(sets.setNum, setNum)).get();
}

/**
 * The theme and its parents, top-level theme first:
 * [{ name: 'Castle' }, { name: 'Lion Knights' }].
 * Follows parent_id upwards in one query (a "recursive" query). Reads 1 row per level.
 */
export async function getThemePath(themeId: number): Promise<ThemeStep[]> {
	return getDb().all<ThemeStep>(sql`
		WITH RECURSIVE path(id, name, parent_id, depth) AS (
			SELECT id, name, parent_id, 0 FROM themes WHERE id = ${themeId}
			UNION ALL
			SELECT t.id, t.name, t.parent_id, path.depth + 1
			FROM themes t JOIN path ON t.id = path.parent_id
		)
		SELECT id, name FROM path ORDER BY depth DESC
	`);
}

/**
 * Other sets from the same theme, released around the same year
 * (for "More from this theme"). Sets no longer in Rebrickable's data are left out.
 *
 * Two small queries, both using the (theme_id, year) index: up to `perSide`
 * sets from the same year or before, and up to `perSide` after. Reads about
 * 2 × perSide rows, even for themes with a thousand sets.
 */
export async function getNearbySets(set: SetRow, perSide = 6): Promise<SetRow[]> {
	const db = getDb();
	const sameThemeOtherSet = and(
		eq(sets.themeId, set.themeId),
		ne(sets.setNum, set.setNum),
		isNull(sets.removedAt),
	);
	// db.batch sends both queries to D1 in one round trip.
	const [olderOrSameYear, newer] = await db.batch([
		db
			.select()
			.from(sets)
			.where(and(sameThemeOtherSet, lte(sets.year, set.year)))
			.orderBy(desc(sets.year))
			.limit(perSide),
		db
			.select()
			.from(sets)
			.where(and(sameThemeOtherSet, gt(sets.year, set.year)))
			.orderBy(asc(sets.year))
			.limit(perSide),
	]);
	// Oldest first, so the row reads like a timeline.
	return [...olderOrSameYear.reverse(), ...newer];
}
