"""Offline whole-image perceptual hashing (DCT pHash) for CS05 screenshot fixtures."""

from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Tuple

import numpy as np
from PIL import Image, ImageOps
from scipy.fft import dctn

MAX_IMAGE_BYTES = 15 * 1024 * 1024  # 15 MiB bound (NFR-04/NFR-07)
MAX_IMAGE_PIXELS = 25_000_000
MIN_IMAGE_DIMENSION = 16


class ImageValidationError(ValueError):
    """Raised when an untrusted image fails size, pixel, or decode checks."""

    def __init__(self, error_code: str, message: str) -> None:
        super().__init__(message)
        self.error_code = error_code


def load_and_validate_image(image_path: str | Path) -> Tuple[Image.Image, str]:
    """Safely loads and validates an image file without executing or trusting metadata."""
    path = Path(image_path)
    if not path.is_file():
        raise ImageValidationError("IMAGE_NOT_FOUND", f"Image file not found: {path.name}")

    raw_bytes = path.read_bytes()
    if len(raw_bytes) == 0 or len(raw_bytes) > MAX_IMAGE_BYTES:
        raise ImageValidationError(
            "IMAGE_SIZE_INVALID",
            f"Image byte size {len(raw_bytes)} outside (0, {MAX_IMAGE_BYTES}]",
        )

    sha256 = hashlib.sha256(raw_bytes).hexdigest()

    try:
        with Image.open(path) as img:
            img.verify()
        with Image.open(path) as img2:
            width, height = img2.size
            if width < MIN_IMAGE_DIMENSION or height < MIN_IMAGE_DIMENSION:
                raise ImageValidationError(
                    "IMAGE_DIMENSIONS_TOO_SMALL",
                    f"Image dimensions {width}x{height} below minimum {MIN_IMAGE_DIMENSION}px",
                )
            if width * height > MAX_IMAGE_PIXELS:
                raise ImageValidationError(
                    "IMAGE_PIXELS_EXCEEDED",
                    f"Image pixel count {width * height} exceeds {MAX_IMAGE_PIXELS}",
                )
            rgb = ImageOps.exif_transpose(img2).convert("RGB")
            rgb.load()
            return rgb, sha256
    except ImageValidationError:
        raise
    except Exception as exc:
        raise ImageValidationError("IMAGE_DECODE_FAILED", f"Failed to decode image: {exc}") from exc


def compute_image_phash(image: Image.Image) -> str:
    """Computes a 64-bit (16-hex-char) whole-image 2D DCT perceptual hash."""
    gray = image.convert("L").resize((32, 32), Image.Resampling.LANCZOS)
    pixels = np.asarray(gray, dtype=np.float64)
    dct_coeffs = dctn(pixels, type=2, norm="ortho")
    low_freq = dct_coeffs[:8, :8].flatten()
    ac_coeffs = low_freq[1:]
    median = float(np.median(ac_coeffs))

    bits = [0] + [1 if float(val) > median else 0 for val in ac_coeffs]
    hex_chars = []
    for idx in range(0, 64, 4):
        nibble = (bits[idx] << 3) | (bits[idx + 1] << 2) | (bits[idx + 2] << 1) | bits[idx + 3]
        hex_chars.append(f"{nibble:x}")
    return "".join(hex_chars)


def hamming_distance_hex(hash_a: str, hash_b: str) -> int:
    """Returns Hamming distance between two 16-char 64-bit hex hashes."""
    if len(hash_a) != 16 or len(hash_b) != 16:
        return 64
    try:
        xor_val = int(hash_a, 16) ^ int(hash_b, 16)
    except ValueError:
        return 64
    return xor_val.bit_count()


def phash_similarity(distance: int) -> float:
    clamped = max(0, min(64, distance))
    return round(1.0 - clamped / 64.0, 4)
