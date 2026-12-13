// Imports LEGO themes and sets from Rebrickable's CSV downloads into D1.
//
//   npm run import:rebrickable                         local database: compare, then apply
//   npm run import:rebrickable -- --dry-run            local: only show what would change
//   npm run import:rebrickable -- --remote             LIVE database: only show what would change
//   npm run import:rebrickable -- --remote --yes       LIVE database: apply the changes
//
// Other options:
//   --max-writes 80000   daily budget of D1 "rows written" for this run (default 80,000)
//   --offline            never download; use the files already in .cache/rebrickable
//
// How it works
// 1. Download themes.csv.gz and sets.csv.gz from Rebrickable's downloads (the
//    files linked on rebrickable.com/downloads). Their terms allow automated
//    downloads of these files at most once a day, so we keep them in
//    .cache/rebrickable and reuse them for 24 hours.
//    Themes in SKIPPED_ROOT_THEMES (Gear, Books) and their sets are left out.
// 2. Read what is already in the database.
// 3. Compare, and write ONLY the differences: new themes and sets, changed
//    ones, and sets that are no longer in the CSV.
//    - Nothing is ever deleted. A set that leaves Rebrickable's data gets a
//      removed_at date (people who picked it keep it; search hides it). If it
//      comes back, removed_at is cleared.
//    - Themes are never deleted either; old ones simply stay.
// 4. The free D1 plan allows 100,000 rows written per day (for the whole site).
//    If the changes would go over --max-writes, the run does what fits and
//    stops. Running it again the next day continues where it left off,
//    because it compares again.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CACHE_DIR = join(ROOT, '.cache', 'rebrickable');
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

const DOWNLOADS = {
	themes: 'https://cdn.rebrickable.com/media/downloads/themes.csv.gz',
	sets: 'https://cdn.rebrickable.com/media/downloads/sets.csv.gz',
};
const EXPECTED_COLUMNS = {
	themes: ['id', 'name', 'parent_id'],
	sets: ['set_num', 'name', 'year', 'theme_id', 'num_parts', 'img_url'],
};
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

// Top-level themes we don't import, with all their sub-themes and sets:
// they aren't building sets (bags, clothing, key chains, video games, books…).
// Decided 2026-12-12; this saves about 8,100 sets. To bring one back, remove
// it here and run the import again (it will add the missing sets).
// Rebrickable theme ids (names can change, ids don't):
const SKIPPED_ROOT_THEMES = new Map([
	[501, 'Gear'],
	[497, 'Books'],
]);

// D1 counts a "row written" for the table row AND for each index entry it
// touches. `wrangler d1 execute --local` doesn't report this number, but
// queries through Wrangler's getPlatformProxy() do, and they matched the
// live numbers (step 6 and step 8 pull requests). The live run prints D1's
// real count to compare.
//
// Since step 8, triggers keep the search index (sets_fts, migration 0002) up
// to date: +1 for each new set, +2 when a set's name changes.
const WRITES = {
	themeInsert: 1, // themes: row only (its integer id IS the row id)
	themeUpdate: 1,
	setInsert: 5, // sets: row + hidden index for the text primary key + 2 indexes, + 1 search index
	setUpdate: 6, // worst case (year, theme AND name changed); most changes cost less
	setMarkRemoved: 1, // removed_at isn't in any index (search hides removed sets in the query)
};

// Safety: refuse to apply if the CSV looks broken (for example a cut-off download).
const MIN_SETS_IN_CSV = 10_000;
const MAX_REMOVED_SHARE = 0.05; // refuse if more than 5% of sets would be marked removed

