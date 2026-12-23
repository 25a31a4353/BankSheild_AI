"""Builds the separate versioned offline CS05 screenshot reference index."""

from __future__ import annotations

import argparse
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

from offline.image_hash import compute_image_phash, load_and_validate_image
from offline.image_similarity import compute_rgb_histogram, compute_spatial_signature


def build_offline_index(sources_manifest_path: Path, output_index_path: Path) -> Dict[str, Any]:
    """Reads an offline sources manifest and writes a checksummed offline reference index."""
    raw = json.loads(sources_manifest_path.read_text(encoding="utf-8"))
    base_dir = sources_manifest_path.parent

    entries: List[Dict[str, Any]] = []
    for item in raw.get("references", []):
        img_rel = item["image_path"]
        img_abs = (base_dir / img_rel).resolve()
        img, file_sha = load_and_validate_image(img_abs)

        entries.append(
            {
                "reference_id": item["reference_id"],
                "brand_id": item["brand_id"],
                "display_name": item["display_name"],
                "namespace": item.get("namespace", "synthetic_test"),
                "viewport": item.get("viewport", "1280x720"),
                "theme": item.get("theme", "light"),
                "language": item.get("language", "en"),
                "source_provenance": item["source_provenance"],
                "verified_at": item["verified_at"],
                "image_path": str(img_rel),
                "image_sha256": file_sha,
                "image_phash": compute_image_phash(img),
                "rgb_hist": compute_rgb_histogram(img),
                "spatial_sig": compute_spatial_signature(img),
            }
        )

    canonical_bytes = json.dumps(
        [
            {
                "reference_id": e["reference_id"],
                "brand_id": e["brand_id"],
                "image_sha256": e["image_sha256"],
                "image_phash": e["image_phash"],
            }
            for e in entries
        ],
        sort_keys=True,
    ).encode("utf-8")

    index_payload = {
        "schema_version": "1.0.0",
        "mode": "OFFLINE_SCREENSHOT",
        "index_version": raw.get("index_version", "offline-1.0.0"),
        "namespace": raw.get("namespace", "synthetic_test"),
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "bundle_checksum": hashlib.sha256(canonical_bytes).hexdigest(),
        "domain_policies": raw.get("domain_policies", {}),
        "reference_count": len(entries),
        "references": entries,
    }

    output_index_path.parent.mkdir(parents=True, exist_ok=True)
    output_index_path.write_text(json.dumps(index_payload, indent=2), encoding="utf-8")
    return index_payload


def main() -> None:
    parser = argparse.ArgumentParser(description="Build offline CS05 screenshot reference index.")
    parser.add_argument(
        "--sources",
        type=Path,
        default=Path("tests/offline/offline_sources.json"),
        help="Path to offline reference sources manifest JSON.",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("tests/offline/offline_reference_index.json"),
        help="Output path for the generated offline reference index JSON.",
    )
    args = parser.parse_args()
    payload = build_offline_index(args.sources, args.output)
    print(
        json.dumps(
            {
                "ok": True,
                "index_version": payload["index_version"],
                "reference_count": payload["reference_count"],
                "bundle_checksum": payload["bundle_checksum"],
            }
        )
    )


if __name__ == "__main__":
    main()
