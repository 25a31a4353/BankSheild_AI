"""Evaluates offline CS05 screenshot modes (shortlist vs full baseline vs no-SSIM) on disjoint splits."""

from __future__ import annotations

import json
import os
import statistics
import time
from pathlib import Path
from typing import Any, Dict, List

import psutil

from offline.screenshot_cli import analyze_screenshot

ROOT = Path(__file__).resolve().parent.parent
SPLITS = json.loads((ROOT / "tests" / "offline" / "splits_manifest.json").read_text(encoding="utf-8"))
INDEX_PATH = ROOT / "tests" / "offline" / "offline_reference_index.json"


def pct(values: List[float], p: float) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    idx = min(len(s) - 1, int((p / 100.0) * len(s)))
    return round(s[idx], 3)


def evaluate_split(split_name: str, cases: List[Dict[str, Any]], *, bypass_shortlist: bool, use_ssim: bool) -> Dict[str, Any]:
    latencies: List[float] = []
    tp = fp = tn = fn = 0
    brand_correct = brand_total = 0
    verdict_correct = 0
    unverified_count = 0
    per_case: List[Dict[str, Any]] = []

    proc = psutil.Process(os.getpid())
    cpu_start = proc.cpu_times()
    wall_start = time.perf_counter()

    for case in cases:
        res = analyze_screenshot(
            image_path=ROOT / "tests" / "offline" / case["image_path"],
            url=case["url"],
            credential_context=case["credential_context"],
            index_path=INDEX_PATH,
            bypass_shortlist=bypass_shortlist,
            use_ssim=use_ssim,
        )
        latencies.append(float(res["elapsed_ms"] or 0.0))

        expected_brand = case["expected_brand"]
        expected_verdict = case["expected_verdict"]
        if expected_brand is not None:
            brand_total += 1
            if res["brand_id"] == expected_brand:
                brand_correct += 1
        if res["verdict"] == expected_verdict:
            verdict_correct += 1
        if res["verdict"] == "UNVERIFIED":
            unverified_count += 1

        is_pos = expected_verdict == "HIGH_RISK"
        pred_pos = res["verdict"] == "HIGH_RISK"
        if is_pos and pred_pos:
            tp += 1
        elif is_pos and not pred_pos:
            fn += 1
        elif not is_pos and pred_pos:
            fp += 1
        else:
            tn += 1

        per_case.append(
            {
                "test_id": case["test_id"],
                "provenance": case["provenance"],
                "expected_brand": expected_brand,
                "expected_verdict": expected_verdict,
                "detected_brand": res["brand_id"],
                "similarity_method": res["similarity_method"],
                "visual_similarity": res["visual_similarity"],
                "domain_status": res["domain_status"],
                "credential_context": res["credential_context"],
                "actual_verdict": res["verdict"],
                "reasons": res["reasons"],
                "elapsed_ms": res["elapsed_ms"],
                "stage_times_ms": res["stage_times_ms"],
                "pass": res["verdict"] == expected_verdict and res["brand_id"] == expected_brand,
            }
        )

    wall_ms = round((time.perf_counter() - wall_start) * 1000.0, 2)
    cpu_end = proc.cpu_times()
    cpu_ms = round(((cpu_end.user - cpu_start.user) + (cpu_end.system - cpu_start.system)) * 1000.0, 2)
    rss_mb = round(proc.memory_info().rss / (1024 * 1024), 2)

    precision = round(tp / (tp + fp), 4) if (tp + fp) > 0 else 0.0
    recall = round(tp / (tp + fn), 4) if (tp + fn) > 0 else 0.0
    f1 = round((2 * precision * recall) / (precision + recall), 4) if (precision + recall) > 0 else 0.0

    return {
        "split": split_name,
        "bypass_shortlist": bypass_shortlist,
        "use_ssim": use_ssim,
        "sample_count": len(cases),
        "confusion_matrix": {"tp": tp, "fp": fp, "tn": tn, "fn": fn},
        "verdict_accuracy": round(verdict_correct / max(1, len(cases)), 4),
        "brand_identification_accuracy": round(brand_correct / max(1, brand_total), 4),
        "precision": precision,
        "recall": recall,
        "f1_score": f1,
        "unverified_rate": round(unverified_count / max(1, len(cases)), 4),
        "median_ms": round(statistics.median(latencies), 3) if latencies else 0.0,
        "p95_ms": pct(latencies, 95),
        "wall_time_ms": wall_ms,
        "cpu_time_ms": cpu_ms,
        "rss_mb": rss_mb,
        "cases": per_case,
    }


def main() -> None:
    heldout = SPLITS["heldout"]
    calib = SPLITS["calibration"]

    report = {
        "index_bytes": INDEX_PATH.stat().st_size,
        "calibration_shortlist_ssim": evaluate_split("calibration", calib, bypass_shortlist=False, use_ssim=True),
        "heldout_baseline_full_ssim": evaluate_split("heldout", heldout, bypass_shortlist=True, use_ssim=True),
        "heldout_shortlist_phash_ssim": evaluate_split("heldout", heldout, bypass_shortlist=False, use_ssim=True),
        "heldout_shortlist_no_ssim": evaluate_split("heldout", heldout, bypass_shortlist=False, use_ssim=False),
    }

    out_dir = ROOT / "evidence"
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "offline_cs05_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")

    # Write Activity Card 09 / PRD Section 11 evidence table markdown
    lines = [
        "# CS05 Offline Screenshot Evidence Table (Synthetic Controlled Fixtures)",
        "",
        "> Note: Generated from real execution of `offline.screenshot_cli` on disjoint synthetic fixtures (`tests/offline/splits_manifest.json`). Real bank imagery (SBI/HDFC/ICICI) remains pending authorised references.",
        "",
        "| Test ID | Expected Brand / Verdict | Detected Brand / Score | Domain / Cred | Actual Verdict | Elapsed (ms) | Pass |",
        "|---|---|---|---|---|---:|---|",
    ]
    for c in report["heldout_shortlist_phash_ssim"]["cases"]:
        lines.append(
            f"| {c['test_id']} | {c['expected_brand']} / {c['expected_verdict']} | "
            f"{c['detected_brand']} / {c['visual_similarity']} ({c['similarity_method']}) | "
            f"{c['domain_status']} / {c['credential_context']} | {c['actual_verdict']} | "
            f"{c['elapsed_ms']} | {'PASS' if c['pass'] else 'FAIL'} |"
        )
    (out_dir / "cs05_evidence_table.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(json.dumps({k: {kk: vv for kk, vv in v.items() if kk != "cases"} if isinstance(v, dict) else v for k, v in report.items()}, indent=2))


if __name__ == "__main__":
    main()
