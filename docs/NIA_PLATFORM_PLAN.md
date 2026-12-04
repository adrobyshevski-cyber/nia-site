# NIA Platform — архитектура объединения и roadmap

**Статус:** план, не реализация. Дата: 2026-11-30.
**Область:** `C:\work\nia_site` (сайт, CRM, /demo, StoryAudit) + `C:\work\dissolved_brand` (Dissolved Brand Builder).
**Цель:** один продукт «клиент → кейс → аудит → бренд-программа», где Owner видит прогресс каждого этапа, правит спорные места и утверждает гейт в одном окне.

---

## 0. TL;DR

1. **Не сливать код в один монолит.** Оставить три исполняемых контура (Edge/CRM, Console, Builder) и объединить их **идентичностью, авторизацией, контрактами и одним UI**.
2. **Единица работы — кейс клиента (`case`)**, а не лид и не отдельный аудит. Лид → сделка → `case` → 5 стадий + release. Аудиты (экспресс StoryAudit и глубокий Stage 01) — две формы одного `audit_run`, привязанного к кейсу.
3. **Один вход.** Cookie владельца на `.narrativeintelligence.ru`, Console проверяет её, Builder получает короткоживущий JWT (60 с). Никаких трёх паролей.
4. **Упрощаем не методологию, а интерфейс и оркестрацию.** Пять стадий, F/I/H/U, evidence, гейты и hash-chain остаются. Убираем выбор провайдера/модели из основного потока, preview-переключатель, шестой равноправный этап, ручное заполнение чек-листа.
5. **Окно этапа = документ + правка + гейт на одном экране.** Iframe заменяется на schema-driven блоки; unresolved и QA-замечания становятся `ReviewIssue`, которые решаются прямо в поле, а не в отдельной вкладке.
6. **Прогресс честный:** фазы + вес задач + P50/P90 по истории `TaskRun`. Без истории показываем «фаза N, прошло X, оценка ~Y», а не фальшивые 100%.

**Оценка:** MVP того, что просит Owner (единый кейс, прогресс/ETA, окно этапа с правкой и гейтом), — **8–9 недель** при полной занятости. Полный целевой объём (VPS, единый контур, упрощённый алгоритм, объединение аудитов, hardening) — **13–16 недель**; при 20 ч/нед — **7–9 месяцев**.

---

## 1. Что есть сейчас (факты, не замысел)

### 1.1 `nia_site` — Edge + CRM + аудит

| Блок | Факт | Код |
|---|---|---|
| Сайт, insights, SEO | 18 страниц, статические ассеты Cloudflare Workers | `public/`, `worker.js` |
| Заявки | Telegram + автозапись в D1 | `lib/lead.js`, `lib/crm.js` |
| CRM | лиды, сделки, активности, напоминания cron `*/15`, CSV, retention 180 дней, пагинация | `lib/crm.js`, `migrations/0001–0003`, `public/crm/` |
| `/demo` | воронка, лимиты, отчёт по токену, авто-публикация | `lib/audit.js`, `lib/audit-engine.js` |
| StoryAudit | внешний FastAPI на домашнем ПК через туннель, `AUDIT_SERVICE_URL` | контракт `/audit`, `/state`, `/report`, `/publish` |
| Ручной аудит из карточки лида | `POST /api/audit/manual` без лимитов, `leads.audit_job` | `lib/audit.js`, `lib/crm.js` |
| Аутентификация | одна cookie `nia_studio`, один пароль, ролей нет | `lib/auth.js` |
| Тесты | lead 20, studio 19, import 12, audit 49, crm 54, links 0 | `scripts/check-*.mjs` |

**Ключевое ограничение:** аудит привязан к **лиду** через `report_token`, а не к клиенту/кейсу. Retention через 180 дней обезличивает лид — вместе с ним теряется связь с отчётом и будущим кейсом.

### 1.2 `dissolved_brand` — Builder

| Блок | Факт | Код |
|---|---|---|
| API | FastAPI, JWT/internal auth, tenant scope, audit log | `builder/api/` |
| Движок | DB-очередь (`SKIP LOCKED` на PG), retry, идемпотентность, бюджет, egress-guard | `builder/worker/queue.py`, `domain/budget.py`, `domain/privacy.py` |
| Стадии | 5 брендинговых + Brand OS Kit (6-я), 6 гейтов, hash-chain решений | `builder/domain/gates.py`, `approval.py`, `stages.py` |
| Промпты | 45 промптов (10+8+6+7+7+7), tier-роутинг, детерминированная сборка HTML | `prompts/`, `pipelines/stage01–06`, `render/` |
| UI | Next.js 15: клиенты, стадии, HTML-iframe, гейт, inputs, exports, admin | `apps/web/` |
| Цепочка | 01→06, пауза на каждом гейте, resume/cancel, выбор модели/провайдера, preview | `api/routers/chain.py`, `components/ChainPanel.tsx` |
| Хранилище | local FS / S3/MinIO, Alembic `0005` | `storage.py`, `migrations/` |
| Тесты | 302 теста, CI: pytest 3.11/3.12, evals, PG, MinIO, web build + e2e | `tests/`, `.github/workflows/ci.yml` |
| Деплой | **не задеплоен**, проверен локально/CI | — |

### 1.3 Что уже почти совпадает

- «Нарративный аудит» существует **дважды**: экспресс-отчёт StoryAudit и Stage 01 Builder. Это не дублирование продукта, а два режима одного аудита (`express` / `deep`). Их нужно свести в один реестр доказательств.
- Лимиты, бюджет, QA, evidence, Excel/CSV, Telegram — уже есть, их не надо изобретать.

---

## 2. Продуктовая рамка: один клиент — один кейс

```
Лид (маркетинг)  →  Сделка (деньги)  →  Кейс (работа)  →  Артефакты (ценность)
     D1                 D1                D1 + PG           PG + MinIO + D1-ссылки
```

