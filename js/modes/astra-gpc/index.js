// Mode: Wyatt ASTRA 6 (.afe6) GPC/SEC -> RI / LS / UV traces with user-defined baselines,
// and molar mass (Mn, Mw, Mz, Đ) from LS + RI when both detectors are present.
import { parseAfe6 } from './parser.js';
import { Correction } from './correction.js';
import { molarMass } from './mals.js';
import { batchRI, signalCSV } from './batch.js';
import { mountChart, svgBlob, pngBlob } from '../../lib/plot.js';
import { download, toCSV, extent } from '../../lib/numeric.js';
import { h, numberField, segmented, button, table, fmtNum, baseName } from '../../lib/ui.js';

const BLUE = '#257de0', ORANGE = '#f47230';
const PALETTE = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const DISPLAY = { RIU: [1e6, 'µRIU'], V: [1e3, 'mV'], AU: [1e3, 'mAU'] };
const SIG_NAME = { RI: 'dRI', LS: 'LS', UV: 'UV' };
// Molar mass (Mn/Mw/Mz/Đ) is hidden until its results agree with ASTRA's (they are ~2× low; see README).
// Set to true to show the panel again; the code below is unchanged.
const SHOW_MOLAR_MASS = false;
const sup = (n) => String(n).replace(/[-0-9]/g, (ch) => '⁻⁰¹²³⁴⁵⁶⁷⁸⁹'['-0123456789'.indexOf(ch)]);

/** y-range of all series points whose x lies inside `view`, padded by 8 %. */
function visibleExtent(series, view) {
  let lo = Infinity, hi = -Infinity;
  for (const q of series) for (let i = 0; i < q.x.length; i++) {
    const x = q.x[i], y = q.y[i];
    if (x >= view[0] && x <= view[1] && Number.isFinite(y)) { if (y < lo) lo = y; if (y > hi) hi = y; }
  }
  if (!(hi >= lo)) [lo, hi] = extent(series.map((q) => q.y));
  const p = 0.08 * (hi - lo || Math.abs(lo) || 1);
  return [lo - p, hi + p];
}

