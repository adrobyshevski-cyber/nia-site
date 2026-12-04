# SEO — состояние, проверки и задачи владельца

Дата: **2026-12-04**. Дополняет `HANDOFF.md` §9 (техническое SEO) и
`RUNBOOKS.md` (эксплуатация). Здесь — как проверить видимость в Google/Яндексе,
что уже автоматизировано и что осталось за владельцем.

---

## 1. Baseline (что есть сейчас)

| Что | Состояние |
|---|---|
| Индексируемых страниц | 7: `/`, `/audit/`, `/brand/`, `/insights/`, 3 статьи |
| `sitemap.xml` | 7 URL, абсолютные https, lastmod, совпадает с индексируемыми |
| `robots.txt` | `Sitemap:` есть; закрыты `/api/`, `/studio`, `/crm`, `/demo`, `/privacy`, `/r/` |
| Заглушки практик | `practices/audit.html`, `brand.html` — `noindex` + meta refresh |
| Мета | title 10–70, description 50–200, canonical, OG, Twitter Card, `lang="ru"`, один H1 |
| JSON-LD | `Organization` + `WebSite` на главной; `Article` + `BreadcrumbList` на статьях |
| Отчёты `/r/<token>/` | `X-Robots-Tag: noindex, nofollow`, `Disallow: /r/` |
| IndexNow | ключ `public/<key>.txt`, `scripts/indexnow.py` (Яндекс и Bing) |
| Верификация поисковиков | **не выполнена** — нужны аккаунты владельца |
| Аналитика | Cloudflare Web Analytics не включена |

Автопроверки:

- `python scripts/seo_audit.py` — офлайн по `public/` (robots, sitemap ↔ indexability,
  title/description, canonical, OG/Twitter, H1, JSON-LD, заглушки). Запускается в CI
  до деплоя.
- `python scripts/seo_prod.py` — прод (healthz, robots, sitemap и его URL, мета,
  noindex на заглушках/отчётах). Запускается workflow **SEO** (weekly/manual) с
  GitHub-раннера, т.к. домашняя сеть блокирует домен.
- `python scripts/indexnow.py` — пинг Яндекс/Bing после деплоя.

---

## 2. Видимость в Google и Яндексе: как проверить

**Прямой автоматический SERP-чек из этой сети невозможен:** Google отдаёт
антибот-заглушку, Яндекс — капчу; публичные прокси/читалки тоже блокируются.
Поэтому видимость проверяется в браузере и в консолях — это авторитетный источник.

### Быстрая ручная проверка (инкогнито, без cookie)

| Запрос | Что смотреть |
|---|---|
| `site:narrativeintelligence.ru` (Google) | число страниц; должны быть 7 индексируемых |
| `site:narrativeintelligence.ru` (Яндекс) | число страниц; «Найдено» + сниппеты |
| `narrativeintelligence.ru` | брендовый результат без `site:` |
| `narrative intelligence agency аудит` | попадание в топ-50/100 |
| `narrative debt`, `dissolved brand` | статьи в выдаче |

Ожидание: новый домен появляется в Google за дни–недели, в Яндексе — до 2–4 недель.
Если `site:` пуст — страницы ещё не обойдены; отправьте sitemap в консолях и
«Проверить URL» (Google) / «Переобход страниц» (Яндекс).

### Search Console (Google) — 10 минут

1. Открыть `https://search.google.com/search-console` → **Добавить ресурс**.
2. Выбрать **«Домен»** (не «Префикс URL»): одна property покрывает apex, `www` и
   поддомены, а `www` у нас 301-редиректит на apex.
3. Вписать `narrativeintelligence.ru` → **Продолжить**.
4. Google покажет TXT-значение `google-site-verification=...`.
5. Cloudflare → зона `narrativeintelligence.ru` → **DNS → Records → Add record**:
   - Type: `TXT`
   - Name: `@` (это и есть apex)
   - Content: значение из GSC целиком (`google-site-verification=...`)
   - TTL: Auto; Proxy status для TXT не применяется.
6. Подождать 1–5 минут, вернуться в GSC → **Проверить**. Если не проходит —
   проверить, что запись видна: `nslookup -type=TXT narrativeintelligence.ru`.
