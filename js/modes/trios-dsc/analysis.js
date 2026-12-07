// DSC analysis: segment classification and glass-transition (Tg) inflection point.
import { resample, savgol, interp, median } from '../../lib/numeric.js';

export const COL = { time: 'Time', temp: 'Temperature', hf: 'Heat Flow' };
const GRID = 0.1;          // °C, resampling step
const SMOOTH_C = 6.0;      // °C, Savitzky–Golay window
const MIN_SPAN = 10;       // °C; a segment covering less than this is treated as isothermal

/** Label each segment heat / cool / iso and give it a display name ("1st heat", "Cool", ...). */
export function classify(segments) {
  const out = segments.map((s) => {
    const t = s.data[COL.time], T = s.data[COL.temp], n = t.length;
    const rate = ((T[n - 1] - T[0]) / (t[n - 1] - t[0])) * 60;   // time stored in s
    let kind;
    if (/^(isothermal|equilibrate|iso\b)/i.test(s.name)) kind = 'iso';              // step name wins
    else if (Math.abs(T[n - 1] - T[0]) < MIN_SPAN) kind = 'iso';
    else kind = rate > 0 ? 'heat' : 'cool';
    return { ...s, kind, rate };
  });
  const counts = { heat: 0, cool: 0 }, totals = { heat: 0, cool: 0 };
  out.forEach((s) => { if (s.kind in totals) totals[s.kind]++; });
  const ord = (k) => ['1st', '2nd', '3rd'][k - 1] ?? `${k}th`;
  out.forEach((s) => {
    if (s.kind === 'iso') { s.label = 'Isothermal'; return; }
    const k = ++counts[s.kind];
    s.label = totals[s.kind] > 1 ? `${ord(k)} ${s.kind}` : s.kind === 'heat' ? 'Heat' : 'Cool';
  });
  return out;
}

/** Ramp segment on a regular temperature grid, with start-up / turnaround transients trimmed. */
export function gridded(seg) {
  const T = seg.data[COL.temp], H = seg.data[COL.hf];
  let lo = Infinity, hi = -Infinity;
  for (const v of T) { if (v < lo) lo = v; if (v > hi) hi = v; }
  return resample(T, H, Math.ceil(lo + 5), Math.floor(hi - 3), GRID);
}

/**
 * Tg as the inflection point of the heat-flow step: extremum of dHF/dT inside `win` = [Tmin, Tmax].
 * Heat flow is assumed exo-up (as stored by TRIOS): heating -> step down (min dHF/dT),
 * cooling -> max dHF/dT. Returns { tg, hf, edge } where edge = extremum at the window edge (no clear step).
 */
export function tgInflection(seg, win) {
  const [T, H] = gridded(seg);
  const n = Math.round(SMOOTH_C / GRID) | 1;
  if (T.length < n + 2) return { tg: NaN, hf: NaN, edge: true };
  const dH = savgol(H, n, 1, GRID), Hs = savgol(H, n, 0);
  let best = -1;
  const sign = seg.kind === 'cool' ? 1 : -1;
  for (let i = (n >> 1); i < T.length - (n >> 1); i++) {
    if (T[i] < win[0] || T[i] > win[1]) continue;
    if (best < 0 || sign * dH[i] > sign * dH[best]) best = i;
  }
  if (best < 0) return { tg: NaN, hf: NaN, edge: true };
  const tg = T[best];
  return { tg, hf: interp(tg, T, Hs), edge: tg - win[0] < 2 || win[1] - tg < 2 };
}

/** Default Tg search window: ±30 °C around the steepest step of the last heating scan. */
export function defaultWindow(segs) {
  const heat = segs.filter((s) => s.kind === 'heat').pop();
  if (!heat) return [0, 100];
  const [T] = gridded(heat);
  const r = tgInflection(heat, [T[0] + 10, T[T.length - 1] - 10]);
  return Number.isFinite(r.tg) ? [Math.round(r.tg - 30), Math.round(r.tg + 30)] : [T[0], T[T.length - 1]];
}

/** Tg for every ramp; `enabled(seg)` decides which scans count toward the median. */
export function analyse(segs, win, enabled = () => true) {
  const ramps = segs.filter((s) => s.kind !== 'iso').map((s) => ({ seg: s, on: enabled(s), ...tgInflection(s, win) }));
  const good = ramps.filter((r) => r.on && !r.edge && Number.isFinite(r.tg)).map((r) => r.tg);
  return { ramps, median: median(good), nGood: good.length };
}
