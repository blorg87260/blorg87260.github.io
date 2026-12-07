// Two-point linear baseline for one detector trace.
import { interp, trapz } from '../../lib/numeric.js';

export class Correction {
  constructor(t, y, saved = null) {
    this.t = t; this.y = y; this.window = 0.1; this.saved = saved;
    this.x = [t[0], t[t.length - 1]]; this.by = [y[0], y[y.length - 1]];
    if (saved) this.useSaved();
  }
  useSaved() { if (this.saved) this.set(this.saved.x[0], this.saved.x[1], this.saved.y[0], this.saved.y[1]); }
  /** Mean raw signal within ± window/2 of x (falls back to interpolation). */
  endpointY(x) {
    let s = 0, n = 0; const w = this.window / 2;
    for (let i = 0; i < this.t.length; i++) if (Math.abs(this.t[i] - x) <= w) { s += this.y[i]; n++; }
    return n ? s / n : interp(x, this.t, this.y);
  }
  set(x1, x2, y1, y2) {
    const pts = [[x1, y1], [x2, y2]].sort((a, b) => a[0] - b[0]);
    this.x = pts.map((p) => p[0]);
    this.by = pts.map((p) => p[1] ?? this.endpointY(p[0]));
  }
  baseAt(t) { const [x1, x2] = this.x, [y1, y2] = this.by; return x2 === x1 ? y1 : y1 + ((y2 - y1) * (t - x1)) / (x2 - x1); }
  baseline() { return Float64Array.from(this.t, (t) => this.baseAt(t)); }
  corrected() { return Float64Array.from(this.t, (t, i) => this.y[i] - this.baseAt(t)); }
  stats(peak) {
    if (!peak) return null;
    const c = this.corrected(), xs = [], ys = [];
    this.t.forEach((t, i) => { if (t >= peak[0] && t <= peak[1]) { xs.push(t); ys.push(c[i]); } });
    if (xs.length < 2) return null;
    let k = 0; ys.forEach((v, i) => { if (Math.abs(v) > Math.abs(ys[k])) k = i; });
    return { area: trapz(ys, xs), height: ys[k], tmax: xs[k] };
  }
}
