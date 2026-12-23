/**
 * BankShield AI — Synthetic DOM-derived layout perceptual hash (pHash).
 * Converts safe aggregated DOM layout/category/colour grids into a deterministic 32x32
 * numeric surface, applies a 2D Type-II DCT, and derives a 64-bit perceptual hash
 * from the low-frequency 8x8 AC coefficients.
 *
 * NOTE (PRD Section 7.2): This hashes a synthetic mathematical grid from DOM features,
 * NOT pixel screenshots. Never compare live layout hashes against offline image pHashes.
 */

import type { FeatureDescriptor } from "./schemas";

const DCT_N = 32;
const LOW_FREQ_N = 8;

// Precompute 32x32 Type-II DCT cosine table for deterministic, fast execution.
const COS_TABLE: Float64Array[] = (() => {
  const rows: Float64Array[] = [];
  for (let u = 0; u < LOW_FREQ_N; u++) {
    const row = new Float64Array(DCT_N);
    for (let x = 0; x < DCT_N; x++) {
      row[x] = Math.cos(((2 * x + 1) * u * Math.PI) / (2 * DCT_N));
    }
    rows.push(row);
  }
  return rows;
})();

/**
 * Builds a deterministic 32x32 synthetic layout luminance grid from a FeatureDescriptor.
 * Combines 8x8 category_grid (70%) and 8x8 occupancy_grid (30%) with smooth bilinear
 * upsampling so small layout shifts produce small Hamming distances.
 */
export function buildSyntheticLayoutGrid(descriptor: FeatureDescriptor): Float64Array {
  const srcCat = descriptor.layout.category_grid;
  const srcOcc = descriptor.layout.occupancy_grid;
  const base8 = new Float64Array(64);
  for (let i = 0; i < 64; i++) {
    const c = srcCat[i] ?? 0;
    const o = srcOcc[i] ?? 0;
    base8[i] = 0.7 * c + 0.3 * o;
  }

  const grid = new Float64Array(DCT_N * DCT_N);
  for (let y = 0; y < DCT_N; y++) {
    const sy = (y / (DCT_N - 1)) * 7;
    const y0 = Math.floor(sy);
    const y1 = Math.min(7, y0 + 1);
    const wy = sy - y0;
    for (let x = 0; x < DCT_N; x++) {
      const sx = (x / (DCT_N - 1)) * 7;
      const x0 = Math.floor(sx);
      const x1 = Math.min(7, x0 + 1);
      const wx = sx - x0;

      const v00 = base8[y0 * 8 + x0] ?? 0;
      const v10 = base8[y0 * 8 + x1] ?? 0;
      const v01 = base8[y1 * 8 + x0] ?? 0;
      const v11 = base8[y1 * 8 + x1] ?? 0;

      const top = v00 * (1 - wx) + v10 * wx;
      const bot = v01 * (1 - wx) + v11 * wx;
      grid[y * DCT_N + x] = top * (1 - wy) + bot * wy;
    }
  }
  return grid;
}

/**
 * Computes a 64-bit (16-hex-char) DCT perceptual hash of the synthetic layout grid.
 */
export function computeSyntheticLayoutPHash(descriptor: FeatureDescriptor): string {
  const grid = buildSyntheticLayoutGrid(descriptor);

  // Separable 2D DCT for the top-left 8x8 frequency block.
  const temp = new Float64Array(DCT_N * LOW_FREQ_N);
  for (let y = 0; y < DCT_N; y++) {
    const yOffset = y * DCT_N;
    for (let u = 0; u < LOW_FREQ_N; u++) {
      const cosRow = COS_TABLE[u]!;
      let sum = 0;
      for (let x = 0; x < DCT_N; x++) {
        sum += (grid[yOffset + x] ?? 0) * (cosRow[x] ?? 0);
      }
      temp[y * LOW_FREQ_N + u] = sum;
    }
  }

  const coeffs: number[] = [];
  for (let v = 0; v < LOW_FREQ_N; v++) {
    const cosCol = COS_TABLE[v]!;
    for (let u = 0; u < LOW_FREQ_N; u++) {
      let sum = 0;
      for (let y = 0; y < DCT_N; y++) {
        sum += (temp[y * LOW_FREQ_N + u] ?? 0) * (cosCol[y] ?? 0);
      }
      coeffs.push(sum);
    }
  }

  // Use the 63 AC coefficients (excluding DC at index 0) to compute median,
  // and assign bits across all 64 positions relative to the AC median.
  const acSorted = coeffs.slice(1).sort((a, b) => a - b);
  const mid = Math.floor(acSorted.length / 2);
  const median =
    acSorted.length % 2 === 1
      ? (acSorted[mid] ?? 0)
      : ((acSorted[mid - 1] ?? 0) + (acSorted[mid] ?? 0)) / 2;

  let hex = "";
  for (let nibbleIdx = 0; nibbleIdx < 16; nibbleIdx++) {
    let nibble = 0;
    for (let bit = 0; bit < 4; bit++) {
      const idx = nibbleIdx * 4 + bit;
      const val = coeffs[idx] ?? 0;
      // Bit 0 (DC) is fixed to 0 or compared? Standard pHash compares all 64 or skips DC.
      // Comparing AC bits (idx > 0) and setting bit 0 to 0 keeps DC shift invariance.
      const bitVal = idx === 0 ? 0 : val > median ? 1 : 0;
      nibble = (nibble << 1) | bitVal;
    }
    hex += nibble.toString(16);
  }
  return hex;
}

/**
 * Computes Hamming distance between two 16-char hex 64-bit hashes.
 */
export function hammingDistanceHex(hashA: string, hashB: string): number {
  if (hashA.length !== 16 || hashB.length !== 16) {
    return 64;
  }
  let dist = 0;
  for (let i = 0; i < 16; i++) {
    const a = Number.parseInt(hashA[i] ?? "0", 16);
    const b = Number.parseInt(hashB[i] ?? "0", 16);
    if (Number.isNaN(a) || Number.isNaN(b)) {
      return 64;
    }
    let x = a ^ b;
    while (x > 0) {
      dist += x & 1;
      x >>= 1;
    }
  }
  return dist;
}

export function phashSimilarityFromDistance(distance: number): number {
  const clamped = Math.max(0, Math.min(64, distance));
  return Number((1 - clamped / 64).toFixed(4));
}
