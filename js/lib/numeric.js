// Numeric helpers shared by processing modes.

/** Linear interpolation of (xs, ys) at x; xs must be ascending. Clamps at the ends. */
export function interp(x, xs, ys) {
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xs[mid] <= x) lo = mid; else hi = mid; }
  const f = (x - xs[lo]) / (xs[hi] - xs[lo]);
  return ys[lo] + f * (ys[hi] - ys[lo]);
}

/** Resample unordered (x, y) onto a regular grid [start, stop) with spacing `step`. */
export function resample(x, y, start, stop, step) {
  const idx = Array.from(x.keys()).sort((a, b) => x[a] - x[b]);
  const xs = Float64Array.from(idx, (i) => x[i]), ys = Float64Array.from(idx, (i) => y[i]);
  const n = Math.max(0, Math.floor((stop - start) / step));
  const gx = new Float64Array(n), gy = new Float64Array(n);
  for (let i = 0; i < n; i++) { gx[i] = start + i * step; gy[i] = interp(gx[i], xs, ys); }
  return [gx, gy];
}

/**
 * Savitzky–Golay filter, quadratic fit, odd window `n` points.
 * deriv = 0 -> smoothed values; deriv = 1 -> first derivative (per unit of `delta`).
 * Edge points (half a window) take the nearest interior value.
 */
export function savgol(y, n, deriv = 0, delta = 1) {
  const m = (n - 1) >> 1, out = new Float64Array(y.length);
  const c = new Float64Array(n);
  if (deriv === 0) {
    const den = (2 * m + 1) * (4 * m * m + 4 * m - 3);
    for (let i = -m; i <= m; i++) c[i + m] = (3 * (3 * m * m + 3 * m - 1) - 15 * i * i) / den;
  } else {
    const s2 = (m * (m + 1) * (2 * m + 1)) / 3;
    for (let i = -m; i <= m; i++) c[i + m] = i / s2 / delta;
  }
  for (let k = m; k < y.length - m; k++) {
    let s = 0;
    for (let j = 0; j < n; j++) s += c[j] * y[k - m + j];
    out[k] = s;
  }
  for (let k = 0; k < Math.min(m, y.length); k++) { out[k] = out[Math.min(m, y.length - 1)]; out[y.length - 1 - k] = out[Math.max(y.length - 1 - m, 0)]; }
  return out;
}

export function median(a) {
  if (!a.length) return NaN;
  const s = [...a].sort((p, q) => p - q), h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}

export function trapz(y, x) {
  let s = 0;
  for (let i = 1; i < y.length; i++) s += 0.5 * (y[i] + y[i - 1]) * (x[i] - x[i - 1]);
  return s;
}

export function extent(arrays) {
  let lo = Infinity, hi = -Infinity;
  for (const a of arrays) for (const v of a) if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
  return [lo, hi];
}

/** "Nice" tick values covering [lo, hi], about `target` ticks. */
export function niceTicks(lo, hi, target = 6) {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / target, mag = 10 ** Math.floor(Math.log10(raw));
  const steps = [0.5, 1, 2, 2.5, 5, 10].map((k) => k * mag);
  let i = steps.findIndex((s) => raw <= s);
  if (i < 0) i = steps.length - 1;
  const at = (step) => {
    const out = [];
    for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(+v.toPrecision(12));
    return out;
  };
  let out = at(steps[i]);
  while (out.length < 3 && i > 0) out = at(steps[--i]);      // always label at least 3 ticks
  return out;
}

/** Text download of a string or Blob. */
export function download(name, content, type = 'text/csv') {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** Build CSV text from a header array and column arrays. */
export function toCSV(header, columns) {
  const esc = (v) => (typeof v === 'string' && /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const n = columns[0]?.length ?? 0, lines = [header.map(esc).join(',')];
  for (let i = 0; i < n; i++) lines.push(columns.map((c) => esc(c[i])).join(','));
  return lines.join('\n') + '\n';
}
