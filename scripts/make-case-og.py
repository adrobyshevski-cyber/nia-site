#!/usr/bin/env python3
"""OG-картинка 1200×630 для примера концепции «НА СЛЕДУЮЩИЙ».

Запуск: python scripts/make-case-og.py   (Pillow)
Результат: public/og/brand-na-sleduyushchiy.png
"""

import os

from PIL import Image, ImageDraw, ImageFont

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, "public", "og")
FONT_BOLD = "C:/Windows/Fonts/segoeuib.ttf"
FONT_REGULAR = "C:/Windows/Fonts/segoeui.ttf"
FONT_SYMBOL = "C:/Windows/Fonts/seguisym.ttf"

W, H = 1200, 630
BG = (23, 37, 32)
MINT = (212, 252, 113)
PAPER = (246, 245, 238)
MUTED = (150, 168, 152)


def glow(size, color, center, radius):
    small = Image.radial_gradient("L").resize((radius * 2, radius * 2), Image.BICUBIC)
    small = small.point(lambda v: max(0, 255 - v) // 3)
    mask = Image.new("L", size, 0)
    mask.paste(small, (center[0] - radius, center[1] - radius))
    canvas = Image.new("RGB", size, BG)
    canvas.paste(Image.new("RGB", size, color), (0, 0), mask)
    return canvas


def build():
    img = glow((W, H), (46, 74, 52), (960, 90), 720)
    img = Image.blend(img, glow((W, H), (28, 46, 38), (120, 640), 620), 0.55)
    draw = ImageDraw.Draw(img)

    draw.line([(72, 108), (72, 522)], fill=MINT, width=3)

    eyebrow = ImageFont.truetype(FONT_BOLD, 19)
    draw.text((112, 104), "NIA / DISSOLVED BRAND · ПРИМЕР КОНЦЕПЦИИ", font=eyebrow, fill=MINT)

    title = ImageFont.truetype(FONT_BOLD, 96)
    draw.text((108, 156), "НА", font=title, fill=PAPER)
    draw.text((108, 258), "СЛЕДУЮЩИЙ", font=title, fill=PAPER)

    arrow = ImageFont.truetype(FONT_SYMBOL, 96)
    draw.text((790, 240), "↗", font=arrow, fill=MINT)

    tagline = ImageFont.truetype(FONT_REGULAR, 30)
    draw.text((112, 382), "Постирал. Готов к следующему.", font=tagline, fill=MINT)

    footer = ImageFont.truetype(FONT_REGULAR, 24)
    draw.text((112, 488), "Стиральный порошок · микрокультура любительских команд", font=footer, fill=MUTED)

    domain = ImageFont.truetype(FONT_BOLD, 24)
    text_w = draw.textlength("narrativeintelligence.ru", font=domain)
    draw.text((W - 72 - text_w, 104), "narrativeintelligence.ru", font=domain, fill=MUTED)

    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, "brand-na-sleduyushchiy.png")
    img.save(path, "PNG", optimize=True)
    return path, os.path.getsize(path)


path, size = build()
print(f"{os.path.relpath(path, REPO)}  {size // 1024} КБ")
