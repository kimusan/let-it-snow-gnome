#!/usr/bin/env python3
"""Measure content bounds of every frame in the gnome sprite sheets.

Build-time tool: writes gnomes/src/gnomeN.json beside each sheet with
per-frame alpha content bounds (the grids are a loose layout; sheet
widths are not divisible by the column count, so frames are cut by
measured content, not grid arithmetic). The JSONs are committed;
the extension never runs Python.

Two sheet families: gnomeN.png is a 4x4 grid (rows = actions walk,
shovel, umbrella, sleep), gnomeN-2.png is a 4x2 grid (row 0 the
parachute cycle, row 1 the hang-on intensity sequence).

Three more families arrived with v1.4: gnomeN-3 is a single row of
4 (personality-specific hat/wind/umbrella/kite sequences),
gnomeN-4 is a 4x3 grid (sunglasses walk, umbrella walk, snowball
throw), gnomeN-5 is a single row of 4 (hit-in-the-face reaction).
"""

import json
import sys
from pathlib import Path

from PIL import Image

# (name, cols, rows)
SHEETS = [
    ("gnome1", 4, 4),
    ("gnome2", 4, 4),
    ("gnome3", 4, 4),
    ("gnome4", 4, 4),
    ("gnome5", 4, 4),
    ("gnome6", 4, 4),
    ("gnome1-2", 4, 2),
    ("gnome2-2", 4, 2),
    ("gnome3-2", 4, 2),
    ("gnome4-2", 4, 2),
    ("gnome5-2", 4, 2),
    ("gnome6-2", 4, 2),
    ("gnome1-3", 4, 1),
    ("gnome2-3", 4, 1),
    ("gnome3-3", 4, 1),
    ("gnome4-3", 4, 1),
    ("gnome5-3", 4, 1),
    ("gnome6-3", 4, 1),
    ("gnome1-4", 4, 3),
    ("gnome2-4", 4, 3),
    ("gnome3-4", 4, 3),
    ("gnome4-4", 4, 3),
    ("gnome5-4", 4, 3),
    ("gnome6-4", 4, 3),
    ("gnome1-5", 4, 1),
    ("gnome2-5", 4, 1),
    ("gnome3-5", 4, 1),
    ("gnome4-5", 4, 1),
    ("gnome5-5", 4, 1),
    ("gnome6-5", 4, 1),
]
ALPHA_THRESHOLD = 32


def content_bounds(img, x0, y0, x1, y1):
    """Tight bounds of pixels with alpha above threshold in the
    given half-open rectangle."""
    a = img.split()[3]
    left = right = top = bottom = None
    for y in range(y0, y1):
        row = a.crop((x0, y, x1, y + 1))
        if row.getextrema()[1] > ALPHA_THRESHOLD:
            if top is None:
                top = y
            bottom = y
    if top is None:
        return None
    for x in range(x0, x1):
        col = a.crop((x, top, x + 1, bottom + 1))
        if col.getextrema()[1] > ALPHA_THRESHOLD:
            if left is None:
                left = x
            right = x
    return left, top, right + 1 - left, bottom + 1 - top  # x, y, w, h


def main():
    root = Path(__file__).resolve().parent.parent / "gnomes" / "src"
    for name, cols, rows in SHEETS:
        img = Image.open(root / f"{name}.png").convert("RGBA")
        w, h = img.size
        frames = []
        for row in range(rows):
            for col in range(cols):
                # Cell scan range: integer pixel boundaries, the
                # last cell absorbs the fractional remainder.
                x0 = round(col * w / cols)
                x1 = round((col + 1) * w / cols)
                y0 = round(row * h / rows)
                y1 = round((row + 1) * h / rows)
                b = content_bounds(img, x0, y0, x1, y1)
                if b is None:
                    sys.exit(f"{name}: empty cell row={row} col={col}")
                x, y, fw, fh = b
                frames.append({"row": row, "col": col,
                               "x": x, "y": y, "w": fw, "h": fh})
        out = {"sheet": f"{name}.png", "cell": {"cols": cols, "rows": rows},
               "frames": frames}
        (root / f"{name}.json").write_text(json.dumps(out, indent=2) + "\n")
        sizes = [f["w"] for f in frames]
        print(f"{name}: {len(frames)} frames, w {min(sizes)}-{max(sizes)}, "
              f"h {min(f['h'] for f in frames)}-{max(f['h'] for f in frames)}")


if __name__ == "__main__":
    main()