// ---------------------------------------------------------------------------
// Command-line options
// ---------------------------------------------------------------------------
const args = process.argv.slice(2);
const remote = args.includes('--remote');
const offline = args.includes('--offline');
const confirmed = args.includes('--yes');
// Local: apply unless --dry-run. Live (remote): only apply with --yes.
const dryRun = args.includes('--dry-run') || (remote && !confirmed);
const maxWritesIndex = args.indexOf('--max-writes');
const maxWrites = maxWritesIndex >= 0 ? Number(args[maxWritesIndex + 1]) : 80_000;
if (!Number.isInteger(maxWrites) || maxWrites <= 0) fail('--max-writes needs a positive whole number.');
const target = remote ? '--remote' : '--local';
const targetName = remote ? 'LIVE database' : 'local database';

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
function fail(message) {
	console.error(`\n✖ ${message}`);
	process.exit(1);
}
const fmt = (n) => n.toLocaleString('en-GB');

// Run Wrangler with Node directly (no shell), so SQL text is passed exactly as written.
function wrangler(wranglerArgs) {
	try {
		return execFileSync(process.execPath, [WRANGLER, ...wranglerArgs], {
			cwd: ROOT,
			encoding: 'utf8',
			maxBuffer: 1024 * 1024 * 1024,
			stdio: ['ignore', 'pipe', 'pipe'],
		});
	} catch (error) {
		fail(`Wrangler failed:\n${error.stdout ?? ''}\n${error.stderr ?? error.message}`);
	}
}

// Run one read-only SELECT and return its rows.
function select(sql) {
	const output = wrangler(['d1', 'execute', 'DB', target, '--json', '--command', sql]);
	return JSON.parse(output)[0].results;
}

// A value as SQL text: NULL, a number, or a 'quoted string' (' doubled inside).
function sqlValue(value) {
	if (value === null || value === undefined) return 'NULL';
	if (typeof value === 'number') return String(value);
	return `'${String(value).replaceAll("'", "''")}'`;
}

// ---------------------------------------------------------------------------
// 1. Download (at most once a day) and read the CSV files
// ---------------------------------------------------------------------------
async function getCsvFile(name) {
	const path = join(CACHE_DIR, `${name}.csv.gz`);
	const age = existsSync(path) ? Date.now() - statSync(path).mtimeMs : Infinity;

	if (age < ONE_DAY_MS || offline) {
		if (!existsSync(path)) fail(`--offline, but ${path} doesn't exist yet.`);
		const hours = Math.floor(age / (60 * 60 * 1000));
		console.log(`  ${name}.csv.gz: using the copy downloaded ${hours} h ago`);
		return path;
	}

	console.log(`  ${name}.csv.gz: downloading (the cached copy is missing or older than a day)`);
	const response = await fetch(DOWNLOADS[name]);
	if (!response.ok) fail(`Download of ${DOWNLOADS[name]} failed: HTTP ${response.status}`);
	mkdirSync(CACHE_DIR, { recursive: true });
	writeFileSync(path, Buffer.from(await response.arrayBuffer()));
	return path;
}

// A small CSV reader (RFC 4180): fields may be "quoted", and "" inside quotes
// is a literal quote. Set names contain commas and quotes, so we can't just split.
function parseCsv(text) {
	const rows = [];
	let row = [];
	let field = '';
	let inQuotes = false;
	for (let i = 0; i < text.length; i++) {
		const char = text[i];
		if (inQuotes) {
			if (char === '"' && text[i + 1] === '"') {
				field += '"';
				i++;
			} else if (char === '"') {
				inQuotes = false;
			} else {
				field += char;
			}
		} else if (char === '"') {
			inQuotes = true;
		} else if (char === ',') {
			row.push(field);
			field = '';
		} else if (char === '\n' || char === '\r') {
			if (char === '\r' && text[i + 1] === '\n') i++;
			row.push(field);
			rows.push(row);
			row = [];
			field = '';
		} else {
			field += char;
		}
	}
	if (field !== '' || row.length > 0) {
		row.push(field);
		rows.push(row);
	}
	return rows;
}

