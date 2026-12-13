-- Search index for set names (phase 2, step 8). Written by hand: Drizzle
-- doesn't know about FTS5 tables or triggers, so it isn't in
-- src/db/lego-schema.ts. The search code is in src/lib/search.ts.
--
-- sets_fts is an SQLite FTS5 "full-text search" index of each set's NAME.
-- Set numbers are not in it: they are found through the sets table's primary
-- key instead (exact and cheap). Indexing them would make the version suffix
-- "-1" a search word that is in almost every set.
--
-- It is an EXTERNAL CONTENT index: it doesn't keep its own copy of the names,
-- only the word lists, and points back at the sets row by its rowid.
-- columnsize=0 leaves out a per-set length table that is only needed for
-- relevance ranking (we sort by year instead). Together this keeps the index
-- small: a few hundred internal rows for 20,776 sets, instead of about 41,000.
--
-- The tokenizer splits names into words and ignores case and accents
-- ("Château" is found by "chateau").
--
-- Removed sets (removed_at set) stay in the index; the search query hides them.
-- That way marking a set removed or restoring it costs no index writes.
CREATE VIRTUAL TABLE `sets_fts` USING fts5(
	name,
	content = 'sets',
	content_rowid = 'rowid',
	columnsize = 0,
	tokenize = 'unicode61 remove_diacritics 2'
);
--> statement-breakpoint
-- Fill the index from every set that is already in the database (one command;
-- it reads the sets table, it doesn't change it).
INSERT INTO `sets_fts`(`sets_fts`) VALUES ('rebuild');
--> statement-breakpoint
-- Keep the index up to date automatically, whatever writes to sets (the
-- import, or anything later).
-- New set: add its name to the index (+1 row written).
CREATE TRIGGER `sets_fts_after_insert` AFTER INSERT ON `sets` BEGIN
	INSERT INTO `sets_fts`(rowid, name) VALUES (new.rowid, new.name);
END;
--> statement-breakpoint
-- Set deleted (the import never does this, but just in case): remove it.
CREATE TRIGGER `sets_fts_after_delete` AFTER DELETE ON `sets` BEGIN
	INSERT INTO `sets_fts`(`sets_fts`, rowid, name) VALUES ('delete', old.rowid, old.name);
END;
--> statement-breakpoint
-- Name changed: swap the old words for the new ones (+2 rows written).
-- Changes to the year, parts, photo or removed_at don't touch the index. The
-- WHEN check matters because the import's UPDATE always sets every column,
-- even when the name stays the same.
CREATE TRIGGER `sets_fts_after_update` AFTER UPDATE OF name ON `sets`
WHEN old.name IS NOT new.name BEGIN
	INSERT INTO `sets_fts`(`sets_fts`, rowid, name) VALUES ('delete', old.rowid, old.name);
	INSERT INTO `sets_fts`(rowid, name) VALUES (new.rowid, new.name);
END;
--> statement-breakpoint
-- To rebuild the whole index by hand (for example if it ever looks wrong):
--   npx wrangler d1 execute DB --remote --command "INSERT INTO sets_fts(sets_fts) VALUES ('rebuild')"
-- To check it matches the sets table (reads every set):
--   npx wrangler d1 execute DB --remote --command "INSERT INTO sets_fts(sets_fts, rank) VALUES ('integrity-check', 1)"
