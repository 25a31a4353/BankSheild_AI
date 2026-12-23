/**
 * BankShield AI — Stage 6: Bounded selective dynamic DOM re-analysis (FR-08, NFR-03).
 * Executes at most one bounded recheck per job with strict timeout enforcement.
 * Never clicks buttons, submits forms, navigates, or reads credential inputs.
 */

import type {
  DynamicStatus,
  EngineConfig,
  FeatureDescriptor,
  RecheckCallback,
} from "./schemas";
import { validateFeatureDescriptor } from "./schemas";

export interface DynamicRecheckOutcome {
  status: DynamicStatus;
  descriptor: FeatureDescriptor | null;
  errorCode: string | null;
}

export async function runBoundedDynamicRecheck(params: {
  requestId: string;
  documentToken: string;
  config: EngineConfig;
  recheckCallback?: RecheckCallback;
  remainingBudgetMs: number;
}): Promise<DynamicRecheckOutcome> {
  const { requestId, documentToken, config, recheckCallback, remainingBudgetMs } = params;

  if (!config.enable_dynamic_recheck) {
    return { status: "DISABLED", descriptor: null, errorCode: null };
  }
  if (!recheckCallback) {
    return { status: "NOT_APPLICABLE", descriptor: null, errorCode: null };
  }

  const effectiveTimeout = Math.min(
    config.dynamic_recheck_timeout_ms,
    Math.max(50, remainingBudgetMs)
  );
  if (remainingBudgetMs <= 50) {
    return { status: "TIMEOUT", descriptor: null, errorCode: "JOB_DEADLINE_EXCEEDED" };
  }

  let timerHandle: ReturnType<typeof setTimeout> | undefined;
  try {
    const rawPromise = recheckCallback(requestId, documentToken, effectiveTimeout);
    const timeoutPromise = new Promise<"__TIMEOUT__">((resolve) => {
      timerHandle = setTimeout(() => resolve("__TIMEOUT__"), effectiveTimeout);
    });

    const winner = await Promise.race([rawPromise, timeoutPromise]);
    if (winner === "__TIMEOUT__") {
      return { status: "TIMEOUT", descriptor: null, errorCode: "DYNAMIC_RECHECK_TIMEOUT" };
    }
    if (winner === null) {
      return { status: "FAILED", descriptor: null, errorCode: "DYNAMIC_RECHECK_EMPTY" };
    }

    const validated = validateFeatureDescriptor(winner);
    if (!validated.ok || !validated.value) {
      return {
        status: "FAILED",
        descriptor: null,
        errorCode: validated.errorCode ?? "DYNAMIC_RECHECK_INVALID_SCHEMA",
      };
    }

    return { status: "RAN", descriptor: validated.value, errorCode: null };
  } catch {
    return { status: "FAILED", descriptor: null, errorCode: "DYNAMIC_RECHECK_EXCEPTION" };
  } finally {
    if (timerHandle !== undefined) {
      clearTimeout(timerHandle);
    }
  }
}
