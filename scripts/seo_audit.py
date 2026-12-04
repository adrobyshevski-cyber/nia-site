#!/usr/bin/env python
"""Offline SEO audit of the built site (public/).

Проверяет то, что можно проверить до деплоя: robots, sitemap ↔ indexability,
title/description, canonical, OG/Twitter, lang, H1, JSON-LD, редирект-заглушки.

    python scripts/seo_audit.py            # ошибки → exit 1
    python scripts/seo_audit.py --warn-only

В CI запускается после сборки insights; production-часть (коды ответов, реальный
HTML) — в .github/workflows/seo.yml.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import urlparse

from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "public"
BASE = "https://narrativeintelligence.ru"
NS = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
REQUIRED_DISALLOW = ("/api/", "/studio", "/crm", "/demo", "/r/")
# google<token>.html / yandex<token>.html — проверки поисковиков, не контент
VERIFICATION_FILE = re.compile(r"^(google|yandex)[a-z0-9_.-]*\.html$", re.IGNORECASE)

errors: list[str] = []
warnings: list[str] = []


def error(message: str) -> None:
    errors.append(message)


def warn(message: str) -> None:
    warnings.append(message)


def rel(path: Path) -> str:
    return path.relative_to(PUBLIC).as_posix()


def page_url(path: Path) -> str:
    name = rel(path)
    if name == "index.html":
        return "/"
    if name.endswith("/index.html"):
        return "/" + name[: -len("index.html")]
    return "/" + name


def check_robots() -> None:
    path = PUBLIC / "robots.txt"
    if not path.is_file():
        error("robots.txt отсутствует")
        return
    text = path.read_text(encoding="utf-8")
    if "Sitemap:" not in text:
        error("robots.txt: нет строки Sitemap")
    if "Sitemap: https://narrativeintelligence.ru/sitemap.xml" not in text:
        error("robots.txt: Sitemap должен быть абсолютным https://narrativeintelligence.ru/sitemap.xml")
    for value in REQUIRED_DISALLOW:
        if f"Disallow: {value}" not in text:
            error(f"robots.txt: нет Disallow: {value}")


def load_sitemap() -> set[str]:
    path = PUBLIC / "sitemap.xml"
    if not path.is_file():
        error("sitemap.xml отсутствует")
        return set()
    try:
        tree = ET.parse(path)
    except ET.ParseError as exc:
        error(f"sitemap.xml не парсится: {exc}")
        return set()
    urls: set[str] = set()
    for node in tree.findall(".//s:url", NS):
        loc = (node.findtext("s:loc", default="", namespaces=NS) or "").strip()
        lastmod = (node.findtext("s:lastmod", default="", namespaces=NS) or "").strip()
        if not loc.startswith(f"{BASE}/"):
            error(f"sitemap: URL не на основном домене: {loc!r}")
            continue
        parsed = urlparse(loc)
        if parsed.scheme != "https":
            error(f"sitemap: не https: {loc}")
        if lastmod and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", lastmod):
            error(f"sitemap: lastmod не YYYY-MM-DD: {lastmod!r} ({loc})")
        target = PUBLIC / ("index.html" if parsed.path == "/" else parsed.path.lstrip("/"))
        if parsed.path.endswith("/"):
            target = PUBLIC / parsed.path.lstrip("/") / "index.html"
        if not target.is_file():
            error(f"sitemap: файл не найден для {loc}")
        urls.add(parsed.path)
    if len(urls) < 5:
        error(f"sitemap: подозрительно мало URL ({len(urls)})")
    return urls


def parse_page(path: Path) -> dict | None:
    try:
        return BeautifulSoup(path.read_text(encoding="utf-8"), "html.parser")
    except Exception as exc:  # noqa: BLE001
        error(f"{rel(path)}: не читается ({exc})")
        return None


def is_noindex(soup: BeautifulSoup) -> bool:
    meta = soup.find("meta", attrs={"name": "robots"})
    return bool(meta and "noindex" in (meta.get("content") or "").lower())


def ld_graph(soup: BeautifulSoup) -> list[dict]:
    graph: list[dict] = []
    for script in soup.find_all("script", attrs={"type": "application/ld+json"}):
        try:
            data = json.loads(script.string or "")
        except Exception:  # noqa: BLE001 - reported by the caller
            continue
        graph.extend(data.get("@graph", [data]) if isinstance(data, dict) else [])
    return graph


def ld_types(graph: list[dict]) -> set[str]:
    return {str(item.get("@type")) for item in graph if isinstance(item, dict)}


def check_page(path: Path, soup: BeautifulSoup, sitemap: set[str], required: bool) -> None:
    name = rel(path)
    url = page_url(path)
    title = (soup.title.string or "").strip() if soup.title else ""
    lang = soup.html.get("lang") if soup.html else None
    h1 = soup.find_all("h1")
    desc = soup.find("meta", attrs={"name": "description"})
    canonical = soup.find("link", attrs={"rel": "canonical"})
    og_title = soup.find("meta", attrs={"property": "og:title"})
    og_desc = soup.find("meta", attrs={"property": "og:description"})
    og_type = soup.find("meta", attrs={"property": "og:type"})
    og_url = soup.find("meta", attrs={"property": "og:url"})
    og_image = soup.find("meta", attrs={"property": "og:image"})
    twitter = soup.find("meta", attrs={"name": "twitter:card"})
    ld = soup.find_all("script", attrs={"type": "application/ld+json"})

    if lang != "ru":
        error(f"{name}: html lang={lang!r}, ожидается ru")
    if not required:
        return

    if not title:
        error(f"{name}: нет title")
    elif not (10 <= len(title) <= 70):
        warn(f"{name}: длина title {len(title)} (рекомендуется 10–70)")
    if len(h1) != 1:
        error(f"{name}: H1 найден {len(h1)} раз (нужен ровно один)")

    if not desc or not (desc.get("content") or "").strip():
        error(f"{name}: нет meta description")
    else:
        length = len((desc.get("content") or "").strip())
        if not (50 <= length <= 200):
            warn(f"{name}: длина description {length} (рекомендуется 50–200)")
        if not (desc.get("content") or "").strip().endswith((".", "!", "?", "»", ")")):
            error(f"{name}: description обрывается без знака конца предложения")

    expected = f"{BASE}{url}"
    if not canonical:
        error(f"{name}: нет canonical")
    elif canonical.get("href") != expected:
        error(f"{name}: canonical {canonical.get('href')!r} != {expected!r}")

    for label, meta in (
        ("og:title", og_title),
        ("og:description", og_desc),
        ("og:type", og_type),
        ("og:url", og_url),
        ("og:image", og_image),
    ):
        if not meta or not (meta.get("content") or "").strip():
            error(f"{name}: нет {label}")
    if og_url and og_url.get("content") != expected:
        error(f"{name}: og:url {og_url.get('content')!r} != {expected!r}")
    if og_image and not (og_image.get("content") or "").startswith("https://"):
        error(f"{name}: og:image должен быть абсолютным")
    if not twitter:
        error(f"{name}: нет twitter:card")

    for script in ld:
        try:
            json.loads(script.string or "")
        except Exception as exc:  # noqa: BLE001
            error(f"{name}: JSON-LD не парсится ({exc})")

    graph = ld_graph(soup)
    types = ld_types(graph)

    if url == "/audit/":
        for expected_type in ("Service", "FAQPage", "BreadcrumbList"):
            if expected_type not in types:
                error(f"{name}: в JSON-LD нет {expected_type}")
        questions = {
            item.get("name")
            for item in graph
            if item.get("@type") == "FAQPage"
            for item in item.get("mainEntity", [])
            if isinstance(item, dict)
        }
        details = {summary.get_text(" ", strip=True) for summary in soup.find_all("summary")}
        missing = details - questions
        if missing:
            error(f"{name}: FAQPage не совпадает с блоком «Частые вопросы» ({len(missing)} без разметки)")
    elif url == "/brand/":
        for expected_type in ("Service", "BreadcrumbList"):
            if expected_type not in types:
                error(f"{name}: в JSON-LD нет {expected_type}")
    elif url == "/":
        organization = next(
            (item for item in graph if item.get("@type") == "Organization"), None
        )
        if not organization or not organization.get("email") or not organization.get("contactPoint"):
            error(f"{name}: Organization должен содержать email и contactPoint")

    if url.startswith("/insights/"):
        if not soup.find("link", attrs={"type": "application/rss+xml"}):
            error(f"{name}: нет ссылки на RSS (application/rss+xml)")
        image = og_image and (og_image.get("content") or "")
        if image and not (PUBLIC / image.replace(BASE + "/", "").lstrip("/")).is_file():
            error(f"{name}: og:image {image} не найден в сборке")

    if url not in sitemap:
        error(f"{name}: индексируемая страница отсутствует в sitemap ({url})")


def check_feed() -> None:
    path = PUBLIC / "insights" / "feed.xml"
    if not path.is_file():
        error("insights/feed.xml отсутствует")
        return
    try:
        tree = ET.parse(path)
    except ET.ParseError as exc:
        error(f"insights/feed.xml не парсится: {exc}")
        return
    items = tree.findall(".//item")
    if len(items) < 3:
        error(f"insights/feed.xml: мало item ({len(items)})")
    else:
        for item in items:
            for tag in ("title", "link", "guid", "description", "pubDate"):
                if not (item.findtext(tag) or "").strip():
                    error(f"insights/feed.xml: item без {tag}")


def check_stubs() -> None:
    for name in ("practices/audit.html", "practices/brand.html"):
        path = PUBLIC / name
        if not path.is_file():
            error(f"{name}: редирект-заглушка отсутствует")
            continue
        soup = parse_page(path)
        if soup is None:
            continue
        if not is_noindex(soup):
            error(f"{name}: заглушка должна быть noindex (иначе тонкая страница в индексе)")
        refresh = soup.find("meta", attrs={"http-equiv": "refresh"})
        if not refresh:
            error(f"{name}: нет meta refresh на актуальный адрес")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--warn-only", action="store_true")
    args = parser.parse_args()

    check_robots()
    sitemap = load_sitemap()
    indexed: set[str] = set()

    for path in sorted(PUBLIC.rglob("*.html")):
        if VERIFICATION_FILE.match(path.name):
            continue
        soup = parse_page(path)
        if soup is None:
            continue
        name = rel(path)
        noindex = is_noindex(soup)
        url = page_url(path)
        if noindex:
            if url in sitemap:
                error(f"{name}: noindex-страница в sitemap ({url})")
            check_page(path, soup, sitemap, required=False)
            continue
        indexed.add(url)
        check_page(path, soup, sitemap, required=True)

    for url in sorted(sitemap - indexed):
        error(f"sitemap: URL без индексируемой страницы: {url}")

    check_stubs()
    check_feed()

    for item in warnings:
        print(f"  warn  {item}")
    for item in errors:
        print(f"  FAIL  {item}")
    print(
        f"seo_audit: страниц {len(indexed)} индексируемых, sitemap {len(sitemap)}, "
        f"ошибок {len(errors)}, предупреждений {len(warnings)}"
    )
    if errors and not args.warn_only:
        return 1
    print("seo_audit: ок" if not errors else "seo_audit: только предупреждения")
    return 0


if __name__ == "__main__":
    sys.exit(main())
