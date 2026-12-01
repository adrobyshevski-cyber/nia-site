# M0 — Stage 01 без лишнего LLM: конкретный план

**Дата:** 2026-11-30.
**Статус:** **M0a реализован** (shadow, 331 тестов).
**Offline-проверка 2026-11-30:** на 7 сохранённых Stage 01 readiness совпал 7/7, но все кейсы были `not_ready` (слабый положительный сигнал); consistency совпал 0/7 — LLM-матрица содержит аналитический текст по ячейкам, детерминированная проекция грубее. Поэтому **M0c (replace consistency) отложен**: consistency остаётся LLM, детерминированная версия — QA-кросс-чек. M0b (readiness) — только после 5–10 кейсов с `conditional_ready/ready`.
**Цель:** убрать из LLM subjective-артефакты, которые можно вывести детерминированно, не потеряв качество.
**Принцип:** сначала **shadow** (считаем, сравниваем, не влияем), потом замена. Никаких «включили и надеемся».

---

## 0.1. Результаты прогонов 2026-11-30

Сделано 5 реальных Stage 01 (Haiku 5.5, ~32 мин, ~$0.22):

| Кейс | readiness LLM | readiness DET | Итог |
|---|---|---|---|
| Практика «Пример», r2 | not_ready | not_ready | agree |
| SoCode agency, r3 (первый прогон) | **conditional_ready** | **not_ready** | **pessimistic** |
| NIA + бриф, r1 | not_ready | not_ready | agree |
| SoCode agency, r3 (повтор) | not_ready | not_ready | agree |
| NIA + бриф, r1 (повтор) | not_ready | not_ready | agree |

Выводы:

- agreement **8/9 = 88.9%**, ниже порога 90%;
- единственный положительный кейс дал **pessimistic**-расхождение: DET строже LLM из-за blocking unresolved;
- **M0b не включаем**, `DET_READINESS` остаётся `shadow`;
- consistency: **0/9** точных совпадений, остаётся LLM; детерминированная версия добавлена как `qa.consistency_crosscheck` (не блокирует).

Отдельная находка: повторный запуск неутверждённого черновика **перезаписывает ту же ревизию** (`create_draft` для `draft_ready`), поэтому первый positive-sample был потерян при повторе. Исправлено: `force_new_revision` + `scripts/stage01_sample.py` (по умолчанию новая ревизия).

---

## 0. Как запускать shadow-отчёт

```bash
python scripts/shadow_report.py                 # таблица + var/evals/shadow_report.{json,md}
python scripts/shadow_report.py --limit 20      # последние 20 версий
python scripts/shadow_report.py --json          # JSON в stdout
python scripts/shadow_report.py --no-write      # без записи файлов
```

Чтобы прогнать один Stage 01 и **не перезаписать** предыдущую ревизию:

```bash
python scripts/stage01_sample.py --client demo-practice
python scripts/stage01_sample.py --client demo-practice --reuse-draft  # старое поведение
```

По умолчанию создаётся новая ревизия, прежний черновик остаётся `superseded`.
Отчёт читает только БД, LLM не вызывает. Показывает agreement readiness, optimistic/pessimistic расхождения, diff consistency и количество QA-ошибок. Это основание для M0b: если нет положительных кейсов (`conditional_ready/ready`), replace не включаем.

## 1. Что делаем и что не делаем

### Делаем

| Артефакт | Сейчас | M0 |
|---|---|---|
| `readiness` | LLM (S01-P10) | детерминированно из signals + QA; сначала shadow, потом замена |
| `consistency` | LLM (S01-P08) | детерминированно из actants/journey/evidence; сначала shadow, потом замена |
| QA | частично | новые проверки readiness/consistency, запрет противоречий |
| P10 prompt | recommendations + roadmap + readiness | после shadow: только recommendations + roadmap |
| P08 prompt | consistency + findings | после shadow: только findings |

### Не делаем в M0

