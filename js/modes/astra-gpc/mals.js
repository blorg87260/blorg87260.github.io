// Molar mass from multi-angle light scattering (MALS) + RI concentration, slice by slice.
//
//   R_θ(t) = Ccal · N_θ · ΔV_θ(t) / L(t)              Rayleigh ratio (cm⁻¹); L = laser monitor (V)
//   c(t)   = ΔRI(t) / (dn/dc)                          concentration (g/mL), RI interpolated onto LS times
//   K*     = 4π² n0² (dn/dc)² / (N_A λ0⁴)              optical constant (λ0 in cm)
//   Zimm:  K* c / R_θ = 1/M · (1 + q² Rg²/3) + 2 A2 c, with x = sin²(θ/2), fitted linearly over the chosen angles
//   Mn = Σc / Σ(c/M),  Mw = Σ(cM) / Σc,  Mz = Σ(cM²) / Σ(cM),  Đ = Mw / Mn   (slices inside the peak)
import { interp } from '../../lib/numeric.js';

const NA = 6.02214076e23;

export function molarMass({ tRI, cRI, tLS, dV, angles, norm, use, calibration, laser, dndc, n0, wavelength, a2 = 0, peak }) {
  const lam = wavelength * 1e-7;                    // nm -> cm
  const K = (4 * Math.PI ** 2 * n0 ** 2 * dndc ** 2) / (NA * lam ** 4);
  const det = use.map((u, i) => (u ? i : -1)).filter((i) => i >= 0 && angles[i] > 0);
  const xs = det.map((i) => Math.sin((angles[i] * Math.PI) / 360) ** 2);
  const t = [], M = [], c = [];
  let excluded = 0;
  for (let k = 0; k < tLS.length; k++) {
    const tk = tLS[k];
    if (tk < peak[0] || tk > peak[1]) continue;
    const ck = interp(tk, tRI, cRI) / dndc;
    const L = laser ? laser[k] : 1;
    const ys = [], xx = [];
    det.forEach((i, j) => {
      const R = (calibration * norm[i] * dV[i][k]) / L;
      if (R > 0 && ck > 0) { ys.push((K * ck) / R); xx.push(xs[j]); }
    });
    let inv;
    if (ys.length === 1) inv = ys[0];
    else if (ys.length >= 2) {                    // least-squares line, intercept at θ = 0
      const n = ys.length, mx = xx.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
      let sxy = 0, sxx = 0;
      for (let j = 0; j < n; j++) { sxy += (xx[j] - mx) * (ys[j] - my); sxx += (xx[j] - mx) ** 2; }
      inv = sxx > 0 ? my - (sxy / sxx) * mx : my;
    }
    const Mk = inv !== undefined ? 1 / (inv - 2 * a2 * ck) : NaN;
    if (!(ck > 0) || !(Mk > 0) || !Number.isFinite(Mk)) { excluded++; continue; }
    t.push(tk); M.push(Mk); c.push(ck);
  }
  let s0 = 0, s1 = 0, s2 = 0, sm1 = 0;
  for (let i = 0; i < M.length; i++) { s0 += c[i]; s1 += c[i] * M[i]; s2 += c[i] * M[i] ** 2; sm1 += c[i] / M[i]; }
  const Mn = s0 / sm1, Mw = s1 / s0, Mz = s2 / s1;
  return { t, M, c, Mn, Mw, Mz, D: Mw / Mn, used: M.length, excluded, K, detectors: det.length };
}
