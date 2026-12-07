// Tiny SVG line-chart engine in a publication style:
// Arial, black axes (left + bottom), major ticks pointing inward, no gridlines.
//
//   const { svg, scale } = renderSVG(spec)       // pure: returns markup + coordinate mapping
//   const chart = mountChart(el, () => spec, handlers)   // interactive, re-render with chart.update()
//
// spec = {
//   width, height, title, xlabel, ylabel, xlim:[a,b], ylim:[a,b],
//   series:  [{ x, y, color, width, label, dash, dots }],   // dots: true -> draw points, not a line
//   yTicks: [values], yFormat: (v) => string,       // optional custom y ticks (e.g. log axes)
//   spans:   [{ x0, x1, color, opacity }],          // vertical shaded bands
//   hlines:  [{ y, color, width, dash }],
//   markers: [{ x, y, color, text, dx, dy }],       // dot + optional text label
//   handles: [{ x, y, color }],                     // draggable squares (visual only)
//   legend: true | false,
// }
import { niceTicks, extent } from './numeric.js';

const FONT = 'Arial, Helvetica, "Liberation Sans", sans-serif';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function fmtTick(v, step) {
  const d = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  return (Math.abs(v) < step * 1e-6 ? 0 : v).toFixed(Math.min(d, 10)).replace('-', '−');
}

/** Drop points closer than ~0.5 px to the previous kept point (works for non-monotonic x). */
function simplify(x, y, sx, sy) {
  const pts = [];
  let lx = NaN, ly = NaN;
  for (let i = 0; i < x.length; i++) {
    if (!Number.isFinite(x[i]) || !Number.isFinite(y[i])) { if (pts.length && pts[pts.length - 1] !== null) pts.push(null); lx = NaN; continue; }
    const px = sx(x[i]), py = sy(y[i]);
    if (i === x.length - 1 || !(Math.abs(px - lx) + Math.abs(py - ly) < 0.5)) { pts.push([px, py]); lx = px; ly = py; }
  }
  return pts;
}

function pathD(pts) {
  let d = '', pen = false;
  for (const p of pts) {
    if (p === null) { pen = false; continue; }
    d += (pen ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1);
    pen = true;
  }
  return d;
}

