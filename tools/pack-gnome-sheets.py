#!/usr/bin/env python3
"""Pack each gnome's sprite sheets into one runtime art file.

Build-time tool: consumes the pristine delivered sheets in
gnomes/src/ (the slicer's JSONs give per-frame content bounds) and
writes gnomes/packed/gnomeN.png + gnomeN.json — one packed canvas
per personality with action rows in ACTIONS order (the loader's
row index IS the action index, matching src/creatures/gnomeBrain.js).

Uniform character scale is baked here instead of the runtime: the
delivered auxiliary sheets are not one scale (-5 hit-face ~2x,
most -3 ~2x, -4 ~1.2x; measured against each main sheet's walk
row via torso width, leg-band width and frame height — see
docs/superpowers/notes/art-pipeline-v1.4.md), so every auxiliary
frame is divided by its SHEET_SCALE factor before packing.

The extension reads gnomes/packed/ only. If art is re-delivered
into gnomes/src/, re-measure the scales, update SHEET_SCALE, and
rerun: python3 tools/pack-gnome-sheets.py
"""
import json
import subprocess
import sys
from pathlib import Path

from PIL import Image

SRC = Path(__file__).resolve().parent.parent / "gnomes" / "src"
OUT = Path(__file__).resolve().parent.parent / "gnomes" / "packed"

