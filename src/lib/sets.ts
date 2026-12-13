// Small helpers for LEGO set data.

/**
 * Rebrickable set numbers end in a version: "21310-1" is version 1 of set 21310.
 * Almost every set is version 1, so we hide "-1" to show the number people
 * know from the box. Other versions keep their suffix ("6080-2").
 */
export function formatSetNumber(setNum: string): string {
	return setNum.endsWith('-1') ? setNum.slice(0, -2) : setNum;
}

/**
 * Set numbers only contain letters, digits, dots and dashes ("21310-1", "214.1-1").
 * Pages check this before asking the database, so odd addresses are a quick "not found".
 */
export function isValidSetNumber(value: string | undefined): value is string {
	return value !== undefined && /^[A-Za-z0-9.-]{1,40}$/.test(value);
}

/** Address of a set's page on our site: /sets/21310-1 */
export function setPath(setNum: string): string {
	return `/sets/${encodeURIComponent(setNum)}`;
}

/** Search filtered by a theme (and its sub-themes): /search?theme=158 */
export function themeSearchPath(themeId: number): string {
	return `/search?theme=${themeId}`;
}

/** The set's page on Rebrickable, where our data comes from. */
export function rebrickableSetUrl(setNum: string): string {
	return `https://rebrickable.com/sets/${encodeURIComponent(setNum)}/`;
}

// Set photos: always use the img_url from Rebrickable's CSV exactly as given.
// Their terms allow showing (hotlinking) these images, but say to use the
// URLs they provide, because other image addresses may change without notice.
// So don't build our own image URLs (for example resized "thumbs" versions).
