/**
 * BankShield AI — Bounded weighted visual feature similarity (PRD Section 7.2).
 * Computes normalised component similarities across colour, layout, typography,
 * brand tokens, and logo cues, redistributing weights for missing features.
 */

import type {
  FeatureDescriptor,
  MissingFeatureKey,
  SimilarityComponents,
} from "./schemas";
import { phashSimilarityFromDistance } from "./layout_hash";

function normaliseDistribution(vec: number[]): number[] {
  const sum = vec.reduce((acc, v) => acc + (Number.isFinite(v) && v > 0 ? v : 0), 0);
  if (sum <= 0) {
    return vec.map(() => 0);
  }
  return vec.map((v) => (Number.isFinite(v) && v > 0 ? v / sum : 0));
}

/**
 * Histogram intersection similarity in [0, 1] for non-negative histograms.
 */
export function histogramIntersection(a: number[], b: number[]): number {
  const na = normaliseDistribution(a);
  const nb = normaliseDistribution(b);
  const len = Math.min(na.length, nb.length);
  let overlap = 0;
  for (let i = 0; i < len; i++) {
    overlap += Math.min(na[i] ?? 0, nb[i] ?? 0);
  }
  return Math.max(0, Math.min(1, overlap));
}

/**
 * Cosine similarity in [0, 1] for non-negative feature vectors.
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA <= 0 || normB <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(1, dot / (Math.sqrt(normA) * Math.sqrt(normB))));
}

function l1Similarity(a: number[], b: number[]): number {
  const na = normaliseDistribution(a);
  const nb = normaliseDistribution(b);
  const sumA = na.reduce((s, v) => s + v, 0);
  const sumB = nb.reduce((s, v) => s + v, 0);
  if (sumA === 0 || sumB === 0) {
    return 0;
  }
  let diff = 0;
  const len = Math.min(na.length, nb.length);
  for (let i = 0; i < len; i++) {
    diff += Math.abs((na[i] ?? 0) - (nb[i] ?? 0));
  }
  return Math.max(0, Math.min(1, 1 - diff / 2));
}

function computeBrandTokenSimilarity(
  candidate: FeatureDescriptor,
  reference: FeatureDescriptor
): { score: number; available: boolean } {
  const refTokens = new Set<string>([
    ...Object.keys(reference.brand_indicators.matched_token_ids),
    ...reference.brand_indicators.title_token_ids,
    ...reference.brand_indicators.heading_token_ids,
    ...reference.brand_indicators.logo_cue_token_ids,
  ]);
  const candTokens = new Set<string>([
    ...Object.keys(candidate.brand_indicators.matched_token_ids),
    ...candidate.brand_indicators.title_token_ids,
    ...candidate.brand_indicators.heading_token_ids,
    ...candidate.brand_indicators.logo_cue_token_ids,
  ]);

  if (refTokens.size === 0) {
    return { score: 0, available: false };
  }
  if (candTokens.size === 0) {
    return { score: 0, available: true };
  }

  let overlap = 0;
  for (const t of refTokens) {
    if (candTokens.has(t)) {
      overlap += 1;
    }
  }
  const union = new Set([...refTokens, ...candTokens]).size;
  const jaccard = union > 0 ? overlap / union : 0;

  // Weight heading/logo cue matches slightly higher than body-only token counts.
  const candHighPriority = new Set([
    ...candidate.brand_indicators.title_token_ids,
    ...candidate.brand_indicators.heading_token_ids,
    ...candidate.brand_indicators.logo_cue_token_ids,
  ]);
  let priorityHits = 0;
  for (const t of refTokens) {
    if (candHighPriority.has(t)) {
      priorityHits += 1;
    }
  }
  const priorityRatio = priorityHits / refTokens.size;
  return {
    score: Math.max(0, Math.min(1, 0.5 * jaccard + 0.5 * priorityRatio)),
    available: true,
  };
}

function computeLogoCueSimilarity(
  candidate: FeatureDescriptor,
  reference: FeatureDescriptor
): { score: number; available: boolean } {
  if (reference.logo_cues.absent) {
    return { score: 0, available: false };
  }
  if (candidate.logo_cues.absent) {
    return { score: 0, available: true };
  }
  const headerMatch =
    candidate.logo_cues.has_header_logo === reference.logo_cues.has_header_logo ? 0.5 : 0;
  const countDiff = Math.abs(
    candidate.logo_cues.visible_logo_count - reference.logo_cues.visible_logo_count
  );
  const countSim = 1 / (1 + countDiff);
  const refLogoTokens = new Set(reference.brand_indicators.logo_cue_token_ids);
  const candLogoTokens = new Set(candidate.brand_indicators.logo_cue_token_ids);
  let tokenSim = 0.5;
  if (refLogoTokens.size > 0) {
    let hits = 0;
    for (const t of refLogoTokens) {
      if (candLogoTokens.has(t)) {
        hits += 1;
      }
    }
    tokenSim = hits / refLogoTokens.size;
  }
  return {
    score: Math.max(0, Math.min(1, 0.35 * headerMatch * 2 + 0.25 * countSim + 0.4 * tokenSim)),
    available: true,
  };
}

const BASE_WEIGHTS = {
  phash: 0.14,
  colour: 0.24,
  layout: 0.24,
  typography: 0.12,
  brand_token: 0.18,
  logo_cue: 0.08,
} as const;

export interface FeatureComparisonOutput {
  visual_similarity: number;
  components: SimilarityComponents;
  effective_weight_ratio: number;
}

/**
 * Compares a candidate descriptor against a reference descriptor using bounded weighted
 * similarity, redistributing weights when optional/unavailable features are absent.
 */
