// Retired usernames: names someone used before changing their username.
//
// A profile lives at /u/<username>. When you change your username, links to
// the old one must show "not found", never someone else's profile. So the
// old name is kept here and nobody else can choose it (you can switch back
// to it). Filled and checked by the hooks in src/lib/auth.ts.
//
// After changing anything here, run `npm run db:generate` to create a new
// migration file in /migrations. Never edit a migration that is already live.

import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { user } from './auth-schema';

export const retiredUsernames = sqliteTable(
	'retired_usernames',
	{
		// The old username, in small letters (like user.username).
		username: text('username').primaryKey(),
		// Who used it. Deleting the account frees their old names too.
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		retiredAt: integer('retired_at', { mode: 'timestamp_ms' })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	// Find (and delete) a user's old names quickly, e.g. when the account is deleted.
	(t) => [index('retired_usernames_user_id_idx').on(t.userId)],
);
