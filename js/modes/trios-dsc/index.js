// Mode: TA Instruments TRIOS DSC (.tri) -> CSV, continuous heat-cool-heat plot, Tg inflection.
import { parseTri } from './parser.js';
import { classify, analyse, defaultWindow, COL } from './analysis.js';
import { mountChart, svgBlob, pngBlob } from '../../lib/plot.js';
import { download, toCSV, extent } from '../../lib/numeric.js';
import { h, numberField, segmented, button, table, fmtNum, baseName } from '../../lib/ui.js';

const PALETTE = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const ISO_COLOR = '#9c9c9c';

const settings = { units: 'Wg', orient: 'exo' };
const samples = [];      // { file, parsed, segs, win, chart, card, refresh }

function hfScale(s) {
  if (settings.units === 'Wg' && s.parsed.massMg > 0) return { k: 1 / (s.parsed.massMg * 1e-3), unit: 'W/g' };
  return { k: 1e3, unit: 'mW' };
}

function spec(s, { forExport = false } = {}) {
  const { k, unit } = hfScale(s), sign = settings.orient === 'exo' ? 1 : -1;
  const series = [], seen = new Set();
  let ci = 0, prev = null;
  const res = analyse(s.segs, s.win, s.isOn);
  s.segs.forEach((seg) => {
    let T = Array.from(seg.data[COL.temp]), H = Array.from(seg.data[COL.hf], (v) => v * k * sign);
    if (prev) { T.unshift(prev[0]); H.unshift(prev[1]); }                 // join to previous segment
    const color = seg.kind === 'iso' ? ISO_COLOR : PALETTE[ci++ % PALETTE.length];
    seg.color = color;
    series.push({ x: T, y: H, color, width: 1.6, label: seen.has(seg.label) ? undefined : seg.label });
    seen.add(seg.label);
    prev = [T[T.length - 1], H[H.length - 1]];
  });
  const markers = res.ramps.filter((r) => r.on && !r.edge).map((r) => ({
    x: r.tg, y: r.hf * k * sign, color: r.seg.color, text: `${r.tg.toFixed(1)} °C`,
    dy: (r.seg.kind === 'cool') === (sign > 0) ? -10 : 18,
  }));
  const [x0, x1] = extent(series.map((q) => q.x)), pad = 0.02 * (x1 - x0);
  return {
    width: 900, height: 540, title: s.title.trim(),
    xlabel: 'Temperature (°C)', ylabel: `Heat flow (${unit})    ${settings.orient === 'exo' ? 'exo' : 'endo'} up →`,
    xlim: [x0 - pad, x1 + pad], series, markers,
    spans: forExport ? [] : [{ x0: s.win[0], x1: s.win[1], color: '#000', opacity: 0.06 }],
  };
}

function tgTable(s) {
  const res = analyse(s.segs, s.win, s.isOn);
  const rows = res.ramps.map((r) => [
    h('input', { type: 'checkbox', checked: r.on, title: 'Show this Tg on the plot and include it in the median',
      onchange: (e) => { s.off[s.segs.indexOf(r.seg)] = !e.target.checked; s.refresh(); } }),
    h('span.swatch', { style: { background: r.seg.color } }), r.seg.label, r.seg.name,
    r.edge ? h('span.muted', 'no clear Tg') : h(r.on ? 'span' : 'span.muted', `${fmtNum(r.tg)} °C`),
  ]);
  rows.push(['', '', h('b', 'Median'), `of ${res.nGood} checked scan${res.nGood === 1 ? '' : 's'}`, h('b', `${fmtNum(res.median)} °C`)]);
  return table(['Tg', '', 'Scan', 'Step', 'Tg (inflection)'], rows);
}

function csvFor(s) {
  const sig = s.parsed.signals, m = s.parsed.massMg;
  const header = ['Step', 'Step Name', 'Segment', 'Time (min)', ...sig.map((n) => unitName(n)), 'Heat Flow (mW)', 'Heat Flow Normalized (W/g)'];
  const cols = header.map(() => []);
  s.segs.forEach((seg, i) => {
    const n = seg.data[sig[0]].length, hf = seg.data[COL.hf], t = seg.data[COL.time];
    for (let j = 0; j < n; j++) {
      let c = 0;
      cols[c++].push(i + 1); cols[c++].push(seg.name); cols[c++].push(seg.label); cols[c++].push(f7(t[j] / 60));
      for (const name of sig) cols[c++].push(f7(seg.data[name][j]));
      cols[c++].push(f7(hf[j] * 1e3)); cols[c++].push(m > 0 ? f7(hf[j] / (m * 1e-3)) : '');
    }
  });
  return toCSV(header, cols);
}
const UNITS = { Time: 's', Temperature: '°C', 'Heat Flow': 'W', 'Tzero Temperature': '°C', 'Heater Temp': '°C',
  'Reference Junction Temperature': '°C', 'Flange Temperature': '°C' };
const unitName = (n) => (UNITS[n] ? `${n} (${UNITS[n]})` : n);
const f7 = (v) => +v.toPrecision(7);       // data are float32: 7 significant digits is full precision

