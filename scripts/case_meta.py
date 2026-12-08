#!/usr/bin/env python3
"""Общие правила для примеров-кейсов (content/cases/*.json).

Источник правды:
    content/cases/<slug>.json   метаданные, тизер и OG
    content/cases/<slug>.html   тело страницы (стили и скрипты разрешены)

Страница собирается build-cases.py в public/<prefix><slug>/index.html,
тизер вставляется в маркер <!-- cases:start:<section> --> хостовой страницы.
"""

from __future__ import annotations

import json
import re
from datetime import date
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
CARDS = REPO / "content" / "cases"
PUBLIC = REPO / "public"
SITE = "https://narrativeintelligence.ru"

SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# Разделы сайта, которые принимают кейсы.
# prefix — URL-префикс страницы кейса, host — страница сайта с маркером.
SECTIONS = {
    "brand": {
        "prefix": "/brand/",
        "host": "brand/index.html",
        "label": "Dissolved Brand",
        "heading": None,
    },
    "audit": {
        "prefix": "/audit/",
        "host": "audit/index.html",
        "label": "Narrative Audit",
        "heading": "Примеры работ",
    },
    "culture": {
        "prefix": "/practices/culture/",
        "host": "practices/culture.html",
        "label": "Narrative Culture",
        "heading": "Примеры",
    },
    "economics": {
        "prefix": "/practices/economics/",
        "host": "practices/economics.html",
        "label": "Narrative Economics",
        "heading": "Примеры",
    },
    "strategy": {
        "prefix": "/practices/strategy/",
        "host": "practices/strategy.html",
        "label": "Narrative Strategy",
        "heading": "Примеры",
    },
    "lab": {
        "prefix": "/practices/lab/",
        "host": "practices/lab.html",
        "label": "NIA Lab",
        "heading": "Примеры",
    },
}

THEMES = {"lime", "violet", "teal", "peach"}

REQUIRED_META = ("slug", "section", "title", "description", "date", "visual", "teaser")
REQUIRED_VISUAL = ("kicker", "wordmark", "slogan", "meta")
REQUIRED_TEASER = ("heading", "intro", "cta", "note")
MAX_STEPS = 6
MIN_BODY_CHARS = 150
MAX_BODY_BYTES = 512 * 1024


def case_url(section: str, slug: str) -> str:
    return f"{SECTIONS[section]['prefix']}{slug}/"


def case_path(section: str, slug: str) -> Path:
    return PUBLIC / case_url(section, slug).lstrip("/") / "index.html"


def og_image(slug: str, theme: str = "violet") -> str:
    """Уникальная OG, если её сгенерировали; иначе шаблон по теме оформления."""
    if (PUBLIC / "og" / f"case-{slug}.png").is_file():
        return f"/og/case-{slug}.png"
    return f"/og/case-{theme}.png"


