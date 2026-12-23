"""
BankShield AI — Offline CS05 Screenshot Challenge CLI (FR-11, T11, T12).
Identifies banking brand from screenshot pixels independently of URL keywords,
then corroborates any supplied URL against verified domain policies.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import secrets
import time
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

from offline.image_hash import (
    ImageValidationError,
    compute_image_phash,
    hamming_distance_hex,
    load_and_validate_image,
    phash_similarity,
)
from offline.image_similarity import (
    compute_rgb_histogram,
    compute_spatial_signature,
    compute_ssim,
    cosine_similarity,
    histogram_intersection,
)

DEFAULT_OFFLINE_INDEX = Path("tests/offline/offline_reference_index.json")

# Calibrated against synthetic calibration split (`tests/offline/splits_manifest.json`).
DEFAULT_OFFLINE_THRESHOLDS = {
    "shortlist_size": 6,
    "phash_max_hamming": 22,
    "strong_similarity": 0.76,
    "weak_similarity": 0.62,
    "min_margin": 0.03,
}


def _normalise_host(raw: str) -> Optional[str]:
    cleaned = raw.strip().lower().rstrip(".")
    if not cleaned:
        return None
    try:
        ascii_host = cleaned.encode("idna").decode("ascii").lower()
        return ascii_host
    except UnicodeError:
        return None


def verify_domain_offline(raw_url: Optional[str], brand_id: Optional[str], domain_policies: Dict[str, Any]) -> Dict[str, Any]:
    if raw_url is None or raw_url.strip() == "":
        return {"status": "UNKNOWN", "canonical_hostname": None, "reason_code": "URL_ABSENT"}

    try:
        parsed = urlparse(raw_url.strip())
    except Exception:
        return {"status": "INVALID", "canonical_hostname": None, "reason_code": "URL_PARSE_FAILED"}

    if parsed.scheme.lower() not in ("http", "https") or not parsed.hostname:
        return {"status": "INVALID", "canonical_hostname": None, "reason_code": "URL_INVALID_OR_UNSUPPORTED_SCHEME"}

    host = _normalise_host(parsed.hostname)
    if not host or ".." in host:
        return {"status": "INVALID", "canonical_hostname": None, "reason_code": "URL_INVALID_HOSTNAME"}

    if not brand_id:
        return {"status": "UNKNOWN", "canonical_hostname": host, "reason_code": "NO_BRAND_FOR_DOMAIN_CHECK"}

    policy = domain_policies.get(brand_id)
    if not policy:
        return {"status": "UNKNOWN", "canonical_hostname": host, "reason_code": "DOMAIN_POLICY_MISSING"}

    for approved in policy.get("approved_hosts", []):
        norm = _normalise_host(approved)
        if norm and host == norm:
            return {"status": "MATCH", "canonical_hostname": host, "reason_code": "EXACT_APPROVED_HOST_MATCH"}

    for root in policy.get("allowed_subdomain_roots", []):
        norm_root = _normalise_host(root)
        if norm_root and (host == norm_root or host.endswith(f".{norm_root}")):
            return {"status": "MATCH", "canonical_hostname": host, "reason_code": "APPROVED_SUBDOMAIN_MATCH"}

    return {"status": "MISMATCH", "canonical_hostname": host, "reason_code": "HOST_NOT_VERIFIED"}


def _validate_index(index_path: Path) -> Dict[str, Any]:
    if not index_path.is_file():
        raise ValueError("OFFLINE_INDEX_MISSING")
    payload = json.loads(index_path.read_text(encoding="utf-8"))
    refs = payload.get("references", [])
    canonical_bytes = json.dumps(
        [
            {
                "reference_id": e["reference_id"],
                "brand_id": e["brand_id"],
                "image_sha256": e["image_sha256"],
                "image_phash": e["image_phash"],
            }
            for e in refs
        ],
        sort_keys=True,
    ).encode("utf-8")
    expected_checksum = hashlib.sha256(canonical_bytes).hexdigest()
    if payload.get("bundle_checksum") != expected_checksum or payload.get("mode") != "OFFLINE_SCREENSHOT":
        raise ValueError("OFFLINE_INDEX_CORRUPT_OR_TAMPERED")
    return payload


def analyze_screenshot(
    image_path: str | Path,
    url: Optional[str] = None,
    credential_context: str = "UNKNOWN",
    index_path: str | Path = DEFAULT_OFFLINE_INDEX,
    bypass_shortlist: bool = False,
    use_ssim: bool = True,
) -> Dict[str, Any]:
    """Runs the offline CS05 screenshot analysis pipeline and returns a structured DetectionResult."""
    total_start = time.perf_counter()
    stage_times: Dict[str, float] = {}
    stages_run: List[str] = []
    request_id = f"cs05_{secrets.token_hex(6)}"

    cred_state = credential_context.upper()
    if cred_state not in ("PRESENT", "ABSENT", "UNKNOWN"):
        cred_state = "UNKNOWN"

    t0 = time.perf_counter()
    try:
        index_payload = _validate_index(Path(index_path))
    except Exception as exc:
        elapsed = round((time.perf_counter() - total_start) * 1000.0, 3)
        return {
            "schema_version": "1.0.0",
            "request_id": request_id,
            "document_token": "offline_fixture",
            "mode": "OFFLINE_SCREENSHOT",
            "feature_schema_version": "1.0.0",
            "reference_version": None,
            "brand_id": None,
            "brand_name": None,
            "visual_similarity": None,
            "similarity_method": "offline_phash_ssim_visual",
            "similarity_components": None,
            "margin": None,
            "quality": None,
            "domain_status": "UNKNOWN",
            "credential_context": cred_state,
            "verdict": "ERROR",
            "reasons": ["OFFLINE_INDEX_INVALID"],
            "explanation": f"Offline reference index error: {exc}",
            "stages_run": stages_run,
            "early_exit": False,
            "dynamic_status": "NOT_APPLICABLE",
            "elapsed_ms": elapsed,
            "stage_times_ms": stage_times,
            "cache_status": "INVALID",
            "error_code": str(exc),
        }
    stage_times["index_load"] = round((time.perf_counter() - t0) * 1000.0, 3)
    stages_run.append("index_load")

    t1 = time.perf_counter()
    try:
        candidate_img, _ = load_and_validate_image(image_path)
    except ImageValidationError as exc:
        elapsed = round((time.perf_counter() - total_start) * 1000.0, 3)
        return {
            "schema_version": "1.0.0",
            "request_id": request_id,
            "document_token": "offline_fixture",
            "mode": "OFFLINE_SCREENSHOT",
            "feature_schema_version": "1.0.0",
            "reference_version": index_payload.get("index_version"),
            "brand_id": None,
            "brand_name": None,
            "visual_similarity": None,
            "similarity_method": "offline_phash_ssim_visual",
            "similarity_components": None,
            "margin": None,
            "quality": None,
            "domain_status": "UNKNOWN",
            "credential_context": cred_state,
            "verdict": "ERROR",
            "reasons": [exc.error_code],
            "explanation": str(exc),
            "stages_run": stages_run,
            "early_exit": False,
            "dynamic_status": "NOT_APPLICABLE",
            "elapsed_ms": elapsed,
            "stage_times_ms": stage_times,
            "cache_status": "HIT",
            "error_code": exc.error_code,
        }
    stage_times["preprocess_validate"] = round((time.perf_counter() - t1) * 1000.0, 3)
    stages_run.append("preprocess")

    # Stage 2: Whole-image DCT pHash shortlist
    t2 = time.perf_counter()
    cand_hash = compute_image_phash(candidate_img)
    cand_hist = compute_rgb_histogram(candidate_img)
    cand_spatial = compute_spatial_signature(candidate_img)
    refs = index_payload.get("references", [])

    ranked = []
    for ref in refs:
        dist = hamming_distance_hex(cand_hash, ref["image_phash"])
        ranked.append((dist, ref))
    ranked.sort(key=lambda x: x[0])

    if bypass_shortlist:
        pool = ranked
    else:
        within = [r for r in ranked if r[0] <= DEFAULT_OFFLINE_THRESHOLDS["phash_max_hamming"]]
        pool = within[: DEFAULT_OFFLINE_THRESHOLDS["shortlist_size"]] if within else ranked[: DEFAULT_OFFLINE_THRESHOLDS["shortlist_size"]]
    stage_times["phash_shortlist"] = round((time.perf_counter() - t2) * 1000.0, 3)
    stages_run.append("phash")

    # Stage 3: Full-image SSIM + RGB histogram + spatial cosine similarity
    t3 = time.perf_counter()
    index_base = Path(index_path).parent
    best_by_brand: Dict[str, Dict[str, Any]] = {}

    for dist, ref in pool:
        phash_sim = phash_similarity(dist)
        hist_sim = histogram_intersection(cand_hist, ref["rgb_hist"])
        spatial_sim = cosine_similarity(cand_spatial, ref["spatial_sig"])

        ssim_val = 0.0
        if use_ssim:
            ref_img_path = (index_base / ref["image_path"]).resolve()
            if ref_img_path.is_file():
                ref_img, _ = load_and_validate_image(ref_img_path)
                ssim_val = compute_ssim(candidate_img, ref_img)

        if use_ssim:
            composite = 0.25 * phash_sim + 0.25 * ssim_val + 0.35 * hist_sim + 0.15 * spatial_sim
        else:
            composite = 0.35 * phash_sim + 0.45 * hist_sim + 0.20 * spatial_sim

        entry = {
            "reference_id": ref["reference_id"],
            "brand_id": ref["brand_id"],
            "display_name": ref["display_name"],
            "visual_similarity": round(composite, 4),
            "components": {
                "phash_similarity": phash_sim,
                "ssim": ssim_val if use_ssim else None,
                "colour_similarity": hist_sim,
                "layout_similarity": spatial_sim,
            },
        }
        prev = best_by_brand.get(ref["brand_id"])
        if prev is None or entry["visual_similarity"] > prev["visual_similarity"]:
            best_by_brand[ref["brand_id"]] = entry

    brand_ranking = sorted(best_by_brand.values(), key=lambda x: x["visual_similarity"], reverse=True)
    top1 = brand_ranking[0] if brand_ranking else None
    top2 = brand_ranking[1] if len(brand_ranking) > 1 else None
    top_score = top1["visual_similarity"] if top1 else 0.0
    second_score = top2["visual_similarity"] if top2 else 0.0
    margin = round(max(0.0, top_score - second_score), 4)
    has_brand = top1 is not None and top_score >= DEFAULT_OFFLINE_THRESHOLDS["weak_similarity"]

    stage_times["visual_similarity"] = round((time.perf_counter() - t3) * 1000.0, 3)
    stages_run.append("ssim_visual_match" if use_ssim else "visual_match")

    # Stage 4: Domain verification (independent of brand visual identification)
    t4 = time.perf_counter()
    domain_res = verify_domain_offline(
        url,
        top1["brand_id"] if has_brand else None,
        index_payload.get("domain_policies", {}),
    )
    stage_times["domain"] = round((time.perf_counter() - t4) * 1000.0, 3)
    stages_run.append("domain")

    # Stage 5: Conservative verdict classification
    t5 = time.perf_counter()
    reasons: List[str] = []
    if not has_brand:
        verdict = "NO_KNOWN_BANK_MATCH"
        reasons.append("NO_RECOGNISED_BANK_VISUAL_MATCH")
        explanation = "No known reference bank matched this screenshot. Absence of a match is not proof of safety."
    elif top_score < DEFAULT_OFFLINE_THRESHOLDS["strong_similarity"] or (top2 is not None and margin < DEFAULT_OFFLINE_THRESHOLDS["min_margin"]):
        verdict = "UNVERIFIED"
        reasons.append("AMBIGUOUS_VISUAL_MATCH")
        if domain_res["status"] == "MISMATCH":
            reasons.append("HOST_NOT_VERIFIED")
        explanation = f"Screenshot partially resembles {top1['display_name']} but similarity/margin is inconclusive."
    else:
        reasons.append("VISUAL_BRAND_MATCH")
        if domain_res["status"] == "MATCH":
            verdict = "LOW_RISK"
            reasons.append(domain_res["reason_code"])
            explanation = f"Screenshot matches {top1['display_name']} and supplied URL matches a verified host."
        elif domain_res["status"] == "MISMATCH":
            reasons.append("HOST_NOT_VERIFIED")
            if cred_state == "PRESENT":
                verdict = "HIGH_RISK"
                reasons.append("CREDENTIAL_CONTEXT_PRESENT")
                explanation = f"Mock/suspected impersonation: visual appearance resembles {top1['display_name']}, supplied host is unverified, and credential-requesting UI was indicated."
            else:
                verdict = "UNVERIFIED"
                reasons.append("CREDENTIAL_CONTEXT_UNCONFIRMED_IN_SCREENSHOT")
                explanation = f"Visual appearance resembles {top1['display_name']} on an unverified host, but credential-requesting context could not be confirmed from static pixels alone."
        else:
            verdict = "UNVERIFIED"
            reasons.append(domain_res["reason_code"])
            explanation = f"Screenshot resembles {top1['display_name']}, but authenticity cannot be verified without a valid supplied URL."

    stage_times["classify"] = round((time.perf_counter() - t5) * 1000.0, 3)
    stages_run.append("classify")

    elapsed_ms = round((time.perf_counter() - total_start) * 1000.0, 3)
    return {
        "schema_version": "1.0.0",
        "request_id": request_id,
        "document_token": "offline_fixture",
        "mode": "OFFLINE_SCREENSHOT",
        "feature_schema_version": "1.0.0",
        "reference_version": index_payload.get("index_version"),
        "brand_id": top1["brand_id"] if has_brand else None,
        "brand_name": top1["display_name"] if has_brand else None,
        "visual_similarity": top_score if top1 else None,
        "similarity_method": "offline_phash_ssim_visual" if use_ssim else "offline_phash_visual",
        "similarity_components": top1["components"] if top1 else None,
        "margin": margin if has_brand else None,
        "quality": 1.0,
        "domain_status": domain_res["status"],
        "credential_context": cred_state,
        "verdict": verdict,
        "reasons": reasons,
        "explanation": explanation,
        "stages_run": stages_run,
        "early_exit": False,
        "dynamic_status": "NOT_APPLICABLE",
        "elapsed_ms": elapsed_ms,
        "stage_times_ms": stage_times,
        "cache_status": "HIT",
        "error_code": None,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="BankShield AI — Offline CS05 Screenshot Challenge CLI")
    parser.add_argument("--image", required=True, type=Path, help="Path to authorised screenshot PNG/JPG.")
    parser.add_argument("--url", default=None, help="Optional URL associated with the screenshot.")
    parser.add_argument(
        "--credential-context",
        default="UNKNOWN",
        choices=["PRESENT", "ABSENT", "UNKNOWN"],
        help="Optional non-sensitive structural credential-context flag.",
    )
    parser.add_argument("--index", type=Path, default=DEFAULT_OFFLINE_INDEX, help="Offline reference index JSON.")
    parser.add_argument("--no-shortlist", action="store_true", help="Disable pHash shortlist (baseline mode).")
    parser.add_argument("--no-ssim", action="store_true", help="Disable SSIM comparison.")
    args = parser.parse_args()

    result = analyze_screenshot(
        image_path=args.image,
        url=args.url,
        credential_context=args.credential_context,
        index_path=args.index,
        bypass_shortlist=args.no_shortlist,
        use_ssim=not args.no_ssim,
    )
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
