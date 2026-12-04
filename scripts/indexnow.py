#!/usr/bin/env python
"""IndexNow: сообщить Яндексу и Bing об обновлениях сайта.

IndexNow не заменяет Search Console: Google его не использует (у Google —
sitemap + «Проверить URL»), а Яндекс и Bing забирают изменения быстрее.

Ключ лежит в `public/<key>.txt` (имя файла = содержимое, 32 hex) и публичен по
протоколу. Скрипт берёт URL из `public/sitemap.xml`.

    python scripts/indexnow.py --dry-run
    python scripts/indexnow.py                 # отправить все URL из sitemap
    python scripts/indexnow.py --url https://narrativeintelligence.ru/insights/

Запускать после деплоя (вручную или через workflow `SEO` → Run workflow).
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "public"
HOST = "narrativeintelligence.ru"
ENDPOINTS = [
    "https://api.indexnow.org/indexnow",
    "https://yandex.com/indexnow",
]
NS = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}


def indexnow_key() -> str:
    for path in PUBLIC.glob("*.txt"):
        stem = path.stem
        if re.fullmatch(r"[a-f0-9]{16,128}", stem):
            body = path.read_text(encoding="utf-8").strip()
            if body == stem:
                return stem
    raise SystemExit("indexnow: нет ключа public/<key>.txt (создайте 32-hex файл)")


def sitemap_urls() -> list[str]:
    tree = ET.parse(PUBLIC / "sitemap.xml")
    return [
        node.text.strip()
        for node in tree.findall(".//s:url/s:loc", NS)
        if node.text and node.text.strip().startswith("https://")
    ]


def submit(endpoint: str, payload: dict, dry_run: bool) -> tuple[int, str]:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    if dry_run:
        return 0, "dry-run"
    request = urllib.request.Request(
        endpoint,
        data=body,
        headers={"Content-Type": "application/json; charset=utf-8"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status, response.read(200).decode("utf-8", "replace")
    except urllib.error.HTTPError as exc:  # noqa: PERF203 - report the body
        return exc.code, exc.read(200).decode("utf-8", "replace")
    except Exception as exc:  # noqa: BLE001 - network is best-effort
        return 0, f"{type(exc).__name__}: {exc}"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--url", action="append", default=[], help="вместо sitemap (можно несколько)")
    parser.add_argument("--limit", type=int, default=100)
    args = parser.parse_args()

    key = indexnow_key()
    urls = args.url or sitemap_urls()
    urls = urls[: max(1, args.limit)]
    if not urls:
        print("indexnow: нет URL", file=sys.stderr)
        return 2

    key_location = f"https://{HOST}/{key}.txt"
    payload = {"host": HOST, "key": key, "keyLocation": key_location, "urlList": urls}
    print(f"indexnow: {len(urls)} URL, key {key[:8]}…")
    if args.dry_run:
        for url in urls:
            print(f"  would submit {url}")

    failed = 0
    for endpoint in ENDPOINTS:
        status, body = submit(endpoint, payload, args.dry_run)
        ok = args.dry_run or status in (200, 202)
        print(f"  {endpoint}: {status} {'ok' if ok else 'FAIL'} {body[:120]}")
        if not ok:
            failed += 1
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
