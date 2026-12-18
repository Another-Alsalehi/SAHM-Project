#!/usr/bin/env python3
"""Generate placeholder app icons so `expo prebuild` can run.

The consolidated handoff dump deliberately excluded binary assets, which left
apps/mobile/app.config.ts pointing at icon files that do not exist and made
prebuild fail before it reached any native configuration. These are plain
geometric placeholders standing in for the real brand assets: a white arrow
(سهم) on the brand crimson already used for the adaptive-icon background.

Replace them with the team's real artwork; nothing depends on these pixels.

    python3 tools/generate-placeholder-icons.py
"""
from __future__ import annotations

import struct
import zlib
from pathlib import Path

SIZE = 1024
BRAND = (0xC8, 0x32, 0x5A, 0xFF)
WHITE = (0xFF, 0xFF, 0xFF, 0xFF)
CLEAR = (0x00, 0x00, 0x00, 0x00)

OUT_DIR = Path(__file__).resolve().parent.parent / "apps" / "mobile" / "assets"


def write_png(path: Path, pixels: list[list[tuple[int, int, int, int]]]) -> None:
    height = len(pixels)
    width = len(pixels[0])
    raw = bytearray()
    for row in pixels:
        raw.append(0)  # filter type 0 (None)
        for r, g, b, a in row:
            raw += bytes((r, g, b, a))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(raw), 9))
    png += chunk(b"IEND", b"")
    path.write_bytes(png)


def arrow_mask(size: int, scale: float) -> list[list[bool]]:
    """An upward arrow centred in the canvas, drawn at `scale` of the full size."""
    centre = size / 2
    span = size * scale
    top = centre - span / 2
    bottom = centre + span / 2

    shaft_half = span * 0.085
    head_half = span * 0.30
    head_base = top + span * 0.46

    mask = [[False] * size for _ in range(size)]
    for y in range(size):
        py = y + 0.5
        for x in range(size):
            px = x + 0.5
            inside = False
            if top <= py <= head_base:
                # Triangular head: half-width grows linearly from the apex.
                t = (py - top) / (head_base - top)
                if abs(px - centre) <= head_half * t:
                    inside = True
            if head_base <= py <= bottom and abs(px - centre) <= shaft_half:
                inside = True
            mask[y][x] = inside
    return mask


def render(background: tuple[int, int, int, int], scale: float) -> list[list[tuple[int, int, int, int]]]:
    mask = arrow_mask(SIZE, scale)
    return [[WHITE if mask[y][x] else background for x in range(SIZE)] for y in range(SIZE)]


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    # Full-bleed launcher icon.
    write_png(OUT_DIR / "icon.png", render(BRAND, 0.62))
    # Adaptive foreground: transparent, and kept inside Android's ~66% safe zone.
    write_png(OUT_DIR / "adaptive-icon.png", render(CLEAR, 0.42))
    for name in ("icon.png", "adaptive-icon.png"):
        print(f"wrote {OUT_DIR / name} ({(OUT_DIR / name).stat().st_size} bytes)")


if __name__ == "__main__":
    main()
