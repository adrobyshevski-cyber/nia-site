# HANDOFF — NIA

Документ для того, кто продолжит работу: что где лежит, как деплоится, что уже проверено, где грабли. Обновляется при каждом значимом изменении.

- Последнее обновление: **2026-12-11**
- Версия Worker'а: `926dda46…` (деплой вручную 2026-12-11: поиск лидов + запрет перепривязки кейса), предыдущая — `9ecdfdbc…`, до неё `07c272dc…`, `e324c4d4…`
- Локальный репозиторий: `C:\work\nia_site`, ветка `main` (актуальный коммит — `git log -1`)
- Сервис аудита: `C:\work\narrative_audit` (StoryAudit), `main` = `ae316b4`
- Ротация `CLOUDFLARE_API_TOKEN`: 2026-11-26 (Roll в dash), предыдущее значение отозвано (`401`)

**Готово: сайт и SEO, заявки, /studio, /demo, CRM на D1, клиенты/кейсы (P1), Stage Studio P3.1–P3.4, issues и inline-гейт P4, профили P5, реестр/импорт аудитов P6, hardening P7, uptime/алерты/restore drill, SEO-подготовка (schema, RSS, уникальные OG, IndexNow). Из бэклога: VPS, Resend, `.docx`; отложены секционный rerun, авто Brand OS и публикация экспресс-отчёта артефактом (раздел 13).**

---

## 1. Что это

Сайт агентства **narrativeintelligence.ru** — статика на edge + один Worker: приём заявок, редакция статей, демо-аудит с QR и раздача отчётов.

| Параметр | Значение |
|---|---|
| Хостинг | **Cloudflare Workers Static Assets** (не Pages!) |
| Worker | `broad-paper-a8b7` — имя менять нельзя, к нему привязаны домены |
| Домены | `narrativeintelligence.ru`, `www.narrativeintelligence.ru`, `audit.narrativeintelligence.ru` (туннель) |
| Аккаунт Cloudflare | `9c43f65513791f4aaf18522bf44c7d28` (a.drobyshevski@gmail.com) |
| Репозиторий | `github.com/adrobyshevski-cyber/nia-site`, ветка `main` |
| KV `AUDIT_KV` | namespace `nia-audit`, id `d4bb0d870ea84be287c6b7e90bc5376a` |
| D1 `DB` | база `nia-crm`, id `8b00676a-4065-477c-a031-02bfebbbc7bf` (CRM) |
| Сборка | нет, кроме раздела insights (Markdown → HTML) |
| Язык контента | русский, `lang="ru"` |

## 2. Архитектура

```
public/                        ← корень ассетов, отдаётся как есть
  index.html                    лендинг
  404.html                      404 (not_found_handling: 404-page)
  styles.css script.js lead.js  общие стили, меню, обработчик форм заявок
  _redirects robots.txt sitemap.xml site.webmanifest
  favicon.svg favicon-32.png apple-touch-icon.png icon-512.png
  og/                           OG-картинки 1200×630
  audit/index.html              Narrative Audit + форма заявки
  brand/index.html              Dissolved Brand + тизеры кейсов (маркер cases:brand)
  brand/na-sleduyushchiy/       ← ГЕНЕРИРУЕТСЯ из content/cases/na-sleduyushchiy.*
  cases.css                     стили тизеров и страниц кейсов
  insights/                     ← ГЕНЕРИРУЕТСЯ из content/articles
  practices/                    6 страниц; audit.html и brand.html — meta-refresh заглушки
  demo/                         /demo: экспресс-аудит для QR (index.html, demo.css, demo.js)
  privacy/index.html            политика обработки ПД (черновик, плейсхолдеры реквизитов)
  studio/                       админка редакции (index.html, studio.css, studio.js, cases.js, import.js)
  crm/                          CRM: вход, список лидов, карточка (index.html, crm.css, crm.js)

content/articles/*.md           ← ИСТОЧНИК ПРАВДЫ для insights
content/cases/*.json|*.html     ← ИСТОЧНИК ПРАВДЫ для кейсов: метаданные + тело страницы
templates/insights-article.html шаблон статьи (форма заявки, canonical, OG внутри)
templates/case-page.html        обёртка страницы кейса (head, OG, плашка, форма, подвал)

lib/lead.js                     заявки: валидация + Telegram (текст и файлы)
lib/audit.js                    /demo: лимиты, квота события, задачи в KV, /r/<token>/
lib/audit-engine.js             адаптер движка: stub | storyaudit HTTP
lib/crm.js                      CRM на D1: лиды, сделки, активности, /api/crm/*
lib/auth.js                     пароль /studio, подписанная cookie, лимит попыток
lib/frontmatter.js              разбор и сборка файла статьи
lib/github.js                   GitHub Contents API: чтение, коммит, удаление
lib/studio.js                   маршруты /studio/* (статьи и кейсы)
lib/case.js                     правила кейсов для студии: разделы, темы, валидация

worker.js                       роутинг, security-заголовки, политика кэша; scheduled: напоминания CRM, догон ручных аудитов, срок хранения
wrangler.jsonc                  конфиг Worker'а, ассетов, KV и переменных движка

scripts/build-insights.py       сборка insights из Markdown + sitemap (включая кейсы)
scripts/build-cases.py          сборка кейсов: страницы, тизеры в разделах, чистка
scripts/case_meta.py            реестр разделов и валидация метаданных кейса
scripts/check-cases.py          27 тестов кейсов: метаданные, безопасность HTML, тизеры, image
scripts/check-case-parse.mjs    12 тестов разбора HTML кейса (title, визуал, тизер, тема)
scripts/check-lead.mjs          20 тестов заявок
scripts/check-studio.mjs        29 тестов студии: статьи и кейсы
scripts/check-import.mjs        12 тестов импорта статьи
scripts/check-audit.mjs         49 тестов /demo
scripts/check-crm.mjs           65 тестов CRM: напоминания, CSV, события, срок хранения, пагинация, аудиты, документы, from-builder, скрытие builder
migrations/*.sql                схема D1: leads (+audit_job), deals (+reminded_at), activities,
                                clients/workspaces/workspace_stages (0004), audit_runs (0005, 0006 backfill)
scripts/check-links.py          ссылки, формы, SEO, дубли id, контракт клиент↔сервер
scripts/check-health.mjs        5 тестов /healthz и файлов верификации поисковиков
scripts/seo_audit.py            офлайн SEO-аудит сборки (sitemap, schema, RSS, OG)
scripts/seo_prod.py             прод-проверки SEO (workflow SEO, внешняя сеть)
scripts/indexnow.py             IndexNow для Яндекса/Bing
scripts/make-og.py              OG-картинки
scripts/make-article-og.py      OG-картинки статей
scripts/make-case-og.py         OG-картинки кейсов по content/cases/*.json
scripts/make-icons.py           favicon и иконки
scripts/make-qr.py              QR для ивентов
scripts/make-admin-password.py  пароль и хеш для /studio
docs/SEO.md                     SEO: baseline, проверки, верификация, план
_archive/                       исходные zip-архивы (в git не попадают)
```