**Три плоскости продукта:**

| Плоскость | Что делает | Где живёт |
|---|---|---|
| **Acquire** | сайт, /demo, форма, отчёты по токену, Telegram | Cloudflare Edge + KV |
| **Sell / CRM** | лиды, сделки, напоминания, сроки, воронка | Cloudflare Edge + D1 |
| **Deliver / Case** | аудит, 5 стадий, правки, гейты, экспорт, Brand OS | VPS: Console (Next) + Builder (FastAPI/PG/MinIO) |

Клиент не должен «проваливаться» между сервисами: из карточки сделки одна кнопка «Открыть кейс», из кейса видно сделку, историю аудитов и письма/напоминания.

### 2.1 Что меняется в сущностях

- `lead` остаётся маркетинговой записью и **обезличивается** по retention.
- Появляется долговечный `client` (создаётся при выигрыше сделки или вручную) — он не обезличивается, пока есть активный кейс.
- `case` — рабочая единица: `client_id`, профиль (`audit|strategy|program|release`), ссылка на `builder_client_id`.
- `audit_run` — либо `express` (StoryAudit), либо `deep` (Stage 01). Оба пишут в `evidence`/`source` одного кейса.
- `stage` — по-прежнему 5+1, но UI показывает 5 стадий и отдельный **Release** (см. §6).

Это снимает главный конфликт: CRM хранит отношения и деньги, Builder — методологию и артефакты, а `case` их связывает.

---

## 3. Целевая архитектура

```mermaid
flowchart TB
  U[Owner / клиент] --> CF[Cloudflare Edge<br/>worker.js + static + D1 + KV + cron]
  CF -->|/demo, /r, /api/lead, /api/crm| D1[(D1 nia-crm)]
  CF -->|/api/auth, session cookie| U
  CF -->|/console, /app| CON[Console<br/>Next.js 15 на VPS]
  CON -->|CRM API + JWT| CF
  CON -->|Builder API + 60s JWT| API[Builder API<br/>FastAPI]
  API --> PG[(PostgreSQL)]
  API --> S3[(MinIO / S3)]
  API --> W[Worker loop<br/>jobs, LLM, QA, render]
  W --> LLM[LLM providers<br/>OpenCode / custom]
  CF -->|/audit| AUD[StoryAudit<br/>FastAPI]
  AUD --> PG2[(PostgreSQL)]
  API -->|import express evidence| AUD
  CF -.webhooks HMAC.-> API
  API -.events HMAC.-> CF
```

### 3.1 Ответственность компонентов

| Компонент | Владеет | Не делает |
|---|---|---|
| **Cloudflare Worker** | публичный сайт, приём заявок, CRM, /demo, отчёты по токену, IdP, cron, D1 | не хранит артефакты стадий, не запускает LLM |
| **Console (Next.js)** | единый UI владельца: дашборд, клиенты, карточка, Stage Studio, release, настройки | не хранит бизнес-данные, только кэш и UI-состояние |
| **Builder API + worker** | кейсы, источники, стадии, очередь, QA, гейты, hash-chain, экспорт | не знает про лиды, деньги и retention |
| **StoryAudit** | экспресс-аудит сайта, HTML/PDF отчёт, публикация | не владеет кейсом; отдаёт evidence по контракту |
| **PostgreSQL** | источник правды по кейсам/стадиям/решениям | — |
| **D1** | источник правды по лидам/сделкам/клиентам/кэшу стадий | — |

### 3.2 Почему не один монолит

- Cloudflare Worker не потянет Python-пайплайны, очередь, Postgres, MinIO и LLM-таймауты.
- Перенос CRM в Python лишает нулевого ops на Edge и ломает уже работающие cron/Telegram/лимиты.
- Перенос Builder в Worker невозможен по рантайму.
- **Strangler-путь** дешевле: сначала контракты и SSO, потом UI, потом (опционально) перенос экранов CRM в Console.

### 3.3 Где живёт Console

**Решение на текущий этап: local-first.** Console запускается на том же ПК, что Builder, и ходит в него по `127.0.0.1`. Cloudflare остаётся фронтом для сайта, CRM, D1 и StoryAudit. Builder **не публикуется** наружу — это меньше поверхности атаки и не требует VPS.

Pages-спайк возможен, но тогда Builder придётся открыть через туннель + service token/Cloudflare Access. Это допустимо для теста, но не является более простым вариантом.

VPS возвращается в план, когда появится клиентский SLA, второй пользователь или необходимость работать не с того ПК. Архитектура Console остаётся stateless, поэтому переезд — 1–3 дня.

---

## 4. Сквозная идентичность и синхронизация

### 4.1 Идентификаторы

| Сущность | Где создаётся | Ключ | Ссылки |
|---|---|---|---|
| `lead` | D1 | UUID | `client_id` после конверсии |
| `client` | D1 | UUID | `lead_id`, `builder_client_id` |
| `deal` | D1 | UUID | `client_id` |
| `case` | D1 (метаданные) + PG (работа) | `case_uid` (UUID) | `client_id`, `builder_client_id` |
| `audit_run` | D1 индекс + KV/PG блобы | UUID | `case_uid`, `external_id` |
| `stage` | PG | `(client_id, stage_no)` | `case_uid` в `Client.external_ref` |

Правило: **никаких auto-increment между базами**. Только UUID + `external_ref` JSONB в PG и `builder_client_id` в D1.

### 4.2 Синхронизация

