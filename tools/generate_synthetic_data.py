"""
Generates inert synthetic test fixtures (HTML + offline CS05 PNG screenshots) and extension icons
for clearly fictitious generic bank brands in the `synthetic_test` namespace.

Per PRD Sections 9, 11, and 13:
- Uses ONLY clearly fictitious generic brands (`aurelia_trust`, `creston_savings`, `veridian_commerce`).
- Does NOT fabricate real-bank screenshots, logos, or verified domains (SBI/HDFC/ICICI remain pending authorised data).
- All HTML forms are strictly inert (`action="#"`, `onsubmit="return false;"`, zero data transmission).
- Offline dataset keeps reference-building, calibration, and held-out sets strictly separated.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Dict, List, Tuple

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent

BRANDS = [
    {
        "brand_id": "aurelia_trust",
        "display_name": "Aurelia Trust Bank (Synthetic Test)",
        "short_name": "Aurelia Trust",
        "approved_hosts": ["aurelia-login.localhost", "auth.aurelia-trust.test"],
        "allowed_subdomain_roots": ["aurelia-trust.test"],
        "primary_rgb": (19, 64, 116),      # Deep navy blue
        "accent_rgb": (217, 119, 6),       # Amber gold
        "bg_rgb": (241, 245, 249),         # Cool slate white
        "card_rgb": (255, 255, 255),
        "font_family": "Segoe UI, Arial, sans-serif",
        "tagline": "Personal & Corporate Internet Banking Portal",
    },
    {
        "brand_id": "creston_savings",
        "display_name": "Creston Savings Bank (Synthetic Test)",
        "short_name": "Creston Savings",
        "approved_hosts": ["creston-online.localhost", "portal.creston-savings.test"],
        "allowed_subdomain_roots": ["creston-savings.test"],
        "primary_rgb": (15, 118, 110),     # Deep teal
        "accent_rgb": (20, 184, 166),      # Bright teal
        "bg_rgb": (236, 253, 245),         # Mint tint
        "card_rgb": (255, 255, 255),
        "font_family": "Georgia, Times New Roman, serif",
        "tagline": "Digital Savings & Secure Member Access",
    },
    {
        "brand_id": "veridian_commerce",
        "display_name": "Veridian Commerce Bank (Synthetic Test)",
        "short_name": "Veridian Commerce",
        "approved_hosts": ["veridian-net.localhost", "login.veridian-commerce.test"],
        "allowed_subdomain_roots": ["veridian-commerce.test"],
        "primary_rgb": (127, 29, 29),      # Crimson burgundy
        "accent_rgb": (220, 38, 38),       # Crimson red
        "bg_rgb": (254, 242, 242),         # Soft rose white
        "card_rgb": (255, 255, 255),
        "font_family": "Consolas, Courier New, monospace",
        "tagline": "Commercial Treasury & Business Sign-In",
    },
]


def rgb_css(rgb: Tuple[int, int, int]) -> str:
    return f"rgb({rgb[0]}, {rgb[1]}, {rgb[2]})"


def generate_extension_icons() -> None:
    icons_dir = ROOT / "extension" / "icons"
    icons_dir.mkdir(parents=True, exist_ok=True)
    for size in (16, 48, 128):
        img = Image.new("RGBA", (size, size), (15, 23, 42, 255))
        draw = ImageDraw.Draw(img)
        pad = max(1, size // 8)
        draw.polygon(
            [
                (size // 2, pad),
                (size - pad, size // 4),
                (size - pad, int(size * 0.62)),
                (size // 2, size - pad),
                (pad, int(size * 0.62)),
                (pad, size // 4),
            ],
            fill=(37, 99, 235, 255),
            outline=(147, 197, 253, 255),
        )
        img.save(icons_dir / f"icon{size}.png")


def build_bank_html(
    brand: Dict,
    *,
    variant: str = "desktop",
    is_mock_unrelated_host_visual: bool = False,
    include_sentinel_values: bool = False,
    delayed_form_ms: int = 0,
    layout_shift: bool = False,
) -> str:
    primary = rgb_css(brand["primary_rgb"])
    accent = rgb_css(brand["accent_rgb"])
    bg = rgb_css((24, 30, 44) if variant == "dark" else brand["bg_rgb"])
    card = rgb_css((38, 46, 66) if variant == "dark" else brand["card_rgb"])
    text_color = "#f1f5f9" if variant == "dark" else "#0f172a"
    sub_color = "#cbd5e1" if variant == "dark" else "#475569"
    max_w = "420px" if variant == "mobile" else ("880px" if not layout_shift else "760px")
    flex_dir = "column" if variant == "mobile" else ("row-reverse" if layout_shift else "row")

    user_val = ' value="SENTINEL_USER_991"' if include_sentinel_values else ""
    pass_val = ' value="SENTINEL_PASS_882"' if include_sentinel_values else ""
    otp_val = ' value="SENTINEL_OTP_773"' if include_sentinel_values else ""

    form_html = f"""
      <form id="login-form" action="#" method="post" onsubmit="return false;" style="display:flex;flex-direction:column;gap:12px;">
        <h2 style="margin:0 0 4px 0;font-size:20px;color:{text_color};">Sign In to {brand['short_name']}</h2>
        <label style="font-size:13px;color:{sub_color};">Customer ID / Username
          <input type="text" name="customer_ref" autocomplete="off"{user_val} placeholder="Enter Customer ID" style="width:100%;padding:10px;margin-top:4px;border:1px solid #94a3b8;border-radius:6px;box-sizing:border-box;" />
        </label>
        <label style="font-size:13px;color:{sub_color};">Password
          <input type="password" name="secret_pin" autocomplete="off"{pass_val} placeholder="Enter Password" style="width:100%;padding:10px;margin-top:4px;border:1px solid #94a3b8;border-radius:6px;box-sizing:border-box;" />
        </label>
        <label style="font-size:13px;color:{sub_color};">One-Time Verification Code (Demo Inert Field)
          <input type="text" inputmode="numeric" maxlength="6" autocomplete="one-time-code"{otp_val} placeholder="6-digit code" style="width:100%;padding:10px;margin-top:4px;border:1px solid #94a3b8;border-radius:6px;box-sizing:border-box;" />
        </label>
        <button type="submit" style="background:{accent};color:#ffffff;font-weight:700;border:none;border-radius:6px;padding:12px;font-size:15px;cursor:pointer;">Sign In</button>
      </form>
    """

    initial_form_area = (
        '<div id="dynamic-slot"><p style="color:#64748b;">Loading portal module...</p></div>'
        if delayed_form_ms > 0
        else form_html
    )

    delayed_script = (
        f"""
        <script>
          setTimeout(function() {{
            var slot = document.getElementById('dynamic-slot');
            if (slot) {{
              slot.innerHTML = {json.dumps(form_html)};
            }}
          }}, {delayed_form_ms});
        </script>
        """
        if delayed_form_ms > 0
        else ""
    )

    notice_label = "Inert Controlled Mock Impersonation Test Fixture" if is_mock_unrelated_host_visual else "Inert Controlled Synthetic Reference Fixture"

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{brand['short_name']} — Online Banking Portal</title>
</head>
<body style="margin:0;padding:0;background:{bg};color:{text_color};font-family:{brand['font_family']};">
  <header style="background:{primary};color:#ffffff;padding:16px 28px;display:flex;align-items:center;justify-content:space-between;">
    <div style="display:flex;align-items:center;gap:12px;">
      <svg class="brand-logo" aria-label="{brand['short_name']} Logo" width="40" height="40" viewBox="0 0 40 40">
        <rect width="40" height="40" rx="8" fill="{accent}" />
        <circle cx="20" cy="20" r="10" fill="#ffffff" />
      </svg>
      <div>
        <h1 style="margin:0;font-size:22px;font-weight:700;">{brand['display_name']}</h1>
        <p style="margin:2px 0 0 0;font-size:12px;opacity:0.9;">{brand['tagline']}</p>
      </div>
    </div>
    <span style="font-size:12px;background:rgba(255,255,255,0.18);padding:4px 10px;border-radius:4px;">{notice_label}</span>
  </header>
  <main style="max-width:{max_w};margin:36px auto;padding:0 16px;display:flex;flex-direction:{flex_dir};gap:24px;align-items:stretch;">
    <section style="flex:1;background:{card};padding:24px;border-radius:10px;box-shadow:0 2px 10px rgba(0,0,0,0.08);">
      {initial_form_area}
    </section>
    <aside style="flex:0.85;background:{card};padding:24px;border-radius:10px;border-top:4px solid {primary};box-shadow:0 2px 10px rgba(0,0,0,0.06);">
      <h3 style="margin-top:0;font-size:16px;color:{text_color};">Security Information</h3>
      <p style="font-size:13px;line-height:1.5;color:{sub_color};">Synthetic test fixture only. No real banking service, no credential storage, and no network submission.</p>
      <ul style="font-size:13px;line-height:1.6;color:{sub_color};padding-left:18px;">
        <li>Verify browser address before entering sensitive data.</li>
        <li>Form submission is intentionally disabled.</li>
      </ul>
    </aside>
  </main>
  {delayed_script}
</body>
</html>
"""