export function compareDescriptors(
  candidate: FeatureDescriptor,
  reference: FeatureDescriptor,
  phashDistance: number
): FeatureComparisonOutput {
  const missingSet = new Set<MissingFeatureKey>([
    ...candidate.quality.missing_features,
    ...reference.quality.missing_features,
  ]);

  const phashSim = phashSimilarityFromDistance(phashDistance);

  const colourSim =
    0.35 * histogramIntersection(candidate.colour_palette.fg_hist, reference.colour_palette.fg_hist) +
    0.35 * histogramIntersection(candidate.colour_palette.bg_hist, reference.colour_palette.bg_hist) +
    0.30 * histogramIntersection(candidate.colour_palette.accent_hist, reference.colour_palette.accent_hist);

  const occSim = cosineSimilarity(candidate.layout.occupancy_grid, reference.layout.occupancy_grid);
  const catSim = cosineSimilarity(candidate.layout.category_grid, reference.layout.category_grid);
  const propCand = [
    candidate.layout.proportions.header,
    candidate.layout.proportions.logo,
    candidate.layout.proportions.form,
    candidate.layout.proportions.button,
    candidate.layout.proportions.content,
  ];
  const propRef = [
    reference.layout.proportions.header,
    reference.layout.proportions.logo,
    reference.layout.proportions.form,
    reference.layout.proportions.button,
    reference.layout.proportions.content,
  ];
  const propSim = cosineSimilarity(propCand, propRef);
  const layoutSim = 0.35 * occSim + 0.40 * catSim + 0.25 * propSim;

  const typoSim =
    0.45 * l1Similarity(candidate.typography.font_size_bins, reference.typography.font_size_bins) +
    0.25 * l1Similarity(candidate.typography.weight_bins, reference.typography.weight_bins) +
    0.30 * l1Similarity(candidate.typography.family_categories, reference.typography.family_categories);

  const brandTokenRes = computeBrandTokenSimilarity(candidate, reference);
  const logoCueRes = computeLogoCueSimilarity(candidate, reference);

  const components: SimilarityComponents = {
    phash_similarity: Number(phashSim.toFixed(4)),
    colour_similarity: Number(colourSim.toFixed(4)),
    layout_similarity: Number(layoutSim.toFixed(4)),
    typography_similarity: Number(typoSim.toFixed(4)),
    brand_token_similarity: Number(brandTokenRes.score.toFixed(4)),
    logo_cue_similarity: Number(logoCueRes.score.toFixed(4)),
  };

  const activeTerms: Array<{ weight: number; value: number }> = [];
  if (!missingSet.has("layout")) {
    activeTerms.push({ weight: BASE_WEIGHTS.phash, value: phashSim });
    activeTerms.push({ weight: BASE_WEIGHTS.layout, value: layoutSim });
  }
  if (!missingSet.has("colour_palette")) {
    activeTerms.push({ weight: BASE_WEIGHTS.colour, value: colourSim });
  }
  if (!missingSet.has("typography")) {
    activeTerms.push({ weight: BASE_WEIGHTS.typography, value: typoSim });
  }
  if (!missingSet.has("brand_indicators") && brandTokenRes.available) {
    activeTerms.push({ weight: BASE_WEIGHTS.brand_token, value: brandTokenRes.score });
  }
  if (!missingSet.has("logo_cues") && logoCueRes.available) {
    activeTerms.push({ weight: BASE_WEIGHTS.logo_cue, value: logoCueRes.score });
  }

  const activeWeightSum = activeTerms.reduce((s, t) => s + t.weight, 0);
  if (activeWeightSum <= 0) {
    return {
      visual_similarity: 0,
      components,
      effective_weight_ratio: 0,
    };
  }

  const weightedSum = activeTerms.reduce((s, t) => s + t.weight * t.value, 0);
  const rawScore = weightedSum / activeWeightSum;

  return {
    visual_similarity: Number(Math.max(0, Math.min(1, rawScore)).toFixed(4)),
    components,
    effective_weight_ratio: Number(activeWeightSum.toFixed(4)),
  };
}