# Drawn character scale per sheet family, per personality
# (index 0..5 = gnome1..gnome6). Measured Dec 21 2026; the runtime
# divides nothing — this table is the single source of truth.
SHEET_SCALE = {
    "-2": [1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
    "-3": [1.0, 2.0, 1.0, 2.0, 2.0, 1.8],
    "-4": [1.2, 1.2, 1.2, 1.2, 1.2, 1.2],
    "-5": [2.3, 2.1, 2.0, 2.3, 2.1, 2.2],
}

# Per-row drawn-scale overrides: (suffix, source row) -> factor
# per personality (gnome1..gnome6). Rows absent here use the
# sheet-wide SHEET_SCALE. Measured Dec 21 2026: the -2 hang-on
# row is drawn oversized while its parachute row is true scale.
ROW_SCALE = {
    ("-2", 1): [1.15, 1.26, 1.29, 1.24, 1.39, 1.35],
}

# Packed row index = ACTIONS index. (suffix, src row) per action;
# None rows come from a sheet the personality may not have.
ROW_SOURCES = [
    ("", 0),    # 0 walk
    ("", 1),    # 1 shovel
    ("", 2),    # 2 umbrella
    ("", 3),    # 3 sleep
    ("-2", 0),  # 4 parachute
    ("-2", 1),  # 5 hang-on
    ("-4", 0),  # 6 sunglasses-walk
    ("-4", 1),  # 7 umbrella-walk
    ("-3", 0),  # 8 wind-walk
    ("-3", 0),  # 9 hat-sequence
    ("-3", 0),  # 10 kite
    ("-3", 0),  # 11 inside-out
    ("-4", 2),  # 12 snowball-throw
    ("-5", 0),  # 13 hit-face
]

MANDATORY = {"", "-2"}


def load_sheet(name, needed_frames):
    """Open a src sheet and its slice JSON; None when missing or
    structurally unusable (the plan's warn-and-omit path - a
    truncated or key-less JSON must degrade, never crash the run
    and take later personalities down with it)."""
    try:
        img = Image.open(SRC / f"{name}.png").convert("RGBA")
        cfg = json.loads((SRC / f"{name}.json").read_text())
        frames = cfg["frames"]
        if len(frames) < needed_frames:
            raise ValueError(f"{len(frames)} frames, needs {needed_frames}")
        for fr in frames[:needed_frames]:
            for k in ("x", "y", "w", "h"):
                if not isinstance(fr[k], int) or fr[k] < 0 or \
                        (k in ("w", "h") and fr[k] == 0):
                    raise ValueError(f"bad frame field {k}")
        return img, cfg
    except FileNotFoundError:
        return None
    except (ValueError, TypeError, KeyError, json.JSONDecodeError) as e:
        print(f"  WARNING: {name}: unusable ({e})", file=sys.stderr)
        return None


def frame_rect(cfg, row, f):
    """Content bounds of frame f in the sheet's row (4 columns)."""
    return cfg["frames"][row * 4 + f]


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for p in range(1, 7):
        sheets = {}
        for suffix in ["", "-2", "-3", "-4", "-5"]:
            # Frames this sheet must supply: 4 per row it feeds.
            needed = 4 * (4 if suffix == "" else
                          2 if suffix == "-2" else
                          3 if suffix == "-4" else 1)
            sheet = load_sheet(f"gnome{p}{suffix}", needed)
            if sheet is None:
                if suffix in MANDATORY:
                    print(f"gnome{p}: mandatory sheet {suffix or 'main'} "
                          "missing/unusable - personality skipped",
                          file=sys.stderr)
                    sheets = None
                    break
                print(f"gnome{p}: optional sheet {suffix} missing - "
                      "its rows are omitted")
            sheets[suffix] = sheet
        if sheets is None:
            continue

        # Collect present rows: rescaled frames, bottom-aligned.
        rows = []  # (actionIndex, [(img, w, h), ...])
        for a, (suffix, src_row) in enumerate(ROW_SOURCES):
            sheet = sheets.get(suffix)
            if sheet is None:
                continue
            img, cfg = sheet
            frames = []
            for f in range(4):
                fr = frame_rect(cfg, src_row, f)
                crop = img.crop((fr["x"], fr["y"],
                                 fr["x"] + fr["w"], fr["y"] + fr["h"]))
                if suffix:
                    factors = ROW_SCALE.get((suffix, src_row))
                    s = 1.0 / ((factors if factors
                                else SHEET_SCALE[suffix])[p - 1])
                    if abs(s - 1.0) > 1e-6:
                        crop = crop.resize(
                            (max(1, round(crop.width * s)),
                             max(1, round(crop.height * s))),
                            Image.LANCZOS)
                frames.append(crop)
            rows.append((a, frames))

        if not rows or rows[0][0] != 0:
            # Belt-and-braces: unreachable today (main is mandatory
            # and action 0 is its first row) but catches future
            # ROW_SOURCES edits that drop the walk row.
            sys.exit(f"gnome{p}: no walk row - cannot pack")

        # Layout: rows stacked in order; frames in each row packed
        # tightly left to right (bottom-aligned), the row's height
        # being its tallest frame. Rects are recorded, so nothing
        # downstream assumes column alignment.
        ys = []
        y = 0
        for _, frames in rows:
            ys.append(y)
            y += max(fr.height for fr in frames)
        canvas_w = max(
            sum(fr.width for fr in frames) for _, frames in rows)
        canvas = Image.new("RGBA", (canvas_w, y), (0, 0, 0, 0))
        rects = []
        for (a, frames), top in zip(rows, ys):
            x = 0
            row_h = max(fr.height for fr in frames)
            for fr in frames:
                canvas.paste(fr, (x, top + row_h - fr.height))
                rects.append({"x": x, "y": top + row_h - fr.height,
                              "w": fr.width, "h": fr.height})
                x += fr.width

        # Self-validate before writing.
        assert len(rects) == 4 * len(rows)
        for r in rects:
            assert r["w"] > 0 and r["h"] > 0
            assert r["x"] + r["w"] <= canvas_w
            assert r["y"] + r["h"] <= y

        canvas.save(OUT / f"gnome{p}.png")
        # Palette-quantize in place: the sheets are large RGBA
        # canvases a few colors strong, so pngquant cuts ~87% of
        # the file size with no visible loss (the runtime loads
        # at ~25% scale, bilinear - the dither noise that keeps
        # 32 colors smooth survives that as gradients). EGO sums
        # the zip's extracted file sizes and rejects over 5MB, so
        # this is mandatory, not cosmetic. Keep the FS dither:
        # no-dither banding partially survives the downscale and
        # compresses barely better than banded artifacts.
        subprocess.run(
            ["pngquant", "32", "--strip", "--force",
             "--output", str(OUT / f"gnome{p}.png"),
             str(OUT / f"gnome{p}.png")],
            check=True)
        out = {"canvas": {"w": canvas_w, "h": y},
               "rows": [a for a, _ in rows], "frames": rects}
        (OUT / f"gnome{p}.json").write_text(
            json.dumps(out, indent=2) + "\n")
        print(f"gnome{p}: rows "
              f"{','.join(str(a) for a, _ in rows)} "
              f"canvas {canvas_w}x{y}")


if __name__ == "__main__":
    main()