## 3. Заявки с сайта

Форма — в контактном блоке всех 11 страниц и на `/audit/`. Заявка уходит **двумя независимыми запросами из браузера**, достаточно одного:

| Канал | Куда | Ключ |
|---|---|---|
| Email | `api.web3forms.com` напрямую из браузера | `WEB3FORMS_KEY` в `public/lead.js` (публичный по дизайну) |
| Telegram | `POST /api/lead` → Worker | секреты `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` |

Почему email не через сервер: бесплатный тариф Web3Forms отвечает `This method is not allowed. Use our API in client side or contact support with server IP address (Pro plan is required)`. Проверено реальным запросом.

Ограничения бесплатного Web3Forms: **Restrict to Domain — Pro** (ограничить домен нельзя), серверный антиспам включён, honeypot `botcheck` есть но объявлен устаревшим, hCaptcha бесплатно, лимит 250 заявок/мес.

После отправки показывается сервисное окно «Заявка отправлена. В ближайшее время с вами свяжутся». Если форма ушла обычным POST (JS не успел подписаться), Worker отвечает `303` на `referer?sent=1` — сырой JSON пользователь не увидит.

План при спаме: перевыпустить ключ Web3Forms → заменить константу в `public/lead.js` → деплой. При постоянном потоке — Resend (серверная отправка, ключ в секретах, Turnstile бесплатно).

Каждая заявка, прошедшая валидацию, **сразу пишется в CRM** (`leads`, источник `audit_form`);
контакты из `/demo` попадают туда же при выдаче отчёта (источник `demo` + `report_token`).
Если D1 недоступна, заявка всё равно уходит в Telegram — CRM не блокирует приём.

**Антиспам (2026-12-22).** В `lib/lead.js` добавлен rate limit в `AUDIT_KV` по SHA-256 хешу IP: по умолчанию 5 заявок за 10 минут и 20 в сутки на IP (env `LEAD_RATE_SHORT_MAX`, `LEAD_RATE_DAY_MAX`); превышение — `429`. Опционально поддерживается Cloudflare Turnstile: `TURNSTILE_SITE_KEY` в `public/lead.js` + секрет Worker'а `TURNSTILE_SECRET`, при включённом секрете `/api/lead` без валидного токена отвечает `403`. CSP в `worker.js` разрешает `https://challenges.cloudflare.com`.

## 4. Редакционный процесс

Источник правды — `content/articles/*.md`, `public/insights/` генерируется.

```bash
cp content/articles/_example-draft.md content/articles/<slug>.md
# заполнить front matter, draft: false
python scripts/build-insights.py
git commit -am "статья: <название>" && git push     # дальше CI задеплоит
```

Сборка обновляет страницу статьи, каталог, `articles.json`, блок «NIA / INSIGHTS» на главной и `sitemap.xml`. Страницы удалённых статей убираются по метке `<!-- generated by scripts/build-insights.py -->`.

Обязательные поля: `title`, `slug`, `description`, `lead`, `category`, `date` (`YYYY-MM-DD`), `author`, `practice`, `practice_label`. Необязательные: `category_ru`, `featured`, `draft`.

Требования: Python 3.10+, `pip install -r requirements.txt` (mistune, PyYAML, beautifulsoup4).

### 4.1. Кейсы и примеры работ

Источник правды — `content/cases/`; страницы и тизеры генерируются, руками `public/brand/<slug>/` не правим.

```bash
# 1. положить тело страницы и метаданные
cp content/cases/na-sleduyushchiy.html content/cases/<slug>.html   # один <h1>, стили/скрипты можно
# content/cases/<slug>.json: section, title, description, date, visual, teaser
python scripts/make-case-og.py          # public/og/case-<slug>.png
npm run build                          # build-cases.py + build-insights.py
python scripts/seo_audit.py && npm run check
git commit -am "кейс: <название>" && git push
```

Разделы заданы в `scripts/case_meta.py` (`SECTIONS`): `brand` → `/brand/<slug>/`, `audit` → `/audit/<slug>/`, `culture|economics|strategy|lab` → `/practices/<section>/<slug>/`. В хостовой странице должен быть маркер `<!-- cases:start:<section> --><!-- cases:end:<section> -->`; генератор сам вставляет тизер и чистит удалённые кейсы по метке `<!-- generated by scripts/build-cases.py -->`.

Ограничения тела: ровно один `<h1>`, без `iframe/object/embed`, без inline `on*`-обработчиков и внешних `src` (файлы кладём в `public/`). Тизер экранируется, поэтому HTML в JSON не работает. `sitemap.xml` собирается из `content/cases/*.json` в `build-insights.py`.

Необязательное `visual.image` (`/og/case-<slug>-shot.jpg`) заменяет цветной блок тизера картинкой-превью; файл должен лежать в `public/`, путь проверяется сборкой. Студия картинку не загружает — положите файл и укажите путь в поле «Визуал: картинка».

## 5. Деплой

**Автоматически** — пуш в `main`. GitHub Actions: `check` (сборка → тесты заявок → студия → импорт → кейсы → /demo → ссылки/SEO) → `deploy` (сборка `public/` из `content/` → `npx wrangler deploy`). `public/` собирается в CI, поэтому коммиты студии (только `content/`) деплоятся без локальной сборки. Ручной запуск: Actions → Deploy → Run workflow.

**Вручную:**

```bash
CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=9c43f65513791f4aaf18522bf44c7d28 npx wrangler deploy
```

`wrangler deploy` пишет `No targets deployed` — это нормально: триггеры не routes, а custom domains.

## 6. Секреты и доступы

| Где | Имя | Назначение |
|---|---|---|
| Worker secrets | `TELEGRAM_BOT_TOKEN` | уведомления о заявках и отчёты файлом |
| Worker secrets | `TELEGRAM_CHAT_ID` | `360726431`, личный чат `@droal1111` |
| Worker secrets | `ADMIN_PASSWORD_HASH` | вход в `/studio` и `/demo`-админку: `sha256$salt$hash` |
| Worker secrets | `SESSION_SECRET` | HMAC для cookie сессии и хешей лимитов |
| Worker secrets | `GITHUB_TOKEN` | PAT (fine-grained, Contents: R/W) для публикации статей |
| Worker secrets | `AUDIT_INTERNAL_TOKEN` | `PUBLIC_INTERNAL_TOKEN` из StoryAudit, заголовок `x-internal-token` |
| Worker secrets | `BRIDGE_TOKEN` | локальный bridge CRM ↔ Builder; тот же `BRIDGE_TOKEN` в `dissolved_brand/.env` |
| GitHub Actions | `CLOUDFLARE_API_TOKEN` | деплой из CI (`Account · Workers Scripts · Edit`), ротирован 2026-11-26 |
| GitHub Actions | `CLOUDFLARE_ACCOUNT_ID` | `9c43f65513791f4aaf18522bf44c7d28` |
| `public/lead.js` | `WEB3FORMS_KEY` | email-канал (публичный) |
| `wrangler.jsonc` vars | `AUDIT_ENGINE`, `AUDIT_SERVICE_URL` | режим движка и адрес StoryAudit |

