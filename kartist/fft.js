// In-place radix-2 FFT for power-of-two sizes. Magnitude-only callers
// can ignore the sign of the exponent; this uses the forward convention.
(function (root) {
  function createFFT2D(n) {
    if ((n & (n - 1)) !== 0) throw new Error("FFT size must be a power of two");

    const bits = Math.log2(n) | 0;
    const rev = new Uint16Array(n);
    for (let i = 0; i < n; i++) {
      let x = i;
      let y = 0;
      for (let b = 0; b < bits; b++) {
        y = (y << 1) | (x & 1);
        x >>= 1;
      }
      rev[i] = y;
    }

    const twRe = [];
    const twIm = [];
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1;
      const ang = (-2 * Math.PI) / len;
      const re = new Float32Array(half);
      const im = new Float32Array(half);
      for (let j = 0; j < half; j++) {
        const a = ang * j;
        re[j] = Math.cos(a);
        im[j] = Math.sin(a);
      }
      twRe.push(re);
      twIm.push(im);
    }

    const rowRe = new Float32Array(n);
    const rowIm = new Float32Array(n);

    function fft1d(re, im) {
      for (let i = 0; i < n; i++) {
        const j = rev[i];
        if (i < j) {
          const tr = re[i];
          re[i] = re[j];
          re[j] = tr;
          const ti = im[i];
          im[i] = im[j];
          im[j] = ti;
        }
      }
      let stage = 0;
      for (let len = 2; len <= n; len <<= 1, stage++) {
        const half = len >> 1;
        const wre = twRe[stage];
        const wim = twIm[stage];
        for (let i = 0; i < n; i += len) {
          for (let j = 0; j < half; j++) {
            const a = i + j;
            const b = a + half;
            const wr = wre[j];
            const wi = wim[j];
            const vr = re[b] * wr - im[b] * wi;
            const vi = re[b] * wi + im[b] * wr;
            const ur = re[a];
            const ui = im[a];
            re[a] = ur + vr;
            im[a] = ui + vi;
            re[b] = ur - vr;
            im[b] = ui - vi;
          }
        }
      }
    }

    function forward(re, im) {
      for (let y = 0; y < n; y++) {
        const off = y * n;
        rowRe.set(re.subarray(off, off + n));
        rowIm.set(im.subarray(off, off + n));
        fft1d(rowRe, rowIm);
        re.set(rowRe, off);
        im.set(rowIm, off);
      }
      for (let x = 0; x < n; x++) {
        for (let y = 0; y < n; y++) {
          rowRe[y] = re[y * n + x];
          rowIm[y] = im[y * n + x];
        }
        fft1d(rowRe, rowIm);
        for (let y = 0; y < n; y++) {
          re[y * n + x] = rowRe[y];
          im[y * n + x] = rowIm[y];
        }
      }
    }

    return { forward };
  }

  root.createFFT2D = createFFT2D;
})(typeof globalThis !== "undefined" ? globalThis : this);
