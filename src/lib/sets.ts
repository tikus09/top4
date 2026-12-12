// Small helpers for LEGO set data.

/**
 * Rebrickable set numbers end in a version: "21310-1" is version 1 of set 21310.
 * Almost every set is version 1, so we hide "-1" to show the number people
 * know from the box. Other versions keep their suffix ("6080-2").
 */
export function formatSetNumber(setNum: string): string {
	return setNum.endsWith('-1') ? setNum.slice(0, -2) : setNum;
}

// Set photos: always use the img_url from Rebrickable's CSV exactly as given.
// Their terms allow showing (hotlinking) these images, but say to use the
// URLs they provide, because other image addresses may change without notice.
// So don't build our own image URLs (for example resized "thumbs" versions).