function addRun(file, d, cards) {
  const S = d.signals;
  const corr = Object.fromEntries(Object.entries(S).map(([k, s]) => [k, s.traces.map((tr) => new Correction(s.t, tr.y, tr.saved))]));
  const [tmin, tmax] = extent(Object.values(S).map((q) => q.t));
  const ls = S.LS, ri = S.RI;
  const i90 = ls ? Math.max(0, ls.traces.findIndex((tr) => tr.angle === 90)) : 0;
  const mwOK = SHOW_MOLAR_MASS && !!(ls && ri);
  const missing = [!ri && 'RI', !ls && 'LS'].filter(Boolean).join(' and ');

  const s = {
    sig: ri ? 'RI' : Object.keys(S)[0], det: i90, mode: 'baseline', view: [tmin, tmax], drag: null,
    peak: d.astraPeaks[0] ? [d.astraPeaks[0].start, d.astraPeaks[0].end] : null,
    title: baseName(file.name), dndc: d.info.dndc || 0.185, a2: d.info.a2 || 0,
    n0: Number.isFinite(d.info.n0) ? +d.info.n0.toFixed(5) : 1.333,
    use: ls ? ls.traces.map((tr) => tr.angle > 0) : [],
  };

  // which correction objects the current view edits, and which one carries the handles
  const editable = () => corr[s.sig];
  const primary = () => (s.sig === 'LS' ? corr.LS[s.det === 'all' ? i90 : s.det] : corr[s.sig][0]);
  const [scaleOf, unitOf] = [(k) => DISPLAY[S[k].unit]?.[0] ?? 1, (k) => DISPLAY[S[k].unit]?.[1] ?? S[k].unit];
  const shown = () => (s.sig === 'LS' && s.det === 'all' ? ls.traces.map((_, i) => i) : [s.sig === 'LS' ? s.det : 0]);
  const yLabel = (kind) => `${SIG_NAME[s.sig]} ${kind} (${unitOf(s.sig)})`;
  const titleOr = () => s.title.trim();

  const rawSpec = () => {
    const k = scaleOf(s.sig), sig = S[s.sig], idx = shown(), many = idx.length > 1;
    const series = idx.map((i, j) => ({ x: sig.t, y: Array.from(sig.traces[i].y, (v) => v * k), color: many ? PALETTE[j % 8] : '#191919', width: many ? 1 : 1.2, label: many ? sig.traces[i].name : undefined }));
    const P = primary();
    return {
      width: 900, height: 300, title: titleOr(), ylabel: yLabel('raw'), xlim: s.view,
      ylim: visibleExtent(series, s.view),
      series: [...series,
        { x: [s.view[0], s.view[1]], y: [P.baseAt(s.view[0]) * k, P.baseAt(s.view[1]) * k], color: ORANGE, width: 1, dash: '2 4' },
        { x: P.x, y: P.by.map((v) => v * k), color: ORANGE, width: 1.8 }],
      handles: P.x.map((x, i) => ({ x, y: P.by[i] * k, color: ORANGE })),
      spans: s.peak ? [{ x0: s.peak[0], x1: s.peak[1], color: BLUE, opacity: 0.12 }] : [],
      legend: many,
    };
  };
  const corrSpec = ({ forExport = false } = {}) => {
    const k = scaleOf(s.sig), sig = S[s.sig], idx = shown(), many = idx.length > 1;
    const series = idx.map((i, j) => ({ x: sig.t, y: Array.from(corr[s.sig][i].corrected(), (v) => v * k), color: many ? PALETTE[j % 8] : BLUE, width: many ? 1.1 : 1.5, label: many ? sig.traces[i].name : undefined }));
    return {
      width: 900, height: forExport ? 520 : 300, title: titleOr(),
      xlabel: 'Time (min)', ylabel: yLabel('baseline-corrected'), xlim: s.view,
      ylim: visibleExtent(series, s.view),
      series, hlines: [{ y: 0, color: '#000', width: 0.7 }],
      spans: s.peak ? [{ x0: s.peak[0], x1: s.peak[1], color: BLUE, opacity: 0.12 }] : [],
      legend: many,
    };
  };

  let mw = null;
  const computeMW = () => {
    if (!mwOK || !s.peak || !(s.dndc > 0) || !(s.n0 > 0)) return (mw = null);
    mw = molarMass({
      tRI: ri.t, cRI: corr.RI[0].corrected(), tLS: ls.t, dV: corr.LS.map((c) => c.corrected()),
      angles: ls.traces.map((tr) => tr.angle), norm: ls.traces.map((tr) => tr.norm), use: s.use,
      calibration: ls.calibration, laser: ls.divideByLaser ? ls.laser : null,
      dndc: s.dndc, n0: s.n0, wavelength: ls.wavelength, a2: s.a2, peak: s.peak,
    });
    return mw;
  };
  const mwSpec = ({ forExport = false } = {}) => {
    const lg = mw ? mw.M.map((v) => Math.log10(v)) : [];
    let [lo, hi] = lg.length ? extent([lg]) : [3, 6];
    lo = Math.floor(lo - 0.05); hi = Math.ceil(hi + 0.05);
    const ticks = []; for (let v = lo; v <= hi; v++) ticks.push(v);
    return {
      width: 900, height: forExport ? 520 : 280, title: titleOr(), xlabel: 'Time (min)', ylabel: 'Molar mass (g/mol)',
      xlim: s.view, ylim: [lo, hi], yTicks: ticks, yFormat: (v) => `10${sup(v)}`,
      series: [{ x: mw?.t ?? [], y: lg, color: BLUE, dots: true, r: 2.2 }],
      spans: s.peak ? [{ x0: s.peak[0], x1: s.peak[1], color: BLUE, opacity: 0.08 }] : [], legend: false,
    };
  };

  // ---------------------------------------------------------------- controls
  const f = {
    x1: numberField('Baseline from', 0, (v) => { editable().forEach((c) => c.set(v, primary().x[1])); refresh(); }),
    x2: numberField('to', 0, (v) => { editable().forEach((c) => c.set(primary().x[0], v)); refresh(); }),
    p1: numberField('Peak from', s.peak?.[0], (v) => { s.peak = [v, s.peak?.[1] ?? v]; refresh(); }),
    p2: numberField('to', s.peak?.[1], (v) => { s.peak = [s.peak?.[0] ?? v, v]; refresh(); }),
    w: numberField('Endpoint averaging (min)', 0.1, (v) => { editable().forEach((c) => { c.window = Math.max(0, v); c.set(c.x[0], c.x[1]); }); refresh(); }, { width: '5em' }),
    v1: numberField('View from', s.view[0], (v) => { s.view = [v, s.view[1]]; refresh(); }),
    v2: numberField('to', s.view[1], (v) => { s.view = [s.view[0], v]; refresh(); }),
    dndc: numberField('dn/dc (mL/g)', s.dndc, (v) => { s.dndc = v; refresh(); }, { width: '5.5em' }),
    a2: numberField('A₂ (mol·mL/g²)', s.a2, (v) => { s.a2 = v; refresh(); }, { width: '6.5em' }),
    n0: numberField(`Solvent RI n₀ at ${ls?.wavelength ?? '—'} nm`, s.n0, (v) => { s.n0 = v; refresh(); }, { width: '6em' }),
  };
  const titleInput = h('input.title-input', { type: 'text', value: s.title, placeholder: '(no title)', oninput: (e) => { s.title = e.target.value; refresh(true); } });

  const sigCtl = segmented(['RI', 'LS', 'UV'].map((k) => ({ value: k, label: k, disabled: !S[k], title: S[k] ? (S[k].note ?? '') : `No ${k} data in this file` })),
    s.sig, (v) => { s.sig = v; detSel.hidden = v !== 'LS'; refresh(); });
  const detSel = h('select.det', { onchange: (e) => { s.det = e.target.value === 'all' ? 'all' : +e.target.value; refresh(); } },
    ls ? [h('option', { value: 'all' }, 'All detectors'), ...ls.traces.map((tr, i) => h('option', { value: i, selected: i === s.det }, tr.name))] : []);
  detSel.hidden = s.sig !== 'LS';
  const modeCtl = segmented([{ value: 'baseline', label: 'Drag sets baseline' }, { value: 'peak', label: 'Drag sets peak' }], s.mode, (v) => { s.mode = v; });

  const detChecks = ls ? h('div.row.detectors', h('span.label', 'Angles in fit'), ls.traces.map((tr, i) =>
    h('label.check', h('input', { type: 'checkbox', checked: s.use[i], disabled: !(tr.angle > 0), onchange: (e) => { s.use[i] = e.target.checked; refresh(); } }), `${tr.angle}°`))) : null;

  // ---------------------------------------------------------------- charts
  const topEl = h('div'), botEl = h('div'), mwEl = h('div');
  const near = (p, x) => Math.abs(p.scale.sx(x) - p.px) < 10;
  const handlers = {
    down: (p) => {
      if (s.mode === 'baseline') {
        const P = primary(), i = P.x.findIndex((x) => near(p, x));
        s.prev = editable().map((c) => [...c.x, ...c.by]);
        s.drag = { kind: 'b', anchor: i >= 0 ? P.x[1 - i] : p.x, keep: i >= 0 };
        if (i < 0) editable().forEach((c) => c.set(p.x, p.x));
      } else { s.prevPeak = s.peak; s.drag = { kind: 'p', anchor: p.x }; }
      return true;
    },
    move: (p) => {
      if (!s.drag) return;
      if (s.drag.kind === 'b') {
        editable().forEach((c) => {
          const j = c.x.findIndex((x) => Math.abs(x - s.drag.anchor) < 1e-9);
          const keepY = s.drag.keep && j >= 0 ? c.by[j] : undefined;          // moving one handle keeps the other exactly
          c.set(s.drag.anchor, p.x, keepY, undefined);
        });
      } else s.peak = [Math.min(s.drag.anchor, p.x), Math.max(s.drag.anchor, p.x)];
      refresh(true);
    },
    up: () => {
      const P = primary();
      if (s.drag?.kind === 'b' && Math.abs(P.x[1] - P.x[0]) < 1e-6) editable().forEach((c, i) => c.set(...s.prev[i]));
      if (s.drag?.kind === 'p' && s.peak && s.peak[1] - s.peak[0] < 1e-6) s.peak = s.prevPeak;
      s.drag = null; refresh();
    },
  };
  const top = mountChart(topEl, rawSpec, handlers);
  const bot = mountChart(botEl, () => corrSpec(), handlers);
  const mwChart = mwOK ? mountChart(mwEl, () => mwSpec(), handlers) : null;

  const statsBox = h('div.stats'), mwBox = h('div.stats');
  function refresh(light = false) {
    computeMW();
    top.update(); bot.update(); mwChart?.update();
    const P = primary();
    f.x1.set(P.x[0]); f.x2.set(P.x[1]); f.p1.set(s.peak?.[0]); f.p2.set(s.peak?.[1]); f.v1.set(s.view[0]); f.v2.set(s.view[1]); f.w.set(P.window);
    if (light) return;
    const k = scaleOf(s.sig), u = unitOf(s.sig), st = P.stats(s.peak);
    const name = s.sig === 'LS' ? ls.traces[s.det === 'all' ? i90 : s.det].name : SIG_NAME[s.sig];
    const rows = [
      ['Trace', name + (s.sig === 'LS' && s.det === 'all' ? ' (baseline drags apply to all detectors)' : '')],
      ['Baseline endpoints', `${fmtNum(P.x[0], 3)} → ${fmtNum(P.x[1], 3)} min`],
      ['Baseline values', `${(P.by[0] * k).toPrecision(6)} → ${(P.by[1] * k).toPrecision(6)} ${u}`],
    ];
    if (st) {
      rows.push(['Peak range', `${fmtNum(s.peak[0], 3)} → ${fmtNum(s.peak[1], 3)} min`],
        ['Peak height', `${(st.height * k).toPrecision(4)} ${u} at ${st.tmax.toFixed(3)} min`],
        ['Peak area', `${(st.area * k).toPrecision(5)} ${u}·min`]);
      if (s.sig === 'RI' && s.dndc > 0) rows.push([`Mass from RI (dn/dc ${s.dndc} mL/g)`, `${((st.area * d.flow) / s.dndc * 1e6).toFixed(3)} µg`]);
    }
    statsBox.replaceChildren(table(['', ''], rows));
    if (!mwOK) return;
    mwBox.replaceChildren(mw && mw.used ? table(['', ''], [
      ['Mn', `${fmtG(mw.Mn)} g/mol`], ['Mw', `${fmtG(mw.Mw)} g/mol`], ['Mz', `${fmtG(mw.Mz)} g/mol`],
      ['Đ (Mw/Mn)', mw.D.toFixed(3)],
      ['Slices', `${mw.used} used${mw.excluded ? `, ${mw.excluded} excluded (RI or LS ≤ 0)` : ''}; ${mw.detectors} angle${mw.detectors === 1 ? '' : 's'}, Zimm fit`],
    ]) : h('p.hint', s.peak ? 'No slices with positive RI and LS signal in the peak range — check the baselines.' : 'Set a peak range to calculate molar mass.'));
  }
  const fmtG = (v) => (Number.isFinite(v) ? Math.round(v).toLocaleString('en-US') : '—');

  // ---------------------------------------------------------------- export
  const csvSignal = () => signalCSV(s.sig, S[s.sig], corr[s.sig], d.flow);
  const csvMW = () => toCSV(['Time (min)', 'Concentration (g/mL)', 'Molar mass (g/mol)'], [mw?.t ?? [], mw?.c ?? [], mw?.M ?? []]);
  const stem = baseName(file.name);

  const info = d.info;
  const card = h('section.card',
    h('header.card-head',
      h('div', h('h2', stem),
        h('p.meta', [info.riInstrument, ls?.instrument, info.collected, info.solvent && `solvent ${info.solvent}`, `${d.flow} mL/min`].filter(Boolean).join(' · ')),
        h('p.meta.small', Object.values(S).map((q) => `${q.label}: ${q.delay.minutes ? `shifted −${q.delay.minutes.toFixed(4)} min` : 'reference'}${q.note ? ` (${q.note})` : ''}`).join(' · '))),
      button('×', () => card.remove(), 'ghost close')),
    h('label.field.title-field', 'Chart title', titleInput),
    h('div.row', h('span.label', 'Signal'), sigCtl, detSel, modeCtl),
    h('div.row',
      button('Use ASTRA baseline', () => { editable().forEach((c) => c.useSaved()); s.peak = d.astraPeaks[0] ? [d.astraPeaks[0].start, d.astraPeaks[0].end] : s.peak; refresh(); }),
      button('Full run', () => { s.view = [tmin, tmax]; refresh(); }),
      button('Zoom to baseline', () => { const P = primary(), pad = 0.15 * (P.x[1] - P.x[0]); s.view = [P.x[0] - pad, P.x[1] + pad]; refresh(); }),
      button('Zoom to peak', () => { if (!s.peak) return; const pad = 0.4 * (s.peak[1] - s.peak[0]); s.view = [s.peak[0] - pad, s.peak[1] + pad]; refresh(); })),
    h('p.hint', 'Each signal has its own baseline; the peak range is shared. Drag on a plot to place the two baseline endpoints (drag an orange square to move one), or switch to "Drag sets peak".'),
    topEl, botEl,
    h('div.row', f.x1, f.x2, f.p1, f.p2, f.w),
    h('div.row', f.v1, f.v2, h('span.hint', 'min'), f.dndc),
    statsBox,
    h('div.row.actions',
      button('Data CSV', () => download(`${stem}_${s.sig}.csv`, csvSignal())),
      button('PNG', async () => download(`${stem}_${s.sig}.png`, await pngBlob(corrSpec({ forExport: true })))),
      button('SVG', () => download(`${stem}_${s.sig}.svg`, svgBlob(corrSpec({ forExport: true }))))),
    SHOW_MOLAR_MASS && h('section.subcard' + (mwOK ? '' : '.disabled'),
      h('h3', 'Molar mass from LS + RI'),
      mwOK ? [
        h('div.row', f.n0, f.a2, h('span.hint', `λ₀ = ${ls.wavelength} nm, calibration ${ls.calibration}`)),
        detChecks, mwEl, mwBox,
        h('p.hint', 'Zimm fit of K*c/R(θ) vs sin²(θ/2) per slice over the selected angles, using the LS and RI baselines above. Not yet validated against ASTRA results; check before reporting.'),
        h('div.row.actions',
          button('Molar mass CSV', () => download(`${stem}_molar_mass.csv`, csvMW())),
          button('PNG', async () => download(`${stem}_molar_mass.png`, await pngBlob(mwSpec({ forExport: true })))),
          button('SVG', () => download(`${stem}_molar_mass.svg`, svgBlob(mwSpec({ forExport: true }))))),
      ] : h('p.hint', `Unavailable: this file has no ${missing} data, which molar-mass determination needs.`)));
  refresh();
  cards.append(card);
}

