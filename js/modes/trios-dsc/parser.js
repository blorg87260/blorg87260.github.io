// Reader for TA Instruments TRIOS .tri files (DSC 2500 tested).
//
// Layout found by inspection (not an official spec):
//   * metadata as .NET-style strings: <len><key><len><value>  (e.g. "samplesize" -> "4.77")
//   * each procedure step that recorded data stores one float32 array per signal,
//     in the order listed in "proceduresignals". Every array is preceded by
//       01 10 21 01 04 00 00 00 00 00 00 00 01 00 <uint32 N>
//   * the step name ("Ramp 10.00 °C/min to 320.000 °C", ...) is a length-prefixed
//     string that appears before the step's arrays.
import { ascii, findBytes, findAllBytes, u32le, float32At } from '../../lib/binary.js';

const MARK = Uint8Array.from([0x01, 0x10, 0x21, 0x01, 0x04, 0, 0, 0, 0, 0, 0, 0, 0x01, 0x00]);
const STEP_RE = /(Ramp|Isothermal|Equilibrate|Jump|Modulate|Heat|Cool|Data|Abort|Iso)[^\x00-\x1f]*?(?=\x01)/g;

/** .NET BinaryWriter 7-bit encoded length. */
function lengthAt(bytes, off) {
  let v = 0, shift = 0, i = 0;
  for (; i < 5; i++) { const b = bytes[off + i]; v |= (b & 0x7f) << shift; shift += 7; if (!(b & 0x80)) break; }
  return [v, i + 1];
}

export function readMeta(bytes, key) {
  const k = ascii(key);
  for (let p = findBytes(bytes, k); p !== -1; p = findBytes(bytes, k, p + 1)) {
    if (bytes[p - 1] !== k.length) continue;           // must be a whole length-prefixed key
    const [n, l] = lengthAt(bytes, p + k.length);
    return new TextDecoder().decode(bytes.subarray(p + k.length + l, p + k.length + l + n)).trim();
  }
  return null;
}

function stepNames(bytes) {
  const s = new TextDecoder('latin1').decode(bytes);   // 1 char per byte, offsets match bytes
  const out = [];
  for (const m of s.matchAll(STEP_RE)) {
    const off = m.index, len = bytes[off - 1];
    const text = new TextDecoder().decode(bytes.subarray(off, off + len));
    if (len >= 4 && len === new TextEncoder().encode(text).length && off + len === off + m[0].length) out.push({ off, text });
  }
  return out;
}

/** Parse a .tri file. Returns { meta, signals, segments: [{ name, offset, data: {signal: Float32Array} }] } */
export function parseTri(bytes) {
  const meta = {};
  for (const k of ['samplename', 'samplesize', 'operator', 'rundate', 'instrumenttype', 'instrumentserialnumber',
    'pantype', 'proceduresegments', 'proceduresignals', 'comments', 'project']) meta[k] = readMeta(bytes, k);
  const signals = (meta.proceduresignals ?? '').split(';').map((s) => s.trim()).filter(Boolean);
  if (!signals.length) throw new Error('No "proceduresignals" list found; is this a TRIOS .tri data file?');

  const arrays = findAllBytes(bytes, MARK).map((i) => {
    const n = u32le(bytes, i + MARK.length);
    const start = i + MARK.length + 4;
    return n > 0 && start + 4 * n <= bytes.length ? { off: i, data: float32At(bytes, start, n) } : null;
  }).filter(Boolean);

  const names = stepNames(bytes);
  const timeIdx = Math.max(0, signals.findIndex((s) => /^time$/i.test(s)));
  const segments = [];
  for (let i = 0; i + signals.length <= arrays.length;) {
    const grp = arrays.slice(i, i + signals.length);
    const n = grp[0].data.length, t = grp[timeIdx].data;
    if (grp.every((g) => g.data.length === n) && t[n - 1] > t[0]) {
      const before = names.filter((s) => s.off < grp[0].off).pop();
      const data = {};
      signals.forEach((s, k) => { data[s] = grp[k].data; });
      segments.push({ name: before?.text ?? `Step ${segments.length + 1}`, offset: grp[0].off, data });
      i += signals.length;
    } else i += 1;
  }
  if (!segments.length) throw new Error('No data segments found in file.');
  return { meta, signals, segments, massMg: parseFloat(meta.samplesize) };
}