- **D1 → Builder:** создание кейса (`POST /api/integrations/cases`), загрузка источников, ручной запуск стадии. Идемпотентность по `Idempotency-Key = case_uid`.
- **Builder → D1:** события `case.created`, `stage.started`, `stage.progress`, `stage.draft_ready`, `stage.approved`, `stage.needs_input`, `release.ready`, `export.ready`. HMAC `X-NIA-Signature`, `X-NIA-Event-Id`; D1 `outbox`/`processed_events` для повторов.
- **Реconciliation:** cron `*/15` в Worker тянет `GET /api/integrations/cases/{id}/summary` для кейсов, где события не приходили > 30 мин. Это дешевле, чем доверять webhook.
- **KV** остаётся транспортом для аудитов и отчётов, но индекс аудитов — в D1 (`audit_runs`), чтобы retention и связи не терялись.

### 4.3 Read-model в D1

```sql
-- 0004_workspaces.sql
CREATE TABLE clients (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL,
  name TEXT, email TEXT, phone TEXT, site TEXT,
  source_lead_id TEXT REFERENCES leads(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active',
  consent_at TEXT
);

CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,                 -- case_uid
  client_id TEXT NOT NULL REFERENCES clients(id),
  builder_client_id TEXT UNIQUE,
  title TEXT NOT NULL,
  profile TEXT NOT NULL DEFAULT 'program',  -- audit|strategy|program|release
  status TEXT NOT NULL DEFAULT 'created',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE workspace_stages (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  stage_no INTEGER NOT NULL,
  status TEXT NOT NULL,
  revision INTEGER,
  progress_pct INTEGER,
  eta_seconds INTEGER,
  approved_at TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, stage_no)
);

CREATE TABLE audit_runs (
  id TEXT PRIMARY KEY,
  client_id TEXT REFERENCES clients(id),
  workspace_id TEXT REFERENCES workspaces(id),
  mode TEXT NOT NULL,                  -- express|deep
  external_id TEXT, report_token TEXT UNIQUE,
  status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE bridge_outbox (
  id TEXT PRIMARY KEY, event TEXT NOT NULL, payload TEXT NOT NULL,
  attempts INTEGER DEFAULT 0, next_at TEXT NOT NULL, created_at TEXT NOT NULL
);
```

`clients` намеренно **не** попадает под `applyRetention` лидов: иначе через 180 дней кейс осиротеет. Retention применяется к `leads`, а персональные данные клиента — по отдельной политике.

---

## 5. Аутентификация и доступ

Сейчас: `/studio` и `/crm` — одна cookie `nia_studio`; Builder — свой Auth.js + internal JWT; StoryAudit — `x-internal-token`.

Целевое:

1. **Один вход** на `narrativeintelligence.ru`: Worker проверяет пароль (`ADMIN_PASSWORD_HASH`), ставит `nia_session` (JWT HS256, `Domain=.narrativeintelligence.ru`, `HttpOnly`, `Secure`, `SameSite=Lax`, 7 дней, claims `sub/role/exp/jti`). `SESSION_SECRET` — общий.
2. **Console** проверяет ту же cookie через `jose` в middleware. NextAuth можно оставить только как обёртку или убрать; важно не иметь второй пароль.
3. **Builder** не имеет собственного логина для Owner: Console минтит 60-секундный JWT `aud=builder`, `sub=owner`, `case_scope`, и передаёт в `Authorization`. Это развитие уже существующего `lib/internal-auth.ts` (60 с).
4. **Worker API** принимает тот же `nia_session` для `/crm` и `/studio`; для машинных вызовов — отдельный `INTEGRATION_TOKEN` + HMAC.
5. **StoryAudit** остаётся с `x-internal-token`; публичного доступа к нему нет.
6. **CSRF/Origin** — сохранить текущую проверку `sameOrigin` в Worker и добавить её в Console/BFF.

Роли: пока Owner only. `Reviewer`/`Viewer` уже заложены в Builder — не включать, пока нет второго человека (решение R17).

---

## 6. Упрощение алгоритма

### 6.1 Принцип

Упрощаем **операторский путь**, а не методологию. Незыблемо: 5 стадий, F/I/H/U, evidence + provenance, human gate, hash-chain, бюджет и egress-guard. Убираем когнитивную нагрузку и лишние развилки.

### 6.2 Что упрощаем

| Было | Стало | Эффект |
|---|---|---|
| 6 равноправных стадий в рейле | 5 стадий + **Release** (экспорт) | минус один гейт в голове |
| Выбор провайдера, модели, preview на главном экране | «Авто» по умолчанию; override в «Дополнительно» | один клик до запуска |
| 11 статусов в UI | 5: Черновик / Генерация / На проверке / Утверждено / Проблема | понятно без легенды |
| Ручной чек-лист из 6–7 галочек | автоподсказка из QA/issues, Owner подтверждает | меньше «отметить всё» |
| Глобальный rerun стадии | rerun только секции/задачи | дешевле и быстрее |
| 45 промптов как 45 шагов | 5–8 **фаз** на стадию | прогресс читается |
| Отдельный Stage 06 gate | Release check после G05 | 5 решений + 1 выпуск |
| Технические ошибки в UI | «нужны данные» + конкретное действие | меньше тупиков |

### 6.3 Профили запуска

| Профиль | Что делает | Когда |
|---|---|---|
| `audit` | Stage 01, экспресс (URL) или глубокий (корпус) | первый контакт, /demo, продажа |
| `strategy` | Stage 01–02 | быстрый стратегический продукт |
| `program` | Stage 01–05 + Release | основной продукт |
| `release` | Brand OS + экспорт по уже утверждённым 01–05 | повторная выдача |

Профиль — поле кейса, не новая методология. Внутри `program` Owner может остановиться после любой стадии.

### 6.4 Что не упрощаем

- Нельзя утвердить стадию без `in_review`, совпадения hash/snapshot, upstream approve и закрытых hard-блокеров.
- Нельзя менять approved-версию: только новая ревизия.
- Нельзя отправлять `restricted/clinical/secret` в remote LLM.
- Нельзя, чтобы Brand OS выглядел «внедрённым» — это спецификация, а не работающая система.

