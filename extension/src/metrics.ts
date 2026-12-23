/**
 * BankShield AI — Privacy-safe sanitized developer metrics collector (NFR-06, FR-13).
 * Never stores raw URLs, paths, query strings, screenshots, or user/session identifiers.
 */

import type { DetectionResult, Verdict } from "./engine/schemas";

export interface SanitizedMetricRecord {
  timestamp: string;
  request_id: string;
  mode: string;
  reference_version: string | null;
  brand_id: string | null;
  visual_similarity: number | null;
  domain_status: string;
  credential_context: string;
  verdict: Verdict;
  early_exit: boolean;
  dynamic_status: string;
  cache_status: string;
  elapsed_ms: number | null;
  stage_times_ms: Record<string, number>;
  error_code: string | null;
}

const MAX_IN_MEMORY_RECORDS = 100;

export class SanitizedMetricsStore {
  private readonly records: SanitizedMetricRecord[] = [];
  private enabled = true;

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  record(result: DetectionResult): void {
    if (!this.enabled) return;

    const entry: SanitizedMetricRecord = {
      timestamp: new Date().toISOString(),
      request_id: result.request_id,
      mode: result.mode,
      reference_version: result.reference_version,
      brand_id: result.brand_id,
      visual_similarity: result.visual_similarity,
      domain_status: result.domain_status,
      credential_context: result.credential_context,
      verdict: result.verdict,
      early_exit: result.early_exit,
      dynamic_status: result.dynamic_status,
      cache_status: result.cache_status,
      elapsed_ms: result.elapsed_ms,
      stage_times_ms: { ...result.stage_times_ms },
      error_code: result.error_code,
    };

    this.records.push(entry);
    if (this.records.length > MAX_IN_MEMORY_RECORDS) {
      this.records.shift();
    }
  }

  getRecent(): SanitizedMetricRecord[] {
    return [...this.records];
  }

  clear(): void {
    this.records.length = 0;
  }
}
