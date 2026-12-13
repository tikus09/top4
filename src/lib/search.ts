// Searching sets by number, name, theme and year. Server-side only. Used by /search.
//
// Search words (optional). Two ways a set can match, combined into one list:
// 1. Set number, through the sets table's primary key (exact and cheap):
//    "21310" finds "21310-1", and 3+ characters also find numbers that START
//    with them ("213" finds 21310-1, 21311-1, …).
// 2. Name, through the sets_fts full-text index (migration 0002). Every word
//    must appear; words of 3+ letters also match longer words ("fal" finds
//    "Falcon"). Shorter words must match a whole word, because "s*" alone
//    would match about 7,500 sets.
//
// Filters (optional, work with or without words):
// - theme: the theme AND all its sub-themes (Star Wars includes Ultimate
//   Collector Series). Uses the (theme_id, year) index.
// - from / to: a range of years (both ends included). Uses the year index.
//
// Results: exact set number first, then other number matches, then name
// matches, each newest year first. Sets marked removed are never shown.
//
// Cost (rows read, measured on the local database, step 8 and 9 pull requests):
// sorting by year needs every match, at about 4 to 5 rows read per match.
// Words and themes keep that bounded: the broadest words ("s", "set") match
// about 1,500 sets (~7,500 rows read) and the biggest theme (Duplo) 1,475
// (~6,000). Years ALONE could match all 20,776 sets (83,000 rows read per
// page), so that case walks the year index newest-first and stops after the
// page, and counts at most 1,000 matches: about 2,000 rows read at most.
// The free plan allows 5 million rows read per day. Nothing is ever written.

import { sql, type SQL } from 'drizzle-orm';
import { getDb } from '../db';
import type { ThemeOption, ThemeTree } from './themes';

/** Sets per results page. Small enough that phones don't load too many photos. */
export const PAGE_SIZE = 24;
/** Longest search text we accept (the input has the same maxlength). */
export const MAX_QUERY_LENGTH = 100;
/** Years we accept in the filters. The catalogue starts in 1949. */
export const MIN_YEAR = 1940;
export const MAX_YEAR = 2100;
/** Highest page number we accept. 20,776 sets / 24 per page ≈ 866 pages. */
const MAX_PAGE = 1000;
/** When filtering by years alone, count (and page through) at most this many sets. */
export const YEARS_ONLY_LIMIT = 1000;
/** At most this many words go into the name search. */
const MAX_WORDS = 8;
/** Words this long (or longer) also match longer words: "fal" → "Falcon". */
const PREFIX_MIN_LENGTH = 3;

export type SearchFilters = {
	theme?: ThemeOption;
	from?: number;
	to?: number;
};

export type SearchResult = {
	setNum: string;
	name: string;
	year: number;
	imgUrl: string | null;
};

export type SearchPage = {
	results: SearchResult[];
	/** Number of matching sets on all pages together (at most YEARS_ONLY_LIMIT when `capped`). */
	total: number;
	/** True when only years were given and more than YEARS_ONLY_LIMIT sets match. */
	capped: boolean;
	page: number;
	/** Last page number (at least 1). */
	pageCount: number;
};

/** The search text from the address (?q=…), tidied up: trimmed, single spaces, max 100 characters. */
export function cleanQuery(raw: string | null): string {
	return (raw ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY_LENGTH);
}

/** The page number from the address (?page=…). Anything odd counts as page 1. */
export function cleanPage(raw: string | null): number {
	const page = Number(raw);
	return Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1;
}

/** A year from the address (?from=… or ?to=…), or undefined if empty or odd. */
export function cleanYear(raw: string | null): number | undefined {
	if (!raw?.trim()) return undefined;
	const year = Number(raw);
	return Number.isInteger(year) && year >= MIN_YEAR && year <= MAX_YEAR ? year : undefined;
}

/**
 * The filters from the address (?theme=…&from=…&to=…). Odd values are left
 * out, an unknown theme is reported (so the page can say so), and a reversed
 * range ("from 1990 to 1984") is turned around.
 */