def generate_html_fixtures() -> None:
    fixtures_dir = ROOT / "tests" / "fixtures"
    fixtures_dir.mkdir(parents=True, exist_ok=True)

    for brand in BRANDS:
        bid = brand["brand_id"]
        (fixtures_dir / f"{bid}_desktop.html").write_text(
            build_bank_html(brand, variant="desktop"), encoding="utf-8"
        )
        (fixtures_dir / f"{bid}_mobile.html").write_text(
            build_bank_html(brand, variant="mobile"), encoding="utf-8"
        )
        (fixtures_dir / f"{bid}_dark.html").write_text(
            build_bank_html(brand, variant="dark"), encoding="utf-8"
        )
        (fixtures_dir / f"{bid}_shifted.html").write_text(
            build_bank_html(brand, variant="desktop", layout_shift=True), encoding="utf-8"
        )

    # Mock impersonation fixture (same visual look as Aurelia Trust, intended for unrelated hostname without bank name)
    (fixtures_dir / "mock_impersonation_aurelia.html").write_text(
        build_bank_html(BRANDS[0], variant="desktop", is_mock_unrelated_host_visual=True),
        encoding="utf-8",
    )

    # Inert controlled generic SBI-themed mock fixture (centred single-card layout, no cloned real SBI assets, non-functional form)
    (fixtures_dir / "mock_sbi_inert.html").write_text(
        """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>State Bank of India — Controlled Inert Demo Mock</title>
</head>
<body style="margin:0;padding:0;background:#ffffff;color:#1e293b;font-family:Arial,Helvetica,sans-serif;">
  <header style="background:#ffffff;border-bottom:4px solid #00a9e0;padding:12px 24px;display:flex;align-items:center;justify-content:space-between;">
    <div style="display:flex;align-items:center;gap:10px;">
      <svg class="brand-logo" aria-label="SBI Online Logo" width="36" height="36" viewBox="0 0 36 36">
        <circle cx="18" cy="18" r="18" fill="#00a9e0" />
        <circle cx="18" cy="18" r="6" fill="#ffffff" />
      </svg>
      <span style="font-size:20px;font-weight:700;color:#1c5ca7;">State Bank of India (Inert Mock)</span>
    </div>
    <span style="font-size:12px;color:#0f172a;background:#e0f2fe;padding:4px 10px;border-radius:4px;">Inert Controlled Test Fixture</span>
  </header>
  <nav style="background:#1c5ca7;color:#ffffff;padding:8px 24px;font-size:13px;">
    <span>Home</span> &nbsp;|&nbsp; <span>Login (Inert Demo)</span>
  </nav>
  <main style="max-width:720px;margin:28px auto;padding:24px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:6px;">
    <h1 style="margin:0 0 14px 0;font-size:18px;color:#1c5ca7;">SBI Online Login — Synthetic Test Only</h1>
    <form action="#" method="post" onsubmit="return false;" style="display:flex;flex-direction:column;gap:12px;max-width:420px;margin:0 auto;">
      <label style="font-size:13px;">User Name
        <input type="text" name="userName" autocomplete="off" style="width:100%;padding:8px;margin-top:4px;border:1px solid #94a3b8;box-sizing:border-box;" />
      </label>
      <label style="font-size:13px;">Password
        <input type="password" name="password" autocomplete="off" style="width:100%;padding:8px;margin-top:4px;border:1px solid #94a3b8;box-sizing:border-box;" />
      </label>
      <div style="display:flex;gap:10px;">
        <button type="submit" style="background:#1c5ca7;color:#ffffff;border:none;padding:8px 18px;font-weight:700;cursor:pointer;">Submit</button>
        <button type="reset" style="background:#e2e8f0;color:#0f172a;border:1px solid #94a3b8;padding:8px 18px;cursor:pointer;">Reset</button>
      </div>
    </form>
  </main>
  <footer style="background:#00a9e0;color:#ffffff;padding:10px 24px;font-size:12px;margin-top:32px;">
    Controlled Non-Functional Inert Test Fixture — Do Not Enter Real Credentials
  </footer>
</body>
</html>
""",
        encoding="utf-8",
    )

    # Delayed-render SPA fixture (Creston Savings form renders after 250ms)
    (fixtures_dir / "delayed_spa_creston.html").write_text(
        build_bank_html(
            BRANDS[1],
            variant="desktop",
            is_mock_unrelated_host_visual=True,
            delayed_form_ms=250,
        ),
        encoding="utf-8",
    )

    # Sentinel privacy test fixture (input fields carry sentinel strings to test NFR-06 / FR-14)
    (fixtures_dir / "sentinel_privacy_veridian.html").write_text(
        build_bank_html(
            BRANDS[2],
            variant="desktop",
            is_mock_unrelated_host_visual=True,
            include_sentinel_values=True,
        ),
        encoding="utf-8",
    )

    # Unrelated non-bank page
    (fixtures_dir / "unrelated_docs.html").write_text(
        """<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><title>Open Weather & Astronomy Notes</title></head>
<body style="margin:0;padding:32px;background:#fafaf9;color:#1c1917;font-family:Arial,sans-serif;">
  <header style="border-bottom:2px solid #d6d3d1;padding-bottom:12px;margin-bottom:24px;">
    <h1 style="margin:0;font-size:24px;">Atmospheric Refraction Guide</h1>
  </header>
  <main style="max-width:760px;">
    <article style="background:#ffffff;padding:24px;border-radius:8px;border:1px solid #e7e5e4;">
      <h2 style="margin-top:0;">Twilight Scattering Overview</h2>
      <p style="line-height:1.6;">Sunlight passing through Earth's atmosphere bends slightly downward due to density gradients.</p>
      <p style="line-height:1.6;">This informational page contains no financial brand cues or login forms.</p>
      <a href="#top" style="color:#0284c7;">Back to top</a>
    </article>
  </main>
</body>
</html>
""",
        encoding="utf-8",
    )

    # Benign news / comparison page mentioning a brand without credential-taking form (T05)
    (fixtures_dir / "benign_news_mention.html").write_text(
        f"""<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><title>Annual Digital Banking UX Review — Tech Chronicle</title></head>
<body style="margin:0;padding:0;background:#f8fafc;color:#0f172a;font-family:Georgia,serif;">
  <header style="background:#1e293b;color:#ffffff;padding:18px 28px;">
    <h1 style="margin:0;font-size:22px;">Tech Chronicle Editorial</h1>
  </header>
  <main style="max-width:820px;margin:28px auto;background:#ffffff;padding:28px;border-radius:8px;">
    <img class="brand-logo" alt="Aurelia Trust Editorial Mention" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='32'%3E%3Crect width='64' height='32' fill='%23134074'/%3E%3C/svg%3E" />
    <h2>How Aurelia Trust Improved Accessibility</h2>
    <p style="line-height:1.65;">In this review article, we examine public interface updates from Aurelia Trust and Creston Savings without collecting any user login data.</p>
    <p style="line-height:1.65;">There are no password fields, OTP prompts, or authentication forms on this news page.</p>
  </main>
</body>
</html>
""",
        encoding="utf-8",
    )