export default {
  id: 'astra-gpc',
  label: 'ASTRA · GPC',
  title: 'Wyatt ASTRA 6 — GPC / SEC',
  accept: ['.afe6'],
  multiple: true,
  dropHint: 'Drop ASTRA 6 .afe6 experiment files',
  about: 'Reads the RI, light-scattering and UV traces from the experiment file, aligns them with the inter-detector delays ASTRA uses, and lets you set baselines and a peak range by dragging.',

  mount(root, { status } = {}) {
    const cards = h('div.cards'), empty = h('p.empty', 'No files loaded yet.');
    const say = (m, k) => (status ? status(m, k) : null);
    const batchInput = h('input', { type: 'file', accept: '.afe6', multiple: true, hidden: true });
    const batchBtn = button('Batch export RI CSVs (ASTRA baselines)…', () => batchInput.click());
    let batchBusy = false;
    async function runBatch(list) {
      const files = [...list].filter((f) => /\.afe6$/i.test(f.name));
      if (!files.length) return say('Batch: no .afe6 files in the selection', 'error');
      if (batchBusy) return say('Batch: still processing the previous files…', 'error');
      batchBusy = batchBtn.disabled = true;
      try {
        const r = await batchRI(files, (i, n, name) => say(`Batch: reading ${i + 1} of ${n} (${name})…`));
        if (r.zip) download('ASTRA_RI_corrected.zip', r.zip);
        showBatch(r.traces);
        const why = r.skipped.map((x) => `${x.file} (${x.reason})`);
        say(`Batch: ${r.ok} RI CSV${r.ok === 1 ? '' : 's'} exported${r.ok ? ' to ASTRA_RI_corrected.zip' : ''}` + (why.length ? `; skipped ${why.join(', ')}` : ''), why.length ? 'error' : 'info');
      } catch (e) { console.error(e); say(`Batch failed: ${e.message}`, 'error'); }
      batchBusy = batchBtn.disabled = false;
    }
    batchInput.addEventListener('change', () => { const fs = [...batchInput.files]; batchInput.value = ''; runBatch(fs); });
    // The batch zone catches its own drops so they don't reach the page-wide drop handler (which opens files as cards).
    const batchZone = h('div.toolbar.batch-drop', batchBtn, batchInput,
      h('span.hint', 'Select or drop many .afe6 files here: each file\'s RI trace is baseline-corrected with the baseline saved in ASTRA and saved as a CSV in one ZIP.'));
    for (const t of ['dragenter', 'dragover']) batchZone.addEventListener(t, (e) => {
      e.preventDefault(); e.stopPropagation();
      batchZone.classList.add('over'); document.getElementById('drop')?.classList.remove('over');
    });
    batchZone.addEventListener('dragleave', (e) => { if (!batchZone.contains(e.relatedTarget)) batchZone.classList.remove('over'); });
    batchZone.addEventListener('drop', (e) => {
      e.preventDefault(); e.stopPropagation(); batchZone.classList.remove('over');
      runBatch(e.dataTransfer?.files ?? []);
    });
    const batchView = h('div.batch-view');
    function showBatch(traces) {
      if (!traces.length) return batchView.replaceChildren();
      const [t0, t1] = extent(traces.map((q) => q.t));
      const v = { view: [t0, t1] };
      const spec = () => {
        const series = traces.map((q, i) => ({
          x: q.t, y: Array.from(q.y, (y) => y * 1e6), color: PALETTE[i % PALETTE.length], width: 1.3,
          dash: i >= PALETTE.length ? ['6 3', '2 3', '8 3 2 3'][Math.floor(i / PALETTE.length - 1) % 3] : undefined, label: q.name,
        }));
        return {
          width: 900, height: 480, xlabel: 'Time (min)', ylabel: 'dRI, baseline-corrected (µRIU)', xlim: v.view,
          ylim: visibleExtent(series, v.view),
          series, hlines: [{ y: 0, color: '#000', width: 0.7 }], legend: true,
        };
      };
      const el = h('div'), chart = mountChart(el, spec);
      const v1 = numberField('View from', t0, (x) => { v.view = [x, v.view[1]]; chart.update(); });
      const v2 = numberField('to', t1, (x) => { v.view = [v.view[0], x]; chart.update(); });
      batchView.replaceChildren(h('section.card',
        h('header.card-head', h('div', h('h2', 'Batch: baseline-corrected RI traces'),
          h('p.meta', `${traces.length} file${traces.length === 1 ? '' : 's'}, each corrected with the RI baseline saved in ASTRA`)),
          button('×', () => batchView.replaceChildren(), 'ghost close')),
        el,
        h('div.row', v1, v2, h('span.hint', 'min'),
          button('Full run', () => { v.view = [t0, t1]; v1.set(t0); v2.set(t1); chart.update(); }))));
      batchView.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    root.append(
      batchZone,
      empty, cards, batchView);
    return {
      async handleFiles(files, status) {
        for (const f of files) {
          try {
            const d = await parseAfe6(new Uint8Array(await f.arrayBuffer()));
            addRun(f, d, cards);
            status(`Loaded ${f.name}: ${Object.keys(d.signals).join(', ')}`);
          } catch (e) {
            console.error(e); status(`${f.name}: ${e.message}`, 'error');
          }
        }
        empty.hidden = cards.children.length > 0;
      },
    };
  },
};