export function renderSVG(spec) {
  const W = spec.width ?? 900, H = spec.height ?? 520;
  const series = spec.series ?? [];
  const legendItems = spec.legend === false ? [] : series.filter((s) => s.label);
  const legendW = legendItems.length ? 20 + Math.max(...legendItems.map((s) => s.label.length)) * 7.2 + 30 : 0;
  const m = { l: 78, r: 18 + legendW, t: spec.title ? 40 : 16, b: 56 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;

  let [x0, x1] = spec.xlim ?? extent(series.map((s) => s.x));
  let [y0, y1] = spec.ylim ?? (() => {
    const [a, b] = extent(series.map((s) => s.y)); const p = 0.05 * (b - a || Math.abs(a) || 1); return [a - p, b + p];
  })();
  if (!(x1 > x0)) { x0 -= 1; x1 += 1; }
  if (!(y1 > y0)) { y0 -= 1; y1 += 1; }
  const sx = (v) => m.l + ((v - x0) / (x1 - x0)) * pw;
  const sy = (v) => m.t + ph - ((v - y0) / (y1 - y0)) * ph;
  const scale = {
    sx, sy, plot: { l: m.l, t: m.t, w: pw, h: ph }, W, H,
    ix: (px) => x0 + ((px - m.l) / pw) * (x1 - x0),
    iy: (py) => y0 + ((m.t + ph - py) / ph) * (y1 - y0),
    xlim: [x0, x1], ylim: [y0, y1],
  };

  const id = 'c' + Math.random().toString(36).slice(2, 8);
  const o = [];
  o.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family='${FONT}' font-size="13">`);
  o.push(`<rect width="${W}" height="${H}" fill="#ffffff"/>`);
  o.push(`<defs><clipPath id="${id}"><rect x="${m.l}" y="${m.t}" width="${pw}" height="${ph}"/></clipPath></defs>`);
  if (spec.title) o.push(`<text x="${m.l + pw / 2}" y="24" font-size="15" text-anchor="middle" fill="#000">${esc(spec.title)}</text>`);

  o.push(`<g clip-path="url(#${id})">`);
  for (const s of spec.spans ?? []) {
    const a = sx(Math.min(s.x0, s.x1)), b = sx(Math.max(s.x0, s.x1));
    o.push(`<rect x="${a.toFixed(1)}" y="${m.t}" width="${(b - a).toFixed(1)}" height="${ph}" fill="${s.color ?? '#257de0'}" fill-opacity="${s.opacity ?? 0.12}"/>`);
  }
  for (const h of spec.hlines ?? []) {
    o.push(`<line x1="${m.l}" x2="${m.l + pw}" y1="${sy(h.y).toFixed(1)}" y2="${sy(h.y).toFixed(1)}" stroke="${h.color ?? '#000'}" stroke-width="${h.width ?? 0.8}"${h.dash ? ` stroke-dasharray="${h.dash}"` : ''}/>`);
  }
  for (const s of series) {
    if (s.dots) {
      for (const pt of simplify(s.x, s.y, sx, sy)) if (pt) o.push(`<circle cx="${pt[0].toFixed(1)}" cy="${pt[1].toFixed(1)}" r="${s.r ?? 2}" fill="${s.color}"/>`);
      continue;
    }
    const d = pathD(simplify(s.x, s.y, sx, sy));
    o.push(`<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.width ?? 1.6}" stroke-linejoin="round" stroke-linecap="round"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/>`);
  }
  o.push('</g>');

  // axes + inward ticks
  const xt = niceTicks(x0, x1, Math.max(3, Math.round(pw / 110))), yt = spec.yTicks ?? niceTicks(y0, y1, Math.max(3, Math.round(ph / 70)));
  const yfmt = spec.yFormat ?? ((v) => fmtTick(v, ys));
  const xs = xt.length > 1 ? xt[1] - xt[0] : 1, ys = yt.length > 1 ? yt[1] - yt[0] : 1;
  const T = 6;
  o.push(`<g stroke="#000" stroke-width="1.1" fill="none"><path d="M${m.l} ${m.t} V${m.t + ph} H${m.l + pw}"/>`);
  for (const v of xt) if (v >= x0 && v <= x1) o.push(`<line x1="${sx(v).toFixed(1)}" x2="${sx(v).toFixed(1)}" y1="${m.t + ph}" y2="${m.t + ph - T}"/>`);
  for (const v of yt) if (v >= y0 && v <= y1) o.push(`<line x1="${m.l}" x2="${m.l + T}" y1="${sy(v).toFixed(1)}" y2="${sy(v).toFixed(1)}"/>`);
  o.push('</g><g fill="#000">');
  for (const v of xt) if (v >= x0 && v <= x1) o.push(`<text x="${sx(v).toFixed(1)}" y="${m.t + ph + 18}" text-anchor="middle">${fmtTick(v, xs)}</text>`);
  for (const v of yt) if (v >= y0 && v <= y1) o.push(`<text x="${m.l - 8}" y="${(sy(v) + 4.5).toFixed(1)}" text-anchor="end">${esc(yfmt(v))}</text>`);
  if (spec.xlabel) o.push(`<text x="${m.l + pw / 2}" y="${H - 14}" text-anchor="middle" font-size="14">${esc(spec.xlabel)}</text>`);
  if (spec.ylabel) o.push(`<text transform="translate(18 ${m.t + ph / 2}) rotate(-90)" text-anchor="middle" font-size="14">${esc(spec.ylabel)}</text>`);
  o.push('</g>');

  for (const k of spec.markers ?? []) {
    if (!Number.isFinite(k.x) || !Number.isFinite(k.y)) continue;
    const px = sx(k.x), py = sy(k.y);
    o.push(`<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="5" fill="${k.color}" stroke="#fff" stroke-width="2"/>`);
    if (k.text) o.push(`<text x="${(px + (k.dx ?? 9)).toFixed(1)}" y="${(py + (k.dy ?? 16)).toFixed(1)}" fill="#000" stroke="#fff" stroke-width="3.5" paint-order="stroke" stroke-linejoin="round">${esc(k.text)}</text>`);
  }
  for (const h of spec.handles ?? []) {
    const px = sx(h.x), py = sy(h.y);
    o.push(`<rect x="${(px - 6).toFixed(1)}" y="${(py - 6).toFixed(1)}" width="12" height="12" fill="${h.color ?? '#f47230'}" stroke="#fff" stroke-width="2"/>`);
  }

  if (legendItems.length) {
    const lx = m.l + pw + 24;
    legendItems.forEach((s, i) => {
      const ly = m.t + 10 + i * 22;
      o.push(`<line x1="${lx}" x2="${lx + 24}" y1="${ly}" y2="${ly}" stroke="${s.color}" stroke-width="2.4"/>`);
      o.push(`<text x="${lx + 32}" y="${ly + 4.5}" fill="#000">${esc(s.label)}</text>`);
    });
  }
  o.push('</svg>');
  return { svg: o.join(''), scale };
}

