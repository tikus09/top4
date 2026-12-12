// Makes public/favicon.ico from our brick mark, using only Node's built-in modules.
//
//   node scripts/make-favicon.mjs
//
// Why: some browsers (and Windows) ask for /favicon.ico on their own, even when
// the page points to favicon.svg. This gives them our icon instead of a 404.
//
// How: we draw the same shapes as public/favicon.svg pixel by pixel, save each
// size as a PNG image, and pack the PNGs into one .ico file.
// If you change the logo, change SHAPES below to match favicon.svg and run this again.

import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

// ---------- The drawing (same numbers as favicon.svg, on a 32×32 grid) ----------
const BODY = { cx: 16, cy: 16, half: 15, radius: 6, fill: '#322a26' };
const OUTLINE = { color: '#8a7b70', width: 1.5 };
const STUDS = [
	{ cx: 10.5, cy: 10.5, r: 5, color: '#ff5a4f' },
	{ cx: 21.5, cy: 10.5, r: 5, color: '#3fb8ff' },
	{ cx: 10.5, cy: 21.5, r: 5, color: '#ffb547' },
	{ cx: 21.5, cy: 21.5, r: 5, color: '#5fd068' },
];
const SIZES = [16, 32, 48];
const SAMPLES = 8; // 8×8 samples per pixel, averaged, for smooth edges

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

// Distance from point (x, y) to the edge of a rounded square: negative inside.
function roundedSquare(x, y, cx, cy, half, radius) {
	const qx = Math.abs(x - cx) - (half - radius);
	const qy = Math.abs(y - cy) - (half - radius);
	const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
	return outside + Math.min(Math.max(qx, qy), 0) - radius;
}

// Colour [r, g, b, a] at a point on the 32×32 grid.
function colourAt(x, y) {
	for (const s of STUDS) {
		if (Math.hypot(x - s.cx, y - s.cy) <= s.r) return [...hex(s.color), 255];
	}
	const w = OUTLINE.width / 2;
	if (roundedSquare(x, y, BODY.cx, BODY.cy, BODY.half - w, BODY.radius - w) <= 0) {
		return [...hex(BODY.fill), 255];
	}
	if (roundedSquare(x, y, BODY.cx, BODY.cy, BODY.half + w, BODY.radius + w) <= 0) {
		return [...hex(OUTLINE.color), 255];
	}
	return [0, 0, 0, 0]; // transparent
}

// Draw one size: returns RGBA bytes, row by row.
function draw(size) {
	const pixels = Buffer.alloc(size * size * 4);
	const scale = 32 / size;
	for (let py = 0; py < size; py++) {
		for (let px = 0; px < size; px++) {
			let r = 0, g = 0, b = 0, a = 0;
			for (let sy = 0; sy < SAMPLES; sy++) {
				for (let sx = 0; sx < SAMPLES; sx++) {
					const c = colourAt((px + (sx + 0.5) / SAMPLES) * scale, (py + (sy + 0.5) / SAMPLES) * scale);
					// Weight colours by how see-through they are, so edges blend correctly.
					r += c[0] * c[3]; g += c[1] * c[3]; b += c[2] * c[3]; a += c[3];
				}
			}
			const i = (py * size + px) * 4;
			const n = SAMPLES * SAMPLES;
			pixels[i] = a ? Math.round(r / a) : 0;
			pixels[i + 1] = a ? Math.round(g / a) : 0;
			pixels[i + 2] = a ? Math.round(b / a) : 0;
			pixels[i + 3] = Math.round(a / n);
		}
	}
	return pixels;
}

// ---------- PNG file format ----------
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
function crc32(bytes) {
	let c = 0xffffffff;
	for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
	const length = Buffer.alloc(4);
	length.writeUInt32BE(data.length);
	const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(body));
	return Buffer.concat([length, body, crc]);
}
function png(size, pixels) {
	const header = Buffer.alloc(13);
	header.writeUInt32BE(size, 0);
	header.writeUInt32BE(size, 4);
	header[8] = 8; // 8 bits per channel
	header[9] = 6; // colour type 6 = RGBA
	// Each row starts with a 0 byte ("no filter").
	const rows = Buffer.alloc(size * (size * 4 + 1));
	for (let y = 0; y < size; y++) {
		pixels.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
	}
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', header),
		chunk('IDAT', deflateSync(rows)),
		chunk('IEND', Buffer.alloc(0)),
	]);
}

// ---------- ICO file format: a small directory, then the PNG images ----------
const images = SIZES.map((size) => png(size, draw(size)));
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // 1 = icon
header.writeUInt16LE(images.length, 4);

let offset = 6 + 16 * images.length;
const entries = images.map((image, i) => {
	const entry = Buffer.alloc(16);
	entry[0] = SIZES[i]; // width
	entry[1] = SIZES[i]; // height
	entry.writeUInt16LE(1, 4); // colour planes
	entry.writeUInt16LE(32, 6); // bits per pixel
	entry.writeUInt32LE(image.length, 8);
	entry.writeUInt32LE(offset, 12);
	offset += image.length;
	return entry;
});

const ico = Buffer.concat([header, ...entries, ...images]);
writeFileSync(new URL('../public/favicon.ico', import.meta.url), ico);
console.log(`Wrote public/favicon.ico (${SIZES.join(', ')} px, ${ico.length} bytes)`);
