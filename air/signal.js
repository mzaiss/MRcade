// Ideal inversion recovery after a perfect 180° from equilibrium.
// TE = 0 and TR = ∞, so T2 never enters and each tissue is
//   S(r, t) = ρ(r) * (1 - 2 * exp(-t / T1(r))).
// The null is t = T1 ln 2. Phase of a real-valued S is 0 or π.
(function (root) {
  function longitudinal(rho, t1, t) {
    return rho * (1 - 2 * Math.exp(-t / t1));
  }

  function nullTime(t1) {
    return t1 * Math.LN2;
  }

  // Density-weighted RMSE of one tissue, and the same weight on ρ (its M0).
  // fraction = RMSE / M0. Uniform T1 collapses this to |1 - 2e^{-t/T1}|.
  function tissueRmse(density, t1, t) {
    const scalar = typeof t1 === "number";
    let w = 0;
    let acc = 0;
    let acc0 = 0;
    for (let i = 0; i < density.length; i++) {
      const rho = density[i];
      if (rho <= 0) continue;
      const T = scalar ? t1 : t1[i];
      const sig = longitudinal(rho, T, t);
      w += rho;
      acc += rho * sig * sig;
      acc0 += rho * rho * rho;
    }
    if (w <= 0) return { rmse: 0, m0: 0, fraction: 1 };
    const rmse = Math.sqrt(acc / w);
    const m0 = Math.sqrt(acc0 / w);
    const fraction = m0 > 0 ? rmse / m0 : 1;
    return { rmse, m0, fraction };
  }

  // 999 at a perfect null, 0 when |S| is still a full M0.
  // Three digits, so a few milliseconds off the null still changes the score.
  function scorePoints(fraction) {
    return Math.max(0, Math.min(999, Math.round(999 * (1 - fraction))));
  }

  root.AirSignal = {
    longitudinal,
    nullTime,
    tissueRmse,
    scorePoints,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