function readCsv(name, path) {
	const text = gunzipSync(readFileSync(path)).toString('utf8').replace(/^﻿/, '');
	const [header, ...rows] = parseCsv(text);
	const expected = EXPECTED_COLUMNS[name];
	if (header.join(',') !== expected.join(',')) {
		fail(`${name}.csv has columns [${header}], expected [${expected}]. Rebrickable may have changed the format.`);
	}
	return rows.map((row, i) => {
		if (row.length !== header.length) fail(`${name}.csv line ${i + 2} has ${row.length} fields, expected ${header.length}.`);
		return Object.fromEntries(header.map((column, c) => [column, row[c]]));
	});
}

function toInt(value, what) {
	if (!/^-?\d+$/.test(value)) fail(`Expected a whole number for ${what}, got "${value}".`);
	return Number(value);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
console.log(`\nRebrickable import → ${targetName}${dryRun ? ' (dry run: nothing will be written)' : ''}\n`);

console.log('1. CSV files');
const allCsvThemes = readCsv('themes', await getCsvFile('themes')).map((t) => ({
	id: toInt(t.id, 'theme id'),
	name: t.name,
	parentId: t.parent_id === '' ? null : toInt(t.parent_id, 'theme parent_id'),
}));
const allCsvSets = readCsv('sets', await getCsvFile('sets')).map((s) => ({
	setNum: s.set_num,
	name: s.name,
	year: toInt(s.year, `year of ${s.set_num}`),
	themeId: toInt(s.theme_id, `theme_id of ${s.set_num}`),
	numParts: toInt(s.num_parts, `num_parts of ${s.set_num}`),
	imgUrl: s.img_url === '' ? null : s.img_url,
}));
console.log(`  read ${fmt(allCsvThemes.length)} themes and ${fmt(allCsvSets.length)} sets`);
if (allCsvSets.length < MIN_SETS_IN_CSV) fail(`Only ${allCsvSets.length} sets in the CSV: the file looks incomplete. Nothing was written.`);

// Leave out the skipped themes (and everything below them) and their sets.
const parentOf = new Map(allCsvThemes.map((t) => [t.id, t.parentId]));
function rootOf(themeId) {
	let id = themeId;
	for (let steps = 0; parentOf.get(id) != null; steps++) {
		if (steps > 50) fail(`Theme ${themeId} has a parent loop in themes.csv.`);
		id = parentOf.get(id);
	}
	return id;
}
for (const [id, name] of SKIPPED_ROOT_THEMES) {
	const found = allCsvThemes.find((t) => t.id === id);
	if (!found || found.parentId !== null) console.log(`  ⚠ skipped theme ${id} (${name}) is no longer a top-level theme in themes.csv: check SKIPPED_ROOT_THEMES`);
}
const skippedThemeIds = new Set(allCsvThemes.filter((t) => SKIPPED_ROOT_THEMES.has(rootOf(t.id))).map((t) => t.id));
const csvThemes = allCsvThemes.filter((t) => !skippedThemeIds.has(t.id));
const csvSets = allCsvSets.filter((s) => !skippedThemeIds.has(s.themeId));
console.log(
	`  leaving out ${[...SKIPPED_ROOT_THEMES.values()].join(' and ')}: ${fmt(skippedThemeIds.size)} themes, ` +
		`${fmt(allCsvSets.length - csvSets.length)} sets (not building sets)`,
);
console.log(`  importing ${fmt(csvThemes.length)} themes and ${fmt(csvSets.length)} sets`);

console.log(`\n2. Reading the ${targetName}`);
const dbThemes = new Map(
	select('SELECT id, name, parent_id FROM themes').map((t) => [t.id, { name: t.name, parentId: t.parent_id }]),
);
// Sets are read in pages of 5,000, in set_num order (uses the primary key, so it's cheap).
const dbSets = new Map();
for (let last = ''; ; ) {
	const page = select(
		`SELECT set_num, name, year, theme_id, num_parts, img_url, removed_at FROM sets ` +
			`WHERE set_num > ${sqlValue(last)} ORDER BY set_num LIMIT 5000`,
	);
	for (const s of page) dbSets.set(s.set_num, s);
	if (page.length < 5000) break;
	last = page[page.length - 1].set_num;
}
console.log(`  found ${fmt(dbThemes.size)} themes and ${fmt(dbSets.size)} sets`);

console.log('\n3. Comparing');
// --- Themes: new and changed (never deleted) ---
const themeInserts = [];
const themeUpdates = [];
for (const t of csvThemes) {
	const existing = dbThemes.get(t.id);
	if (!existing) themeInserts.push(t);
	else if (existing.name !== t.name || existing.parentId !== t.parentId) themeUpdates.push(t);
}
// Parents must exist before their children (foreign key), so insert in tree order.
const known = new Set(dbThemes.keys());
const orderedThemeInserts = [];
let remaining = themeInserts;
while (remaining.length > 0) {
	const ready = remaining.filter((t) => t.parentId === null || known.has(t.parentId));
	if (ready.length === 0) fail(`Some themes have a parent that doesn't exist: ${remaining.map((t) => t.id).join(', ')}`);
	for (const t of ready) known.add(t.id);
	orderedThemeInserts.push(...ready);
	remaining = remaining.filter((t) => !ready.includes(t));
}

// --- Sets: new, changed, removed, restored ---
const csvSetNums = new Set();
const setInserts = [];
const setUpdates = [];
const skipped = [];
for (const s of csvSets) {
	csvSetNums.add(s.setNum);
	if (!known.has(s.themeId)) {
		skipped.push(s.setNum); // theme missing from themes.csv: can't satisfy the foreign key
		continue;
	}
	const existing = dbSets.get(s.setNum);
	if (!existing) {
		setInserts.push(s);
	} else if (
		existing.name !== s.name ||
		existing.year !== s.year ||
		existing.theme_id !== s.themeId ||
		existing.num_parts !== s.numParts ||
		existing.img_url !== s.imgUrl ||
		existing.removed_at !== null // it was removed and is back: restore it
	) {
		setUpdates.push({ ...s, restored: existing.removed_at !== null });
	}
}
const setRemovals = [...dbSets.values()]
	.filter((s) => s.removed_at === null && !csvSetNums.has(s.set_num))
	.map((s) => s.set_num);
if (dbSets.size > 0 && setRemovals.length > dbSets.size * MAX_REMOVED_SHARE) {
	fail(`${setRemovals.length} sets would be marked removed (more than 5%). The CSV may be incomplete. Nothing was written.`);
}

// --- Fit the daily write budget. New sets are the bulk; anything left over
// is picked up by the next run (it compares again). ---
const fixedWrites =
	orderedThemeInserts.length * WRITES.themeInsert +
	themeUpdates.length * WRITES.themeUpdate +
	setUpdates.length * WRITES.setUpdate +
	setRemovals.length * WRITES.setMarkRemoved;
if (fixedWrites > maxWrites) fail(`Theme changes, set updates and removals alone need ~${fmt(fixedWrites)} writes, over the budget of ${fmt(maxWrites)}.`);
setInserts.sort((a, b) => (a.setNum < b.setNum ? -1 : 1));
const insertsThatFit = Math.min(setInserts.length, Math.floor((maxWrites - fixedWrites) / WRITES.setInsert));
const setInsertsNow = setInserts.slice(0, insertsThatFit);
const setInsertsLater = setInserts.length - setInsertsNow.length;
const estimatedWrites = fixedWrites + setInsertsNow.length * WRITES.setInsert;

const restored = setUpdates.filter((s) => s.restored).length;
console.log(`  themes: ${fmt(orderedThemeInserts.length)} new, ${fmt(themeUpdates.length)} changed`);
console.log(
	`  sets:   ${fmt(setInserts.length)} new, ${fmt(setUpdates.length - restored)} changed, ` +
		`${fmt(restored)} back after being removed, ${fmt(setRemovals.length)} to mark as removed`,
);
if (skipped.length > 0) console.log(`  skipped ${skipped.length} sets whose theme isn't in themes.csv: ${skipped.slice(0, 10).join(', ')}${skipped.length > 10 ? ', …' : ''}`);
if (setRemovals.length > 0) {
	const picked = select(
		`SELECT COUNT(DISTINCT set_num) AS n FROM top4_picks WHERE set_num IN (${setRemovals.map(sqlValue).join(',')})`,
	)[0].n;
	console.log(`  ${picked} of the removed sets are in someone's Top 4 (they stay there)`);
}
console.log(`\n  estimated rows written: ~${fmt(estimatedWrites)} (budget ${fmt(maxWrites)})`);
if (setInsertsLater > 0) {
	console.log(`  ${fmt(setInsertsLater)} new sets don't fit today's budget: run the import again tomorrow to add them.`);
}

const nothingToDo = estimatedWrites === 0;
if (nothingToDo) {
	console.log('\n✔ Already up to date. Nothing to write.');
	process.exit(0);
}
if (dryRun) {
	console.log(`\nDry run: nothing was written.${remote ? ' Add --yes to apply these changes to the LIVE database.' : ''}`);
	process.exit(0);
}

// ---------------------------------------------------------------------------
// 4. Write the changes as one SQL file and apply it
// ---------------------------------------------------------------------------
console.log(`\n4. Applying to the ${targetName}`);
const statements = [];
const chunk = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));
const now = Date.now();

