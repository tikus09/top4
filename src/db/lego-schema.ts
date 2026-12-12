// Our own tables: LEGO themes and sets (copied from Rebrickable's CSV
// downloads by the import in step 6), and each user's Top 4 picks.
//
// After changing anything here, run `npm run db:generate` to create a new
// migration file in /migrations. Never edit a migration that is already live.

import { sql } from 'drizzle-orm';
import {
	sqliteTable,
	text,
	integer,
	index,
	primaryKey,
	unique,
	check,
	type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';
import { user } from './auth-schema';

// The current time in milliseconds, worked out by the database itself
// (same as the created_at columns in auth-schema.ts).
const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;

// ---------------------------------------------------------------------------
// Themes, from themes.csv (about 500 rows).
// Themes form a tree: "Ultimate Collector Series" has parent "Star Wars".
// ---------------------------------------------------------------------------
export const themes = sqliteTable('themes', {
	// Rebrickable's own theme id. sets.csv uses it, so we keep it as-is.
	id: integer('id').primaryKey(),
	name: text('name').notNull(),
	// Parent theme, or empty (null) for a top-level theme.
	// If a parent theme were ever deleted, its children become top-level.
	parentId: integer('parent_id').references((): AnySQLiteColumn => themes.id, {
		onDelete: 'set null',
	}),
});

// ---------------------------------------------------------------------------
// Sets, from sets.csv (about 25,000 rows).
// ---------------------------------------------------------------------------
export const sets = sqliteTable(
	'sets',
	{
		// Rebrickable's set number, for example "21310-1" (version 1 of set 21310).
		setNum: text('set_num').primaryKey(),
		name: text('name').notNull(),
		year: integer('year').notNull(),
		themeId: integer('theme_id')
			.notNull()
			.references(() => themes.id),
		numParts: integer('num_parts').notNull(),
		// Photo URL exactly as the CSV gives it (see src/lib/sets.ts). Some sets have none.
		imgUrl: text('img_url'),
		// Empty normally. The import fills this in when a set is no longer in
		// Rebrickable's data. We never delete sets, so Top 4 picks of it stay;
		// search hides sets that have a removed_at date.
		removedAt: integer('removed_at', { mode: 'timestamp_ms' }),
	},
	(t) => [
		// "Castle sets" (and "Castle sets from 1984"): theme first, then year.
		index('sets_theme_year_idx').on(t.themeId, t.year),
		// "Sets from 1984" across every theme.
		index('sets_year_idx').on(t.year),
	],
);

// ---------------------------------------------------------------------------
// Top 4 picks: one row per picked set, at most four per user.
// ---------------------------------------------------------------------------
export const top4Picks = sqliteTable(
	'top4_picks',
	{
		// Delete the account → its picks are deleted too (like its sessions).
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		// Slot 1 to 4. The CHECK below makes the database refuse anything else.
		position: integer('position').notNull(),
		// "restrict": the database refuses to delete a set that someone has picked.
		// A safety net: the import marks missing sets with removed_at instead.
		setNum: text('set_num')
			.notNull()
			.references(() => sets.setNum, { onDelete: 'restrict' }),
		updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
			.default(nowMs)
			.$onUpdate(() => new Date())
			.notNull(),
	},
	(t) => [
		// One set per slot per user. (Also the "address" of a row.)
		primaryKey({ columns: [t.userId, t.position] }),
		// The same set can't be in your Top 4 twice.
		unique('top4_picks_user_set_unique').on(t.userId, t.setNum),
		// Find picks by set: "popular sets" later, and fast foreign-key checks.
		index('top4_picks_set_num_idx').on(t.setNum),
		check('top4_picks_position_check', sql`${t.position} BETWEEN 1 AND 4`),
	],
);