export function cleanFilters(params: URLSearchParams, themes: ThemeTree): { filters: SearchFilters; unknownTheme: boolean } {
	const themeParam = params.get('theme')?.trim();
	const theme = themeParam ? themes.byId.get(Number(themeParam)) : undefined;
	let from = cleanYear(params.get('from'));
	let to = cleanYear(params.get('to'));
	if (from !== undefined && to !== undefined && from > to) [from, to] = [to, from];
	return { filters: { theme, from, to }, unknownTheme: Boolean(themeParam) && !theme };
}

/** True if at least one filter is set. */
export function hasFilters(filters: SearchFilters): boolean {
	return filters.theme !== undefined || filters.from !== undefined || filters.to !== undefined;
}

/**
 * The FTS5 search for the name, or null if the text has no words.
 * Each word is put in double quotes, so FTS5 treats it as plain text: things
 * people type, like - " * ( or AND, can never be read as search commands.
 * The words only hold letters and digits, so they can't contain a quote.
 *   'Millennium fal' → '"millennium"* "fal"*'   'Ninja's' → '"ninja"* "s"'
 */
export function nameMatchQuery(query: string): string | null {
	const words = query.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
	const unique = [...new Set(words)].slice(0, MAX_WORDS);
	if (unique.length === 0) return null;
	return unique.map((word) => (word.length >= PREFIX_MIN_LENGTH ? `"${word}"*` : `"${word}"`)).join(' ');
}

/**
 * Ways of writing the text as a set number, or [] if it can't be one.
 * Set numbers mix upper and lower case ("102A-1", "10213sup-1"), so we try
 * the text as typed, in capitals and in small letters.
 */
export function setNumberForms(query: string): string[] {
	if (!/^[A-Za-z0-9.-]+$/.test(query) || !/\d/.test(query)) return [];
	return [...new Set([query, query.toUpperCase(), query.toLowerCase()])];
}

/** The filters as SQL conditions on the sets table (named `s`), always hiding removed sets. */
function filterConditions(filters: SearchFilters): SQL {
	const conditions: SQL[] = [sql`s.removed_at IS NULL`];
	if (filters.theme) {
		// The theme and its sub-themes as one JSON list, e.g. '[158,171]': a single
		// ? however many sub-themes there are (D1 allows 100 per query).
		// SQLite then looks up each theme in the (theme_id, year) index.
		conditions.push(sql`s.theme_id IN (SELECT value FROM json_each(${JSON.stringify(filters.theme.ids)}))`);
	}
	if (filters.from !== undefined) conditions.push(sql`s.year >= ${filters.from}`);
	if (filters.to !== undefined) conditions.push(sql`s.year <= ${filters.to}`);
	return sql.join(conditions, sql` AND `);
}

const noResults = (page: number): SearchPage => ({ results: [], total: 0, capped: false, page, pageCount: 1 });

/**
 * One page of sets matching the search text and filters.
 * Reads nothing if there are no words and no filters.
 */