Значений в репозитории нет. Ставить: `npx wrangler secret put <ИМЯ>`.

Телеграм-бот `@niagencybot`, токен в `@BotFather`, `chat_id` — через `https://api.telegram.org/bot<TOKEN>/getUpdates`.

Сменить пароль админки: `python scripts/make-admin-password.py` → `npx wrangler secret put ADMIN_PASSWORD_HASH`.

## 7. Что проверено и чем

| Проверка | Запуск | Покрытие |
|---|---|---|
| Заявки | `node scripts/check-lead.mjs` | 20 сценариев: валидация, honeypot, formData без JS, 303 для нативной отправки, www→apex, ошибки каналов |
| Студия | `node scripts/check-studio.mjs` | 29: пароль, сессия, Origin, коммиты, отчёт, кейсы |
| Импорт статьи | `node scripts/check-import.mjs` | 12: front matter, «паспорт», эвристики, slug, предупреждения |
| `/demo` | `node scripts/check-audit.mjs` | 49: URL/телефон, лимиты устройства и IP, квота события, конкуренты (до 2, дубли/свой сайт), маппинг состояний StoryAudit, авто-публикация (вкл/выкл/отказ), архив отчёта, HTML-файл в Telegram, деградация при сбоях |
| CRM | `node scripts/check-crm.mjs` | 65: схема на настоящем SQLite, напоминания, дедуп по `report_token`, поиск/фильтры, сделки, активность стадий, каскад при удалении, 401/403/503/404 API, документы, from-builder, скрытие builder |
| /healthz | `node scripts/check-health.mjs` | 5: без D1 — 200/skipped, живая D1 — 200/ok, сбой D1 — 503/error, файлы google*/yandex*.html — 200 без 307, обычные .html не затронуты |
| SEO сборки | `python scripts/seo_audit.py` | 11 индексируемых: sitemap ↔ noindex, canonical/OG/Twitter, title/description (с проверкой обрыва), H1, JSON-LD (Service/FAQ/Breadcrumb/Organization), RSS, OG-файлы, заглушки |
| Статика и SEO | `python scripts/check-links.py` | 200+ ссылок, редиректы, формы, canonical/OG, sitemap ↔ noindex, дубли id |
| Сборка актуальна | CI: `build-insights.py` + `git diff --quiet -- public` | забыл пересобрать → красный пуш |

В CI: lead 20, studio 29, import 12, cases 25, case-parse 12, audit 49, crm 62, health 5, seo_audit и check-links; Builder — 383 pytest. Всё гоняется до деплоя. Локальная приёмка: `npx wrangler dev`; проверка на реальном edge с настоящими секретами — `npx wrangler dev --remote`.

## 8. Админка /studio

`/studio/` — редактор статей и кейсов: вход по паролю, список с черновиками, все поля front matter, Markdown с превью, сохранение черновика, публикация, удаление, переименование slug. Вкладка «Кейсы»: загрузка `.html` → `case-parse.js` сам разбирает title, description, визуал и тизер (поля можно править), «сразу опубликовать» опционально; публикация коммитом в `content/cases/`.

```
lib/auth.js         пароль, cookie-сессия, лимит попыток
lib/frontmatter.js  разбор/сборка файла статьи
lib/case.js         правила кейсов: разделы, темы, валидация метаданных и HTML
lib/github.js       Contents API: чтение, коммит, удаление (статьи и кейсы)
lib/studio.js       маршруты /studio/*
public/studio/      вход и приложение; import.js — импорт .md/.txt, cases.js — вкладка «Кейсы»,
                    case-parse.js — авторазбор HTML в поля тизера
```

Публикация = коммит в `content/articles/<slug>.md` или `content/cases/<slug>.{json,html}`, дальше CI собирает и деплоит. Для кейсов OG-картинка: уникальная `public/og/case-<slug>.png`, если её нет — шаблон `/og/case-<theme>.png`.

Импорт: front matter → «паспорт» `Ключ: значение` → эвристики (H1, первый абзац, транслит в slug с дедупликацией, дата, категория по ключевым словам). Студия подсвечивает автоматически выведенные поля и показывает предупреждения. `.docx` не поддерживается намеренно (mammoth 405 КБ) — отложено.

Безопасность: `sha256(salt ‖ пароль)` вместо PBKDF2 (лимит 10 мс CPU на free-плане; компенсируется случайным паролем ~99 бит), cookie `HttpOnly; Secure; SameSite=Strict` на 12 ч, 8 попыток за 15 минут на IP, проверка `Origin` на мутации, GitHub-токен только на сервере, `noindex` + `X-Robots-Tag` + `Disallow: /studio/`.

## 9. SEO

Canonical и OG/Twitter на всех индексируемых страницах, `sitemap.xml` из сборки (11 URL = ровно индексируемые, включая 4 кейса), `robots.txt` с `Disallow: /api/`, `/studio`, `/crm`, `/demo`, `/privacy`, `/r/`, 301 с `www` на apex в `worker.js`, иконки и `site.webmanifest`, `noindex` на заглушках практик и отчётах `/r/` (`X-Robots-Tag`).

JSON-LD: `Organization` (+ email, contactPoint, knowsAbout, `sameAs` LinkedIn) + `WebSite` на главной; `Service` + `FAQPage` (6 вопросов из блока «Частые вопросы») + `BreadcrumbList` на `/audit/`; `Service` + `BreadcrumbList` на `/brand/`; `Article` + `BreadcrumbList` на статьях. RSS `insights/feed.xml` (+ `alternate` на статьях и каталоге), уникальные OG-картинки статей (`scripts/make-article-og.py`), блок «Материалы по теме» на `/audit/` и `/brand/`, внутренние ссылки статья ↔ сервис.

Подробно — **`docs/SEO.md`** (baseline, ручные `site:`-проверки, верификация, IndexNow, чек-лист статьи, задачи владельца).

Автоматизация:

| Проверка | Запуск | Что ловит |
|---|---|---|
| Офлайн-аудит сборки | `python scripts/seo_audit.py` (CI до деплоя) | sitemap ↔ indexability, canonical/OG/Twitter, длины и обрыв title/description, H1, JSON-LD (Service/FAQ/Breadcrumb/Organization), RSS, OG-файлы, заглушки |
| Прод-проверки | workflow **SEO** (Mon 06:00 + manual): `python scripts/seo_prod.py` | коды ответов всех URL sitemap, robots/sitemap, мета на проде, noindex у `/r/` и заглушек |
| IndexNow (Яндекс/Bing) | `python scripts/indexnow.py`, Actions → SEO → `indexnow: true` | быстрый обход изменений; ключ `public/<32hex>.txt` |

Ручная проверка видимости: инкогнито `site:narrativeintelligence.ru` в Google и Яндексе. Прямой автоматический SERP-чек из рабочей сети невозможен (антибот/капча), поэтому baseline индекс: смотреть в консолях.

Остаётся владельцу:

