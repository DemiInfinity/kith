#!/usr/bin/env python3
"""Puts a web screenshot and a desktop screenshot side by side (docs/desktop.md › Keeping parity).

    python3 desktop/tools/side_by_side.py web.png desktop.png out.png

Both are scaled to the same height; the desktop one has its macOS title bar trimmed so the two
line up. Needs Pillow.
"""
import sys
from PIL import Image, ImageDraw

web, desk, out = sys.argv[1:4]
a, b = Image.open(web).convert("RGB"), Image.open(desk).convert("RGB")
# The window capture includes the title bar (about 28 pt); the web capture doesn't.
title = round(b.height * 28 / (b.height / 2)) if b.height > a.height * 0.9 else 0
b = b.crop((0, min(title, 56), b.width, b.height))
h = min(a.height, b.height)
a = a.resize((round(a.width * h / a.height), h))
b = b.resize((round(b.width * h / b.height), h))
gap = 24
img = Image.new("RGB", (a.width + b.width + gap, h + 40), (20, 14, 16))
img.paste(a, (0, 40))
img.paste(b, (a.width + gap, 40))
d = ImageDraw.Draw(img)
d.text((12, 12), "web", fill=(228, 184, 236))
d.text((a.width + gap + 12, 12), "desktop (Slint)", fill=(228, 184, 236))
img.save(out)
print(f"wrote {out}")
