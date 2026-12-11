// Small helpers for LEGO set data.

/**
 * Rebrickable set numbers end in a version: "21310-1" is version 1 of set 21310.
 * Almost every set is version 1, so we hide "-1" to show the number people
 * know from the box. Other versions keep their suffix ("6080-2").
 */
export function formatSetNumber(setNum: string): string {
	return setNum.endsWith('-1') ? setNum.slice(0, -2) : setNum;
}

// Full-size set photos are big (often 150–600 KB). Rebrickable's image server
// also serves resized copies (thumbnails) at
//   https://cdn.rebrickable.com/media/thumbs/sets/<file>/<size>x<size>p.jpg
// A 250px one is about 20 KB. Their own site uses these, but it is not a
// documented feature, so anything that doesn't match falls back to the original.
const FULL_SIZE_PREFIX = 'https://cdn.rebrickable.com/media/sets/';
const THUMB_PREFIX = 'https://cdn.rebrickable.com/media/thumbs/sets/';

/**
 * Image attributes for a set photo: a small default `src` plus a `srcset`,
 * the list of sizes the browser can choose from (it picks the 500px one on
 * sharp phone screens).
 */
export function setImageSources(imgUrl: string): { src: string; srcset?: string } {
	if (!imgUrl.startsWith(FULL_SIZE_PREFIX)) {
		return { src: imgUrl };
	}
	const file = imgUrl.slice(FULL_SIZE_PREFIX.length);
	const thumb = (size: number) => `${THUMB_PREFIX}${file}/${size}x${size}p.jpg`;
	return {
		src: thumb(250),
		srcset: `${thumb(250)} 250w, ${thumb(500)} 500w`,
	};
}