### 6.5 Ускорение Stage 01

Сейчас Stage 01 — 10 промпт-единиц: `S01-P01` детерминированный (`passport`, `source_register`, база `evidence_register`, `executive_summary` собирается кодом), остальные 9 — LLM-вызовы (`proposition_map`, `landscape`, `three_layers`, `actants`, `journey`, `evidence_register`, `consistency`+`findings`, `language`+`scorecard`, `recommendations`+`roadmap`+`readiness`). Предложение:
- оставить детерминированными `passport`, `source_register`, `evidence_register`, `executive_summary`;
- экспресс-профиль: 1–3 LLM-вызова по отчёту StoryAudit + сайту, 2–4 минуты;
- полный профиль: текущие 9 вызовов, 8–15 минут;
- в экспресс-профиле `scorecard`/`roadmap`/`readiness` не выдумываются, а помечаются «не assessed» — как сейчас при отсутствии данных.

Это дает «быстрый аудит» для продажи и «глубокий» для кейса, не плодя второй продукт.

---

## 7. Stage Studio — окно этапа

### 7.1 Один экран вместо четырёх вкладок

```
┌─────────────────────────────────────────────────────────────────────────┐
│ Кейс «Acme» · 01 Аудит ✓ · 02 Стратегия ● · 03 … · Release              │
├─────────────────────────────────────────────────────────────────────────┤
│ [Документ]  Черновик r3 · 52% · осталось ~4 мин (P50 3–6)   [▶/⏸] [⋯]    │
│ ┌ секции ──────────────┐ ┌ документ ───────────────────┐ ┌ гейт G02 ───┐ │
│ │ 1 Executive summary  │ │ Executive summary       [✎] │ │ 4/6 hard ✓  │ │
│ │ 2 Аудитории      ⚠   │ │ …текст…  F · [E-12] [S-03]  │ │ ⚠ 2 спорных │ │
│ │ 3 Позиционирование ⚠ │ │ ─────────────────────────── │ │ [решить]    │ │
│ │ 4 Core Claim         │ │ Аудитории               [✎] │ │ чек-лист    │ │
│ │ …                    │ │ ○ Сегмент A …            ⚠ │ │ [Утвердить] │ │
│ │                      │ │ ─────────────────────────── │ │ hash …      │ │
│ └──────────────────────┘ └─────────────────────────────┘ └─────────────┘ │
├─────────────────────────────────────────────────────────────────────────┤
│ Run log: S02-P01 ✓ 41с · S02-P02 ✓ 55с · S02-P03 ● 12с …   $0.031       │
└─────────────────────────────────────────────────────────────────────────┘
```

- **Левая колонка** — секции + маркеры проблем.
- **Центр** — документ, а не iframe. Каждая секция — редактируемый блок.
- **Правая** — гейт, readiness, спорные пункты, hash, кнопка решения. Sticky на десктопе; внизу на мобиле.
- **Низ** — run bar и лог, сворачиваемый.

HTML-превью остаётся, но как «Печать/Экспорт» в drawer, а не основной экран.

### 7.2 Редактируемость по уровням

Полный schema-driven редактор на 66 секций — слишком дорого. Делаем три уровня:

| Уровень | Секции | Поведение |
|---|---|---|
| **A. Полная правка** | executive_summary, inputs, decisions, readiness, core_claim, positioning, direction_decision, open_rules | rich-text / форма, автосохранение, diff |
| **B. Строчная правка** | audiences, value, findings, modules, rituals, kpis, agents | таблица + drawer на запись: добавить/изменить/удалить, provenance |
| **C. Только чтение + rerun** | source_register, evidence_register, scorecard, tokens, visual_prompts, asset_qa | правка через «Перегенерировать секцию» или отдельную панель токенов |

Уровень задаётся реестром `sectionEditorRegistry` (TS) и серверным `editable` в ответе workspace. Это позволяет v1 закрыть 80% спорных мест без 66 кастомных форм.

### 7.3 Правка и версии

Правила, совместимые с текущим `approval.py`:

1. **Draft** (`draft_ready`) правится свободно, автосохранение раз в 800 мс, `If-Match: <section_hash>`.
2. **In review** первая правка создаёт **новую ревизию** `r+1` (копия + изменение), статус `draft_ready`, старый артефакт остаётся в истории. UI предупреждает: «Правка снимет текущий гейт».
3. **Approved** не правится. Кнопка «Исправить» создаёт новую ревизию и помечает downstream `outdated` (как сейчас).
4. «Сохранить и утвердить» = одна серверная транзакция: новая ревизия → deterministic QA → `in_review` → gate-decision с новым hash. Это сохраняет append-only историю и убирает «правку под уже подписанным hash».
5. Каждая правка пишет `AuditLog` + `field_edits` (path, old_hash, new_hash, actor, at) — для diff и разбора.

### 7.4 Diff и источники

- Diff: по секциям и по ревизиям, `difflib`/JSON Patch; в UI — inline «было/стало».
- Provenance: чипы `F/I/H/U` и `[E-12]`/`[S-03]` кликабельны → drawer с цитатой, URL, датой, классификацией.
- «Добавить источник» доступен из любого поля: файл/URL/заметка, с выбором scope (текущая стадия / следующие / заменить устаревшее). После добавления — impact-анализ и предложение delta-run.

### 7.5 Спорные пункты (`ReviewIssue`)

Генерируются автоматически при завершении стадии:

| Источник | Пример | Действие Owner |
|---|---|---|
| `unresolved` модели | «Не найдена цена услуги» | загрузить источник / выбрать / уточнить / отложить |
| QA warning/error | «Утверждение F без evidence» | привязать evidence / понизить до H / исправить |
| hard-check гейта | «Конкуренты не обоснованы» | добавить конкурента / обосновать выборку |
| правка Owner | «Спорно: сегмент B» | комментарий + решение |
| рассинхрон upstream | «Stage 03 устарел» | принять / перегенерировать |