export async function searchSets(query: string, filters: SearchFilters, page: number): Promise<SearchPage> {
	const nameMatch = nameMatchQuery(query);
	const numberForms = setNumberForms(query);
	const offset = (page - 1) * PAGE_SIZE;
	const where = filterConditions(filters);

	// --- Filters only, with a theme: every set of the theme(s) is a match. ---
	if (!nameMatch && numberForms.length === 0) {
		if (filters.theme) return withTotal(page, await runFilterOnly(where, offset), () => searchSets(query, filters, 1));
		if (hasFilters(filters)) return yearsOnly(where, page, offset);
		return noResults(page);
	}

	// --- Search words, plus any filters. ---
	// Each part finds the rowids of matching sets, with a group number for sorting.
	const parts: SQL[] = [];
	if (numberForms.length > 0) {
		// "21310" → exactly "21310" or "21310-1" (group 0, shown first).
		const exact = numberForms.flatMap((form) => (form.includes('-') ? [form] : [form, `${form}-1`]));
		parts.push(sql`SELECT rowid, 0 FROM sets WHERE set_num IN (${sql.join(
			exact.map((value) => sql`${value}`),
			sql`, `,
		)})`);
		// "213" → every number from "213" up to (not including) "214" (group 1).
		// '\u{10FFFF}' sorts after every other character, so it closes the range.
		if (query.length >= PREFIX_MIN_LENGTH) {
			for (const form of numberForms) {
				parts.push(sql`SELECT rowid, 1 FROM sets WHERE set_num >= ${form} AND set_num < ${`${form}\u{10FFFF}`}`);
			}
		}
	}
	if (nameMatch) {
		// The ? is filled in safely by D1 (never pasted into the SQL text).
		parts.push(sql`SELECT rowid, 2 FROM sets_fts WHERE sets_fts MATCH ${nameMatch}`);
	}

	// - hits: every match from every part (a set can be found twice).
	// - GROUP BY keeps each set once, in its best (lowest) group.
	// - COUNT(*) OVER () counts all matches before LIMIT cuts out one page,
	//   so we get the total without a second query.
	const rows = await getDb().all<SearchResult & { total: number }>(sql`
		WITH hits(rid, grp) AS (${sql.join(parts, sql` UNION ALL `)})
		SELECT s.set_num AS setNum, s.name AS name, s.year AS year, s.img_url AS imgUrl,
			COUNT(*) OVER () AS total
		FROM (SELECT rid, MIN(grp) AS grp FROM hits GROUP BY rid) AS h
		JOIN sets AS s ON s.rowid = h.rid
		WHERE ${where}
		ORDER BY h.grp, s.year DESC, s.set_num
		LIMIT ${PAGE_SIZE} OFFSET ${offset}
	`);
	return withTotal(page, rows, () => searchSets(query, filters, 1));
}

/** Theme (and maybe years), no words: at most one theme's sets, ~1,500 for the biggest. */
function runFilterOnly(where: SQL, offset: number) {
	return getDb().all<SearchResult & { total: number }>(sql`
		SELECT s.set_num AS setNum, s.name AS name, s.year AS year, s.img_url AS imgUrl,
			COUNT(*) OVER () AS total
		FROM sets AS s
		WHERE ${where}
		ORDER BY s.year DESC, s.set_num
		LIMIT ${PAGE_SIZE} OFFSET ${offset}
	`);
}

/** Turns rows with a `total` column into a SearchPage. */
async function withTotal(
	page: number,
	rows: (SearchResult & { total: number })[],
	firstPage: () => Promise<SearchPage>,
): Promise<SearchPage> {
	// A page past the end has no rows, so no total either. Count again then
	// (only happens with an edited address or after the data changed).
	let total = rows[0]?.total ?? 0;
	if (rows.length === 0 && page > 1) total = (await firstPage()).total;
	return {
		results: rows.map(({ total: _total, ...result }) => result),
		total,
		capped: false,
		page,
		pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
	};
}

/**
 * Years only (no words, no theme): could be every set in the catalogue.
 * The page walks the year index newest-first and stops after 24 sets
 * (within a year: newest added first), instead of sorting every match.
 * The count stops at YEARS_ONLY_LIMIT + 1, and so do the pages.
 */
async function yearsOnly(where: SQL, page: number, offset: number): Promise<SearchPage> {
	const db = getDb();
	// Past the 1,000th set there is nothing to show, so the page has no rows
	// (LIMIT 0); the count still runs, so the page can say how many there are.
	const limit = Math.max(0, Math.min(PAGE_SIZE, YEARS_ONLY_LIMIT - offset));
	// Both queries are sent at the same time (Promise.all). (Drizzle's db.batch
	// only takes its query builder, not raw sql`…` queries like these.)
	const [rows, counted] = await Promise.all([
		db.all<SearchResult>(sql`
			SELECT s.set_num AS setNum, s.name AS name, s.year AS year, s.img_url AS imgUrl
			FROM sets AS s
			WHERE ${where}
			ORDER BY s.year DESC, s.rowid DESC
			LIMIT ${limit} OFFSET ${offset}
		`),
		db.all<{ n: number }>(sql`
			SELECT COUNT(*) AS n FROM (SELECT 1 FROM sets AS s WHERE ${where} LIMIT ${YEARS_ONLY_LIMIT + 1})
		`),
	]);
	const found = counted[0]?.n ?? 0;
	const total = Math.min(found, YEARS_ONLY_LIMIT);
	return {
		results: rows,
		total,
		capped: found > YEARS_ONLY_LIMIT,
		page,
		pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
	};
}