/**
 * Mount an interactive chart. `getSpec()` is called on every update().
 * handlers: { down(pt, ev), move(pt, ev), up(pt, ev), hover(pt, ev) } with pt = { x, y, px, py, scale }
 */
export function mountChart(el, getSpec, handlers = {}) {
  let scale = null, dragging = false;
  el.classList.add('chart');
  const update = () => { const r = renderSVG(getSpec()); el.innerHTML = r.svg; scale = r.scale; el.firstChild.style.width = '100%'; el.firstChild.style.height = 'auto'; };
  const point = (ev) => {
    const svg = el.firstChild, b = svg.getBoundingClientRect();
    const px = ((ev.clientX - b.left) / b.width) * scale.W, py = ((ev.clientY - b.top) / b.height) * scale.H;
    const p = scale.plot, inside = px >= p.l && px <= p.l + p.w && py >= p.t && py <= p.t + p.h;
    return { x: scale.ix(Math.min(Math.max(px, p.l), p.l + p.w)), y: scale.iy(py), px, py, inside, scale };
  };
  el.addEventListener('pointerdown', (ev) => {
    if (!handlers.down || ev.button !== 0) return;
    const pt = point(ev); if (!pt.inside) return;
    dragging = handlers.down(pt, ev) !== false;
    if (dragging) { el.setPointerCapture(ev.pointerId); ev.preventDefault(); }
  });
  el.addEventListener('pointermove', (ev) => {
    if (!scale) return;
    const pt = point(ev);
    if (dragging) handlers.move?.(pt, ev); else handlers.hover?.(pt, ev);
  });
  const end = (ev) => { if (dragging) { dragging = false; handlers.up?.(point(ev), ev); } };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  update();
  return { update, get scale() { return scale; } };
}

/** Download helpers for a spec (rendered fresh, so interactive-only items can be left out). */
export function svgBlob(spec) {
  return new Blob([renderSVG(spec).svg], { type: 'image/svg+xml' });
}

export function pngBlob(spec, pixelScale = 3) {
  const { svg, scale } = renderSVG(spec);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = scale.W * pixelScale; c.height = scale.H * pixelScale;
      const g = c.getContext('2d'); g.scale(pixelScale, pixelScale); g.drawImage(img, 0, 0);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG export failed'))), 'image/png');
    };
    img.onerror = () => reject(new Error('Could not rasterise SVG'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
}