Модель `ReviewIssue`:

```text
id, case_id, stage_no, stage_version_id, section_key, path,
kind: model_unresolved|qa|gate|owner|stale,
severity: info|warning|blocking,
question, context, options[],
status: open|resolved|waived|deferred,
resolution: {type, value, reason, source_ids[], field_patch},
created_by, resolved_by, created_at, resolved_at
```

Правила:
- `blocking` нельзя `waive` без причины и роли Owner;
- `resolve` может патчить поле секции (тогда создаётся ревизия) или только фиксировать решение;
- после каждого resolve пересчитывается `gate.readiness`;
- гейт нельзя утвердить, пока есть открытые `blocking`.

### 7.6 Гейт в том же окне

Правая панель показывает:

- **Hard checks** — автоматический сигнал (`sources>0`, `F с evidence`, `QA clean`, `upstream approved`, `no blocking issues`, `privacy ok`) + кнопка подтверждения.
- **Advisory** — обычные вопросы, можно ответить текстом/вариантом.
- **Спорные** — список issues с кнопками «Исправить», «Принять», «Отложить».
- **Artifact hash и snapshot** — видимые, чтобы решение было осознанным.
- **Одно действие**: «Утвердить G02» или «Вернуть на доработку» (комментарий обязателен).

Ответ API `gate/state` расширяется полем `readiness`:

```json
{
  "gate_id": "G02",
  "ready": false,
  "hard": [{"code": "B_AUDIENCE", "ok": true, "signal": "2 сегмента, evidence E-12,E-19"}],
  "advisory": [{"code": "B_TESTS", "answer": null}],
  "blocking_issues": ["ISS-4", "ISS-7"],
  "artifact_sha256": "…",
  "snapshot_id": "…",
  "can_approve": false
}
```

---

## 8. Прогресс и ETA

### 8.1 Что есть

`StageVersion.qa.progress = {task_id, done, total, updated_at}`; UI опрашивает цепочку каждые 4 с и показывает `done/total` и «прошло». `TaskRun` хранит только `created_at`; длительности задач и фазы не сохраняются, поэтому ETA посчитать нечем.

### 8.2 Модель фаз

Каждая стадия — не 51 шаг, а 5–7 фаз:

```
queued → context (2%) → tasks (78%) → repair (5%) → qa (5%) → compose (5%) → render (5%) → draft_ready
```

Внутри `tasks` — задачи промптов с весами.

### 8.3 Формула

- Вес задачи `w_i` = P50 длительности (из истории) или эвристика:
  `w_i = 8s + max_output_tokens / 45 tok/s` (tier 1/2/3 — разные константы).
- Прогресс: `pct = 100 * (Σ completed w_i + partial_current) / Σ all w_i`.
- `partial_current = clamp(elapsed / p50_i, 0.05, 0.9)`.
- ETA: `Σ remaining w_i - elapsed_current_clamped + overhead`, диапазон `P50…P90`.
- Если истории < 3 прогонов: показываем фазу и elapsed, ETA помечаем «оценка».

Пример Stage 02 (8 задач, P50 40/55/50/35/40/30/25/20 с, overhead 20 с): при 2 готовых и 12 с третьей — `~44%`, `~2 мин 20 с` (диапазон 2–4 мин).

### 8.4 Что добавить

**PG:**

```text
task_runs.started_at, finished_at, duration_ms, attempt, phase
run_events(id, job_id, seq, type, payload, created_at)
task_duration_stats(prompt_id, model_id, p50_ms, p90_ms, samples, updated_at)  -- материал. вьюха/таблица
stage_versions.progress (jsonb)  -- снапшот для быстрого чтения
```

**API:**

```text
GET /api/runs/{run_id}                  → phase, pct, eta_s, eta_range_s, tasks[], cost
GET /api/runs/{run_id}/events?after=42  → long-poll 25 с (совместимо с Edge)
POST /api/runs/{run_id}/cancel
POST /api/runs/{run_id}/retry
```

**UI:** run bar `52% · осталось ~4 мин (3–6) · $0.031`, лог задач, «пауза» (остановка после текущей задачи), «отменить». При ошибке — конкретное действие, а не stack trace.

**Честность:** процент монотонен в рамках запуска; при retry — новый run/эпоха, не «откат»; 100% только после `draft_ready`/`failed`.

---

## 9. Модель данных: изменения

### 9.1 PostgreSQL (Builder)

| Таблица | Изменение | Зачем |
|---|---|---|
| `clients` | `external_ref jsonb` (`crm_client_id`, `lead_id`), `case_uid` | связь с D1 |
| `stage_versions` | `progress jsonb`, `submitted_at`, `edited_at` | ETA и аудит правок |
| `stage_sections` | `edited_by`, `updated_at`, `version` | автосохранение и конфликты |
| `task_runs` | `started_at`, `finished_at`, `duration_ms`, `attempt`, `phase` | ETA, стоимость, диагностика |
| `review_issues` | новая | спорные пункты |
| `field_edits` | новая | diff и аудит правок |
| `run_events` | новая | прогресс/SSE/лог |
| `task_duration_stats` | новая | baseline |
| `chain_runs` | `profile` (`audit|strategy|program|release`) | профили |

Alembic: `0006_case_bridge`, `0007_review_issues`, `0008_run_events`.

### 9.2 D1 (CRM)

`0004_workspaces.sql` — `clients`, `workspaces`, `workspace_stages`, `audit_runs`, `bridge_outbox`, `processed_events` (см. §4.3).

Совместимость: старые `leads`/`deals` не трогаем; `clients` создаётся лениво при конверсии. Для существующих записей — бэкфилл по `report_token`/сделкам.

