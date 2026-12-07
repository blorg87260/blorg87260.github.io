// Batch export: many .afe6 files -> one ZIP with each file's baseline-corrected RI trace,
// using the RI baseline saved in ASTRA.
import { parseAfe6 } from './parser.js';
import { Correction } from './correction.js';
import { toCSV } from '../../lib/numeric.js';
import { makeZip } from '../../lib/zip.js';
import { baseName } from '../../lib/ui.js';

const SIG_NAME = { RI: 'dRI', LS: 'LS', UV: 'UV' };

/** CSV of one signal: times, then raw / baseline / corrected for each of its traces. */
export function signalCSV(key, sig, corrs, flow) {
  const head = ['Time raw (min)', 'Time aligned (min)', 'Volume (mL)'];
  const cols = [sig.tRaw, sig.t, Array.from(sig.t, (t) => t * flow)];
  sig.traces.forEach((tr, i) => {
    const n = sig.traces.length > 1 ? `${tr.name} ` : `${SIG_NAME[key]} `;
    head.push(`${n}raw (${sig.unit})`, `${n}baseline (${sig.unit})`, `${n}corrected (${sig.unit})`);
    cols.push(tr.y, corrs[i].baseline(), corrs[i].corrected());
  });
  return toCSV(head, cols);
}

/**
 * Process `files` and return { zip: Blob, ok, skipped: [{ file, reason }], traces: [{ name, t, y }] }.
 * progress(i, n, name) is called before each file.
 */
export async function batchRI(files, progress = () => {}) {
  const entries = [], skipped = [], traces = [], used = new Set();
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    progress(i, files.length, f.name);
    try {
      const d = await parseAfe6(new Uint8Array(await f.arrayBuffer()));
      const ri = d.signals.RI;
      if (!ri) throw new Error('no RI trace in file');
      const saved = ri.traces[0].saved;
      if (!saved) throw new Error('no RI baseline saved in ASTRA');
      const c = new Correction(ri.t, ri.traces[0].y, saved);
      let out = `${baseName(f.name)}_RI_corrected.csv`;
      for (let k = 2; used.has(out); k++) out = `${baseName(f.name)}_${k}_RI_corrected.csv`;   // duplicate names
      used.add(out);
      entries.push({ name: out, data: signalCSV('RI', ri, [c], d.flow) });
      traces.push({ name: out.replace(/_RI_corrected\.csv$/, ''), t: ri.t, y: c.corrected() });
    } catch (e) {
      skipped.push({ file: f.name, reason: e.message });
    }
  }
  return { zip: entries.length ? await makeZip(entries) : null, ok: entries.length, skipped, traces };
}