| Задача | Статус |
|---|---|
| Google Search Console | ✅ домен подтверждён (2026-12-04); осталось добавить `sitemap.xml` и Request indexing, если ещё нет |
| Яндекс Вебмастер | файл `yandex_4fa83fc68c671980.html` добавлен и отдаётся с 200; если статус ещё не подтверждён — нажать «Проверить». 2026-12-20: `https://narrativeintelligence.ru/sitemap.xml` (11 URL) добавлен в «Файлы Sitemap» и поставлен в очередь на обработку (read-only снят); через 1–2 дня проверить статус «Успешно» и «Страницы в поиске». IndexNow был отправлен (202, 7 URL на 2026-12-04) |
| Cloudflare Web Analytics | не включено — включить в дашборде зоны (или прислать beacon-сниппет) |
| Baseline индексации | зафиксировать через 1–2 недели в `docs/SEO.md` |

## 10. /demo — экспресс-аудит для ивентов

`public/demo/` + `lib/audit.js` + `lib/audit-engine.js`. Публичная воронка: адрес сайта → «аудит в работе» → «аудит готов» → имя, телефон, email, согласие → ссылка на отчёт. Страница `noindex`, canonical на `/audit/`, `Disallow` в robots.

### Лимиты

| Ключ | Правило |
|---|---|
| устройство (cookie на год) | 1 аудит |
| IP без метки события | 8 запусков в час |
| IP с меткой `?ev=` | 30 в час — на ивенте все гости за одним NAT |
| email | 1 отчёт на адрес, 30 дней |
| событие | 20 аудитов на метку `?ev=` (7 дней); при исчерпании заявка создаётся в статусе `manual` без движка |

Лимиты касаются только публичной воронки. Из карточки лида в `/crm/` аудит запускается
через `POST /api/audit/manual` (сессия `/studio`) **без** лимитов устройства, сети и email —
это внутренний инструмент оператора, см. раздел 12.

### Движок

`AUDIT_ENGINE` в `wrangler.jsonc`: `stub` (отладка воронки, отчёта нет) или `live` + `AUDIT_SERVICE_URL=http://audit…`.

StoryAudit работает **на домашнем ПК** и смотрит наружу через Cloudflare Tunnel:

```
запуск      scripts\boot.ps1 (супервизор) -> scripts\start-public.ps1
            PostgreSQL -> alembic -> uvicorn 127.0.0.1:8000 -> app.worker
туннель     cloudflared 2026.11.2, один коннектор, protocol: http2 (QUIC режется провайдером)
конфиг      C:\Users\User\.cloudflared\config.yml, tunnel 91b9d5f1-...
домен       audit.narrativeintelligence.ru -> CF Edge -> туннель -> 127.0.0.1:8000
сторож      scripts\watchdog.ps1 каждые 45 с: /health/ready, app.worker, cloudflared;
            лишние коннекторы убивает, упавшее перезапускает (проверено: ~60 с)
автозапуск  ярлык в папке Startup -> wscript scripts\run-supervisor.vbs -> boot.ps1
бэкап       ежедневно после 03:30, backups\storyaudit-*.dump, хранение 14 дней
```

Ограничение: без прав администратора Планировщик заданий недоступен, поэтому стек
поднимается **при входе пользователя**, а не при загрузке. Статус/снятие автозапуска —
`scripts\install-autostart.ps1 -Status` / `-Uninstall`; подробности и грабли — в
`C:\work\narrative_audit\HANDOFF.md`.