for (const group of chunk(orderedThemeInserts, 100)) {
	statements.push(
		`INSERT INTO themes (id, name, parent_id) VALUES\n` +
			group.map((t) => `(${sqlValue(t.id)}, ${sqlValue(t.name)}, ${sqlValue(t.parentId)})`).join(',\n') + ';',
	);
}
for (const t of themeUpdates) {
	statements.push(`UPDATE themes SET name = ${sqlValue(t.name)}, parent_id = ${sqlValue(t.parentId)} WHERE id = ${t.id};`);
}
for (const group of chunk(setInsertsNow, 100)) {
	statements.push(
		`INSERT INTO sets (set_num, name, year, theme_id, num_parts, img_url) VALUES\n` +
			group
				.map((s) => `(${[s.setNum, s.name, s.year, s.themeId, s.numParts, s.imgUrl].map(sqlValue).join(', ')})`)
				.join(',\n') + ';',
	);
}
for (const s of setUpdates) {
	statements.push(
		`UPDATE sets SET name = ${sqlValue(s.name)}, year = ${s.year}, theme_id = ${s.themeId}, ` +
			`num_parts = ${s.numParts}, img_url = ${sqlValue(s.imgUrl)}, removed_at = NULL WHERE set_num = ${sqlValue(s.setNum)};`,
	);
}
for (const group of chunk(setRemovals, 100)) {
	statements.push(`UPDATE sets SET removed_at = ${now} WHERE set_num IN (${group.map(sqlValue).join(', ')});`);
}

const sqlPath = join(CACHE_DIR, `import-${remote ? 'remote' : 'local'}.sql`);
writeFileSync(sqlPath, statements.join('\n') + '\n');
console.log(`  ${fmt(statements.length)} SQL statements written to ${sqlPath}`);

const output = wrangler(['d1', 'execute', 'DB', target, '--file', sqlPath, '--yes']);
// Wrangler reports the real numbers, for example "(… rows read, … rows written)".
const summary = output.match(/[\d,]+ rows? read, [\d,]+ rows? written/i)?.[0];
console.log(`  done${summary ? `: ${summary}` : ''}`);

const counts = select(
	'SELECT (SELECT COUNT(*) FROM themes) AS themes, (SELECT COUNT(*) FROM sets) AS sets, ' +
		'(SELECT COUNT(*) FROM sets WHERE removed_at IS NOT NULL) AS removed',
)[0];
console.log(`\n✔ The ${targetName} now has ${fmt(counts.themes)} themes and ${fmt(counts.sets)} sets (${fmt(counts.removed)} marked removed).`);