### 9.3 KV

`job:*` и `report:*` остаются; добавляем `audit_index:*` только как кэш, источник правды — D1.

---

## 10. API-контракты (дельты)

### 10.1 Builder

```text
POST /api/integrations/cases                  case_uid, client, profile, site
GET  /api/integrations/cases/{case_uid}/summary
POST /api/integrations/cases/{case_uid}/sources   (URL/файл от Console)

GET  /api/cases/{id}/stages/{n}/workspace
     → {version, sections[], editable, issues[], gate{readiness}, run{progress,eta}, sources[]}
PATCH /api/cases/{id}/stages/{n}/sections/{key}    If-Match: etag
POST /api/cases/{id}/stages/{n}/sections/{key}/rerun
POST /api/cases/{id}/stages/{n}/issues/{issue_id}/resolve
POST /api/cases/{id}/stages/{n}/submit
POST /api/cases/{id}/stages/{n}/gates/{gate_id}
POST /api/cases/{id}/stages/{n}/save-and-approve
GET  /api/cases/{id}/runs/{run_id}/events?after=seq
POST /api/cases/{id}/release                 (Brand OS + ZIP)
```

Существующие `/clients/*` сохраняются как алиасы/внутренний слой; публичный контракт Console — `/cases/*`.

### 10.2 Worker

```text
POST /api/integrations/builder/events     HMAC, идемпотентность
GET  /api/crm/clients/:id/workspace       read-model для карточки
POST /api/crm/leads/:id/convert           lead → client (+ case опционально)
GET  /api/audits?client_id=…              единый реестр express/deep
POST /api/audits/:id/import-to-case       прикрепить отчёт как source
```

### 10.3 Ошибки

- `409` — hash/ETag/snapshot mismatch, стадия занята, upstream устарел.
- `422` — schema/QA/hard-check с `detail` по полям.
- `402` — бюджет.
- `403` — egress/privacy/роль.
- Все ответы с `Idempotency-Key` для запусков, approve, экспорта.

---

## 11. Деплой и эксплуатация

### 11.1 Целевое окружение

**Сейчас (local-first):**

| Компонент | Где | Стек |
|---|---|---|
| Cloudflare Worker + D1 + KV | Edge | существующий |
| Console (Next 15) | локальный ПК, `127.0.0.1:3000` | Node 22 |
| Builder API/worker | локальный ПК, `127.0.0.1:8100` | Python 3.12, uvicorn + worker |
| StoryAudit | локальный ПК + туннель `audit.` | существующий FastAPI |
| PostgreSQL (StoryAudit) | локальный ПК | существующий |
| Builder DB/storage | SQLite/local FS (MVP) | без MinIO/PG |
| Cloudflare Tunnel | только `audit.` (и `api.` при Pages-спайке) | существующий |

**Позже (VPS):** Console + Builder + StoryAudit + PostgreSQL + MinIO + Caddy на одном VPS, ~€15–25/мес. Перенос — отдельная фаза, не блокирует P1–P4.

LLM — по факту: чистый прогон 01–05 на Haiku — $0.115–0.198 по замерам, наблюдаемый кейс — ~$0.5 с повторами. Бюджет планируется на клиента/кейс; модель и провайдер выбираются. Детали — `MODEL_BUDGET_OPUS.md`.

### 11.2 Обязательные вещи до первого клиента

- Бэкап PG + MinIO + D1 (`wrangler d1 export`), проверка restore раз в квартал.
- `AUTH_BYPASS` только локально; в проде — нет.
- Service-to-service токены и HMAC-секреты в секретах, не в git.
- Логи: structured JSON, request id, case_uid, run_id; алерты на failed jobs, диск, 5xx.
- Retention: лиды 180 дней; кейсы/артефакты — по договору; экспорт — по запросу.
- Privacy: egress-guard уже есть; добавить запрет экспресс-аудита на `restricted`-домены.

### 11.3 Local-first: что обязательно до первого клиента

- Автозапуск Builder API + worker при входе (по аналогии с StoryAudit); watchdog каждые 45 с.
- `healthz` + алерт в Telegram, если API/worker/StoryAudit недоступны.
- Ежедневный `python -m builder.cli backup` + копия на внешний диск/R2; D1 export еженедельно; restore drill.
- Питание: UPS или хотя бы запрет сна/гибернации; Windows Update — вручную/окно.
- Безопасность: BitLocker, отдельный пользователь/VM, никаких проброшенных портов, Builder только на localhost.
- Честный SLA: «сервис работает, когда включён ПК»; клиенту уходит HTML, а не портал.

Переезд на VPS позже: поднять VPS, перенести БД/storage, включить SSO, переключить DNS (`app.`/`api.`), оставить локальный fallback на месяц.

---

## 12. Roadmap и оценка

Оценка — в человеко-днях одного разработчика с ИИ-ассистентом, 5 дней в неделю. В скобках — календарь при последовательной работе.

