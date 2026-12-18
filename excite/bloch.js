// Lab-frame Bloch motion for one on-resonance spin. |M| = 1, no relaxation.
// The rotating frame turns with the precession, so
//   x'(t) = (cos ωt, −sin ωt, 0),  y'(t) = (sin ωt, cos ωt, 0).
// A 30° pulse is a right-handed rotation about a transverse axis that is
// fixed in that frame. The gate phase α = ωt at the click. Equal phases add.
// The flip angle is the polar angle acos(Mz). Pulse duration does not change
// the flip: it is how long the lab-frame spiral takes to play out.
(function (root) {
  const TAU = Math.PI * 2;
  const TIP = Math.PI / 6;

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
    const r = rodrigues(r0, Math.cos(alpha), Math.sin(alpha), 0, u * TIP);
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
    samplePulse,
    free,
    flipDegrees,
    excitationScore,
    reference,
    phase,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