- `scorecard` — остаётся LLM (слишком субъективен; rubric — отдельная задача).
- `language`, `findings`, `recommendations`, `roadmap` — остаются LLM.
- `evidence_register` не заменяем на ML — это M2.
- Не меняем схемы документов и gate-транзакции.
- Не трогаем Stage 02–06.

---

## 2. Почему readiness и consistency

### Readiness

Это **gate-сигнал**, а не эссе. Он выводится из фактов:

- есть ли источники и evidence;
- есть ли findings и у каждой ли есть alternative/test;
- валиден ли scorecard (`aggregate = null`, N/A без score);
- есть ли blocking unresolved;
- есть ли schema/QA errors;
- остаётся ли Desk Research ограничением.

LLM здесь добавляет мало: чаще пересказывает те же сигналы. Детерминированная версия:
- воспроизводима;
- не зависит от модели;
- не «забывает» blocker;
- дешевле на output-токенах.

### Consistency

Матрица actant × communication/service/experience/evidence **выводится из уже сгенерированных actants, proposition_map, journey, evidence**. LLM пока нужен для нюансов, поэтому:
- M0a — считаем параллельно, сравниваем;
- M0c — заменяем только после согласия ≥90% и отсутствия блокирующих расхождений.

---

## 3. Новый модуль

`builder/pipelines/stage01_deterministic.py`

```python
ACTANTS = ("hero", "opponent", "object", "helper")

def build_readiness(sections: dict, unresolved: list[dict], qa: dict | None = None) -> dict:
    """Детерминированная готовность Stage 01 → Stage 02."""
    ...

def build_consistency(sections: dict) -> dict:
    """Матрица actant × communication/service/experience/evidence."""
    ...

def consistency_diff(llm: dict, det: dict) -> dict:
    """Сравнение для shadow-режима: без влияния на документ."""
    ...
```

### 3.1 `build_readiness`

Критерии (каждый — `ready` / `conditional` / `not_ready` + note):

| check | not_ready | conditional | ready |
|---|---|---|---|
| Источники | нет источников | есть источники, но нет URL | есть источник(и) и URL |
| Реестр доказательств | нет records | есть F без locator | все F с locator |
| Находки G/M/W | нет items | есть findings без alternative/test | все с alternative/test |
| Scorecard | `aggregate != null` | нет dimensions или score=null при na=false | dimensions валидны, aggregate=null |
| Proposition map | нет products | F-продукт без evidence/price source | все F с опорой |
| Актантная модель | нет maps | — | maps есть |
| Блокирующие вопросы | есть blocking | — | нет |
| QA | schema_errors | errors/warnings | чисто |
| Desk Research | — | всегда (Experienced/Perceived не наблюдались) | — |

Агрегация:

```text
если есть not_ready → status = not_ready
иначе если есть conditional → status = conditional_ready
иначе status = ready
```

Поля:

```json
{
  "status": "conditional_ready",
  "criteria": [{"check": "Источники", "status": "ready", "note": "1 источник"}],
  "blockers": ["Находки G/M/W: нет findings"],
  "required_validations": ["Провести интервью для Experienced/Perceived"]
}
```

Правила:
- `blockers` — только причины `not_ready` + тексты blocking unresolved. Не дублировать.
- `required_validations` — причины `conditional` + non-blocking unresolved с `owner_action in {research, clarify, upload}`.
- Если `status = not_ready`, `blockers` не может быть пустым; иначе QA выдаст ошибку.
- Никаких выдуманных процентов и «оценок»: только факты и ограничения.

### 3.2 `build_consistency`

Для каждого actant из `ACTANTS`:

- `hero` / `opponent` / `helper`: собрать `text`, `status`, `evidence_ids` из всех `maps`.
- `object`: `functional / emotional / transformational` → строка communication.
- `communication`: уникальные тексты через `; `.
- `service`: первый primary-продукт из `proposition_map` (или первый product.promise).
- `experience`: `journey.observed_vs_simulated` (или первый point).
- `evidence`: объединённые `evidence_ids` через запятую.
- `status`:
  - нет текста → `no_data`;
  - есть `conflict` в `source_register.conflicts`, упоминающий текст actant → `conflict`;
  - есть хотя бы один `F` **и** evidence → `confirmed`;
  - иначе → `partial`.

