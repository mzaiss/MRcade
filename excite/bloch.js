// Lab-frame Bloch motion for one on-resonance spin. |M| = 1, no relaxation.
// The rotating frame turns with the precession, so
//   x'(t) = (cos ωt, −sin ωt, 0),  y'(t) = (sin ωt, cos ωt, 0).
// A 30° pulse is one lobe of a sinc, a right-handed rotation about a transverse
// axis fixed in that frame. The lobe is zero at both edges and peaks in the
// middle, so the flip gathers at the peak instead of advancing at a constant
// rate. The gate phase α = ωt at the click. Equal phases add. The flip angle
// is the polar angle acos(Mz). Duration does not change the total flip.
(function (root) {
  const TAU = Math.PI * 2;
  const TIP = Math.PI / 6;

  // Single lobe of sin(πx)/(πx) on x ∈ [-1, 1], sampled over the pulse.
  function sincLobe(u) {
    const x = 2 * u - 1;
    if (Math.abs(x) < 1e-4) return 1 - (Math.PI * Math.PI * x * x) / 6;
    return Math.sin(Math.PI * x) / (Math.PI * x);
  }

  const LOBE_STEPS = 512;
  const lobeCum = new Float64Array(LOBE_STEPS + 1);
  {
    const du = 1 / LOBE_STEPS;
    let prev = sincLobe(0);
    for (let i = 1; i <= LOBE_STEPS; i++) {
      const y = sincLobe(i * du);
      lobeCum[i] = lobeCum[i - 1] + (prev + y) * 0.5 * du;
      prev = y;
    }
  }
  const lobeTotal = lobeCum[LOBE_STEPS];

  // Fraction of the 30° flip delivered by time fraction u. Symmetric, so
  // u = 0.5 is half the flip, while the shoulders carry much less than a
  // rectangular pulse of the same length.
  function sincFraction(u) {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    const x = u * LOBE_STEPS;
    const i = Math.floor(x);
    const f = x - i;
    return (lobeCum[i] * (1 - f) + lobeCum[i + 1] * f) / lobeTotal;
  }

  function toRot(m, omega, t) {
    const a = omega * t;
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [m[0] * c - m[1] * s, m[0] * s + m[1] * c, m[2]];
  }

  function toLab(r, omega, t) {
    const a = omega * t;
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [r[0] * c + r[1] * s, -r[0] * s + r[1] * c, r[2]];
  }

  function rodrigues(m, ux, uy, uz, phi) {
    const c = Math.cos(phi);
    const s = Math.sin(phi);
    const dot = m[0] * ux + m[1] * uy + m[2] * uz;
    const cx = uy * m[2] - uz * m[1];
    const cy = uz * m[0] - ux * m[2];
    const cz = ux * m[1] - uy * m[0];
    const k = 1 - c;
    return [
      m[0] * c + cx * s + ux * dot * k,
      m[1] * c + cy * s + uy * dot * k,
      m[2] * c + cz * s + uz * dot * k,
    ];
  }

  function samplePulse(m0, omega, t0, alpha, dur, t) {
    const u = dur <= 0 ? 1 : Math.max(0, Math.min(1, (t - t0) / dur));
    const r0 = toRot(m0, omega, t0);
    const r = rodrigues(r0, Math.cos(alpha), Math.sin(alpha), 0, sincFraction(u) * TIP);
    return toLab(r, omega, t);
  }

  function free(m, omega, t0, t1) {
    return toLab(toRot(m, omega, t0), omega, t1);
  }

  function flipDegrees(m) {
    const n = Math.hypot(m[0], m[1], m[2]) || 1;
    const z = Math.max(-1, Math.min(1, m[2] / n));
    return (Math.acos(z) * 180) / Math.PI;
  }

  function excitationScore(flipDeg) {
    const err = Math.abs(flipDeg - 90);
    return Math.round(100 * Math.max(0, 1 - err / 90));
  }

  // Direction of a transverse spin that started on +x. Phase 0 points at lab +x.
  function reference(omega, t) {
    const a = omega * t;
    return [Math.cos(a), -Math.sin(a), 0];
  }

  function phase(omega, t) {
    const a = omega * t;
    return a - TAU * Math.floor(a / TAU);
  }

  root.ExciteBloch = {
    TAU,
    TIP,
    sincFraction,
    samplePulse,
    free,
    flipDegrees,
    excitationScore,
    reference,
    phase,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
