// The theme tree (Star Wars › Ultimate Collector Series), for the search
// filters and the set page's breadcrumb links. Server-side only.
//
// All themes are read in one query (about 475 rows) and kept in the Worker's
// memory for an hour, so most page views read nothing. Themes only change
// when the Rebrickable import runs, and a theme added by the import shows up
// in the list within the hour.

import { getDb } from '../db';
import { themes } from '../db/schema';

export type ThemeOption = {
	id: number;
	/** The full path, so themes with the same name can be told apart:
	 *  "Castle" (a top-level theme) and "Duplo › Castle". */
	label: string;
	/** This theme and all its sub-themes, at any depth. */
	ids: number[];
};

export type ThemeTree = {
	/** Every theme, sorted by label (parents come right before their sub-themes). */
	options: ThemeOption[];
	byId: Map<number, ThemeOption>;
};

const KEEP_FOR_MS = 60 * 60 * 1000; // one hour
let cached: { tree: ThemeTree; loadedAt: number } | undefined;

/** The theme tree, from memory if it was loaded less than an hour ago. */
export async function getThemeTree(): Promise<ThemeTree> {
	if (cached && Date.now() - cached.loadedAt < KEEP_FOR_MS) return cached.tree;
	const rows = await getDb()
		.select({ id: themes.id, name: themes.name, parentId: themes.parentId })
		.from(themes)
		.all();
	const tree = buildThemeTree(rows);
	cached = { tree, loadedAt: Date.now() };
	return tree;
}

/** Turns the flat theme rows into labelled options with their sub-theme ids. */
export function buildThemeTree(rows: { id: number; name: string; parentId: number | null }[]): ThemeTree {
	const rowById = new Map(rows.map((row) => [row.id, row]));
	const children = new Map<number, number[]>();
	for (const row of rows) {
		if (row.parentId !== null) children.set(row.parentId, [...(children.get(row.parentId) ?? []), row.id]);
	}

	// "Duplo › Castle": the names from the top-level theme down to this one.
	// (The depth limit only guards against a broken parent loop in the data.)
	function label(id: number): string {
		const names: string[] = [];
		for (let row = rowById.get(id), depth = 0; row && depth < 20; row = rowById.get(row.parentId ?? -1), depth++) {
			names.unshift(row.name);
		}
		return names.join(' › ');
	}
	// This theme and everything below it.
	function withSubThemes(id: number): number[] {
		const ids: number[] = [];
		const toVisit = [id];
		while (toVisit.length > 0 && ids.length < rows.length) {
			const next = toVisit.pop()!;
			ids.push(next);
			toVisit.push(...(children.get(next) ?? []));
		}
		return ids;
	}

	const options = rows
		.map((row) => ({ id: row.id, label: label(row.id), ids: withSubThemes(row.id) }))
		.sort((a, b) => a.label.localeCompare(b.label, 'en'));
	return { options, byId: new Map(options.map((option) => [option.id, option])) };
}
