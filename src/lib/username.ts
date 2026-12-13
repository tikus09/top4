// Usernames: the rules, and a suggestion made from someone's first name.
// Used by the server (auth-options.ts, the username pages) AND the sign-up
// form in the browser, so this file must not import anything server-only.
//
// A username is the address of a public profile (/u/anna, step 13). It is
// stored in small letters, so "Anna" and "anna" are the same username.
// People log in with their email, never with their username.

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;

/** Starts with a letter; then letters, digits and _ only (after making it lowercase). */
const USERNAME_PATTERN = /^[a-z][a-z0-9_]*$/;

/** Shown under every username field. */
export const USERNAME_RULES = `${USERNAME_MIN}–${USERNAME_MAX} characters: small letters a–z, numbers and _, starting with a letter.`;

/**
 * Names nobody can take: they look like the site's own pages, or like staff.
 * Compared after making the username lowercase.
 */
const RESERVED = new Set([
	'about', 'account', 'accounts', 'admin', 'administrator', 'api', 'assets', 'auth', 'contact', 'edit',
	'help', 'home', 'lego', 'login', 'logout', 'me', 'mod', 'moderator', 'new', 'null', 'official',
	'privacy', 'profile', 'profiles', 'rebrickable', 'register', 'root', 'search', 'set', 'sets',
	'settings', 'signin', 'signout', 'signup', 'staff', 'static', 'styleguide', 'support', 'system',
	'team', 'terms', 'top4', 'top_4', 'undefined', 'user', 'username', 'users', 'welcome', 'www',
]);

/** The username as it will be saved: trimmed and in small letters. */
export function normalizeUsername(value: string): string {
	return value.trim().toLowerCase();
}

/** What's wrong with a username (already normalized), or null if it's fine. */
export function usernameProblem(username: string): string | null {
	if (username.length < USERNAME_MIN) return `Use at least ${USERNAME_MIN} characters.`;
	if (username.length > USERNAME_MAX) return `Use at most ${USERNAME_MAX} characters.`;
	if (!/^[a-z]/.test(username)) return 'Start with a letter (a–z).';
	if (!USERNAME_PATTERN.test(username)) return 'Use only small letters a–z, numbers and _ (no spaces or other signs).';
	if (RESERVED.has(username)) return 'That name is reserved for the site. Please choose another one.';
	return null;
}

// ---------------------------------------------------------------------------
// Suggestion: made from the FIRST name only (more private than the full name),
// turned into Latin letters. "Татьяна Петрова" → "tatyana", "Աննա" → "anna",
// "Zoë" → "zoe". If nothing usable is left, "builder".
// ---------------------------------------------------------------------------

/** Fallback when a name has no letters we can turn into a–z. */
const FALLBACK = 'builder';

// Russian, Ukrainian, Belarusian and Serbian Cyrillic (simple, readable spellings).
const CYRILLIC: Record<string, string> = {
	а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k',
	л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts',
	ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
	є: 'ye', і: 'i', ї: 'yi', ґ: 'g', ў: 'u',
	ђ: 'dj', ј: 'j', љ: 'lj', њ: 'nj', ћ: 'c', џ: 'dz',
};

// Armenian (Eastern Armenian spellings, as in Anna, Armen, Gayane, Vardan).
const ARMENIAN: Record<string, string> = {
	ա: 'a', բ: 'b', գ: 'g', դ: 'd', ե: 'e', զ: 'z', է: 'e', ը: 'y', թ: 't', ժ: 'zh', ի: 'i', լ: 'l',
	խ: 'kh', ծ: 'ts', կ: 'k', հ: 'h', ձ: 'dz', ղ: 'gh', ճ: 'ch', մ: 'm', յ: 'y', ն: 'n', շ: 'sh',
	ո: 'o', չ: 'ch', պ: 'p', ջ: 'j', ռ: 'r', ս: 's', վ: 'v', տ: 't', ր: 'r', ց: 'ts', ւ: 'v',
	փ: 'p', ք: 'k', և: 'ev', օ: 'o', ֆ: 'f',
};

/** One word written in Latin letters a–z (other characters are dropped). */
export function toLatin(word: string): string {
	let text = word.toLowerCase();
	// Armenian: "ու" is one sound (u). At the start of a word, ե sounds "ye"
	// (Երվանդ → Yervand) and ո sounds "vo" (Ոսկան → Voskan).
	text = text.replace(/ու/g, 'u').replace(/^ե/, 'ye').replace(/^ո/, 'vo');
	let latin = '';
	for (const char of text) latin += CYRILLIC[char] ?? ARMENIAN[char] ?? char;
	// Accented Latin letters lose their accents: "zoë" → "zoe", "józsef" → "jozsef".
	latin = latin.normalize('NFKD').replace(/\p{M}/gu, '');
	// A few letters that don't split into letter + accent.
	latin = latin.replace(/ß/g, 'ss').replace(/[æ]/g, 'ae').replace(/[ø]/g, 'o').replace(/[đ]/g, 'd').replace(/[ł]/g, 'l');
	return latin.replace(/[^a-z0-9]/g, '');
}

/**
 * The suggested username for a display name, before checking whether it's
 * taken: the first name in a–z, at least 3 characters, leaving room for a
 * number on the end ("anna" → "anna2" if "anna" is taken).
 */
export function suggestUsername(displayName: string): string {
	const firstName = displayName.trim().split(/\s+/)[0] ?? '';
	let base = toLatin(firstName).replace(/^[0-9]+/, ''); // must start with a letter
	base = base.slice(0, USERNAME_MAX - 4);
	if (base.length === 0) return FALLBACK;
	if (base.length < USERNAME_MIN) base = `${base}_${FALLBACK}`; // "Li" → "li_builder"
	if (RESERVED.has(base)) base = `${base}_${FALLBACK}`; // "Admin" → "admin_builder"
	return base;
}

/** "anna", "anna2", "anna3", … — the names to try, in order, until one is free. */
export function suggestionCandidates(base: string, count = 10): string[] {
	return [base, ...Array.from({ length: count - 1 }, (_, i) => `${base}${i + 2}`)];
}
