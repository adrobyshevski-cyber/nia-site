# NIA — Narrative Intelligence Agency

Сайт [narrativeintelligence.ru](https://narrativeintelligence.ru). Хостинг — **Cloudflare Workers Static Assets** (не Pages): статика раздаётся из `public/`, один Worker перехватывает запросы для приёма заявок и добавляет заголовки. Сборки нет, кроме раздела insights: он генерируется из Markdown.

Рабочее имя Worker'а — `broad-paper-a8b7`, к нему привязаны домены `narrativeintelligence.ru` и `www`. Имя менять нельзя: отвалится домен.

Состояние проекта, доступы, история грабель и бэклог — в **[HANDOFF.md](HANDOFF.md)**.

## Структура

```
public/                 ← корень ассетов, отдаётся как есть
  index.html            лендинг
  404.html              страница ошибки (not_found_handling: 404-page)
  styles.css
  script.js             мобильное меню + интерактивный подбор практики
  lead.js               обработчик форм заявок (прогрессивное улучшение)
  _redirects            редиректы (поддерживаются Workers Assets)
  robots.txt
  sitemap.xml
  og/                   OG-картинки 1200×630 (agency, audit, brand, insights)
  audit/index.html      Narrative Audit + форма заявки на аудит
  brand/index.html      Dissolved Brand
  insights/
    index.html          лента публикаций (генерируется)
    articles.json       метаданные статей (генерируется)
    insights.css        тема раздела
    narrative-debt/ narrative-capital/ dissolved-branding/
  practices/            6 страниц направлений; audit.html и brand.html — заглушки с redirect

content/articles/*.md   ← ИСТОЧНИК ПРАВДЫ для insights: текст + YAML front matter
content/cases/*.json|*.html
                        ← ИСТОЧНИК ПРАВДЫ для кейсов: метаданные + тело страницы
templates/insights-article.html
                        шаблон страницы статьи (форма заявки, canonical, OG внутри)
templates/case-page.html
                        обёртка страницы кейса (head, OG, плашка, форма, подвал)
scripts/build-insights.py
                        сборка insights из Markdown + sitemap (включая кейсы)
scripts/build-cases.py  сборка кейсов: страницы, тизеры в разделах, чистка
scripts/case_meta.py    реестр разделов и валидация метаданных кейса

worker.js               fetch-хендлер: /api/* → функции, остальное → env.ASSETS
lib/lead.js             приём заявки: валидация + уведомление в Telegram
lib/studio.js           /studio: список статей, сохранение и публикация через GitHub API
lib/auth.js             пароль, подписанная cookie-сессия, лимит попыток входа
lib/frontmatter.js      разбор и сборка файла статьи (YAML front matter + Markdown)
lib/github.js           GitHub Contents API: чтение, коммит, удаление
public/studio/          интерфейс редактора (страница входа + приложение)
wrangler.jsonc          конфигурация Worker'а и ассетов
scripts/check-lead.mjs  тесты обработчика (без сети)
scripts/check-links.py  ссылки, редиректы, формы, canonical/OG/sitemap, дубли id
scripts/make-og.py      перегенерация OG-картинок (Pillow)
requirements.txt        зависимости сборки: mistune, PyYAML, beautifulsoup4
_archive/               исходные zip-архивы (не деплоится, в .gitignore)
```

## Заявки с сайта

Форма есть в контактном блоке каждой страницы и на `/audit/`. Заявка уходит **двумя независимыми запросами из браузера**, достаточно, чтобы сработал любой:

| Канал | Куда | Настройка |
|---|---|---|
| Email | `api.web3forms.com` напрямую из браузера | ключ в `public/lead.js` (`WEB3FORMS_KEY`) |
| Telegram | `POST /api/lead` → `worker.js` → `lib/lead.js` | секреты `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` |

**Почему email не через сервер:** бесплатный тариф Web3Forms не принимает запросы с серверов — отвечает `This method is not allowed. Use our API in client side or contact support with server IP address (Pro plan is required)`. Поэтому ключ лежит в `lead.js` (он по дизайну публичный), а токен бота — только в секретах Worker'а.

Поведение:

- без JS (или если скрипт не успел подписаться) форма отправляется обычным POST на `/api/lead`: Worker отвечает `303` на `referer?sent=1`, а страница показывает то же сервисное окно — сырой JSON пользователь не увидит;
- после успешной отправки показывается сервисное окно «Заявка отправлена. В ближайшее время с вами свяжутся» (`lead.js`, без внешних зависимостей);
- если упали оба канала, форма показывает ошибку и даёт ссылку `mailto` с заполненным текстом;
- недоставленное уведомление пишется в лог Worker'а (`npx wrangler tail`);
- защита от ботов: honeypot-поле `botcheck`, минимальное время заполнения 1.5 с, серверная валидация;
- серверный rate limit в `AUDIT_KV` по хешу IP: 5 заявок за 10 минут и 20 в сутки (настраивается `LEAD_RATE_SHORT_MAX` / `LEAD_RATE_DAY_MAX`);
- опционально Cloudflare Turnstile: задать `TURNSTILE_SITE_KEY` в `public/lead.js` и секрет `TURNSTILE_SECRET` у Worker — без токена `/api/lead` вернёт 403.

### Секреты

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN   # токен из @BotFather
npx wrangler secret put TELEGRAM_CHAT_ID     # chat.id из getUpdates
```

Локально — в `.dev.vars` (образец: `.dev.vars.example`, в git не попадает).

Ещё одно, руками в кабинете: **Web3Forms → Allowed domains → `narrativeintelligence.ru`**. Репозиторий публичный, ключ виден всем; без ограничения домена им можно спамить с любого сайта.

## Редакционный процесс (insights)

Раздел `public/insights/` **генерируется**, руками его править нельзя: следующая сборка перезапишет. Источник — Markdown в `content/articles/`.

**Новая статья**

```bash
cp content/articles/_example-draft.md content/articles/narrative-strategy.md
# заполнить front matter и текст, выставить draft: false
python scripts/build-insights.py
```

Сборка обновляет: `public/insights/<slug>/index.html`, каталог `public/insights/index.html`, `articles.json`, блок «NIA / INSIGHTS» на главной, `sitemap.xml`. Страницы удалённых статей убираются автоматически (удаляются только файлы с меткой `<!-- generated by scripts/build-insights.py -->`, чужие страницы не трогаются).

## Кейсы и примеры работ

`public/<раздел>/<slug>/` **генерируется** из `content/cases/`. Руками страницы кейсов не правим. В разделе сайта тизер появляется между маркерами `<!-- cases:start:<section> --><!-- cases:end:<section> -->`.

**Новый кейс**

```bash
cp content/cases/na-sleduyushchiy.html content/cases/<slug>.html   # один <h1>, стили/скрипты можно
# content/cases/<slug>.json: section, title, description, date, visual, teaser
python scripts/make-case-og.py          # public/og/case-<slug>.png
npm run build                          # build-cases.py + build-insights.py
```

Разделы (`scripts/case_meta.py` → `SECTIONS`): `brand` → `/brand/<slug>/`, `audit` → `/audit/<slug>/`, `culture|economics|strategy|lab` → `/practices/<section>/<slug>/`. Обязательные поля: `slug`, `section`, `title`, `description` (50–200 символов, с точкой), `date`, `visual` (`kicker`, `wordmark`, `slogan`, `meta`), `teaser` (`heading`, `intro`, `cta`, `note`, опционально `steps`). Тизер экранируется; HTML из JSON не исполняется.

Тело кейса: ровно один `<h1>`, без `iframe/object/embed`, inline `on*`-обработчиков и внешних `src` (файлы — в `public/`). Необязательное `visual.image` — путь к превью в `public/` (например, `/og/case-<slug>-shot.jpg`); без него тизер показывает цветной блок с названием. Генератор сам чистит страницы удалённых кейсов по метке `<!-- generated by scripts/build-cases.py -->`, а `sitemap.xml` собирается из метаданных.

**Поля front matter**

| Поле | Обязательно | Назначение |
|---|---|---|
| `title` | да | заголовок, `<h1>`, OG |
| `slug` | да | латинский адрес: `narrative-strategy` |
| `description` | да | карточка, `<meta name="description">`, OG |
| `lead` | да | вводный абзац первого экрана |
| `category` | да | категория и фильтр в каталоге |
| `category_ru` | нет | подпись на карточке, по умолчанию `category` |
| `date` | да | `YYYY-MM-DD`, влияет на порядок |
| `author` | да | подпись под заголовком |
| `practice` | да | `/audit/`, `/brand/` или `/practices/*.html` |
| `practice_label` | да | текст кнопки перехода к практике |
| `featured` | нет | показывать в «Начать с главного» |
| `draft` | нет | `true` — не публиковать (файл остаётся в репозитории) |

**Черновики** держим в `main` с `draft: true`: статья не попадает ни в каталог, ни в sitemap, ни на главную, но лежит в репозитории и видна в диффах. Короткий текст в черновике допустим, для опубликованной статьи минимум 150 символов.

Требуется Python 3.10+ и `pip install -r requirements.txt` (mistune, PyYAML, beautifulsoup4).

## Админка /studio

Редактор статей и кейсов на сайте: `https://narrativeintelligence.ru/studio/`. Закрыт паролем, страница не индексируется (`noindex` + `X-Robots-Tag` + `Disallow: /studio/`).

Возможности: список статей с черновиками, форма всех полей front matter, Markdown-редактор с превью, «Сохранить черновик», «Опубликовать», удаление, переименование slug.

Импорт статьи из файла: кнопка «Импорт» или перетаскивание `.md` / `.markdown` / `.txt` в окно. Поля заполняются по трём уровням приоритета:

| Источник | Что делает |
|---|---|
| YAML front matter | берёт значения как есть |
| «Паспорт» в начале файла | строки `Заголовок:` / `Описание:` / `Лид:` / `Категория:` / `Дата:` / `Автор:` / `Практика:` (русские или английские ключи) |
| Эвристики | H1 → заголовок, первый абзац → лид, описание обрезается по границе предложения, slug — транслит заголовка (с проверкой на дубликаты → `-2`), дата — сегодня, категория и практика — по ключевым словам |

После импорта студия показывает, откуда взято каждое поле, подсвечивает вычисленные (их стоит проверить) и перечисляет предупреждения: текст короче 150 символов, длинные title/description, отсутствие H1, картинки и таблицы, нераспознанная дата

Публикация = коммит в `content/articles/<slug>.md` через GitHub Contents API, дальше CI собирает и деплоит. Токен GitHub живёт в секретах Worker'а (`GITHUB_TOKEN`) и в браузер не попадает.

Безопасность:

- пароль хранится как `sha256(salt ‖ пароль)` в `ADMIN_PASSWORD_HASH`; **не PBKDF2** — на бесплатном плане Workers лимит 10 мс CPU, PBKDF2 со 100k+ итераций вылетает по CPU. Пароль генерируется случайным (~99 бит), поэтому перебор нереален
- сессия — HMAC-SHA256-подписанная cookie `HttpOnly; Secure; SameSite=Strict`, TTL 12 часов
- лимит: 8 неудачных попыток входа за 15 минут на IP
- мутации только со своего `Origin` (CSRF)
- генерировать пароль: `python scripts/make-admin-password.py`, затем `npx wrangler secret put ADMIN_PASSWORD_HASH`

## Локальный запуск

```bash
npx wrangler dev        # http://localhost:8788 — статика + /api/lead
```

Чистая статика без Worker'а: `python -m http.server 8080 --directory public`.

## Проверки перед деплоем

```bash
npm run build                               # build-cases.py + build-insights.py (страницы, тизеры, sitemap)
node scripts/check-lead.mjs                 # 20 сценариев: валидация, honeypot, роутинг, каналы
node scripts/check-studio.mjs               # 29 сценариев: front matter, пароль, сессия, Origin, маршруты, кейсы
node scripts/check-import.mjs               # 12 сценариев импорта статьи из .md/.txt
python scripts/check-cases.py               # 27 проверок кейсов: метаданные, HTML, тизеры, image
node scripts/check-case-parse.mjs          # 12 проверок авторазбора HTML в поля кейса
python scripts/check-links.py                # ссылки, редиректы, формы, canonical/OG/sitemap, дубли id
python scripts/seo_audit.py                 # SEO: sitemap, title/description, H1, schema, OG
git diff --exit-code -- public              # проверка, что результаты сборки закоммичены
```

## Деплой

```bash
npx wrangler deploy
```

Проверить, что версия живая:

```bash
npx wrangler deployments list
npx wrangler tail            # логи, если заявка не дошла
```

Автодеплой по пушу — два варианта на выбор.

**GitHub Actions (работает сразу после вставки секретов).** В репозитории лежит `.github/workflows/deploy.yml`: на каждый пуш в `main` ставит зависимости сборки, проверяет, что `public/` соответствует `content/` (запускает сборку и падает, если появился дифф), прогоняет `scripts/check-lead.mjs` и `scripts/check-links.py`, затем `wrangler deploy`. Нужны секреты репозитория (Settings → Secrets and variables → Actions):

| Секрет | Значение |
|---|---|
| `CLOUDFLARE_API_TOKEN` | токен с правом **Workers Scripts: Edit** (dash.cloudflare.com/profile/api-tokens) |
| `CLOUDFLARE_ACCOUNT_ID` | `9c43f65513791f4aaf18522bf44c7d28` |

Пока секретов нет, job `check` всё равно выполняется, а деплой пропускается с notice — красных прогонов не будет.

**Cloudflare Workers Builds.** Worker → Settings → Builds → Connect Git (`adrobyshevski-cyber/nia-site`, ветка `main`, deploy command `npx wrangler deploy`). Требует установки Cloudflare GitHub App; через API не подключается — OAuth-токен wrangler не имеет доступа к `builds` API.

Важно: `wrangler.jsonc` содержит `workers_dev: false` — сайт доступен только на своём домене, чтобы копия на `*.workers.dev` не попала в поиск.

## Заголовки, кэш и SEO

`_headers` в Workers Assets не поддерживается, поэтому заголовки ставит `worker.js`:

- `Strict-Transport-Security`, `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`,
  `Permissions-Policy`, `Cross-Origin-Opener-Policy`
- `Content-Security-Policy`: `script-src/style-src 'self' 'unsafe-inline'` (на страницах есть инлайновые
  стили и скрипты), `connect-src` и `form-action` разрешают `api.web3forms.com`,
  `base-uri 'none'`, `object-src 'none'`, `frame-ancestors 'self'`.
  `default-src` и `frame-src` не заданы намеренно: модалка с примером отчёта на `/audit/` — iframe `srcdoc`,
  а ограничение `frame-src` ломает `about:srcdoc` в части браузеров
- `Cache-Control`: HTML/CSS/JS — `no-cache` (в именах файлов нет хешей, иначе после правки посетители
  получат старую версию), картинки — неделя, `sitemap.xml`/`robots.txt` — час

Важный нюанс: в `wrangler.jsonc` стоит `run_worker_first: true`. При `["/api/*"]` Cloudflare отдаёт
ассеты **минуя Worker**, и заголовки выше просто не применяются. Цена — инвокация Worker на каждый
запрос (для сайта такого размера несущественно).

SEO-обвязка: `canonical` на всех индексируемых страницах, OG/Twitter-теги с картинками из `public/og/`,
`sitemap.xml` (7 URL) + `Sitemap:` в `robots.txt`. Незапущенные `practices/culture|economics|lab|strategy`
помечены `noindex, follow` и в sitemap не входят — иначе поисковик ранжировал бы заглушки как основные страницы.

## Особенности Workers Assets (в отличие от Pages)

| | Статус |
|---|---|
| `_redirects` | поддерживается |
| `404.html` + `not_found_handling: 404-page` | поддерживается |
| `_headers` | **не поддерживается** — заголовки задаются в `worker.js` |
| Functions в `functions/` | нет, логика живёт в `worker.js` |

## Правила контента

- Язык интерфейса — русский, `lang="ru"`.
- Даты публикаций в `public/insights/articles.json` — ISO `YYYY-MM-DD`.
- Блок `.nia-contact` и стили формы продублированы инлайн в каждой странице: при правке контактов менять во всех 11 файлах.
- Незапущенные страницы `practices/*` — `noindex, follow`.