| Фаза | Содержание | Дни | Результат |
|---|---|---:|---|
| **P0. Local runtime** | автозапуск Builder API/worker, watchdog, health/алерты, бэкапы SQLite/storage, туннель StoryAudit, secrets, локальная Console | 8 (1.5–2 нед) | работает без VPS; зависит от домашнего ПК (осознанно) |
| **P1. Идентичность и кейсы** | ✅ 2026-11-30: `clients/workspaces`, конверсия лида, bridge `sync-cases.py`, Console `/crm`, вход по паролю через Builder. Cookie-SSO между доменом и localhost не делали (local-first), webhook заменён polling-ом | 12 (2.5 нед) | «Открыть кейс» из CRM, статусы стадий в D1 |
| **P2. Прогресс и ETA** | ✅ 2026-11-30: `task_runs` timing, `qa.progress` (phase/percent/ETA/tasks), baseline P50/P90, run bar и лог задач. `run_events` заменён на снимок `progress.tasks`; pause/cancel/retry — далее | 7 (1.5 нед) | честные % и ETA, переживает reload |
| **P3. Stage Studio** | ✅ P3.1 2026-12-01: workspace-эндпоинт, документ из JSON, issues и гейт в одном окне. ✅ P3.2 2026-12-01: правка уровня A (`PATCH` + `If-Match`, автосейв, ревизии in_review/approved, AuditLog). ✅ P3.3 2026-12-01: уровень B — таблицы записей + drawer. ✅ P3.4 2026-12-01: diff ревизий, provenance-дровер `S..`/`E..`, добавление источника из окна (delta-run — подсказкой). **P3 закрыт** | 14 (3 нед) | правка этапа в одном окне |
| **P4. Issues и inline-гейт** | ✅ 2026-12-01: `ReviewIssue` из QA/`unresolved`, resolve/waive/defer с правкой секции, readiness-сигналы, approve из окна одной транзакцией + аудит. Осталось: release gate (`stage_no=6`) в этом же окне | 9 (2 нед) | спорные решаются и утверждаются на месте |
| **P5. Упрощение алгоритма** | ✅ 2026-12-01: профили `audit/strategy/program/release` (ограничивают цепочку), `provider: auto` по умолчанию, 5 операторских статусов, рейл 5+Release, подсказка чек-листа из readiness, фазы задач. Отложено: секционный rerun (нужен фильтр задач в пайплайнах), авто-сборка Brand OS | 8 (1.5–2 нед) | один клик до программы, меньше развилок |
| **P6. Объединение аудитов** | ✅ 2026-12-01: D1 `audit_runs` + `/api/bridge/audits`, `imported_audits` в Builder, текст отчёта → `SourceDocument(kind=audit, Stage 01)`, `sync-audits.py` в watchdog, экран «Аудиты» в Console. Осталось: публикация экспресс-отчёта как артефакта кейса (сейчас — источник evidence) | 8 (1.5–2 нед) | аудит привязан к клиенту, а не к лиду |
| **P7. Hardening** | ✅ 2026-12-01: e2e-смоук и load-скрипт (5 параллельных), JWT `aud`, SSRF, retention CLI, `/api/metrics`, RUNBOOKS. ✅ 2026-12-04: публичный `/healthz`, `alert_monitor.py` в watchdog, GitHub `Uptime` каждые 15 мин, restore drill (RTO 8,8 с) | 8 (1.5–2 нед) | готовность к платным кейсам |
| **Итого (local-first)** | | **74 (≈15 нед)** | +15–20% буфер → **17–18 недель**; переезд на VPS позже — ещё +8 дней |

### 12.1 Что можно ускорить

- **MVP за 8 недель:** P1 (в сокращении: SSO + кейсы без полного shell) + P2 + P3 (только A-уровень, без diff) + P4 (issues из unresolved + readiness, без автогенерации всех QA) + минимум P0 (локальный Builder + автозапуск, без полного hardening). Итого ~40 дней.
- **Параллельные треки:** P6 можно вести параллельно P3–P4 (разные люди/контексты); P2 и P3 частично независимы после P1.
- **Отложить:** перенос экранов CRM в Console, SSE (хватит long-poll), визуальный редактор токенов, PDF, Reviewer/Viewer, полноценный schema-form для всех 66 секций.

### 12.2 Контрольные точки

| Точка | Критерий |
|---|---|
| **M1** (конец P1) | лид → кейс одной кнопкой; stage approved виден в CRM ≤10 с; повтор webhook не создаёт дубль |
| **M2** (конец P2) | после 2 задач ETA ошибается <30%; reload не теряет прогресс; 100% только по факту |
| **M3** (конец P3) | ✅ 2026-12-01: правка секций A/B, approved неизменяем (только force-revision), diff ревизий, provenance и источники в окне этапа |
| **M4** (конец P4) | ✅ 2026-12-01: blocking issue → 409; resolve снимает блокировку и обновляет readiness; approve из окна пишет hash-chain |
| **M5** (конец P5) | Owner проходит кейс за 5 решений + 1 release; провайдер/модель не спрашиваются |
| **M6** (конец P6) | ✅ 2026-12-01: отчёт привязан к кейсу в D1 и Builder, текст импортируется источником Stage 01, ссылка открывается из Console (после применения D1 `0005` на remote) |
| **M7** (конец P7) | ✅ 2026-12-04: e2e-смоук зелёный, 5 параллельных цепочек без потерь, retention dry-run/apply, runbook/metrics/алерты на месте, restore drill выполнен (RTO 8,8 с), внешний uptime-чекер включён |

### 12.3 Если делать вдвоём

Разделение: один — Console/UX (P3–P5), второй — Builder/интеграции (P1–P2, P6). Календарь сокращается до **9–11 недель**, но растёт цена синхронизации контрактов: зафиксировать OpenAPI/TS-типы в первую неделю.

---

## 13. Риски и меры

| Риск | Вероятность | Влияние | Мера |
|---|---|---|---|
| Schema-driven редактор расползается на 66 секций | высокая | высокая | уровни A/B/C, v1 только A + ключевые B |
| Двойная запись D1/PG расходится | средняя | высокая | outbox + idempotency + reconciliation cron + read-model |
| Потеря связи из-за retention лидов | высокая | высокая | долговечный `clients`, retention не трогает кейсы |
| Домашний ПК как прод | высокая | высокая | P0: VPS + бэкапы + мониторинг |
| Долгие LLM-задачи и таймауты Edge | средняя | средняя | очередь на VPS, long-poll, не держать HTTP-запрос на Edge |
| Стоимость повторных прогонов | средняя | средняя | section rerun, бюджет, baseline, «Авто» |
| Правка «под подписью» | средняя | высокая | ревизия + hash + save-and-approve транзакция |
| Утечка методологии/секретов | низкая | высокая | промпты только на сервере, экспорт без промптов, egress-guard |
| Один Owner = bus factor | высокая | высокая | runbooks, бэкапы, документированные решения |

