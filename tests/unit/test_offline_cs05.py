"""Unit and CS05 acceptance tests for the Python offline screenshot toolkit."""

from __future__ import annotations

import json
from pathlib import Path

from PIL import Image

from offline.image_hash import compute_image_phash, hamming_distance_hex, load_and_validate_image
from offline.image_similarity import compute_ssim
from offline.screenshot_cli import analyze_screenshot, verify_domain_offline

ROOT = Path(__file__).resolve().parent.parent.parent
SPLITS = json.loads((ROOT / "tests" / "offline" / "splits_manifest.json").read_text(encoding="utf-8"))
INDEX_PATH = ROOT / "tests" / "offline" / "offline_reference_index.json"


def test_offline_phash_determinism_and_ssim_identity() -> None:
    ref_img_path = ROOT / "tests" / "offline" / "refs" / "aurelia_trust_desktop.png"
    img, _ = load_and_validate_image(ref_img_path)
    h1 = compute_image_phash(img)
    h2 = compute_image_phash(img)
    assert len(h1) == 16
    assert h1 == h2
    assert hamming_distance_hex(h1, h2) == 0
    assert compute_ssim(img, img) >= 0.999


def test_offline_domain_verification_rules() -> None:
    policies = {
        "aurelia_trust": {
            "approved_hosts": ["aurelia-login.localhost"],
            "allowed_subdomain_roots": ["aurelia-trust.test"],
        }
    }
    assert verify_domain_offline("https://aurelia-login.localhost/login", "aurelia_trust", policies)["status"] == "MATCH"
    assert verify_domain_offline("https://sub.aurelia-trust.test./auth", "aurelia_trust", policies)["status"] == "MATCH"
    assert verify_domain_offline("https://evil.example/aurelia-login.localhost", "aurelia_trust", policies)["status"] == "MISMATCH"
    assert verify_domain_offline("https://aurelia-login.localhost.evil.example/", "aurelia_trust", policies)["status"] == "MISMATCH"
    assert verify_domain_offline(None, "aurelia_trust", policies)["status"] == "UNKNOWN"
    assert verify_domain_offline("ftp://aurelia-login.localhost/", "aurelia_trust", policies)["status"] == "INVALID"


def test_cs05_heldout_mock_without_bank_name_in_url() -> None:
    mock_cases = [c for c in SPLITS["heldout"] if "MOCK_NO_BANK_URL" in c["test_id"]]
    assert len(mock_cases) == 3
    for case in mock_cases:
        res = analyze_screenshot(
            image_path=ROOT / "tests" / "offline" / case["image_path"],
            url=case["url"],
            credential_context=case["credential_context"],
            index_path=INDEX_PATH,
        )
        assert res["mode"] == "OFFLINE_SCREENSHOT"
        assert res["brand_id"] == case["expected_brand"]
        assert res["domain_status"] == "MISMATCH"
        assert res["verdict"] == "HIGH_RISK"
        assert res["elapsed_ms"] is not None and res["elapsed_ms"] > 0


def test_cs05_heldout_genuine_no_url_and_unrelated() -> None:
    for case in SPLITS["heldout"]:
        if "GENUINE" in case["test_id"]:
            res = analyze_screenshot(
                image_path=ROOT / "tests" / "offline" / case["image_path"],
                url=case["url"],
                credential_context=case["credential_context"],
                index_path=INDEX_PATH,
            )
            assert res["brand_id"] == case["expected_brand"]
            assert res["domain_status"] == "MATCH"
            assert res["verdict"] == "LOW_RISK"
        elif "NO_URL" in case["test_id"]:
            res = analyze_screenshot(
                image_path=ROOT / "tests" / "offline" / case["image_path"],
                url=None,
                credential_context="UNKNOWN",
                index_path=INDEX_PATH,
            )
            assert res["brand_id"] == case["expected_brand"]
            assert res["domain_status"] == "UNKNOWN"
            assert res["verdict"] == "UNVERIFIED"
        elif "UNRELATED" in case["test_id"]:
            res = analyze_screenshot(
                image_path=ROOT / "tests" / "offline" / case["image_path"],
                url=case["url"],
                credential_context=case["credential_context"],
                index_path=INDEX_PATH,
            )
            assert res["brand_id"] is None
            assert res["verdict"] == "NO_KNOWN_BANK_MATCH"


def test_offline_rejects_corrupt_image_and_tampered_index(tmp_path: Path) -> None:
    bad_img = tmp_path / "corrupt.png"
    bad_img.write_bytes(b"not_a_valid_png_file")
    res_bad = analyze_screenshot(image_path=bad_img, index_path=INDEX_PATH)
    assert res_bad["verdict"] == "ERROR"
    assert res_bad["error_code"] == "IMAGE_DECODE_FAILED"

    tiny_img = tmp_path / "tiny.png"
    Image.new("RGB", (8, 8), (0, 0, 0)).save(tiny_img)
    res_tiny = analyze_screenshot(image_path=tiny_img, index_path=INDEX_PATH)
    assert res_tiny["verdict"] == "ERROR"
    assert res_tiny["error_code"] == "IMAGE_DIMENSIONS_TOO_SMALL"

    tampered_idx = tmp_path / "tampered_index.json"
    orig = json.loads(INDEX_PATH.read_text(encoding="utf-8"))
    orig["bundle_checksum"] = "f" * 64
    tampered_idx.write_text(json.dumps(orig), encoding="utf-8")
    res_idx = analyze_screenshot(
        image_path=ROOT / "tests" / "offline" / "refs" / "aurelia_trust_desktop.png",
        index_path=tampered_idx,
    )
    assert res_idx["verdict"] == "ERROR"
    assert res_idx["error_code"] == "OFFLINE_INDEX_CORRUPT_OR_TAMPERED"
