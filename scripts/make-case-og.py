#!/usr/bin/env python3
"""OG-картинки 1200×630 для примеров-кейсов (content/cases/*.json).

Запуск: python scripts/make-case-og.py   (Pillow)
Результат: public/og/case-<slug>.png — путь подставляет build-cases.py.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

REPO = Path(__file__).resolve().parent.parent
OUT = REPO / "public" / "og"
CASES = REPO / "content" / "cases"
FONT_BOLD = "C:/Windows/Fonts/segoeuib.ttf"
FONT_REGULAR = "C:/Windows/Fonts/segoeui.ttf"
FONT_SYMBOL = "C:/Windows/Fonts/seguisym.ttf"

W, H = 1200, 630

PALETTES = {
    "lime": {"bg": (23, 37, 32), "accent": (212, 252, 113), "paper": (246, 245, 238), "muted": (150, 168, 152), "glow": (46, 74, 52)},
    "violet": {"bg": (11, 11, 18), "accent": (141, 123, 255), "paper": (247, 245, 252), "muted": (182, 178, 200), "glow": (58, 46, 110)},
    "teal": {"bg": (11, 11, 18), "accent": (129, 201, 201), "paper": (247, 245, 252), "muted": (182, 178, 200), "glow": (26, 64, 64)},
    "peach": {"bg": (11, 11, 18), "accent": (255, 199, 138), "paper": (247, 245, 252), "muted": (182, 178, 200), "glow": (88, 58, 26)},
}


def glow(size, color, center, radius, base):
    small = Image.radial_gradient("L").resize((radius * 2, radius * 2), Image.BICUBIC)
    small = small.point(lambda v: max(0, 255 - v) // 3)
    mask = Image.new("L", size, 0)
    mask.paste(small, (center[0] - radius, center[1] - radius))
    canvas = Image.new("RGB", size, base)
    canvas.paste(Image.new("RGB", size, color), (0, 0), mask)
    return canvas


def fit_font(draw, lines, start, max_width, bold):
    font_path = FONT_BOLD if bold else FONT_REGULAR
    size = start
    while size > 28:
        font = ImageFont.truetype(font_path, size)
        if max(draw.textlength(line, font=font) for line in lines) <= max_width:
            return font
        size -= 4
    return ImageFont.truetype(font_path, 28)


def build(meta, filename=None):
    palette = PALETTES.get(meta.get("theme", "violet"), PALETTES["violet"])
    bg = palette["bg"]
    img = glow((W, H), palette["glow"], (960, 90), 720, bg)
    img = Image.blend(img, glow((W, H), palette["glow"], (120, 640), 620, bg), 0.55)
    draw = ImageDraw.Draw(img)

    draw.line([(72, 108), (72, 522)], fill=palette["accent"], width=3)

    eyebrow = ImageFont.truetype(FONT_BOLD, 19)
    kicker = f"NIA / {meta['section'].upper()} · ПРИМЕР"
    draw.text((112, 104), kicker, font=eyebrow, fill=palette["accent"])

    visual = meta["visual"]
    lines = [line for line in str(visual["wordmark"]).split("\n") if line.strip()]
    title_font = fit_font(draw, lines, 96, 700, bold=True)
    y = 156
    for line in lines:
        draw.text((108, y), line, font=title_font, fill=palette["paper"])
        y += int(title_font.size * 1.06)

    arrow = ImageFont.truetype(FONT_SYMBOL, 96)
    draw.text((790, 240), "↗", font=arrow, fill=palette["accent"])

    slogan = ImageFont.truetype(FONT_REGULAR, 30)
    draw.text((112, 402), str(visual["slogan"]), font=slogan, fill=palette["accent"])

    footer = ImageFont.truetype(FONT_REGULAR, 22)
    draw.text((112, 488), str(visual["meta"]), font=footer, fill=palette["muted"])

    domain = ImageFont.truetype(FONT_BOLD, 24)
    text_w = draw.textlength("narrativeintelligence.ru", font=domain)
    draw.text((W - 72 - text_w, 104), "narrativeintelligence.ru", font=domain, fill=palette["muted"])

    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / (filename or f"case-{meta['slug']}.png")
    img.save(path, "PNG", optimize=True)
    return path, os.path.getsize(path)


DEFAULTS = {
    "lime": {"kicker": "NIA / ПРИМЕР", "wordmark": "КЕЙС", "slogan": "Концепция растворённого бренда.", "meta": "DISSOLVED BRAND · NIA"},
    "violet": {"kicker": "NIA / ПРИМЕР", "wordmark": "КЕЙС", "slogan": "Смысловая архитектура и участие.", "meta": "NARRATIVE INTELLIGENCE AGENCY"},
    "teal": {"kicker": "NIA / ПРИМЕР", "wordmark": "АУДИТ", "slogan": "Narrative Audit: диагностика смыслов.", "meta": "NARRATIVE INTELLIGENCE AGENCY"},
    "peach": {"kicker": "NIA / ПРИМЕР", "wordmark": "КЕЙС", "slogan": "Практика NIA.", "meta": "NARRATIVE INTELLIGENCE AGENCY"},
}


def make_defaults() -> int:
    for theme, visual in DEFAULTS.items():
        meta = {"slug": theme, "section": "brand", "theme": theme, "visual": visual}
        out, size = build(meta, f"case-{theme}.png")
        print(f"{out.relative_to(REPO)}  {size // 1024} КБ")
    return 0


def main() -> int:
    if "--defaults" in sys.argv:
        return make_defaults()
    files = sorted(CASES.glob("*.json"))
    if not files:
        print("make-case-og: нет content/cases/*.json", file=sys.stderr)
        return 1
    for path in files:
        meta = json.loads(path.read_text(encoding="utf-8"))
        out, size = build(meta)
        print(f"{out.relative_to(REPO)}  {size // 1024} КБ")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