Выход: ровно 4 строки в порядке `hero, opponent, object, helper`; schema `consistency` уже допускает такой shape.

### 3.3 `consistency_diff`

```json
{
  "mode": "shadow",
  "llm_rows": 4,
  "det_rows": 4,
  "same": false,
  "diff": [
    {"actant": "helper", "llm_status": "confirmed", "det_status": "partial"}
  ]
}
```

Пишется в `qa.consistency_shadow`, **не влияет** на документ и gate.

---

## 4. Интеграция в `builder/pipelines/stage01.py`

### 4.1 Настройки

`builder/settings.py`:

```python
det_readiness: str = "shadow"       # DET_READINESS=off|shadow|replace
det_consistency: str = "shadow"     # DET_CONSISTENCY=off|shadow|replace
```

Валидация: неизвестное значение → `shadow` + warning в лог (не падать).
`off` — старое поведение (только LLM), `shadow` — считаем и сравниваем, `replace` — используем детерминированный артефакт.

### 4.2 Порядок в `run_stage01`

Сейчас: LLM-задачи → `executive_summary` → document → `qa_stage01`.

Станет:

```python
# после LLM-цикла: запоминаем то, что вернула модель
llm_readiness = copy.deepcopy(sections.get("readiness") or {})
llm_consistency = copy.deepcopy(sections.get("consistency") or {})

# предварительный readiness + summary
sections["readiness"] = build_readiness(sections, unresolved)
sections["executive_summary"] = _executive_summary(sections, outcomes)
document = _build_document(...)          # вынести сборку в helper
qa_pre = qa_stage01(document)

# readiness: off / shadow / replace
det_readiness = build_readiness(sections, unresolved, qa_pre)
if settings.det_readiness == "replace":
    sections["readiness"] = det_readiness
    deterministic_tasks.append("S01-DET-READINESS")
elif settings.det_readiness == "shadow":
    qa_pre["readiness_shadow"] = {"llm": llm_readiness, "det": det_readiness}

# consistency: off / shadow / replace / fallback
if settings.det_consistency != "off":
    det_consistency = build_consistency(sections)
    if settings.det_consistency == "replace" or not (llm_consistency.get("rows")):
        sections["consistency"] = det_consistency
        deterministic_tasks.append("S01-DET-CONSISTENCY")
    else:
        qa_pre["consistency_shadow"] = consistency_diff(llm_consistency, det_consistency)

sections["executive_summary"] = _executive_summary(sections, outcomes)  # readiness уже финальный
qa = qa_stage01(document)
qa.update({k: v for k, v in qa_pre.items() if k.endswith("_shadow")})   # shadow-логи не теряем
```

Замечания:

- В реализации `det_consistency` считается **до** `qa_pre`, чтобы `replace` был виден readiness; shadow-диф пишется после. Это не меняет порядок для `off`/`shadow`.
- Для readiness нужен **двухпроходный QA**: `qa_pre` считается с предварительным readiness, затем readiness пересобирается с учётом `qa_pre`, затем финальный QA. Так blocker из QA не теряется.
- `readiness`/`consistency` обновляются в том же `sections` dict, поэтому `document["structured_sections"]` видит изменения.
- `deterministic_tasks` попадает в `provenance.deterministic_tasks`; **не** добавляется в `outcomes`, чтобы не менять стоимость/прогресс LLM-задач. Shadow-логи живут только в `qa.*_shadow`.
- Если LLM-задача не выполнена, детерминированный readiness всё равно строится; статус останется `needs_input` из-за `incomplete_tasks`.
- Если `DET_READINESS=off` — используется readiness от LLM (P10 пока возвращает его). После M0b P10 перестанет его возвращать, поэтому rollback — только через git revert, не через флаг.

### 4.3 Provenance

`deterministic_tasks` перечисляет только те артефакты, которые **реально попали в документ** (replace или fallback):