Контракт (реализован в StoryAudit, PR #1–#4):

```
POST /audit (form: website, consent=on)
  заголовки: accept: application/json, x-internal-token, x-forwarded-for, x-client-ip
  → 201 {token, state_url, report_url}
GET /audit/{token}/state   → {state, error}
GET /audit/{token}/report?inline=1[&brief=1] → самодостаточный HTML
```

Состояния сервиса → наши: `ingesting`→queued, `analyzing`→running, `review`→review, `ready`→done, `failed|rejected`→failed, `expired`→expired.

### Авто-публикация

`AUDIT_AUTO_PUBLISH` в `wrangler.jsonc`: `"0"` (по умолчанию) — каждый отчёт ждёт подтверждения в `/ui/scans`; `"1"` — при `review` воркер сам зовёт `POST /audit/<token>/publish` в StoryAudit (только с `x-internal-token`), получает `ready` и сразу отдаёт отчёт клиенту.

Гейт остаётся источником правды: сервис публикует только сканы в `succeeded`+`review`, а отказ (409) не ломает заявку — статус остаётся `review`, текст ошибки пишется в `job.autoPublishError`. Stub-демо не публикуется никогда. Чтобы фича заработала, нужен задеплоенный StoryAudit с `/publish` (иначе 404 → статус остаётся `review`).

**Включено и проверено 2026-11-27, 00:59 UTC:** StoryAudit перезапущен (`scripts/start-public.ps1`, `/publish` отвечает `403` без токена), флаг `AUDIT_AUTO_PUBLISH=1` задеплоен. Контрольный аудит `example.com` с меткой `auto-publish-check` прошёл `queued → done` без ручного подтверждения: в `review_events` запись `auto:nia-site / approve / stage_gate`, в KV `job.autoPublishedAt` и `report:<token>` на месте.

### Отчёты

| Что | Где | Срок |
|---|---|---|
| Короткий отчёт (резюме + 5 находок + 5 рекомендаций, ~19 КБ) | `/r/<token>/` | 30 дней |
| Полный отчёт (17 разделов + приложения A/B, ~100–137 КБ) | `/r/<token>/full/` | 180 дней |
| PDF | `/r/<token>/report.pdf` (прокси) | пока жив сервис |

В коротком отчёте разделы перенумерованы 1–3, есть врезка «Полная версия содержит 17 разделов», методология называется **NIA Narrative Audit v1.1**, кнопки PDF нет. Полный отчёт остаётся продуктом для платных клиентов.

Отчёты отдаём **только как HTML**: при выдаче контактов оператору в Telegram уходит файл `narrative-audit-<домен>.html` — полная версия (sendDocument), в подписи ссылки на короткую и полную версии.

### QR

```bash
python scripts/make-qr.py --ev spb-2026 --caption "Narrative Audit · демо"
# → qr/demo-spb-2026.png и .svg (в git не попадают)
```

## 11. Грабли, на которые уже наступили

| Симптом | Причина | Решение |
|---|---|---|
| `wrangler deploy` не применял заголовки | при `run_worker_first: ["/api/*"]` ассеты отдаёт edge **минуя Worker** | `run_worker_first: true` |
| Формы не отправляли письма | Web3Forms на free не принимает запросы с серверов | email из браузера, Telegram из Worker'а |
| Весь файл в диффе после сборки | `write_text()` на Windows пишет CRLF | `write()` с `newline="\n"`, `.gitattributes` — `* -text` |
| В сгенерированных статьях чужие id и дата | в шаблоне остались значения первой статьи | токены `{{UID}}`, `{{DATE}}` |
| CI: `Missing entry-point` | `wrangler-action@v3` тянул wrangler 2.x, он не читает `wrangler.jsonc` | `npm install wrangler@4` + `npx wrangler deploy` |
| `wrangler whoami` → `10001` | повторный `wrangler login --device` отозвал прежний OAuth-токен | API-токен: `CLOUDFLARE_API_TOKEN=...` |
| `*.workers.dev` дублировал сайт | маршрут включён по умолчанию | `workers_dev: false`, `preview_urls: false` |
| `_headers` не работает | Workers Assets не поддерживает `_headers` | заголовки в `worker.js` |
| Заглушки практик ранжировались | были индексируемыми | `noindex, follow` |
| Вход в `/studio` → `offset is out of bounds` | длина считалась по символам, пароль кодировался в UTF-8 | `encoder.encode(password).length` |
| `check-links.py` не видел `noindex` | в регулярке вместо `\b` оказался символ backspace | разбор meta-тегов через `findall` |
| `/studio/login.html` отдавал 307 | `auto-trailing-slash` редиректит `*.html` | вход и приложение в одном `index.html` |
| В списке студии битая запись `_example-draft` | файлы на `_` не проходят slug-валидатор | файлы на `_` не считаются статьями |
| Вход на проде → `403 чужой origin` | CSRF-проверка сравнивала Origin только с `request.url` | сравнивать с `Host` и белым списком доменов |
| Кириллица в файле превращалась в `�` | так отправлял curl из Windows-шелла | UTF-8 проверять через Python `urllib` |
| Cloudflared: `failed to dial quic` | провайдер режет UDP/7844 | `protocol: http2` в конфиге туннеля |
| Кириллица не находилась в поиске | D1/SQLite `LIKE` сравнивает регистр только в ASCII | искать в JS после сворачивания регистра (`foldSearch`, ё→е) |
| `cert.pem` не подхватывался | файл скачался в `Downloads` | положить в `C:\Users\User\.cloudflared\cert.pem` |
| Ссылка на отчёт «не открывается» | фильтрация домена у провайдера, а не ошибка приложения | проверять через edge, отдавать отчёт файлом в Telegram |
| Отчёт в `review` после скана | публикацию закрывает Stage Gate | подтвердить в `/ui/scans` или включить `AUDIT_AUTO_PUBLISH=1` (воркер зовёт `POST /audit/{token}/publish`) |
| Аудит «висит в очереди», статус не меняется | воркер сервиса упал (`ObjectDeletedError` при логировании уже удалённой задачи), INGEST остался `pending` | исправлено в StoryAudit `607c6a2`: агент читается до обработки, лог и `fail_job` защищены, итерация цикла обёрнута |
| Статус аудита в карточке залип на «в очереди» | статус в KV обновляется только тем, кто его опрашивает; закрыл вкладку — обновлять некому | `leads.audit_job` + `GET /api/crm/leads/:id/audit` (спрашивает сервис заново) + cron `*/15` догоняет, в том числе задачи из KV |
| `pg_ctl.exe` падает с `0xC0000142` | запуск из bash или без консоли | поднимать только через `Start-Process` (так делают `start-public.ps1` и `boot.ps1`) |
| Локально падают `test_concurrency` / `test_analysis_mode` | живой `app.worker` забирает задачи, созданные тестами в той же БД | `stop-dev.ps1` -> поднять только PostgreSQL -> `pytest` -> `start-public.ps1` |
| `Register-ScheduledTask` -> «Отказано в доступе» | нет прав администратора (и для S4U, и для Interactive) | автозапуск через папку Startup + процесс-супервизор |
| Супервизор зависает после первого тика | `... \| Out-File` ждёт всех наследников, а cloudflared живёт вечно | выводить в файл через `*>>`, а не конвейером |
| Файл верификации поисковика отдавал 307 | Workers Assets редиректит `*.html` → чистый URL | маршрут в `worker.js` для `google*/yandex*.html` отдаёт содержимое с 200 без `Location` |

## 11.5 Внутренние документы кейса (2026-12-09)

- `client_documents` (D1): `workspace_id`, `kind`, `title`, `html`, `sha256`, `created_at`; уникальность `(workspace_id, sha256)`.
- Bridge: `GET/POST /api/bridge/workspaces/:id/documents` (BRIDGE_TOKEN), идемпотентно по sha.
- CRM: `GET /api/crm/workspaces/:id/documents`, `GET /api/crm/documents/:id` — HTML только под сессией, `noindex`, `CSP sandbox`, без скриптов.
- Карточка клиента: блок «Документы» (R02 и будущие отчёты); клиенту не показывается.
- Наполнение: `dissolved_brand/scripts/sync-cases.py` пушит `research_reports` из Builder.
- **From-builder:** `POST /api/bridge/workspaces/from-builder` создаёт клиента, технический лид (`source=builder`, `status=won`) и workspace по `builder_client_id`; идемпотентно. Так клиент, заведённый в Builder, сразу виден в CRM.
- **Раздел «Клиенты»** в `/crm`: переключатель Лиды/Клиенты, список `/api/crm/clients`, карточка клиента с кейсом и документами; deeplink `?client=<id>`.
- **Служебный лид `source=builder`** скрыт из списка лидов по умолчанию, статистики и CSV; виден только фильтром `source=builder`.

## 12. CRM — /crm на D1

Пароль один: `/crm` закрыт той же cookie `nia_studio` (`SESSION_SECRET`, `ADMIN_PASSWORD_HASH`). Отдельных ролей нет — решено владельцем.

**Фазы 1–3 включены и проверены на проде.** Код: `lib/crm.js`, `public/crm/`, `migrations/`, `scripts/check-crm.mjs` (65 тестов).

### Включено (2026-11-27)

| Что | Значение |
|---|---|
| D1 | `nia-crm`, id `8b00676a-4065-477c-a031-02bfebbbc7bf`, регион EEUR |
| Биндинг | `DB` в `wrangler.jsonc` |
| Миграции | `0001_init.sql` … `0006_backfill_audit_runs.sql`, `0007_client_documents.sql` (внутренние документы кейса, R02); применены через `wrangler d1 migrations apply nia-crm --remote` |
| Напоминания | cron `*/15 * * * *` в `wrangler.jsonc` → `scheduled` в `worker.js` |
| Срок хранения | `CRM_RETENTION_DAYS=180`; обезличивание лидов и чистка заметок — в `scheduled` раз в сутки в 03:00 UTC |
| Токен CI | `CLOUDFLARE_API_TOKEN` в Secrets, права включают deploy с D1 |
| Проверено | `/api/crm/leads` без cookie → `401`; заявка через `/api/lead` легла в `leads`; cron отработал `sent:1, due:1`, `reminded_at` и событие `system` записаны (тестовые строки удалены) |

Вход в CLI — **OAuth через браузер**, а не конструктор токенов: `npx wrangler login` (браузер открывается сам, права включают `d1:write`). Токен нужен только CI — `CLOUDFLARE_API_TOKEN` в GitHub Secrets; для него в дашборде правится существующий `nia-site-deploy` → `Account · D1 · Edit`.

Полезное:

```powershell
npx wrangler d1 list                                    # список баз
npx wrangler d1 execute nia-crm --remote --json --command "select * from leads limit 5" -y
npx wrangler d1 migrations apply nia-crm --local        # локальная копия для npm run dev
npx wrangler deploy                                     # деплой без CI
```

Грабли:

- curl из Windows-шелла портит кириллицу в теле запроса (U+FFFD в D1) — проверять через Python `urllib` или из браузера.
- после `wrangler deploy` с новым `triggers.crons` ближайший запуск может не сработать: расписание регистрируется в момент деплоя (`schedules` → `created_on`), первый реальный тик — следующий слот. Проверять `npx wrangler tail --format json` в момент тика: в логе будет `crm reminders {"sent":N}`.
- `wrangler d1 execute --json` иногда печатает не JSON (прогресс-строки) — читать вывод без `--json` глазами или парсить последний объект.

### Поиск лидов без учёта регистра (2026-12-11)

- `listLeads` и `exportLeadsCsv`: SQL-фильтры остались только по стадии/источнику (`leadScope`), текстовый `q` ищется в JS после `foldSearch` (lowercase + ё→е) по `name/email/site/phone`. Причина: D1 — это SQLite, где `LIKE` игнорирует регистр только в ASCII, поэтому «бытхим» не находил «Бытхим» (та же правка уже была сделана для клиентов через `listClients`).
- Скан реестра ограничен: 2000 строк для списка (`SEARCH_SCAN_LIMIT`), 5000 для CSV (`CSV_SCAN_LIMIT`); без `q` список и `total` считаются в SQL, как раньше.
- Символы `%` и `_` теперь буквальные (это JS-подстрока, экранирование не нужно) — поведение «`%` не совпадает со всеми» сохранено и покрыто тестом.
- Проверено: `node scripts/check-crm.mjs` (+4 проверки) и полный путь через `wrangler dev`: `бытхим`/`БЫТХИМ` → 1 («Бытхим»), `аленка` → «Алёнка», CSV с `q` отдаёт BOM и только найденную строку.
- Задеплоено: `npx wrangler deploy` → version `9ecdfdbc…`. **С этой машины прод не проверить:** TLS-обрыв по SNI для `narrativeintelligence.ru` (известная локальная фильтрация домена, см. грабли), поэтому проверка шла локальным Worker'ом на настоящей схеме D1.

### Перепривязка кейса запрещена (2026-12-11)

- `linkWorkspace` не перезаписывает `builder_client_id`, если он уже задан и отличается: 409 «Кейс уже связан с другим клиентом Builder». Повторный link тем же id идемпотентен.
- Зачем: `scripts/sync-cases.py` в Builder ходит по кейсам CRM и звал `/cases`, который знал только `case_uid`/`crm_client_id`. Встречный проход (`from-builder`) создавал кейс для клиента Builder, а следующий прогон перепривязывал его к **новому** клиенту Builder — исходный оставался «unlinked» и цикл повторялся: **7 новых кейсов + 7 новых клиентов каждые 5 минут** (559 баз в D1 и в Builder к 05:15 2026-12-11).
- Теперь Builder в `/api/integrations/cases` принимает `builder_client_id` и считает его идентичностью (см. `dissolved_brand/docs/HANDOFF.md` §0.21), а CRM не даёт молча перепривязать кейс — цикл остановлен.
- Проверено на копии схемы: 3 прогона sync — `workspaces 7, clients 7, docs 4`, `failed 0`, число клиентов Builder не росло (559 → 559), `unlinked` = 0. Локальная D1 для проверки требует `wrangler d1 migrations apply nia-crm --local` (0005–0008), иначе `/documents` → 502 `no such table: client_documents`.
- **Дубли удалены (2026-12-11, owner approved):** было 559 кейсов/клиентов в D1 (7 тестовых имён по 75 + «Клиент A» ×30 + «СЕГОДНЯ» ×2), осталось **11** кейсов/клиентов, 8 документов и 6 стадий Бытхима не тронуты. Шаги: `wrangler d1 export` в бэкап → SQL (удаление children/rows, затем `UPDATE builder_client_id` — на таблице висит `UNIQUE`, поэтому сначала удаления) → репетиция на дампе локально → `wrangler d1 execute --remote --file` → связи восстановлены через Builder `/api/integrations/cases` с `builder_client_id` (`/cases/unlinked` = 0, все 11 пар сошлись в обе стороны).
  - Бэкап прод-D1: `dissolved_brand/var/backups/nia-crm-pre-dedup.sql`; план/скрипты — `dissolved_brand/var/run/_dedup_crm*`, `_dedup_builder.py`.
  - В Builder осталось тоже 11 клиентов (каскадное удаление 548, у каждого — `client.deleted` в аудите).

### Что уже есть

| Слой | Где | Что делает |
|---|---|---|
| Схема | `migrations/*.sql` | `leads` (+`audit_job`, `notes`), `deals` (+`reminded_at`, `amount`), `activities`, `clients`, `workspaces`, `workspace_stages`, индексы, `report_token UNIQUE` |
| Данные | `lib/crm.js` | `recordLead`, `listLeads`, `getLead`, `updateLead`, `deleteLead`, `addActivity`, `createDeal`, `updateDeal`, `stats`, `exportLeadsCsv`, `exportDealsCsv`, `applyRetention`, `dueReminders`, `runReminders`, `setLeadAuditJob`, `attachReportToLead`, `leadsWithRunningAudit` |
| Клиенты/кейсы | `lib/workspaces.js` | `convertLeadToWorkspace`, `getLeadWorkspace`, `getClientCard`, `listClients`, `listWorkspaces`, `pendingWorkspaces`, `linkWorkspace`, `applyWorkspaceStages`, `handleBridge` |
| API | `lib/crm.js` → `handleCrm` | `GET/POST /api/crm/leads`, `GET/PATCH/DELETE /api/crm/leads/:id`, `POST …/:id/deals`, `POST …/:id/activities`, `POST …/:id/convert`, `PATCH/DELETE /api/crm/deals/:id`, `GET /api/crm/clients[/:id]`, `GET /api/crm/workspaces`, `POST /api/crm/reminders/run`, `POST /api/crm/retention/run[?dry=0]`, `GET /api/crm/health`; ручной аудит — `POST /api/audit/manual` и `GET /api/crm/leads/:id/audit` (сессия `/studio`) |
| Bridge | `lib/workspaces.js` → `handleBridge` | `/api/bridge/workspaces`, `/api/bridge/workspaces/:id/link`, `/api/bridge/workspaces/:id/stages`, `/api/bridge/health`; `Authorization: Bearer BRIDGE_TOKEN` |
| Экраны | `public/crm/` | вход, сводка, список с поиском и фильтрами, карточка: контакты, **ручной аудит сайта**, отчёт `/r/<token>/`, **кейс/Console**, стадия, сделки, заметки |
| Автозапись | `lib/lead.js`, `lib/audit.js` | `/api/lead` → `audit_form`; `/api/audit/reveal` → `demo` + `report_token`, `event`, `consent_at` |

`source`: `demo` | `audit_form` | `manual`. `service`: audit, brand, culture, economics, strategy, lab. `stage`: new → contacted → qualified → proposal → won | lost (+ paused).

**Ручной аудит из карточки (2026-11-28).** В карточке лида — блок «Аудит сайта»: поле адреса (подставляется из `site`) и кнопка «Запустить аудит». Дальше `POST /api/audit/manual` (доступ — сессия `/studio`, чужие origin отсекаются) создаёт задачу с `manual: true` и `leadId`, **минуя лимиты устройства, сети и email**: это внутренний инструмент, а не публичная воронка. CRM опрашивает `/api/audit/status` каждые 5 секунд и показывает стадию; по готовности воркер сам вызывает `attachReportToLead` — в `leads.report_token` появляется токен, в контактах карточки — ссылки `/r/<token>/` и `/full/`, в ленте — событие «Отчёт аудита готов». Токен уникален: один отчёт нельзя привязать к двум лидам.

Статус не залипает: `leads.audit_job` (миграция `0003_lead_audit.sql`) помнит задачу, при открытии карточки `GET /api/crm/leads/:id/audit` спрашивает сервис **заново**, а cron `*/15` обновляет ручные аудиты, которые никто не опрашивает (в том числе задачи, найденные прямо в KV, если связь с лидом потерялась). Отчёт складывается в KV двумя версиями: короткий `/r/<token>/` — клиенту, 30 дней; полный `/r/<token>/full/` — 17 разделов, 180 дней — ровно как в `/demo`.

Смена стадии лида и сделки автоматически пишется в `activities` (`kind = stage`) — история не теряется. Дедупликация лидов — по `report_token`: демо-отчёт и последующая форма дают одну запись.

Отказоустойчивость: `recordLead` не бросает исключений и возвращает `null`, если биндинга `DB` нет или D1 вернул ошибку — приём заявок и Telegram от CRM не зависят. `/api/crm/*` без биндинга отвечает `503` с подсказкой.

**Верификация поисковиков (2026-12-04).** Файлы `google*/yandex*.html` в корне
`public/` отдаются Worker'ом напрямую с 200: Workers Assets иначе редиректит
`*.html` на чистый URL (307), а поисковику нужен точный адрес. Маршрут — в
`worker.js` (regex `^(google|yandex)…\.html$`), тесты — `scripts/check-health.mjs`.

**Реестр аудитов (P6, 2026-12-01).** Экспресс-отчёты StoryAudit жили только в KV
(`job:<id>`, `report:<token>`) и в `leads.report_token`. Теперь есть устойчивый
индекс в D1: `audit_runs` (`mode`, `external_id`, `report_token UNIQUE`, `status`,
`report_url`, `lead_id`, `client_id`, `workspace_id`). Запись — в
`lib/audits.js` (`recordAuditRun` upsert по `external_id`), вызовы из
`lib/audit.js` на старте (включая квоту и ручной аудит), на переходах статуса и
после выдачи отчёта; токен никогда не затирается пустым. При конвертации лида и
при bridge-link аудиты получают `client_id`/`workspace_id`
(`linkAuditsToWorkspace`). `GET /api/bridge/audits` (Bearer `BRIDGE_TOKEN`)
отдаёт только привязанные к кейсам аудиты с `case_uid` — их тянет
`dissolved_brand/scripts/sync-audits.py` (watchdog раз в 5 минут), вытаскивает
текст `/r/<token>/` и импортирует в Builder как источник Stage 01.
**Применено 2026-12-04:** `0005_audit_runs.sql` и `0006_backfill_audit_runs.sql`
на remote `nia-crm`. Бэкфилл поднял 1 старый отчёт (лид с `report_token`, ещё не
сконвертирован — `client_id`/`workspace_id` заполнятся при конвертации).
Retention CRM: dry-run показал 0 лидов с ПД старше 180 дней и 0 старых заметок —
обезличивать нечего; cron продолжит сам. Тест бэкфилла добавлен в
`scripts/check-crm.mjs` (идемпотентность, привязка к лиду/клиенту/кейсу).

**Клиенты и кейсы (P1, 2026-11-30).** Из карточки лида — блок «Кейс»:
`POST /api/crm/leads/:id/convert` идемпотентно создаёт durable `clients` + `workspaces`
(`workspace.id = case_uid`, `builder_client_id` пока пуст). Локальный
`dissolved_brand/scripts/sync-cases.py` раз в 5 минут тянет `/api/bridge/workspaces`,
создаёт клиента в Builder через `POST /api/integrations/cases`, связывает
`builder_client_id`, забирает summary и обновляет `workspace_stages` в D1.
В карточке появляется «Открыть в Console» (`http://127.0.0.1:3000/clients/<id>`).
`clients` не обезличиваются retention: лид можно обезличить, кейс — нет.

Сделано и задеплоено: D1 `0004_workspaces.sql` на remote, secret `BRIDGE_TOKEN`, Worker `broad-paper-a8b7` (version `dd5fc73c…`), Console `/crm`, вход по тому же паролю через локальный Builder. Smoke `лид → кейс → bridge → Console` пройден через `wrangler dev --remote` (домен с машины разработки блокирует сетевой фильтр; подробности — `docs/SMOKE_P1.md`). Полноценный cookie-SSO между доменом и localhost не делали — это осознанно для local-first.

### Фазы 2–3

- ~~сделки: сумма~~ — **готово 2026-11-27**: поле суммы при создании и правка прямо в карточке, `amount` валидируется (неотрицательное целое), показывается в `₽`;
- ~~ручное добавление лида~~ — **готово 2026-11-27**: кнопка «+ Лид», поля имя/email/телефон/сайт/контекст (`leads.notes`), после создания сразу открывается карточка;
- ~~напоминания в Telegram по `next_step_at`~~ — **готово и проверено на проде 2026-11-27**: cron `*/15`, дедупликация `deals.reminded_at` (сбрасывается при смене срока), событие `system` в ленте, кнопка «⏰ Напомнить», `POST /api/crm/reminders/run`, deeplink `/crm/?lead=<id>`;
- ~~выгрузка CSV~~ — **готово 2026-11-27**: `GET /api/crm/export.csv?type=leads|deals`, кнопки «⤓ лиды» / «⤓ сделки» (лиды — с текущими фильтрами), `;` + BOM для Excel;
- ~~сводка по событиям~~ — **готово 2026-11-27**: `stats.events` (лиды и отчёты по каждой метке `event`), чипы в `/crm/`;
- ~~срок хранения~~ — **готово 2026-11-27**: `applyRetention` — лиды старше `CRM_RETENTION_DAYS` (180) обезличиваются (имя, email, телефон, заметки, `report_token`), лиды с открытыми сделками остаются, заметки старше срока удаляются; проверить без изменений — чип «срок хранения ⏳» (`POST /api/crm/retention/run?dry=1`);
- ~~пагинация списка~~ — **готово 2026-11-27**: 50 на страницу, кнопки «Назад/Вперёд», «1–50 из N», сортировка `created_at DESC, id DESC` (одинаковые даты не дублируются между страницами);

Срок хранения решён: **180 дней**, настраивается переменной `CRM_RETENTION_DAYS` без правки кода. Выбран вариант «обезличивание», не удаление: статистика и воронка по старым лидам сохраняются, персональные данные стираются.

## 13. Бэклог

| Задача | Статус |
|---|---|
| MD как источник правды для insights | **готово** (`3dd2d1a`) |
| Автодеплой по пушу | **готово** (`5afb571`) |
| Ротация `CLOUDFLARE_API_TOKEN` | **готово** 2026-11-26 |
| `/studio`: вход, редактор, публикация коммитом | **готово** |
| Импорт статьи из `.md`/`.txt` | **готово** |
| `/demo`: воронка, лимиты, квота события | **готово** |
| `/demo`: живой StoryAudit через туннель | **готово** (2026-11-27) |
| Короткий отчёт на стенде, полный в архив | **готово** |
| NIA-брендинг в отчёте, приложения C/D убраны | **готово** |
| **CRM на D1** — фаза 1 (схема, API, `/crm`, автозапись, тесты) | **готово** 2026-11-27, база `nia-crm` |
| CRM: напоминания, CSV, сводка по событиям | **готово**, см. раздел 12 |
| **Клиенты/кейсы (P1)** + bridge CRM ↔ Builder | **готово** 2026-11-30: `0004_workspaces.sql`, `/api/crm/leads/:id/convert`, `/api/bridge/*`, `sync-cases.py`, блок «Кейс» в карточке |
| **Реестр аудитов (P6)** + bridge экспресс-отчётов | **готово** 2026-12-01: `0005_audit_runs.sql`, `lib/audits.js`, запись при старте/статусах/отчёте, привязка при конвертации, `GET /api/bridge/audits`; Builder импортирует текст отчёта в Stage 01 (`sync-audits.py`) |
| Авто-публикация отчётов для публичных заявок | **готово** 2026-11-27, выключено по умолчанию: `AUDIT_AUTO_PUBLISH=1` + `POST /audit/{token}/publish` в StoryAudit |
| Дедупликация источников в реестре S01/S02 | **готово** 2026-11-28 (`canonical_host`, 409 `duplicate_source`, `merge_duplicate_sources` + `scripts/dedupe_sources.py`; на проде схлопнуты skillbox.ru и example.com) |
| Конкурентный раздел: до 2 сайтов из `/demo` | **готово** 2026-11-28: поля в `/demo`, `competitor_1/2` в StoryAudit, нормализация на воркере |
| Категория и география в паспорте отчёта | **готово** 2026-11-28: `app/analysis/passport.py` выводит из корпуса с основаниями, аналитик подтверждает в `/ui/scans/{id}/review` |
| Автозапуск стека StoryAudit + сторож | **готово** 2026-11-28 (`scripts/boot.ps1` + `watchdog.ps1` в репозитории сервиса; старт при входе, проверка каждые 45 с, восстановление ~60 с, бэкап в 03:30) |
| Переезд на VPS (сервис не должен зависеть от домашней сети) | обсуждено, не начато; сейчас автозапуск работает только после входа пользователя |
| Resend: доставка отчёта клиенту письмом | по необходимости |
| RSS для insights | **готово** 2026-12-04: `insights/feed.xml` из сборки, `alternate` на статьях/каталоге |
| SEO: schema, RSS, OG, IndexNow | **готово** 2026-12-04: см. §9 и `docs/SEO.md` |
| Uptime, алерты, restore drill | **готово** 2026-12-04: `/healthz`, `alert_monitor.py`, GitHub `Uptime`, drill RTO 8,8 с |
| Публикация экспресс-отчёта артефактом кейса | отложено (сейчас отчёт — источник Stage 01) |
| Секционный rerun, авто-сборка Brand OS | отложено (см. `docs/NIA_PLATFORM_PLAN.md`) |
| Импорт `.docx` (mammoth) | отложено |

## 14. Домены и DNS

Зона `narrativeintelligence.ru` на NS Cloudflare. Custom domains Worker'а привязаны через API (`workers/domains`), а не через `routes` — смена имени Worker'а отвалит домены.

`audit.narrativeintelligence.ru` — запись на туннель cloudflared, **трафик идёт через Cloudflare Edge** (публичный резолв отдаёт адреса Cloudflare, `A 104.21.x` / `172.67.x`, TTL 300 — без проксирования туннель не заработал бы). Внутри — `ingress: audit.narrativeintelligence.ru -> http://127.0.0.1:8000`, `protocol: http2`. Токен OAuth у wrangler не имеет прав на чтение DNS-записей (`403` на `/dns_records`), поэтому конфигурация проверена по резолву и по факту работы туннеля.

Почты на домене нет (MX и SPF отсутствуют). Для адреса вида `hi@narrativeintelligence.ru` — включить Cloudflare Email Routing и пересылку на `niaagency@yandex.com`; конфликтов не будет.

---

## 15. Состояние на 2026-12-04 (сводка)

| Блок | Статус | Где смотреть |
|---|---|---|
| Сайт, insights, SEO | работает, 23 HTML (11 индексируемых), 299 ссылок без проблем; schema/RSS/OG/IndexNow; кейсы `content/cases` → `/brand/na-sleduyushchiy/`, `/brand/svoy-post/`, `/brand/perezagruzka-case-self-control/`, `/brand/segodnya-case-skincare/` | §2, §4.1, §7, §9, `docs/SEO.md` |
| Заявки (Telegram + CRM) | работает, автозапись в D1 | §3 |
| /studio (редакция) | работает | §8 |
| /demo (экспресс-аудит) | работает, авто-публикация, до 2 конкурентов | §10 |
| /crm (CRM на D1) | работает: лиды, сделки, напоминания, CSV, срок хранения, пагинация, ручной аудит, **клиенты/кейсы** | §12 |
| Клиенты/кейсы (P1) | D1 `clients/workspaces/workspace_stages`, convert из лида, bridge `sync-cases.py`, карточка «Кейс» | §12, `docs/SMOKE_P1.md` |
| Console (локально) | Next :3000, `/crm` read-only, вход тем же паролем через Builder, Stage Studio/прогресс | `dissolved_brand/docs/HANDOFF.md` |
| Builder/StoryAudit runtime | local-first: автозапуск, watchdog, backup; VPS отложен | `docs/LOCAL_RUNTIME.md` |
| Тесты | lead 20, studio 29, import 12, cases 27, case-parse 12, audit 49, crm 62, health 5, seo_audit, links 0; Builder 383; `next build` зелёный | §7 |
| Дальше | контент-план SEO (расширить /audit/, /brand/, кейсы), VPS при SLA/втором пользователе, Resend, .docx | §13, `docs/SEO.md` |

Секреты: Worker — `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `ADMIN_PASSWORD_HASH`, `SESSION_SECRET`, `GITHUB_TOKEN`, `AUDIT_INTERNAL_TOKEN`, `BRIDGE_TOKEN` (Cloudflare secrets); Builder — `.env` (gitignored) с тем же `BRIDGE_TOKEN` и `ADMIN_PASSWORD_HASH`; StoryAudit — `.env.production`; CI — `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` (GitHub Secrets).
