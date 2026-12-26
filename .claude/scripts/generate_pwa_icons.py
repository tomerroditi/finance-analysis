"""Generate the Oger logo and app icons (a hamster with stuffed cheeks).

The artwork lives here as SVG and is rendered with Playwright's Chromium,
so every raster icon comes from the same drawing. Writes the in-app logo,
the simplified favicon, the PWA manifest icons, the Apple touch icon and
the Windows ``icon.ico`` (macOS builds its ``.icns`` from the 512px PNG).

Usage::

    poetry run pip install pillow
    poetry run python .claude/scripts/generate_pwa_icons.py

Set ``PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`` if the bundled browser is missing.
"""

from __future__ import annotations

import io
import os
from pathlib import Path

from PIL import Image
from playwright.sync_api import Page, sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
PUBLIC_DIR = REPO_ROOT / "frontend" / "public"
ICONS_DIR = PUBLIC_DIR / "icons"

BG = "#0f172a"
FUR = "#f59e0b"
CHEEK = "#fef3c7"
PINK = "#fda4af"
NOSE = "#be123c"

_EARS = f"""<g fill="{FUR}"><circle cx="27" cy="27" r="12"/><circle cx="73" cy="27" r="12"/></g>
<g fill="{PINK}"><circle cx="27" cy="27" r="6"/><circle cx="73" cy="27" r="6"/></g>"""

_HEAD = (
    f'<path fill="{FUR}" d="M50 20C72 20 80 37 80 50C92 56 91 84 66 84C60 84 55 86 50 86'
    'C45 86 40 84 34 84C9 84 8 56 20 50C20 37 28 20 50 20Z"/>'
)

FACE = f"""{_EARS}
{_HEAD}
<g fill="{CHEEK}"><ellipse cx="31" cy="68" rx="17" ry="14"/><ellipse cx="69" cy="68" rx="17" ry="14"/><ellipse cx="50" cy="72" rx="11" ry="12"/></g>
<g fill="{BG}"><circle cx="38" cy="46" r="4.5"/><circle cx="62" cy="46" r="4.5"/></g>
<g fill="#fff"><circle cx="39.5" cy="44.5" r="1.4"/><circle cx="63.5" cy="44.5" r="1.4"/></g>
<path fill="{NOSE}" d="M45.5 57h9l-4.5 5z"/>
<path d="M50 62v4M50 66q-4 4-7 1M50 66q4 4 7 1" stroke="{BG}" stroke-width="2" fill="none" stroke-linecap="round"/>"""

# The browser tab is 16px: no mouth or glints, bigger eyes.
SMALL_FACE = f"""{_EARS}
{_HEAD}
<g fill="{CHEEK}"><ellipse cx="32" cy="68" rx="18" ry="15"/><ellipse cx="68" cy="68" rx="18" ry="15"/></g>
<g fill="{BG}"><circle cx="37" cy="47" r="7"/><circle cx="63" cy="47" r="7"/></g>"""


def _svg(face: str, *, radius: int = 22, scale: float = 1.0) -> str:
    """Wrap a face in its background square.

    Parameters
    ----------
    face : str
        SVG elements drawn on a 100x100 canvas.
    radius : int
        Corner radius of the background; 0 where the platform masks the icon.
    scale : float
        Size of the face around the canvas centre.

    Returns
    -------
    str
        A standalone SVG document.
    """
    offset = 50 * (1 - scale)
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">\n'
        f'<rect width="100" height="100" rx="{radius}" fill="{BG}"/>\n'
        f'<g transform="translate({offset:g} {offset:g}) scale({scale:g})">\n'
        f"{face}\n</g>\n</svg>\n"
    )


def _render(page: Page, svg: str, size: int) -> Image.Image:
    """Rasterise an SVG at ``size`` pixels square, keeping transparency.

    Parameters
    ----------
    page : Page
        Playwright page used as the renderer.
    svg : str
        The SVG document.
    size : int
        Edge length of the result in pixels.

    Returns
    -------
    Image.Image
        The rendered RGBA image.
    """
    page.set_viewport_size({"width": size, "height": size})
    page.set_content(
        "<style>html,body{margin:0}svg{display:block;width:100vw;height:100vh}</style>"
        + svg
    )
    return Image.open(io.BytesIO(page.screenshot(omit_background=True)))


def main() -> None:
    """Write every logo and icon file."""
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    (PUBLIC_DIR / "logo.svg").write_text(_svg(FACE), encoding="utf-8")
    (PUBLIC_DIR / "favicon.svg").write_text(_svg(SMALL_FACE), encoding="utf-8")

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH")
        )
        page = browser.new_page()
        for name, svg, size in (
            ("icon-192.png", _svg(FACE), 192),
            ("icon-512.png", _svg(FACE), 512),
            ("icon-512-maskable.png", _svg(FACE, radius=0, scale=0.8), 512),
            ("apple-touch-icon.png", _svg(FACE, radius=0, scale=0.92), 180),
        ):
            _render(page, svg, size).save(ICONS_DIR / name, optimize=True)

        ico_sizes = (16, 24, 32, 48, 64, 128, 256)
        frames = [
            _render(page, _svg(SMALL_FACE if size <= 32 else FACE), size)
            for size in ico_sizes
        ]
        frames[-1].save(
            REPO_ROOT / "icon.ico",
            sizes=[(size, size) for size in ico_sizes],
            append_images=frames[:-1],
        )
        browser.close()

    print(f"Wrote the logo and icons to {PUBLIC_DIR}")


if __name__ == "__main__":
    main()