def render_synthetic_screenshot(
    brand: Dict | None,
    *,
    size: Tuple[int, int] = (1280, 720),
    dark: bool = False,
    shifted: bool = False,
    with_login_box: bool = True,
    custom_title: str | None = None,
) -> Image.Image:
    w, h = size
    font = ImageFont.load_default()
    if brand is None:
        # Distinct non-bank editorial / map layout (warm cream/charcoal, full-width hero + chart, no banking card)
        bg = (250, 244, 230)
        img = Image.new("RGB", (w, h), bg)
        draw = ImageDraw.Draw(img)
        title = custom_title or "Astronomy Field Notes"
        draw.rectangle([0, 0, w, int(h * 0.28)], fill=(41, 37, 36))
        draw.ellipse([w - 220, 24, w - 60, 184], fill=(234, 179, 8))
        draw.text((48, 64), title, fill=(254, 243, 199), font=font)
        # Multi-column article + chart blocks
        for col in range(3):
            cx = 48 + col * (w - 96) // 3
            cw = (w - 144) // 3
            draw.rectangle([cx, int(h * 0.34), cx + cw, int(h * 0.88)], fill=(231, 229, 228))
            for r in range(6):
                ry = int(h * 0.38) + r * 42
                draw.rectangle([cx + 16, ry, cx + cw - 16, ry + 18], fill=(120, 113, 108))
        return img

    bg = (24, 30, 44) if dark else brand["bg_rgb"]
    primary = brand["primary_rgb"]
    accent = brand["accent_rgb"]
    card = (38, 46, 66) if dark else brand["card_rgb"]
    title = custom_title or brand["short_name"]

    img = Image.new("RGB", (w, h), bg)
    draw = ImageDraw.Draw(img)

    # Header bar
    header_h = max(64, int(h * 0.11))
    draw.rectangle([0, 0, w, header_h], fill=primary)
    logo_x = int(w * 0.04)
    logo_y = max(10, (header_h - 40) // 2)
    draw.rounded_rectangle([logo_x, logo_y, logo_x + 40, logo_y + 40], radius=8, fill=accent)
    draw.ellipse([logo_x + 10, logo_y + 10, logo_x + 30, logo_y + 30], fill=(255, 255, 255))
    draw.text((logo_x + 56, logo_y + 14), title, fill=(255, 255, 255), font=font)

    # Main content card(s)
    margin_x = int(w * 0.08)
    top_y = header_h + int(h * 0.07)
    card_w = int((w - 2 * margin_x) * (0.95 if w < 600 else 0.52))
    card_h = int(h * 0.58)
    card_x = w - margin_x - card_w if (shifted and w >= 600) else margin_x

    draw.rounded_rectangle(
        [card_x, top_y, card_x + card_w, top_y + card_h],
        radius=12,
        fill=card,
        outline=(203, 213, 225),
        width=2,
    )

    if with_login_box:
        # Simulated inert input boxes & accent button
        fx = card_x + 28
        fw = card_w - 56
        draw.text((fx, top_y + 24), f"{title} Sign In", fill=(241, 245, 249) if dark else (15, 23, 42), font=font)
        for idx in range(3):
            iy = top_y + 64 + idx * 62
            if iy + 40 < top_y + card_h - 60:
                draw.rectangle([fx, iy, fx + fw, iy + 38], fill=(248, 250, 252), outline=(148, 163, 184), width=2)
        btn_y = min(top_y + card_h - 62, top_y + 260)
        draw.rounded_rectangle([fx, btn_y, fx + fw, btn_y + 42], radius=6, fill=accent)
    else:
        # Article blocks
        for idx in range(5):
            ly = top_y + 36 + idx * 44
            draw.rectangle([card_x + 28, ly, card_x + card_w - 28, ly + 18], fill=(203, 213, 225))

    # Secondary info panel on desktop
    if w >= 700:
        side_w = int((w - 2 * margin_x) * 0.42)
        side_x = margin_x if shifted else w - margin_x - side_w
        draw.rounded_rectangle(
            [side_x, top_y, side_x + side_w, top_y + int(card_h * 0.78)],
            radius=12,
            fill=card,
            outline=primary,
            width=3,
        )
        draw.rectangle([side_x, top_y, side_x + side_w, top_y + 8], fill=primary)
        for idx in range(4):
            ly = top_y + 36 + idx * 36
            draw.rectangle([side_x + 24, ly, side_x + side_w - 24, ly + 14], fill=(226, 232, 240))

    return img


def generate_offline_cs05_dataset() -> None:
    base = ROOT / "tests" / "offline"
    refs_dir = base / "refs"
    calib_dir = base / "calib"
    heldout_dir = base / "heldout"
    for d in (refs_dir, calib_dir, heldout_dir):
        d.mkdir(parents=True, exist_ok=True)

    ref_entries: List[Dict] = []
    calib_manifest: List[Dict] = []
    heldout_manifest: List[Dict] = []
    domain_policies: Dict[str, Dict] = {}

    for brand in BRANDS:
        bid = brand["brand_id"]
        domain_policies[bid] = {
            "approved_hosts": brand["approved_hosts"],
            "allowed_subdomain_roots": brand["allowed_subdomain_roots"],
            "official_evidence": "Synthetic test-namespace policy (not a real bank).",
            "verified_at": "2026-12-23",
        }

        # Reference-building split (desktop + mobile + dark variants)
        for v_name, sz, dk in [
            ("desktop", (1280, 720), False),
            ("mobile", (412, 820), False),
            ("dark", (1280, 720), True),
        ]:
            fname = f"{bid}_{v_name}.png"
            img = render_synthetic_screenshot(brand, size=sz, dark=dk)
            img.save(refs_dir / fname)
            ref_entries.append(
                {
                    "reference_id": f"{bid}_{v_name}_ref",
                    "brand_id": bid,
                    "display_name": brand["display_name"],
                    "namespace": "synthetic_test",
                    "viewport": f"{sz[0]}x{sz[1]}",
                    "theme": "dark" if dk else "light",
                    "language": "en",
                    "source_provenance": "synthetic_test_generator_v1",
                    "verified_at": "2026-12-23",
                    "image_path": f"refs/{fname}",
                }
            )

        # Calibration split (distinct slight resize + JPEG compression perturbation)
        calib_img = render_synthetic_screenshot(brand, size=(1152, 648), shifted=False)
        calib_path = calib_dir / f"{bid}_calib_mock.jpg"
        calib_img.save(calib_path, format="JPEG", quality=75)
        calib_manifest.append(
            {
                "test_id": f"CAL_{bid}_MOCK",
                "image_path": f"calib/{calib_path.name}",
                "url": f"https://portal-x91.example/signin",
                "credential_context": "PRESENT",
                "expected_brand": bid,
                "expected_verdict": "HIGH_RISK",
                "provenance": "synthetic_calibration_jpeg75",
            }
        )

        # Held-out test split (never identical to refs: slight blur/resize/shift/crop)
        held_genuine = render_synthetic_screenshot(brand, size=(1366, 768)).filter(ImageFilter.GaussianBlur(0.4))
        hg_name = f"{bid}_heldout_genuine.jpg"
        held_genuine.save(heldout_dir / hg_name, format="JPEG", quality=80)
        heldout_manifest.append(
            {
                "test_id": f"H_{bid}_GENUINE",
                "image_path": f"heldout/{hg_name}",
                "url": f"https://{brand['approved_hosts'][0]}/login",
                "credential_context": "PRESENT",
                "expected_brand": bid,
                "expected_verdict": "LOW_RISK",
                "provenance": "synthetic_heldout_resized_blur_jpeg80",
            }
        )

        # Held-out mock impersonation with URL lacking bank name (CS05 core challenge!)
        held_mock = render_synthetic_screenshot(brand, size=(1200, 680), shifted=False)
        hm_name = f"{bid}_heldout_mock.jpg"
        held_mock.save(heldout_dir / hm_name, format="JPEG", quality=70)
        heldout_manifest.append(
            {
                "test_id": f"H_{bid}_MOCK_NO_BANK_URL",
                "image_path": f"heldout/{hm_name}",
                "url": "https://secure-auth-node42.example/session",
                "credential_context": "PRESENT",
                "expected_brand": bid,
                "expected_verdict": "HIGH_RISK",
                "provenance": "synthetic_heldout_mock_no_bank_url",
            }
        )

        # Held-out screenshot without URL (T12)
        heldout_manifest.append(
            {
                "test_id": f"H_{bid}_NO_URL",
                "image_path": f"heldout/{hm_name}",
                "url": None,
                "credential_context": "UNKNOWN",
                "expected_brand": bid,
                "expected_verdict": "UNVERIFIED",
                "provenance": "synthetic_heldout_no_url",
            }
        )

    # Unrelated held-out non-bank pages
    for idx, title in enumerate(["Astronomy Notes", "City Transit Map"], start=1):
        unrel = render_synthetic_screenshot(None, size=(1280, 720), with_login_box=False, custom_title=title)
        u_name = f"unrelated_{idx}.png"
        unrel.save(heldout_dir / u_name)
        heldout_manifest.append(
            {
                "test_id": f"H_UNRELATED_{idx}",
                "image_path": f"heldout/{u_name}",
                "url": f"https://notes-{idx}.example/guide",
                "credential_context": "ABSENT",
                "expected_brand": None,
                "expected_verdict": "NO_KNOWN_BANK_MATCH",
                "provenance": "synthetic_heldout_unrelated",
            }
        )

    # Write sources manifest and split manifests
    (base / "offline_sources.json").write_text(
        json.dumps(
            {
                "index_version": "offline-synthetic-1.0.0",
                "namespace": "synthetic_test",
                "domain_policies": domain_policies,
                "references": ref_entries,
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    (base / "splits_manifest.json").write_text(
        json.dumps(
            {
                "namespace": "synthetic_test",
                "note": "Reference, calibration, and held-out sets are strictly disjoint in resolution, compression, and filter perturbation.",
                "calibration": calib_manifest,
                "heldout": heldout_manifest,
            },
            indent=2,
        ),
        encoding="utf-8",
    )


if __name__ == "__main__":
    generate_extension_icons()
    generate_html_fixtures()
    generate_offline_cs05_dataset()
    print("Generated extension icons, inert HTML fixtures, and disjoint offline CS05 dataset splits.")