7. **Sitemaps** (слева) → **Добавить новый sitemap** → вставить полный адрес
   `https://narrativeintelligence.ru/sitemap.xml` → **Отправить**. Для Domain
   property относительный `sitemap.xml` тоже принимается, но полный URL надёжнее.
   Должен появиться статус «Успешно», **7 URL**.
8. **Проверка URL** (сверху): вставить `https://narrativeintelligence.ru/` →
   «Проверить URL» → **Запросить индексирование**. Повторить для `/audit/`,
   `/brand/`, `/insights/` и трёх статей. Лимит ~10 запросов в день — можно
   растянуть на два дня, ничего не сломается.
9. Через 3–7 дней: **Индексирование → Страницы** — сколько проиндексировано и
   почему остальные нет («Обнаружено, не проиндексировано» — норма для нового
   домена).

**Альтернатива без DNS** (если нет доступа к DNS): в шаге 2 выбрать «Префикс URL»
`https://narrativeintelligence.ru/`, способ подтверждения — **HTML-файл**.
Google даст файл `google<token>.html`. Прислать мне имя и содержимое — я положу в
`public/`, задеплою, и вы нажмёте Verify. Минус: property только для apex, без
`www`/поддоменов (для нас не критично, `www` редиректит).

### Яндекс Вебмастер — 10 минут

1. `https://webmaster.yandex.ru` → **Добавить сайт** →
   `https://narrativeintelligence.ru` (без `www`; `www` Яндекс склеит через
   редирект).
2. Способ подтверждения — **DNS TXT** (предпочтительно) или HTML-файл.
   - DNS: Cloudflare → DNS → Add record: Type `TXT`, Name `@`,
     Content — строка из Вебмастера (обычно `yandex-verification: <token>`).
     Если интерфейс просит поддомен — Name `_yandex`, Content — токен.
     Проверка: `nslookup -type=TXT narrativeintelligence.ru`.
   - HTML: Яндекс даст `yandex_<token>.html` — прислать мне, я задеплою.
3. После подтверждения: **Региональность** → выбрать регион деятельности
   (город, если есть физическое присутствие; иначе страна/Россия). Регион влияет
   на гео-запросы, позже можно уточнить.
4. **Индексирование → Файлы Sitemap** → добавить
   `https://narrativeintelligence.ru/sitemap.xml`.
5. **Индексирование → Переобход страниц** → добавить главную, `/audit/`,
   `/brand/`, `/insights/` и статьи (лимит небольшой, по несколько в день).
6. Через несколько дней: **Индексирование → Страницы в поиске** (сколько в
   индексе), **Диагностика** (ошибки, дубли, 4xx/5xx), **Поисковые запросы**.

**Инцидент 2026-12-04 (сторона Яндекса):** «Инструмент «Файлы Sitemap» работает в
режиме «Только для чтения». Сейчас добавить файл или отправить его на переобход не
получится. Наши инженеры заботятся о том, чтобы скорее восстановить работу
инструмента» (сообщение Вебмастера).

Что это значит и что делаем:

- на сайте ничего менять не нужно: `sitemap.xml` доступен (200, application/xml,
  7 URL), объявлен в `robots.txt` — ЯндексBot забирает его и без ручного
  добавления; после восстановления инструмента карта может появиться в списке
  как «добавлена автоматически»;
- все 7 URL уже отправлены через IndexNow (`yandex.com/indexnow` → 202) — это
  официальный канал переобхода, пока инструмент read-only;
- повторно «добавлять/переобходить» в Вебмастере не нужно, пока режим не снимут:
  кнопки всё равно ничего не сделают;
- проверять раз в 1–2 дня: **Индексирование → Файлы Sitemap** (снят ли read-only),
  **Страницы в поиске** и **Диагностика** (они доступны на чтение);
- когда режим снимут — добавить `https://narrativeintelligence.ru/sitemap.xml` и
  отправить 7 URL на переобход (или просто дождаться авто-обнаружения из robots).

### Cloudflare Web Analytics — 2 минуты

1. Cloudflare dashboard → зона `narrativeintelligence.ru` →
   **Analytics & Logs → Web Analytics**.
2. **Add a site** → hostname `narrativeintelligence.ru`.
3. Выбрать **Automatic setup** (пробуем без кода). Если через сутки данных нет —
   скопировать JS-сниппет (beacon) и прислать мне: добавлю его во все страницы и
   в шаблон статей одним коммитом.