function addSample(file, parsed) {
  const segs = classify(parsed.segments);
  const s = { file, parsed, segs, title: parsed.meta.samplename || baseName(file.name), off: [] };
  s.isOn = (seg) => !s.off[s.segs.indexOf(seg)];
  s.win = defaultWindow(segs);
  const m = parsed.meta;

  const chartEl = h('div');
  const tableWrap = h('div.tgtable');
  const winLo = numberField('Tg window from', s.win[0], (v) => { s.win[0] = v; s.refresh(); });
  const winHi = numberField('to', s.win[1], (v) => { s.win[1] = v; s.refresh(); });
  const stem = baseName(file.name);

  s.card = h('section.card',
    h('header.card-head',
      h('div', h('h2', s.title),
        h('p.meta', [m.instrumenttype, m.rundate, m.operator && `operator ${m.operator}`,
          parsed.massMg > 0 && `${parsed.massMg} mg`, m.pantype].filter(Boolean).join(' · '))),
      button('×', () => { s.card.remove(); samples.splice(samples.indexOf(s), 1); }, 'ghost close')),
    h('p.meta.small', m.proceduresegments || ''),
    h('label.field.title-field', 'Chart title',
      h('input.title-input', { type: 'text', value: s.title, placeholder: '(no title)', oninput: (e) => { s.title = e.target.value; s.chart.update(); } })),
    chartEl,
    h('div.row', winLo, winHi, h('span.hint', '°C — or drag across the plot to set where to look for Tg')),
    tableWrap,
    h('div.row.actions',
      button('Data CSV', () => download(`${stem}.csv`, csvFor(s))),
      button('Tg CSV', () => download(`${stem}_Tg.csv`, tgCSV([s]))),
      button('PNG', async () => download(`${stem}.png`, await pngBlob(spec(s, { forExport: true })))),
      button('SVG', () => download(`${stem}.svg`, svgBlob(spec(s, { forExport: true })))),
    ));

  let dragStart = null;
  s.chart = mountChart(chartEl, () => spec(s), {
    down: (p) => { dragStart = p.x; return true; },
    move: (p) => { s.win = [Math.min(dragStart, p.x), Math.max(dragStart, p.x)]; s.refresh(true); },
    up: (p) => { if (Math.abs(p.x - dragStart) < 1) return; s.win = [Math.min(dragStart, p.x), Math.max(dragStart, p.x)].map((v) => Math.round(v)); s.refresh(); },
  });
  s.refresh = (light = false) => {
    s.chart.update(); winLo.set(s.win[0]); winHi.set(s.win[1]);
    if (!light) tableWrap.replaceChildren(tgTable(s));
  };
  s.refresh();
  samples.push(s);
  return s.card;
}

function tgCSV(list) {
  const cols = [[], [], [], [], [], []];
  for (const s of list) {
    const res = analyse(s.segs, s.win, s.isOn);
    for (const r of res.ramps) {
      [s.title, r.seg.label, r.seg.name, r.edge ? '' : r.tg.toFixed(2), r.edge ? 'no clear Tg (excluded)' : r.on ? '' : 'unchecked (excluded)', `${s.win[0]}-${s.win[1]}`]
        .forEach((v, i) => cols[i].push(v));
    }
    [s.title, 'MEDIAN', '', res.median.toFixed(2), `median of ${res.nGood} checked scans`, `${s.win[0]}-${s.win[1]}`].forEach((v, i) => cols[i].push(v));
  }
  return toCSV(['Sample', 'Scan', 'Step', 'Tg inflection (°C)', 'Note', 'Search window (°C)'], cols);
}

export default {
  id: 'trios-dsc',
  label: 'TRIOS · DSC',
  title: 'TA Instruments TRIOS — DSC',
  accept: ['.tri'],
  multiple: true,
  dropHint: 'Drop TRIOS .tri files (one or many)',
  about: 'Converts .tri files to CSV, plots the full temperature program as one continuous curve (a new colour per segment), and finds the glass transition as the inflection point (steepest point of the heat-flow step) in each heating and cooling scan.',

  mount(root) {
    const list = h('div.cards');
    const empty = h('p.empty', 'No files loaded yet.');
    const redrawAll = () => samples.forEach((s) => s.refresh());
    root.append(
      h('div.toolbar',
        h('span.label', 'Heat flow'),
        segmented([{ value: 'Wg', label: 'W/g' }, { value: 'mW', label: 'mW' }], settings.units, (v) => { settings.units = v; redrawAll(); }),
        segmented([{ value: 'exo', label: 'Exo up' }, { value: 'endo', label: 'Endo up' }], settings.orient, (v) => { settings.orient = v; redrawAll(); }),
        h('span.spacer'),
        button('Tg summary CSV (all)', () => samples.length && download('Tg_summary.csv', tgCSV(samples)))),
      empty, list);
    return {
      async handleFiles(files, status) {
        for (const f of files) {
          try {
            const parsed = parseTri(new Uint8Array(await f.arrayBuffer()));
            list.append(addSample(f, parsed));
            status(`Loaded ${f.name}: ${parsed.segments.length} segments`);
          } catch (e) {
            console.error(e); status(`${f.name}: ${e.message}`, 'error');
          }
        }
        empty.hidden = samples.length > 0;
      },
    };
  },
};
