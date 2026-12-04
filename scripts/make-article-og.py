#!/usr/bin/env python3
"""OG-картинки 1200×630 для статей Insights (по одной на slug).

Запуск: python scripts/make-article-og.py   (Pillow; читает public/insights/articles.json)
Результат: public/og/article-<slug>.png — их подхватывает build-insights.py.
"""

from __future__ import annotations

import json
import os
import textwrap

from PIL import Image, ImageDraw, ImageFont

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, "public", "og")
ARTICLES = os.path.join(REPO, "public", "insights", "articles.json")
FONT_BOLD = "C:/Windows/Fonts/segoeuib.ttf"
FONT_REGULAR = "C:/Windows/Fonts/segoeui.ttf"

W, H = 1200, 630
BG = (11, 11, 18)
VIOLET = (141, 123, 255)
LAVENDER = (186, 169, 255)
WHITE = (246, 245, 250)
MUTED = (166, 163, 182)


def glow(size, color, center, radius):
    mask = Image.radial_gradient("L").resize((radius * 2, radius * 2), Image.BICUBIC)
    mask = mask.point(lambda v: max(0, 255 - v) // 3)
    layer = Image.new("RGB", (radius * 2, radius * 2), color)
    canvas = Image.new("RGB", size, BG)
    canvas.paste(layer, (center[0] - radius, center[1] - radius), mask)
    return canvas


def wrap(draw, text: str, font, max_width: int) -> list[str]:
    lines: list[str] = []
    for paragraph in str(text).split("\n"):
        current = ""
        for word in paragraph.split():
            candidate = f"{current} {word}".strip()
            if draw.textlength(candidate, font=font) <= max_width:
                current = candidate
            else:
                if current:
                    lines.append(current)
                current = word
        if current:
            lines.append(current)
    return lines


def build(article: dict) -> tuple[str, int]:
    img = glow((W, H), (58, 46, 110), (900, 120), 700)
    img = Image.blend(img, glow((W, H), (32, 26, 62), (140, 620), 620), 0.55)
    draw = ImageDraw.Draw(img)

    draw.line([(72, 96), (72, 558)], fill=VIOLET, width=3)

    eyebrow_font = ImageFont.truetype(FONT_BOLD, 19)
    draw.text((112, 100), "NIA / INSIGHTS", font=eyebrow_font, fill=LAVENDER)

    title = article["title"]
    for size in (60, 54, 48, 42):
        title_font = ImageFont.truetype(FONT_BOLD, size)
        lines = wrap(draw, title, title_font, 980)
        if len(lines) <= 4:
            break
    y = 162
    for line in lines:
        draw.text((112, y), line, font=title_font, fill=WHITE)
        y += int(size * 1.22)

    footer_font = ImageFont.truetype(FONT_REGULAR, 24)
    category = str(article.get("category") or "")
    footer = f"{category} · {article.get('date', '')} · {article.get('minutes', '')} мин"
    draw.text((112, 520), footer, font=footer_font, fill=MUTED)

    domain_font = ImageFont.truetype(FONT_BOLD, 24)
    domain = "narrativeintelligence.ru"
    draw.text((W - 72 - draw.textlength(domain, font=domain_font), 100), domain, font=domain_font, fill=LAVENDER)

    mark_font = ImageFont.truetype(FONT_BOLD, 92)
    mark_w = draw.textlength("NIA", font=mark_font)
    draw.text((W - 72 - mark_w, 470), "NIA", font=mark_font, fill=(58, 52, 92))

    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, f"article-{article['slug']}.png")
    img.save(path, "PNG", optimize=True)
    return path, os.path.getsize(path)


def main() -> int:
    articles = json.load(open(ARTICLES, encoding="utf-8"))
    for article in articles:
        path, size = build(article)
        print(f"{os.path.relpath(path, REPO)}  {size // 1024} КБ")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
