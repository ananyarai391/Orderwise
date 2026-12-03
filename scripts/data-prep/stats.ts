export const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;

export function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function describe(values: number[]) {
  const s = [...values].sort((a, b) => a - b);
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  const sd = Math.sqrt(s.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, s.length - 1));
  return {
    n: s.length, mean: round(mean), sd: round(sd), min: round(s[0]), p10: round(quantile(s, 0.1)),
    p25: round(quantile(s, 0.25)), p50: round(quantile(s, 0.5)), p75: round(quantile(s, 0.75)),
    p90: round(quantile(s, 0.9)), max: round(s[s.length - 1]),
  };
}

/** Empirical CDF evaluated on a fixed grid — a compact lookup table the app can ship. */
export function ecdf(values: number[], grid: number[]) {
  const s = [...values].sort((a, b) => a - b);
  return grid.map((x) => {
    let lo = 0;
    let hi = s.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (s[m] <= x) lo = m + 1;
      else hi = m;
    }
    return { x, p: round(lo / s.length) };
  });
}

/** Plain batch-gradient logistic regression (features already dummy coded). */
export function logistic(X: number[][], y: number[], iters = 400, lr = 0.5) {
  const k = X[0].length;
  const w = new Array(k + 1).fill(0);
  for (let it = 0; it < iters; it++) {
    const g = new Array(k + 1).fill(0);
    for (let i = 0; i < X.length; i++) {
      let z = w[0];
      for (let j = 0; j < k; j++) z += w[j + 1] * X[i][j];
      const e = 1 / (1 + Math.exp(-z)) - y[i];
      g[0] += e;
      for (let j = 0; j < k; j++) g[j + 1] += e * X[i][j];
    }
    for (let j = 0; j <= k; j++) w[j] -= (lr * g[j]) / X.length;
  }
  return w.map((v) => round(v, 5));
}