4. После включения обновить `public/privacy/index.html`: добавить строку, что
   используется Cloudflare Web Analytics без cookie (могу сделать сам).
5. Проверка: через 24 часа в Web Analytics появятся просмотры; в
   **Core Web Vitals** — реальные метрики по страницам.

### Если проверка не проходит

- **DNS TXT не виден**: подождать 5–30 минут, проверить через
  `nslookup -type=TXT` (или `dig`), убедиться, что Name именно `@`, а не
  `narrativeintelligence.ru.` (Cloudflare сам нормализует).
- **Google/Яндекс не видят файл**: файл должен быть ровно в корне
  `https://narrativeintelligence.ru/<имя>.html` (не в подпапке), отдаваться с
  200 и без редиректа. Worker статику не трогает; проверить после деплоя.
- **Бот получает 403/капчу**: проверить Cloudflare → Security → Bots (Bot Fight
  Mode не должен блокировать verified bots), и что нет WAF-правил на
  `narrativeintelligence.ru/*` для Googlebot/YandexBot.
- **`site:` пуст, хотя sitemap принят**: это норма для нового домена; ускоряют
  «Запросить индексирование» (GSC) и «Переобход» (Яндекс), плюс внешние ссылки.

---

## 3. IndexNow (Яндекс и Bing)

Google IndexNow не использует — для него sitemap + URL Inspection.

- Ключ: `public/<32hex>.txt` (имя файла = содержимое), доступен как
  `https://narrativeintelligence.ru/<key>.txt`.
- Отправка: `python scripts/indexnow.py` (все URL из sitemap) или
  `--url https://narrativeintelligence.ru/insights/` для конкретной страницы.
- В GitHub: Actions → **SEO** → Run workflow → `indexnow: true`.
- Когда запускать: после публикации статьи/новой страницы или смены title/description.
- Журнал: **2026-12-04** — отправлены 7 URL; `api.indexnow.org` → 202,
  `yandex.com/indexnow` → 202 `{"success":true}`.

---

## 4. Автоматические проверки

| Проверка | Где | Что ловит |
|---|---|---|
| `seo_audit.py` | CI (`deploy.yml`, до деплоя) | sitemap ↔ noindex рассинхрон, отсутствие canonical/OG/Twitter, длинные title, битый JSON-LD, индексируемые заглушки |
| `seo_prod.py` | GitHub **SEO** (Mon 06:00 + manual) | прод-коды ответов, robots/sitemap, canonical/OG на всех URL sitemap, noindex у заглушек и `/r/` |
| `check-links.py` | CI | битые ссылки/якоря, формы, дубли id, canonical/OG, sitemap ↔ noindex |
| `indexnow.py` | manual dispatch | быстрый обход изменений в Яндексе/Bing |

Ограничения: расписание GitHub отключается после 60 дней без активности в
репозитории (запустить вручную), прод-проверки не заменяют консоли (не показывают
индекс и запросы).

---

## 5. Чек-лист после запуска / новой статьи

1. `python scripts/build-insights.py` → sitemap и каталог обновлены.
2. `python scripts/seo_audit.py` — 0 ошибок.
3. Пуш → CI (check + deploy) зелёный.
4. Actions → SEO → Run workflow с `indexnow: true`.
5. Search Console → URL Inspection → Request indexing (для статьи).
6. Яндекс Вебмастер → Переобход страниц (для статьи).
7. Через 3–7 дней: `site:` в Google/Яндексе, Pages/Индексирование, CTR.

---

## 6. Что осталось (задачи владельца)

| Задача | Время | Блокер |
|---|---|---|
| Подтвердить домен в Google Search Console, отправить sitemap | 10 мин | аккаунт Google |
| Подтвердить домен в Яндексе, регион, sitemap | 10 мин | аккаунт Яндекса |
| Включить Cloudflare Web Analytics | 2 мин | доступ к зоне |
| Решить: DNS TXT или HTML-файл для верификации | — | если HTML — положить файл в `public/` и задеплоить (могу подготовить) |
| Проверить `site:` через 1–2 недели, зафиксировать baseline | 10 мин | — |

После получения verification-токенов (GSC/Яндекс) могу:
- положить HTML-файлы в `public/` и проверить деплой, либо
- добавить `meta name="yandex-verification"`/`google-site-verification` в `<head>`
  главной (если выбран meta-способ),
- зафиксировать baseline индексации в этом документе.
