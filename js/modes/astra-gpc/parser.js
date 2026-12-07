// Reader for Wyatt ASTRA 6 experiment files (.afe6).
//
// Structure found by inspection (not an official spec):
//   .afe6 = gzip( SQLite database )
//   Vector/matrix blobs: [u32 total][u32 compressedLen (0 = raw)][u32 rawLen][u32 rawLen] + zlib(float64 LE) or raw
//   RI  : WVectorData, class WNGOInstrumentProfile, data name 12025 -> dRI (RIU)  (Optilab on its own channel)
//         otherwise the AUX channel named in WAuxConnectionProfile (e.g. WGenericRIInstrumentProfile -> LS,
//         m_nAuxChannel is 1-based); volts x m_dCalibrationConstant (RIU/V) -> RIU. Its saved baseline is
//         series 'raw refractive index data', stored in volts.
//   LS  : WMatrixData, class WHeleos8Profile (or other DAWN/HELEOS), data name 12022 -> detector voltages,
//         row-major [time][detector]; data name 12021 -> AUX channel voltages [time][channel]
//         WVectorData data name 12018 -> laser monitor (V)
//   UV  : WMatrixData class WGenericUVInstrumentProfile (data 12109) if present, otherwise the AUX
//         channel named in WAuxConnectionProfile (UV -> LS)
//   WFluidConnectionProfile: inter-detector volumes (mL); WGenericPumpProfile.m_dFlowRate (mL/min)
//   WBaseline / WPeakRange: baselines and peak ranges saved by the ASTRA user
import { gunzip, inflateZlib, isGzip, u32le, float64At } from '../../lib/binary.js';
import { openSqlite } from '../../lib/sqlite.js';

const RI_CLASS = 'WNGOInstrumentProfile';
const LS_CLASSES = ['WHeleos8Profile', 'WHeleosProfile', 'WHeleos2Profile', 'WDawn8Profile', 'WDawnHeleosProfile'];
const UV_CLASS = 'WGenericUVInstrumentProfile';

export async function decodeVector(blob) {
  if (!(blob instanceof Uint8Array) || blob.length < 16) return new Float64Array(0);
  const comp = u32le(blob, 4), raw = u32le(blob, 8);
  if (comp > 0 && blob[16] === 0x78) return new Float64Array((await inflateZlib(blob.subarray(16, 16 + comp))).buffer);
  return float64At(blob, 16, Math.floor(raw / 8));
}

/** Time shift (min) that ASTRA applies to align `target` with the first detector after the injector. */
function delayTo(connections, target, flow) {
  const next = new Map(connections.map((c) => [c.m_sSourceInstrument, c]));
  let node = connections.find((c) => /Injector/i.test(c.m_sSourceInstrument))?.m_sSourceInstrument;
  let vol = 0, first = true;
  for (let guard = 0; node && guard < 20; guard++) {
    if (node === target) return { volume: vol, minutes: flow ? vol / flow : 0 };
    const c = next.get(node);
    if (!c) break;
    if (!first) vol += c.m_dInterdetectorVolume || 0;
    first = false;
    node = c.m_sDestinationInstrument;
  }
  if (node === target) return { volume: vol, minutes: flow ? vol / flow : 0 };
  return { volume: 0, minutes: 0 };
}

const shift = (t, d) => Float64Array.from(t, (v) => v - d);
const columns = (flat, n, k) => Array.from({ length: k }, (_, j) => Float64Array.from({ length: n }, (_, i) => flat[i * k + j]));

/** Solvent refractive index at wavelength `nm` from ASTRA's model parameters (Cauchy in µm, linear in T). */
function solventRI(params, nm, T) {
  if (!params || params.length < 2 || !(params[0] > 1)) return NaN;
  const l2 = (nm / 1000) ** 2;
  const [A, B = 0, C = 0, D = 0, dndT = 0, Tref = T] = params;
  return A + B / l2 + C / l2 ** 2 + D / l2 ** 3 - dndT * (T - Tref);
}