---

## 14. Что сделать на этой неделе (без риска)

1. **Зафиксировать контракт кейса:** `case_uid`, `client_id`, `external_ref`, события; положить OpenAPI/JSON Schema в `docs/contracts/`.
2. **Добавить в Builder миграцию timing-полей** и писать `started_at/finished_at/duration_ms` — без этого ETA не появится никогда.
3. **Снять baseline** по последним прогонам (`task_runs`): P50/P90 по prompt/model — одна таблица, без UI.
4. ~~**Сделать read-only прототип Stage Studio**~~ — **готово 2026-12-01** (P3.1): `/stages/{n}/workspace`, три колонки, документ из JSON, QA-issues и гейт на одном экране.
5. **Поднять VPS и Builder за туннелем** (даже без Console): это снимает главный риск и разблокирует P2–P4.

---

## 15. Решения: статус

Полный реестр — `DECISIONS.md`. Кратко:

**Уже заданы Owner:**

1. **Юрисдикция:** предварительно РФ/Беларусь; сервис — только для Owner; клиенту уходят HTML-отчёты; клиентских аккаунтов нет. PII — в CRM, Builder — с псевдонимными `case_uid`. Не блокирует старт.
2. **Бюджет:** наблюдаемый кейс ≈ $0.5 на Haiku; бюджет — на клиента/кейс; провайдер и модель выбираются. Дефолт — Haiku, Opus — только opt-in критик (см. `MODEL_BUDGET_OPUS.md`).
3. **Выдача:** только approved HTML; PDF/портал/автоотправка писем — вне v1.

**Рекомендации, ждут подтверждения:**

4. **Console:** Pages-спайк 2 недели, Builder — VPS; Console stateless, переезд 1–3 дня.
5. **CRM:** `/crm` остаётся продажным домом, Console — доставка; перенос — после P4.
6. **Release gate:** G-OS сохраняется технически, в UI — Release; Brand OS по кнопке.
7. **Редактируемые секции v1:** 24 секции, закрывают все hard-checks.
8. **Auth:** Owner only + TOTP; **Retention:** лиды 180 дней, кейсы 12/24 мес; **VPS:** провайдер/регион ещё открыт.

---

## Приложение A. Соответствие «сейчас → цель»

| Сейчас | Цель | Переиспользуем |
|---|---|---|
| `leads` + `deals` | `clients` + `workspaces` + `deals` | `lib/crm.js`, миграции, экраны |
| `leads.audit_job` + `report_token` | `audit_runs` + `case_uid` | `lib/audit.js`, `audit-engine.js` |
| `/crm` vanilla | карточка в Console + fallback | `public/crm/` |
| Next stage page + iframe + GateForm | Stage Studio (документ + issues + gate) | `apps/web/app/.../stages/[n]`, `GateForm`, `StageActions` |
| `ChainPanel` 01→06 с knobs | run bar + профили + Release | `components/ChainPanel.tsx` |
| `qa.progress N/M` | фазы + веса + P50/P90 + ETA | `worker/handlers.py`, `pipelines/base.py` |
| `unresolved` read-only | `ReviewIssue` + resolve | `normalize_unresolved`, `qa.py` |
| 6 гейтов, ручной чек-лист | 5 гейтов + Release, readiness | `domain/gates.py`, `approval.py` |
| `StageSection` JSON | блоки с editable-уровнями | `models.py`, `contracts.py`, `render/` |

## Приложение B. Оценка по компонентам (для планирования)

| Компонент | Дни | Комментарий |
|---|---:|---|
| VPS/DevOps | 8 | Dockerfile/compose, Caddy, бэкапы, CI |
| Auth/SSO | 3 | cookie + JWT + middleware |
| Интеграция кейсов | 6 | D1, webhooks, outbox, reconciliation |
| Console shell + клиенты | 3 | дашборд, карточка, навигация (на базе существующих страниц) |
| Прогресс/ETA | 7 | timing, events, baseline, UI |
| Stage Studio | 14 | блоки, правка, ревизии, diff |
| Issues + gate | 9 | модель, resolve, readiness, транзакция |
| Упрощение алгоритма | 8 | профили, release, defaults |
| Аудиты | 8 | реестр, импорт, просмотр |
| Hardening/тесты/доки | 8 | e2e, нагрузка, безопасность |
| **Итого** | **74** | с буфером ~85–89 |

> Оценки — не обещание сроков. Они предполагают, что методология и промпты не меняются, а текущие тесты (302 Builder + 54 CRM) остаются зелёными на каждом шаге.

### 12.4 ML-слой (опционально, поверх roadmap)

Детерминированные проверки и узкий ML могут снизить бюджет на 25–40% без смены методологии: `readiness` — кодом (после shadow); `consistency` — только QA-кросс-чек; `scorecard` — позже; эмбеддинги/reranker — для контекста, NER/извлечение — для цен и evidence. Локальная LLM на текущем объёме не окупается. Фазы M0–M2 — **+19–28 дней**, M0 можно вести параллельно P2. Подробности и критерии отказа — `ML_LAYER_PLAN.md`.

## См. также

- `DECISIONS.md` — реестр решений и их статусы.
- `MODEL_BUDGET_OPUS.md` — расчёт Opus 5.5, профили бюджета, графика, A/B-план.
- `ML_LAYER_PLAN.md` — детерминированный/ML-слой, карта задач, shadow-mode, roadmap.
- `LOCAL_RUNTIME.md` — работа без VPS: автозапуск, watchdog, бэкапы, безопасность, приёмка.