```json
"deterministic_tasks": ["S01-P01", "S01-DET-READINESS", "S01-DET-CONSISTENCY"]
```

В shadow-режиме документ не меняется, поэтому `deterministic_tasks` остаётся `["S01-P01"]`, а сравнение лежит только в QA:

```json
"qa": {
  "readiness_shadow": {"llm": {...}, "det": {...}},
  "consistency_shadow": {"llm_rows": 4, "det_rows": 4, "same": false, "diff": [...]}
}
```

`generation_metadata` не расширяем: схема Stage 01 запрещает дополнительные поля. Shadow-логи — диагностика, не артефакт документа.

---

## 5. QA

`builder/domain/qa.py` → `qa_stage01`:

Новые проверки:

```python
readiness = sections.get("readiness") or {}
criteria = readiness.get("criteria") or []

if readiness.get("status") == "ready":
    bad = [c for c in criteria if c.get("status") != "ready"]
    if bad:
        errors.append("readiness=ready while criteria are not ready")
if readiness.get("status") == "not_ready" and not readiness.get("blockers"):
    errors.append("readiness=not_ready without blockers")
if readiness.get("status") == "conditional_ready":
    conditional = [c for c in criteria if c.get("status") == "conditional"]
    if not conditional and not readiness.get("required_validations"):
        warnings.append("readiness=conditional_ready without conditions")

consistency = sections.get("consistency") or {}
rows = consistency.get("rows") or []
actants = [r.get("actant") for r in rows]
if len(actants) != len(set(actants)):
    errors.append("consistency: duplicate actant rows")
if rows and set(actants) - {"hero", "opponent", "object", "helper"}:
    errors.append("consistency: unknown actant")
```

Не добавлять ошибку за отсутствие всех 4 строк: схема допускает частичную матрицу; в v1 — warning.

---

## 6. Промпты

### 6.1 M0b: P10

`prompts/stage01/S01-P10/config.yaml`:

```yaml
artifacts: [recommendations, roadmap]
max_output_tokens: 6500
```

`prompt.txt`:
- убрать блок «Readiness: ready / conditional_ready / not_ready…»;
- убрать `readiness` из JSON-ответа;
- задача называется «Recommendations & Roadmap».

### 6.2 M0c: P08

```yaml
artifacts: [findings]
max_output_tokens: 6500
```

`prompt.txt`:
- убрать абзац про матрицу consistency;
- убрать `consistency` из JSON-ответа;
- задача называется «Findings Register».

**Важно:** менять промпты только после shadow-периода. Иначе не с чем сравнивать.

---

## 7. Тесты

### 7.1 Новый `tests/test_stage01_deterministic.py`

| Тест | Проверка |
|---|---|
| `test_readiness_no_sources` | `not_ready`, blockers содержит источники |
| `test_readiness_sources_without_url` | `conditional_ready`, validation про URL |
| `test_readiness_no_evidence` | `not_ready` |
| `test_readiness_evidence_without_locator` | `conditional_ready` |
| `test_readiness_no_findings` | `not_ready` |
| `test_readiness_blocking_unresolved` | `not_ready`, blockers содержит вопрос |
| `test_readiness_qa_errors` | `not_ready` или `conditional_ready` по правилам |
| `test_readiness_desk_research_always_conditional` | при полном наборе — `conditional_ready` |
| `test_readiness_schema_valid` | `validate_artifact(1, "readiness", ...) == []` |
| `test_consistency_has_four_actants` | 4 строки, порядок |
| `test_consistency_status_mapping` | F+evidence → confirmed; I → partial; пусто → no_data |
| `test_consistency_conflict_from_source_register` | conflict |
| `test_consistency_diff_reports_changed_actant` | diff не пустой |
| `test_consistency_schema_valid` | `validate_artifact(1, "consistency", ...) == []` |

### 7.2 Обновить `tests/test_stage01.py`

- `test_pipeline_with_provider_produces_draft`:
  - readiness берётся из детерминированного блока;
  - `provenance["deterministic_tasks"]` содержит `S01-DET-READINESS`;
  - `qa["deterministic_modes"]` показывает `shadow`;
  - `qa["consistency_shadow"]` есть при `DET_CONSISTENCY=shadow`.
