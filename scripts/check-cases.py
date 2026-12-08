#!/usr/bin/env python3
"""Тесты сборки кейсов: валидация метаданных, безопасность HTML, тизеры.

    python scripts/check-cases.py

Не пишет в public/: проверяет чистые функции build-cases.py.
Интеграция (страницы, маркеры, sitemap) проверяется в CI через build + git diff,
check-links.py и seo_audit.py.
"""

from __future__ import annotations

import copy
import importlib.util
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import case_meta  # noqa: E402

spec = importlib.util.spec_from_file_location(
    "build_cases", Path(__file__).resolve().parent / "build-cases.py"
)
build_cases = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build_cases)

failures: list[str] = []
tests = 0

BASE = {
    "slug": "demo-case",
    "section": "brand",
    "title": "Демонстрационный кейс бренда",
    "description": "Короткое, но достаточное описание кейса для карточки и поисковой выдачи в пределах лимита.",
    "date": "2026-12-08",
    "theme": "lime",
    "visual": {"kicker": "KICKER", "wordmark": "ДЕМО\nКЕЙС", "slogan": "Слоган кейса.", "meta": "META"},
    "teaser": {
        "heading": "Заголовок тизера",
        "intro": "Вводный абзац тизера.",
        "cta": "Смотреть кейс",
        "note": "Это проектная концепция.",
        "steps": [{"title": "Шаг", "text": "Описание шага."}],
    },
}


def check(name: str, fn) -> None:
    global tests
    tests += 1
    try:
        fn()
        print(f"  ok   {name}")
    except AssertionError as exc:
        failures.append(f"{name}: {exc}")
        print(f"  FAIL {name}: {exc}")


def meta(**changes) -> dict:
    item = copy.deepcopy(BASE)
    item.update(changes)
    return item


def expect_errors(item: dict, fragment: str) -> None:
    errors = case_meta.validate_case(item, f"{item.get('slug', 'x')}.json")
    assert errors, "ожидались ошибки, но их нет"
    assert any(fragment in error for error in errors), f"нет ошибки про {fragment!r}: {errors}"


def body_file(text: str) -> dict:
    tmp = Path(tempfile.mkdtemp())
    path = tmp / "demo.html"
    path.write_text(text, encoding="utf-8")
    return {"_file": "demo-case.json", "_body": path}


def expect_body_error(text: str, fragment: str) -> None:
    try:
        case_meta.read_body(body_file(text))
    except ValueError as exc:
        assert fragment in str(exc), f"ожидалась ошибка про {fragment!r}, получено {exc}"
        return
    raise AssertionError(f"ожидалась ошибка про {fragment!r}")


def teaser_case() -> None:
    item = meta()
    item["_url"] = "/brand/demo-case/"
    item["teaser"] = {**item["teaser"], "heading": "<b>Опасный</b> заголовок"}
    markup = build_cases.render_teaser(item)
    assert "nia-case--lime" in markup
    assert "&lt;b&gt;Опасный&lt;/b&gt;" in markup, "HTML не экранирован"
    assert 'href="/brand/demo-case/"' in markup
    assert "ДЕМО<br/>КЕЙС" in markup


def real_cases() -> None:
    items = case_meta.load_cases()
    assert items, "нет кейсов в content/cases"
    for item in items:
        assert item["_url"].startswith("/"), item["_url"]
        assert (Path("content/cases") / f"{item['slug']}.html").is_file()


long_par = "<p>" + "текст " * 60 + "</p>"

def _filename_mismatch() -> None:
    errors = case_meta.validate_case(copy.deepcopy(BASE), "other.json")
    assert any("demo-case.json" in error for error in errors), errors


def _eq(actual, expected) -> None:
    assert actual == expected, f"{actual!r} != {expected!r}"


def _ends(actual, suffix) -> None:
    assert str(actual).endswith(suffix), f"{actual!r} не заканчивается на {suffix!r}"


print("check-cases: метаданные")
check("валидный кейс проходит", lambda: _eq(case_meta.validate_case(copy.deepcopy(BASE), "demo-case.json"), []))
check("нет обязательного поля", lambda: expect_errors(meta(title=""), "title"))
check("неизвестный раздел", lambda: expect_errors(meta(section="careers"), "section"))
check("некорректный slug", lambda: expect_errors(meta(slug="Demo Case"), "slug"))
check("имя файла не совпадает", lambda: _filename_mismatch())
check("описание без точки", lambda: expect_errors(meta(description="Описание без знака конца предложения, но достаточной длины"), "знаком конца"))
check("дата неверного формата", lambda: expect_errors(meta(date="08.12.2026"), "YYYY-MM-DD"))
check("неизвестная тема", lambda: expect_errors(meta(theme="neon"), "theme"))
check("слишком много шагов", lambda: expect_errors(meta(teaser={**BASE["teaser"], "steps": [{"title": "t", "text": "x"}] * 7}), "максимум 6"))
check("пустой шаг", lambda: expect_errors(meta(teaser={**BASE["teaser"], "steps": [{"title": "", "text": ""}]}), "steps[1]"))
check("visual.image: файл должен существовать", lambda: expect_errors(meta(visual={**BASE["visual"], "image": "/og/nope.png"}), "не найден"))
check("visual.image: существующий файл проходит", lambda: _eq(case_meta.validate_case(meta(visual={**BASE["visual"], "image": "/og/case-lime.png"}), "demo-case.json"), []))

print("check-cases: URL")
check("URL brand", lambda: _eq(case_meta.case_url("brand", "demo-case"), "/brand/demo-case/"))
check("URL audit", lambda: _eq(case_meta.case_url("audit", "x"), "/audit/x/"))
check("путь страницы", lambda: _ends(case_meta.case_path("brand", "x").as_posix(), "public/brand/x/index.html"))
check("OG-путь (шаблон по теме)", lambda: _eq(case_meta.og_image("x"), "/og/case-violet.png"))

print("check-cases: тело")
check("стили и скрипты выносятся", lambda: _eq(
    build_cases.split_extras("<style>.a{}</style><main><h1>x</h1><script>1</script></main>"),
    ("<main><h1>x</h1></main>", ["<style>.a{}</style>"], ["<script>1</script>"]),
))
check("короткое тело", lambda: expect_body_error("<h1>x</h1>", "короче"))
check("нет h1", lambda: expect_body_error(long_par, "ровно один <h1>"))
check("два h1", lambda: expect_body_error("<h1>a</h1><h1>b</h1>" + long_par, "ровно один <h1>"))
check("внешний script src", lambda: expect_body_error("<h1>x</h1><script src=\"https://cdn.example/x.js\"></script>" + long_par, "внешний ресурс"))
check("iframe", lambda: expect_body_error("<h1>x</h1><iframe src=\"/x\"></iframe>" + long_par, "iframe"))
check("inline on*", lambda: expect_body_error("<h1>x</h1><p onclick=\"alert(1)\">текст</p>" + long_par, "inline-обработчик"))
check("внешняя ссылка <a> разрешена", lambda: case_meta.read_body(body_file("<h1>x</h1><a href=\"https://example.com\">s</a>" + long_par)))

print("check-cases: тизеры")
check("тизер с темой и экранированием", teaser_case)
check("пустой раздел -> пустая строка", lambda: _eq(build_cases.render_section("audit", []), ""))
check("реальный content/cases читается", real_cases)


print()
if failures:
    print(f"check-cases: {len(failures)} из {tests} упали", file=sys.stderr)
    for failure in failures:
        print(f"  - {failure}", file=sys.stderr)
    sys.exit(1)
print(f"check-cases: все {tests} проверок пройдены")