def load_cases() -> list[dict]:
    """Читает и проверяет все content/cases/*.json. Ошибки — ValueError."""
    if not CARDS.is_dir():
        return []
    items: list[dict] = []
    seen_urls: dict[str, str] = {}
    for path in sorted(CARDS.glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        errors = validate_case(data, path.name)
        if errors:
            raise ValueError(f"{path.name}: " + "; ".join(errors))
        url = case_url(data["section"], data["slug"])
        if url in seen_urls:
            raise ValueError(f"{path.name}: URL {url} уже занят {seen_urls[url]}")
        seen_urls[url] = path.name
        data["_file"] = path.name
        data["_url"] = url
        data["_body"] = path.with_suffix(".html")
        items.append(data)
    items.sort(key=lambda item: (item["section"], -int(item.get("order", 0)), item["date"], item["slug"]), reverse=False)
    return items


def validate_case(data: dict, file_name: str = "") -> list[str]:
    errors: list[str] = []
    for key in REQUIRED_META:
        if not str(data.get(key, "")).strip():
            errors.append(f"нет поля {key}")

    slug = str(data.get("slug", ""))
    if not SLUG_RE.match(slug):
        errors.append("slug: только a-z, 0-9 и дефисы")
    if file_name and file_name != f"{slug}.json" and not file_name.startswith("_"):
        errors.append(f"имя файла должно быть {slug}.json")

    section = str(data.get("section", ""))
    if section not in SECTIONS:
        errors.append(f"section {section!r} — допустимо: {', '.join(sorted(SECTIONS))}")

    title = str(data.get("title", "")).strip()
    if title and not (10 <= len(title) <= 120):
        errors.append("title: нужно 10–120 символов")

    description = str(data.get("description", "")).strip()
    if description:
        if not (50 <= len(description) <= 200):
            errors.append("description: нужно 50–200 символов")
        if not description.endswith((".", "!", "?", "»", ")")):
            errors.append("description: должен заканчиваться знаком конца предложения")

    created = str(data.get("date", "")).strip()
    if created:
        if not DATE_RE.match(created):
            errors.append("date: формат YYYY-MM-DD")
        else:
            try:
                date.fromisoformat(created)
            except ValueError:
                errors.append("date: несуществующая дата")

    if data.get("theme") and data["theme"] not in THEMES:
        errors.append(f"theme: допустимо {', '.join(sorted(THEMES))}")

    visual = data.get("visual") or {}
    for key in REQUIRED_VISUAL:
        if not str(visual.get(key, "")).strip():
            errors.append(f"visual.{key}: пусто")
    image = str(visual.get("image", "")).strip()
    if image:
        if not image.startswith("/"):
            errors.append("visual.image: путь должен начинаться с /")
        elif not (PUBLIC / image.lstrip("/")).is_file():
            errors.append(f"visual.image: файл {image} не найден в public/")

    teaser = data.get("teaser") or {}
    for key in REQUIRED_TEASER:
        if not str(teaser.get(key, "")).strip():
            errors.append(f"teaser.{key}: пусто")
    if len(str(teaser.get("intro", ""))) > 320:
        errors.append("teaser.intro: короче 320 символов")

    steps = teaser.get("steps") or []
    if not isinstance(steps, list):
        errors.append("teaser.steps: должен быть массивом")
        steps = []
    if len(steps) > MAX_STEPS:
        errors.append(f"teaser.steps: максимум {MAX_STEPS}")
    for index, step in enumerate(steps, 1):
        if not isinstance(step, dict):
            errors.append(f"teaser.steps[{index}]: должен быть объектом")
            continue
        for key in ("title", "text"):
            if not str(step.get(key, "")).strip():
                errors.append(f"teaser.steps[{index}].{key}: пусто")

    return errors


def read_body(meta: dict) -> str:
    """Тело кейса + проверки безопасности и структуры."""
    path: Path = meta["_body"]
    if not path.is_file():
        raise ValueError(f"{meta['_file']}: нет {path.name}")
    raw = path.read_text(encoding="utf-8")
    if len(raw) < MIN_BODY_CHARS:
        raise ValueError(f"{path.name}: тело короче {MIN_BODY_CHARS} символов")
    if len(raw.encode("utf-8")) > MAX_BODY_BYTES:
        raise ValueError(f"{path.name}: тело больше {MAX_BODY_BYTES // 1024} КБ")

    lowered = raw.lower()
    for needle, why in (
        ("<iframe", "iframe"),
        ("<object", "object"),
        ("<embed", "embed"),
        ("<base", "base"),
        ('rel="import"', "HTML import"),
    ):
        if needle in lowered:
            raise ValueError(f"{path.name}: запрещён <{why}> в теле кейса")

    for tag in re.findall(r"<[^>]+>", raw):
        if re.search(r"\son[a-z]+\s*=", tag, re.I):
            raise ValueError(f"{path.name}: inline-обработчик в теге {tag[:60]!r}")
        for attr in re.findall(r'\bsrc\s*=\s*"([^"]+)"', tag, re.I):
            if re.match(r"^(https?:)?//", attr):
                raise ValueError(f"{path.name}: внешний ресурс {attr} — положите файл в public/")
        if not re.match(r"<a\b", tag, re.I):
            for attr in re.findall(r'\bhref\s*=\s*"([^"]+)"', tag, re.I):
                if re.match(r"^(https?:)?//", attr):
                    raise ValueError(f"{path.name}: внешний ресурс {attr} — положите файл в public/")

    h1 = len(re.findall(r"<h1\b", raw, re.I))
    if h1 != 1:
        raise ValueError(f"{path.name}: ожидается ровно один <h1>, найдено {h1}")

    return raw
