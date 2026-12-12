# /// script
# requires-python = ">=3.12"
# dependencies = ["pillow>=12.1"]
# ///
"""Render the listing icon of the Claude plugin from the Visivo brand mark.

The source is the 512 px mark the docs site uses. The script reads how much of
each pixel is the letter, scales that coverage, and paints the two brand colors
again on a full square. The result has no transparent corner, so a listing can
put its own mask on it.

Usage: uv run scripts/render_plugin_icon.py [SIZE]
"""

import sys
from pathlib import Path

from PIL import Image

REPO = Path(__file__).resolve().parents[1]
SOURCE = REPO / "mkdocs" / "assets" / "favicon_io" / "android-chrome-512x512.png"
TARGET = REPO / "claude-plugin" / ".claude-plugin" / "icon.png"
FIELD = (113, 59, 87)
LETTER = (250, 249, 247)
EDGE_GAIN = 2.0


def letter_coverage(mark):
    span = [letter - field for field, letter in zip(FIELD, LETTER)]
    length = sum(part * part for part in span)
    coverage = Image.new("F", mark.size)
    coverage.putdata(
        [
            (
                min(1.0, max(0.0, sum((c - f) * s for c, f, s in zip(pixel, FIELD, span)) / length))
                if pixel[3]
                else 0.0
            )
            for pixel in mark.get_flattened_data()
        ]
    )
    return coverage


def render(size):
    mark = Image.open(SOURCE).convert("RGBA")
    coverage = letter_coverage(mark).resize((size, size), Image.Resampling.LANCZOS)
    mask = coverage.point(lambda value: value * 255 * EDGE_GAIN + 127.5 * (1 - EDGE_GAIN))
    icon = Image.new("RGB", (size, size), FIELD)
    icon.paste(Image.new("RGB", (size, size), LETTER), mask=mask.convert("L"))
    return icon


if __name__ == "__main__":
    render(int(sys.argv[1]) if len(sys.argv) > 1 else 1024).save(TARGET, optimize=True)
    print(f"{TARGET.relative_to(REPO)}: {TARGET.stat().st_size} bytes")
