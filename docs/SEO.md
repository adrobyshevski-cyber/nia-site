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

### Search Console (Google)

1. `https://search.google.com/search-console` → Add property → **Domain**
   `narrativeintelligence.ru`.
2. Верификация:
   - **DNS TXT** (рекомендуется): добавить TXT-запись в Cloudflare DNS
     (`@`, значение из GSC) — не требует деплоя и работает для всех поддоменов;
   - либо HTML-файл: положить выданный `google<token>.html` в `public/`, задеплоить,
     проверить `https://narrativeintelligence.ru/google<token>.html` и нажать Verify.
3. Sitemaps → `https://narrativeintelligence.ru/sitemap.xml` → Submit.
4. URL Inspection: проверить `/`, `/audit/`, `/insights/`, одну статью → Request indexing.
5. Мониторить: Pages (Indexed/Not indexed), Performance (запросы, CTR), Core Web Vitals.

### Яндекс Вебмастер

1. `https://webmaster.yandex.ru` → Добавить сайт `https://narrativeintelligence.ru`.
2. Верификация: DNS TXT (предпочтительно) или HTML-файл
   `yandex_<token>.html` в `public/` + деплой.
3. **Регион**: указать регион деятельности (Москва / Россия), иначе гео-запросы
   не подтянутся.
4. Индексирование → Файлы Sitemap → добавить `https://narrativeintelligence.ru/sitemap.xml`.
5. Индексирование → Переобход страниц: отправить URL главной, услуг и статей.
6. Мониторить: «Индексирование → Страницы в поиске», «Поисковые запросы»,
   «Диагностика» (ошибки, дубли, 4xx/5xx).

### Analytics

Cloudflare dashboard → зона `narrativeintelligence.ru` → **Web Analytics** → Enable
(реальные Core Web Vitals без cookie, не требует кода на странице).

---

## 3. IndexNow (Яндекс и Bing)

Google IndexNow не использует — для него sitemap + URL Inspection.

- Ключ: `public/<32hex>.txt` (имя файла = содержимое), доступен как
  `https://narrativeintelligence.ru/<key>.txt`.
- Отправка: `python scripts/indexnow.py` (все URL из sitemap) или
  `--url https://narrativeintelligence.ru/insights/` для конкретной страницы.
- В GitHub: Actions → **SEO** → Run workflow → `indexnow: true`.
- Когда запускать: после публикации статьи/новой страницы или смены title/description.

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
