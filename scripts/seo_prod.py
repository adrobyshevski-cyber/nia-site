#!/usr/bin/env python
"""Production SEO checks (run in GitHub Actions, outside the home network).

Проверяет реальный прод: healthz, robots, sitemap и его URL, canonical/OG/мета
на главной и статье, noindex на заглушках и отчётах. Без внешних зависимостей.
"""

from __future__ import annotations

import re
import sys
import urllib.request
import xml.etree.ElementTree as ET

BASE = "https://narrativeintelligence.ru"
NS = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
UA = {"User-Agent": "NIA-SEO-Check/1.0"}
errors: list[str] = []


def fetch(path: str) -> tuple[int, str, dict]:
    request = urllib.request.Request(BASE + path, headers=UA)
    try:
        with urllib.request.urlopen(request, timeout=25) as response:
            return (
                response.status,
                response.read().decode("utf-8", "replace"),
                {key.lower(): value for key, value in response.headers.items()},
            )
    except urllib.error.HTTPError as exc:
        return (
            exc.code,
            exc.read().decode("utf-8", "replace"),
            {key.lower(): value for key, value in exc.headers.items()},
        )
    except Exception as exc:  # noqa: BLE001
        return 0, "", {"error": f"{type(exc).__name__}: {exc}"}


def expect(condition: bool, message: str) -> None:
    if not condition:
        errors.append(message)


status, body, _ = fetch("/healthz")
expect(status == 200 and '"ok":true' in body, f"/healthz: {status} {body[:120]}")
status, body, headers = fetch("/healthz")
expect(headers.get("cache-control") == "no-store", "/healthz: нет cache-control no-store")

status, robots, _ = fetch("/robots.txt")
expect(status == 200, f"/robots.txt: {status}")
expect(f"Sitemap: {BASE}/sitemap.xml" in robots, "robots.txt: нет Sitemap")
for value in ("/api/", "/studio", "/crm", "/demo", "/r/"):
    expect(f"Disallow: {value}" in robots, f"robots.txt: нет Disallow: {value}")

status, sitemap_xml, _ = fetch("/sitemap.xml")
expect(status == 200, f"/sitemap.xml: {status}")
urls: list[str] = []
if status == 200:
    try:
        tree = ET.fromstring(sitemap_xml)
        urls = [node.text.strip() for node in tree.findall(".//s:url/s:loc", NS) if node.text]
    except ET.ParseError as exc:
        errors.append(f"sitemap.xml не парсится: {exc}")
expect(len(urls) >= 5, f"sitemap: слишком мало URL ({len(urls)})")

for url in urls:
    if not url.startswith(BASE + "/"):
        errors.append(f"sitemap: чужой домен {url}")
        continue
    path = url[len(BASE):] or "/"
    status, html, _ = fetch(path)
    expect(status == 200, f"{path}: HTTP {status}")
    expect(re.search(r'<link[^>]+rel="canonical"', html) is not None, f"{path}: нет canonical")
    expect(re.search(r'<meta[^>]+property="og:title"', html) is not None, f"{path}: нет og:title")
    expect('lang="ru"' in html, f"{path}: нет lang=ru")

status, home, _ = fetch("/")
canonical = re.search(r'<link rel="canonical" href="([^"]+)"', home)
expect(canonical is not None and canonical.group(1) == BASE + "/", "home: canonical")
expect('<script type="application/ld+json">' in home, "home: нет JSON-LD")

status, stub, _ = fetch("/practices/brand.html")
expect(status == 200 and 'name="robots" content="noindex"' in stub, "practices/brand.html: нет noindex")

status, demo, _ = fetch("/demo/")
expect(status == 200 and "noindex" in demo, "/demo/: нет noindex")

status, report, headers = fetch("/r/aaaaaaaaaaaaaaaa/")
expect(status == 404, f"/r/<dead>: {status} (ожидался 404)")
expect("noindex" in (headers.get("x-robots-tag") or ""), "/r/: нет X-Robots-Tag noindex")

for item in errors:
    print(f"FAIL {item}")
print(f"seo_prod: URL в sitemap {len(urls)}, ошибок {len(errors)}")
sys.exit(1 if errors else 0)
