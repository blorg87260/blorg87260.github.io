// Small helpers for reading binary instrument files in the browser.

/** Index of the byte sequence `needle` in `hay` (Uint8Array), starting at `from`; -1 if absent. */
export function findBytes(hay, needle, from = 0) {
  const n = needle.length, first = needle[0], last = hay.length - n;
  outer: for (let i = hay.indexOf(first, from); i !== -1 && i <= last; i = hay.indexOf(first, i + 1)) {
    for (let j = 1; j < n; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

/** All indices of `needle` in `hay`. */
export function findAllBytes(hay, needle) {
  const out = [];
  for (let i = findBytes(hay, needle); i !== -1; i = findBytes(hay, needle, i + needle.length)) out.push(i);
  return out;
}

export const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

export function u32le(bytes, off) {
  return (bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | (bytes[off + 3] << 24)) >>> 0;
}

/** Copy `count` little-endian float32 values starting at byte `off` (any alignment). */
export function float32At(bytes, off, count) {
  return new Float32Array(bytes.slice(off, off + 4 * count).buffer);
}

/** Copy `count` little-endian float64 values starting at byte `off` (any alignment). */
export function float64At(bytes, off, count) {
  return new Float64Array(bytes.slice(off, off + 8 * count).buffer);
}

async function streamThrough(bytes, format) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** gzip -> bytes (uses the browser's built-in DecompressionStream). */
export const gunzip = (bytes) => streamThrough(bytes, 'gzip');
/** zlib (RFC 1950, "78 9c ...") -> bytes. */
export const inflateZlib = (bytes) => streamThrough(bytes, 'deflate');

export const isGzip = (b) => b[0] === 0x1f && b[1] === 0x8b;

/** Decode bytes as text without throwing on invalid sequences. */
export const utf8 = (b) => new TextDecoder('utf-8').decode(b);