export async function parseAfe6(bytes) {
  let db;
  try {
    if (isGzip(bytes)) bytes = await gunzip(bytes);
    db = openSqlite(bytes);
  } catch {
    throw new Error('not a readable ASTRA 6 .afe6 file');
  }
  const one = (t) => db.rows(t)[0] ?? {};
  const vectors = db.rows('WVectorData'), matrices = db.rows('WMatrixData');
  const baselines = db.rows('WBaseline');
  const savedBaseline = (name) => {
    const b = baselines.find((r) => r.m_sSeriesName === name);
    return b ? { x: [b.m_dX1, b.m_dX2], y: [b.m_dY1, b.m_dY2] } : null;
  };
  const flow = one('WGenericPumpProfile').m_dFlowRate || 1;
  const conns = db.rows('WFluidConnectionProfile');
  const signals = {};
  const auxConns = db.rows('WAuxConnectionProfile');
  let auxData = null;      // AUX channels of the LS instrument: { t, cols, host }
  /** Channel of the LS instrument's AUX input that `test(sourceClass)` is wired to, scaled by its calibration. */
  const auxChannel = (test) => {
    if (!auxData || !lsProf) return null;
    const a = auxConns.find((r) => test(r.m_sSourceInstrument ?? '') && r.m_sDestinationInstrument === lsProf.c);
    const ch = (a?.m_nAuxChannel || 0) - 1;
    if (!a || ch < 0 || ch >= auxData.cols.length) return null;
    const cal = a.m_dCalibrationConstant;
    return { source: a.m_sSourceInstrument, ch, cal, y: cal ? auxData.cols[ch].map((v) => v * cal) : auxData.cols[ch], note: `AUX ${ch + 1} of ${auxData.host}` };
  };

  // ---- LS
  const lsProf = LS_CLASSES.map((c) => ({ c, p: db.rows(c)[0] })).find((x) => x.p);
  if (lsProf) {
    const row = matrices.find((r) => r.m_sInstrumentClassName === lsProf.c && r.m_nDataName === 12022);
    if (row) {
      const t = await decodeVector(row.m_vIndex), flat = await decodeVector(row.m_vvValue);
      const nDet = t.length ? Math.round(flat.length / t.length) : 0;
      if (t.length && nDet > 0 && nDet * t.length === flat.length) {
        const p = lsProf.p;
        const angles = await decodeVector(p.m_vDetectorAngles), norm = await decodeVector(p.m_vNormalizationCoefficients);
        const laserRow = vectors.find((r) => r.m_sInstrumentClassName === lsProf.c && r.m_nDataName === 12018);
        const laser = laserRow ? await decodeVector(laserRow.m_vValue) : null;
        const delay = delayTo(conns, lsProf.c, flow);
        const cols = columns(flat, t.length, nDet);
        signals.LS = {
          key: 'LS', label: 'LS', unit: 'V', tRaw: t, delay,
          traces: cols.map((y, i) => ({ name: `Detector ${i + 1}${angles[i] ? ` (${angles[i]}°)` : ''}`, angle: angles[i], norm: norm[i] ?? 1, y, saved: savedBaseline(`detector ${i + 1}`) })),
          calibration: p.m_dCalibrationConstant, wavelength: p.m_dWavelength,
          laser: laser && laser.length === t.length ? laser : null, divideByLaser: !!p.m_bDivideByLaserMonitor,
          instrument: p.m_sName,
        };
        const auxRow = matrices.find((r) => r.m_sInstrumentClassName === lsProf.c && r.m_nDataName === 12021);
        if (auxRow) {
          const at = await decodeVector(auxRow.m_vIndex), af = await decodeVector(auxRow.m_vvValue);
          const k = at.length ? Math.round(af.length / at.length) : 0;
          if (k > 0 && k * at.length === af.length) auxData = { t: at, cols: columns(af, at.length, k), host: p.m_sName };
        }
      }
    }
  }
  // ---- RI
  const riRow = vectors.find((r) => r.m_sInstrumentClassName === RI_CLASS && r.m_nDataName === 12025);
  if (riRow) {
    const t = await decodeVector(riRow.m_vIndex), y = await decodeVector(riRow.m_vValue);
    if (t.length && t.length === y.length) {
      const delay = delayTo(conns, RI_CLASS, flow);
      signals.RI = { key: 'RI', label: 'RI', unit: 'RIU', tRaw: t, delay, traces: [{ name: 'dRI', y, saved: savedBaseline('differential refractive index data') }] };
    }
  }

  // RI wired into an AUX input of the LS instrument (generic RI, or an Optilab recorded as voltage)
  if (!signals.RI) {
    const a = auxChannel((c) => c !== UV_CLASS && /RI|Optilab|NGO|rEX/.test(c));
    if (a) {
      const sv = savedBaseline('differential refractive index data')
        ?? (() => { const b = savedBaseline('raw refractive index data'); return b && a.cal ? { x: b.x, y: b.y.map((v) => v * a.cal) } : b; })();
      signals.RI = { key: 'RI', label: 'RI', unit: a.cal ? 'RIU' : 'V', tRaw: auxData.t, delay: delayTo(conns, a.source, flow),
        note: a.note + (a.cal ? `, ${a.cal} RIU/V` : ', no calibration constant (volts)'),
        traces: [{ name: 'dRI', y: a.y, saved: sv }] };
    }
  }
  // UV wired into an AUX input of the LS instrument
  {
    const a = auxChannel((c) => c === UV_CLASS);
    if (a) signals.UV = { key: 'UV', label: 'UV', unit: 'V', tRaw: auxData.t, delay: delayTo(conns, UV_CLASS, flow), note: a.note,
      traces: [{ name: 'UV', y: a.y, saved: savedBaseline('channel') }] };
  }
  // ---- UV recorded by its own instrument
  if (!signals.UV) {
    const row = matrices.find((r) => r.m_sInstrumentClassName === UV_CLASS && r.m_nDataName === 12109);
    if (row) {
      const t = await decodeVector(row.m_vIndex), flat = await decodeVector(row.m_vvValue);
      if (t.length && flat.length >= t.length) {
        signals.UV = { key: 'UV', label: 'UV', unit: 'AU', tRaw: t, delay: delayTo(conns, UV_CLASS, flow),
          traces: [{ name: 'UV', y: columns(flat, t.length, Math.round(flat.length / t.length))[0], saved: savedBaseline('UV') }] };
      }
    }
  }
  for (const s of Object.values(signals)) s.t = shift(s.tRaw, s.delay.minutes);
  if (!Object.keys(signals).length) throw new Error('No detector traces (RI, LS or UV) found in this file.');

  const peaks = db.rows('WPeakRange').filter((r) => /^Peak/i.test(r.rangeName ?? '')).sort((a, b) => a.rangeNumber - b.rangeNumber);
  const sample = db.rows('WInjectedSampleProfile');
  // dn/dc: the value ASTRA attached to the first named peak, else any range / the injected sample
  const dndc = [...peaks, ...db.rows('WPeakRange'), ...sample].map((r) => r.m_dDNDC).find((v) => v > 0);
  const solvent = one('WSolventProfile');
  const lsT = (lsProf && lsProf.p.m_dTemperature) || 25;
  const nmodel = solvent.m_vRefractiveIndexModelParameters ? Array.from(await decodeVector(solvent.m_vRefractiveIndexModelParameters)) : null;

  return {
    signals, flow,
    astraPeaks: peaks.map((p) => ({ name: p.rangeName, start: p.rangeStart, end: p.rangeEnd })),
    info: {
      collected: one('WExperimentData').m_CollectionTime,
      solvent: solvent.m_sName,
      riInstrument: one('WRIInstrumentInfo').m_sName ?? one('WGenericRIInstrumentProfile').m_sName,
      dndc,
      a2: sample.map((r) => r.m_dA2).find((v) => v) ?? 0,
      n0: signals.LS ? solventRI(nmodel, signals.LS.wavelength, lsT) : NaN,
    },
  };
}
