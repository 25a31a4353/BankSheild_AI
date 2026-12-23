"""Offline whole-image visual similarity metrics (SSIM, colour histogram, spatial layout)."""

from __future__ import annotations

from typing import List

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter


def compute_ssim(img_a: Image.Image, img_b: Image.Image, size: tuple[int, int] = (256, 256)) -> float:
    """
    Computes documented Wang et al. (2004) Structural Similarity Index Measure (SSIM)
    on luminance-normalised resized grayscale images using an 11x11 Gaussian window (sigma=1.5).
    """
    a = np.asarray(img_a.convert("L").resize(size, Image.Resampling.BILINEAR), dtype=np.float64)
    b = np.asarray(img_b.convert("L").resize(size, Image.Resampling.BILINEAR), dtype=np.float64)

    c1 = (0.01 * 255.0) ** 2
    c2 = (0.03 * 255.0) ** 2

    mu1 = gaussian_filter(a, sigma=1.5, truncate=3.5)
    mu2 = gaussian_filter(b, sigma=1.5, truncate=3.5)

    mu1_sq = mu1 * mu1
    mu2_sq = mu2 * mu2
    mu1_mu2 = mu1 * mu2

    sigma1_sq = np.maximum(0.0, gaussian_filter(a * a, sigma=1.5, truncate=3.5) - mu1_sq)
    sigma2_sq = np.maximum(0.0, gaussian_filter(b * b, sigma=1.5, truncate=3.5) - mu2_sq)
    sigma12 = gaussian_filter(a * b, sigma=1.5, truncate=3.5) - mu1_mu2

    numerator = (2.0 * mu1_mu2 + c1) * (2.0 * sigma12 + c2)
    denominator = (mu1_sq + mu2_sq + c1) * (sigma1_sq + sigma2_sq + c2)
    ssim_map = numerator / np.where(denominator == 0.0, 1.0, denominator)
    score = float(np.mean(ssim_map))
    return round(max(0.0, min(1.0, score)), 4)


def compute_rgb_histogram(image: Image.Image) -> List[float]:
    """Computes a normalised 27-bin (3x3x3) RGB histogram."""
    arr = np.asarray(image.convert("RGB").resize((128, 128), Image.Resampling.BILINEAR), dtype=np.uint8)
    r_bin = np.minimum(2, (arr[:, :, 0].astype(np.int32) * 3) // 256)
    g_bin = np.minimum(2, (arr[:, :, 1].astype(np.int32) * 3) // 256)
    b_bin = np.minimum(2, (arr[:, :, 2].astype(np.int32) * 3) // 256)
    idx = r_bin * 9 + g_bin * 3 + b_bin
    counts = np.bincount(idx.ravel(), minlength=27).astype(np.float64)
    total = float(counts.sum())
    if total <= 0:
        return [0.0] * 27
    return [round(float(v / total), 6) for v in counts]


def histogram_intersection(hist_a: List[float], hist_b: List[float]) -> float:
    if len(hist_a) != len(hist_b) or not hist_a:
        return 0.0
    score = sum(min(a, b) for a, b in zip(hist_a, hist_b))
    return round(max(0.0, min(1.0, score)), 4)


def compute_spatial_signature(image: Image.Image) -> List[float]:
    """Computes a normalised 8x8 downsampled grayscale spatial descriptor."""
    small = image.convert("L").resize((8, 8), Image.Resampling.BILINEAR)
    arr = np.asarray(small, dtype=np.float64).ravel() / 255.0
    return [round(float(v), 5) for v in arr]


def cosine_similarity(vec_a: List[float], vec_b: List[float]) -> float:
    if len(vec_a) != len(vec_b) or not vec_a:
        return 0.0
    a = np.asarray(vec_a, dtype=np.float64)
    b = np.asarray(vec_b, dtype=np.float64)
    na = float(np.linalg.norm(a))
    nb = float(np.linalg.norm(b))
    if na <= 0.0 or nb <= 0.0:
        return 0.0
    val = float(np.dot(a, b) / (na * nb))
    return round(max(0.0, min(1.0, val)), 4)
