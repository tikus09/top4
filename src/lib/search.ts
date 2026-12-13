// Searching sets by number and name. Server-side only. Used by /search.
//
// Two ways a set can match, combined into one list:
// 1. Set number, through the sets table's primary key (exact and cheap):
//    "21310" finds "21310-1", and 3+ characters also find numbers that START
//    with them ("213" finds 21310-1, 21311-1, …).
// 2. Name, through the sets_fts full-text index (migration 0002). Every word
//    must appear; words of 3+ letters also match longer words ("fal" finds
//    "Falcon"). Shorter words must match a whole word, because "s*" alone
//    would match about 7,500 sets.
//
// Results: exact set number first, then other number matches, then name
// matches, each newest year first. Sets marked removed are never shown.
//
// Cost (measured on the local database, step 8 pull request): D1 reads about
// 5 rows per matching set, because sorting by year needs every match. A
// typical search reads 10 to 1,000 rows ("21310": 12, "castle": 946); the
// broadest single words ("s" from "Ninja's", "set") about 6,000 to 7,500.
// The free plan allows 5 million rows read per day. Nothing is ever written.

import { sql, type SQL } from 'drizzle-orm';
import { getDb } from '../db';

/** Sets per results page. Small enough that phones don't load too many photos. */
export const PAGE_SIZE = 24;
/** Longest search text we accept (the input has the same maxlength). */
export const MAX_QUERY_LENGTH = 100;
/** Highest page number we accept. 20,776 sets / 24 per page ≈ 866 pages. */
const MAX_PAGE = 1000;
/** At most this many words go into the name search. */
const MAX_WORDS = 8;
/** Words this long (or longer) also match longer words: "fal" → "Falcon". */
const PREFIX_MIN_LENGTH = 3;

export type SearchResult = {
	setNum: string;
	name: string;
	year: number;
	imgUrl: string | null;
};

export type SearchPage = {
	results: SearchResult[];
	/** Number of matching sets on all pages together. */
	total: number;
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

/** One page of sets matching the search text. Reads nothing if the text is empty. */
export async function searchSets(query: string, page: number): Promise<SearchPage> {
	const nameMatch = nameMatchQuery(query);
	const numberForms = setNumberForms(query);
	if (!nameMatch && numberForms.length === 0) return { results: [], total: 0, page, pageCount: 1 };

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

	const offset = (page - 1) * PAGE_SIZE;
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
		WHERE s.removed_at IS NULL
		ORDER BY h.grp, s.year DESC, s.set_num
		LIMIT ${PAGE_SIZE} OFFSET ${offset}
	`);

	// A page past the end has no rows, so no total either. Count again then
	// (only happens with an edited address or after the data changed).
	let total = rows[0]?.total ?? 0;
	if (rows.length === 0 && page > 1) {
		total = (await searchSets(query, 1)).total;
	}
	return {
		results: rows.map(({ total: _total, ...result }) => result),
		total,
		page,
		pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
	};
}