- `test_pipeline_without_llm_is_honest_and_valid`:
  - readiness `not_ready`;
  - blockers не пустые;
  - статус `needs_input`.
- Добавить `test_p10_prompt_has_no_readiness` (после M0b) и `test_p08_prompt_has_no_consistency` (после M0c).
- Добавить `test_readiness_replace_mode` с `monkeypatch` на `settings.det_readiness = "replace"`.
- `test_shadow_mode_keeps_llm_readiness` — при `shadow` документ содержит readiness от LLM, а `qa.readiness_shadow` — diff.
- `test_replace_mode_uses_deterministic_readiness` — при `replace` документ содержит детерминированный readiness.

### 7.3 Регрессия

- `pytest tests/test_stage01.py tests/test_stage01_deterministic.py -q`
- `pytest -q` (302+ теста)
- `python -m evals.cli benchmark` — сравнить output-токены и стоимость до/после.

---

## 8. Rollout

| Шаг | Что включаем | Промпты | Длительность | Критерий перехода |
|---|---|---|---|---|
| **M0a** | readiness + consistency в `shadow`, без замены | без изменений | 1–2 недели / 5–10 кейсов | agreement readiness ≥90%, нет blocking-расхождений; consistency diff понятен |
| **M0b** | `DET_READINESS=replace`, P10 без readiness | P10 меняем | 1 неделя | readiness не ломает gate; стоимость P10 ↓; QA без новых ошибок |
| **M0c** | `DET_CONSISTENCY=replace`, P08 без consistency | P08 меняем | 1 неделя | consistency не хуже LLM на 10+ кейсах; gate зелёный |

Откат:
- M0a — просто выключить shadow-логирование.
- M0b/M0c — git revert промпта + флага; approved-версии не переписываются.

---

## 9. Что измеряем

| Метрика | До | После | Цель |
|---|---:|---:|---|
| output-токены P10 | по benchmark | — | −20–30% |
| output-токены P08 | по benchmark | — | −20–30% |
| стоимость Stage 01 | $0.0335 | — | −5–10% |
| QA errors | 0 | 0 | без роста |
| retries Stage 01 | 1 | 1 | без роста |
| readiness agreement | — | — | ≥90% |
| consistency agreement | — | — | ≥90% |
| gate pass без ручных правок | baseline | — | не хуже |

Если экономия <3% или agreement <80% — не включаем replace, оставляем shadow как диагностику.

---

## 10. Оценка

| Работа | Дни |
|---|---:|
| `stage01_deterministic.py` | 1.5 |
| Интеграция + settings + provenance | 0.5 |
| QA-проверки | 0.5 |
| Промпты P08/P10 | 0.5 |
| Тесты | 1.5 |
| Shadow-анализ 5–10 кейсов | 1–2 |
| **Итого** | **5.5–6.5** |

Это укладывается в M0 (3–5 дней кода + 1–2 дня измерений).

---

## 11. Риски

| Риск | Мера |
|---|---|
| Детерминированный readiness слишком оптимистичен | консервативные пороги, `conditional_ready` по умолчанию при Desk Research |
| Потеря нюансов в consistency | shadow до ≥90% agreement; replace только после |
| LLM всё равно возвращает readiness/consistency | `run_llm_task` игнорирует артефакты вне `spec.artifacts`; тест это фиксирует |
| Расхождение QA из-за двух проходов | финальный QA после замены; тест на стабильность |
| Стоимость не падает | мерить output-токены; если <3% — оставить shadow |

---

## 12. Что это даёт

- Stage 01 перестаёт зависеть от модели в gate-сигнале `readiness`.
- `consistency` становится воспроизводимой.
- P10/P08 отдают меньше output-токенов.
- Появляется база для M1/M2: те же `signals` и `annotations` потом наполняются эмбеддингами/NER.
- Ни один hard-check, gate или approved-инвариант не меняется.
