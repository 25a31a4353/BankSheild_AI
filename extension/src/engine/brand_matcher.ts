/**
 * BankShield AI — Stage 2 (layout pHash shortlist) & Stage 3 (weighted visual matching).
 * Aggregates variant scores to bank-level top-1 and top-2 candidates to compute margin.
 */

import { compareDescriptors } from "./feature_vector";
import { computeSyntheticLayoutPHash, hammingDistanceHex } from "./layout_hash";
import type {
  CandidateMatch,
  EngineConfig,
  FeatureDescriptor,
  LiveReferenceRecord,
} from "./schemas";

export interface ShortlistEntry {
  record: LiveReferenceRecord;
  phash_distance: number;
}

export interface BrandMatchSummary {
  candidate_hash: string;
  shortlist_count: number;
  evaluated_count: number;
  expanded_beyond_shortlist: boolean;
  top_brand_id: string | null;
  top_brand_name: string | null;
  top_score: number;
  second_brand_id: string | null;
  second_score: number;
  margin: number;
  best_match: CandidateMatch | null;
  top_candidates: CandidateMatch[];
}

export function shortlistReferences(
  candidate: FeatureDescriptor,
  records: LiveReferenceRecord[],
  config: EngineConfig
): { candidateHash: string; shortlist: ShortlistEntry[]; weakShortlist: boolean } {
  const candidateHash = computeSyntheticLayoutPHash(candidate);
  const ranked: ShortlistEntry[] = records.map((record) => ({
    record,
    phash_distance: hammingDistanceHex(candidateHash, record.layout_hash),
  }));

  ranked.sort((a, b) => a.phash_distance - b.phash_distance);
  const withinRadius = ranked.filter(
    (item) => item.phash_distance <= config.phash_max_hamming_shortlist
  );
  const selected =
    withinRadius.length > 0
      ? withinRadius.slice(0, config.shortlist_size)
      : ranked.slice(0, config.shortlist_size);

  // Also ensure the best pHash variant for any explicitly token-matched bank is included
  // so layout-shifted impersonations are not dropped before Stage 3 comparison.
  const selectedIds = new Set(selected.map((s) => s.record.reference_id));
  const tokenBrands = Object.keys(candidate.brand_indicators.matched_token_ids);
  for (const tb of tokenBrands) {
    const bestForTokenBrand = ranked.find((item) => item.record.brand_id === tb);
    if (bestForTokenBrand && !selectedIds.has(bestForTokenBrand.record.reference_id)) {
      selected.push(bestForTokenBrand);
      selectedIds.add(bestForTokenBrand.record.reference_id);
    }
  }

  const bestDist = ranked[0]?.phash_distance ?? 64;
  const weakShortlist = withinRadius.length === 0 || bestDist > 18;

  return { candidateHash, shortlist: selected, weakShortlist };
}

export function matchBrandFromDescriptors(
  candidate: FeatureDescriptor,
  records: LiveReferenceRecord[],
  config: EngineConfig,
  options?: { bypassShortlist?: boolean }
): BrandMatchSummary {
  const { candidateHash, shortlist, weakShortlist } = shortlistReferences(
    candidate,
    records,
    config
  );

  let evaluationPool: ShortlistEntry[];
  let expanded = false;

  if (options?.bypassShortlist) {
    evaluationPool = records.map((record) => ({
      record,
      phash_distance: hammingDistanceHex(candidateHash, record.layout_hash),
    }));
  } else if (weakShortlist && records.length > shortlist.length) {
    // PRD Section 5: If shortlist is weak or incomplete, compare against a bounded broader set.
    expanded = true;
    const broaderLimit = Math.min(records.length, Math.max(config.shortlist_size * 2, 16));
    const allRanked = records
      .map((record) => ({
        record,
        phash_distance: hammingDistanceHex(candidateHash, record.layout_hash),
      }))
      .sort((a, b) => a.phash_distance - b.phash_distance);
    evaluationPool = allRanked.slice(0, broaderLimit);
  } else {
    evaluationPool = shortlist;
  }

  const variantMatches: Array<CandidateMatch & { namespace: string }> = evaluationPool.map((entry) => {
    const cmp = compareDescriptors(
      candidate,
      entry.record.live_descriptor,
      entry.phash_distance
    );
    return {
      reference_id: entry.record.reference_id,
      brand_id: entry.record.brand_id,
      display_name: entry.record.display_name,
      namespace: entry.record.namespace,
      phash_distance: entry.phash_distance,
      phash_similarity: cmp.components.phash_similarity,
      visual_similarity: cmp.visual_similarity,
      components: cmp.components,
    };
  });

  // Bank-level aggregation: pick the best variant match per bank_id.
  const bestByBrand = new Map<string, CandidateMatch & { namespace: string }>();
  for (const m of variantMatches) {
    const existing = bestByBrand.get(m.brand_id);
    if (!existing || m.visual_similarity > existing.visual_similarity) {
      bestByBrand.set(m.brand_id, m);
    }
  }

  const brandRanking = Array.from(bestByBrand.values()).sort(
    (a, b) => b.visual_similarity - a.visual_similarity
  );

  const top1 = brandRanking[0] ?? null;
  // Do not let synthetic_test simulation variants artificially shrink top-2 margin of official_verified banks.
  const top2 =
    brandRanking.find(
      (b, idx) =>
        idx > 0 &&
        !(top1?.namespace === "official_verified" && b.namespace === "synthetic_test")
    ) ?? null;

  const topScore = top1 ? top1.visual_similarity : 0;
  const secondScore = top2 ? top2.visual_similarity : 0;
  const margin = Number(Math.max(0, topScore - secondScore).toFixed(4));

  const hasReliableBrand =
    top1 !== null && topScore >= config.weak_brand_similarity;

  return {
    candidate_hash: candidateHash,
    shortlist_count: shortlist.length,
    evaluated_count: evaluationPool.length,
    expanded_beyond_shortlist: expanded,
    top_brand_id: hasReliableBrand ? top1.brand_id : null,
    top_brand_name: hasReliableBrand ? top1.display_name : null,
    top_score: topScore,
    second_brand_id: top2 ? top2.brand_id : null,
    second_score: secondScore,
    margin,
    best_match: top1,
    top_candidates: brandRanking.slice(0, 5),
  };
}
