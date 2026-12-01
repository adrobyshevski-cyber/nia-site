# Local-first runtime: работа без VPS

**Решение:** пока не берём VPS. Builder, Console и данные живут на домашнем ПК; Cloudflare остаётся фронтом для сайта, CRM, D1 и `/demo`. Наружу торчит только StoryAudit через Cloudflare Tunnel.

**Честное ограничение:** сервис работает, когда включён ПК и есть интернет. Клиенту это не обещаем как 24/7; отчёт уходит HTML-файлом/ссылкой вручную.

---

## 1. Топология

```text
Клиент/ты
   │
   ├── narrativeintelligence.ru ── Cloudflare Worker + D1 + KV (сайт, CRM, /demo)
   │
   └── audit.narrativeintelligence.ru ── Tunnel ── StoryAudit :8000 (домашний ПК)

ты (за тем же ПК)
   └── Console :3000 ── 127.0.0.1:8100 Builder API ── worker ── LLM
                                      │
                                      ├── SQLite var/builder.db
                                      └── local storage var/storage
```

Почему так:

- Builder не публикуется в интернет — меньше поверхности атаки.
- Не нужны PG/MinIO/Caddy на VPS.
- Cloudflare продолжает держать статику, CRM, лимиты и cron.
- StoryAudit уже умеет жить за туннелем; его автозапуск/сторож не трогаем.

---

## 2. Компоненты и порты

| Компонент | Команда | Порт | Обязателен |
|---|---|---|---|
| Builder API | `.venv\Scripts\python.exe -m uvicorn builder.api.main:app --host 127.0.0.1 --port 8100` | 8100 | да |
| Builder worker | `.venv\Scripts\python.exe -m builder.worker --poll 1` | — | да |
| Console | `cd apps\web && npm run dev` (или `npm run build && npm start`) | 3000 | да для UI |
| StoryAudit | существующий `scripts\start-public.ps1` | 8000 | да для `/demo` |
| cloudflared | существующий конфиг | — | да для `audit.` |

Проверка:

```powershell
curl http://127.0.0.1:8100/healthz
curl http://127.0.0.1:3000
curl https://audit.narrativeintelligence.ru/health/ready
```

`healthz` должен вернуть `status: ok`, `db: true`, `storage` без ошибок.

---

## 3. Автозапуск и управление

Скрипты уже в репозитории:

| Скрипт | Что делает |
|---|---|
| `scripts\boot-local.ps1` | миграции, API, worker, Console; one-shot |
| `scripts\watchdog-local.ps1` | старт недостающего + проверка каждые 45 с + daily backup |
| `scripts\stop-local.ps1` | остановить API/worker/Console (taskkill /T, без StoryAudit) |
| `scripts\backup-local.ps1` | один бэкап + копия в `-Destination` |
| `scripts\install-local-autostart.ps1` | Startup-ярлык на скрытый watchdog |

```powershell
# вручную
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\boot-local.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\watchdog-local.ps1 -Once
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\stop-local.ps1

# автозапуск при входе
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-local-autostart.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-local-autostart.ps1 -Status
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-local-autostart.ps1 -Uninstall
```

Что внутри:

- `boot-local.ps1` проверяет `.venv`, применяет миграции (если не `-SkipMigrate`), поднимает uvicorn на `127.0.0.1:8100`, worker и (опционально) Console.
- `watchdog-local.ps1` каждые 45 с проверяет `healthz`, worker и Console; поднимает упавшее. PID-файлы — в `var\run\`, логи — в `var\logs\*.runtime.log`, статус — `var\run\status.json`.
- Остановка через `taskkill /T`, потому что venv-запускатор создаёт дочерний base-Python; иначе дочерний процесс держит порт.
- `install-local-autostart.ps1` кладёт ярлык в Startup → `scripts\run-local.vbs` (скрытый watchdog). Без прав администратора Планировщик не нужен.
- Ежедневный бэкап запускается watchdog после `BackupHour` (по умолчанию 03:30), если ПК включён.

После установки автозапуска проверить: перезагрузиться, войти, подождать ≤2 мин, `curl http://127.0.0.1:8100/healthz`.

---

## 3.1. Bridge CRM ↔ Builder

CRM живёт на Cloudflare, Builder — на localhost. Cloudflare не может позвать
`127.0.0.1`, поэтому bridge работает в обратную сторону:

```text
CRM/D1 --GET /api/bridge/workspaces--> sync-cases.py
                                   |--POST Builder /api/integrations/cases
                                   |--POST CRM /api/bridge/workspaces/:id/link
                                   |--POST CRM /api/bridge/workspaces/:id/stages
```

Настройка:

```env
# dissolved_brand/.env
BRIDGE_TOKEN=<тот же, что Worker secret BRIDGE_TOKEN>
NIA_CRM_URL=https://narrativeintelligence.ru
NIA_BUILDER_URL=http://127.0.0.1:8100
```

```powershell
# Worker: тот же токен
npx wrangler secret put BRIDGE_TOKEN
# локальная разработка: .dev.vars
```

Ручной запуск:

```powershell
.venv\Scripts\python.exe scripts\sync-cases.py
```

Watchdog запускает его каждые 5 минут, если `BRIDGE_TOKEN` задан. После
«Создать кейс» в `/crm` карточка показывает «ожидает синхронизации с Builder»,
затем появляется «Открыть в Console».

---

## 3.2. Вход в Console

Console :3000 и `/studio` используют **один пароль**:
`ADMIN_PASSWORD_HASH` из `.dev.vars` (Worker) скопирован в
`dissolved_brand/.env`; Console проверяет его через локальный
`POST /api/auth/login`. В браузере хранится только сессия Auth.js.

```env
# apps/web/.env.local
API_BASE_URL=http://127.0.0.1:8100
AUTH_INTERNAL_SECRET=<APP_SECRET Builder>
CRM_BASE_URL=https://narrativeintelligence.ru
BRIDGE_TOKEN=<тот же BRIDGE_TOKEN>
```

Operator token остаётся резервным входом, если пароль забыт/нужен break-glass.

---

## 4. Бэкапы

Ежедневно (после 03:30, вместе с StoryAudit):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\backup-local.ps1
# → var\backups\builder-<timestamp>.zip (+ .sha256)
```

Watchdog делает это сам после 03:30, если ПК включён; `-Destination` или `LOCAL_BACKUP_DIR` копирует архив off-device.

Правила:

- копировать zip на внешний диск и/или в R2/S3 (не только на тот же SSD);
- D1: `npx wrangler d1 export nia-crm --remote --output backups\nia-crm-<date>.sql`;
- хранить 14 ежедневных + 4 недельных;
- **раз в квартал** проверить restore:

```powershell
.venv\Scripts\python.exe -m builder.cli restore var\backups\builder-<ts>.zip --yes
```

Без проверенного restore бэкап считается отсутствующим.

---

## 5. Безопасность

- BitLocker на диске с `var\builder.db` и `var\storage`.
- Отдельный пользователь Windows или VM для сервиса; не смешивать с личным браузером/почтой.
- Никаких проброшенных портов на роутере. Builder слушает только `127.0.0.1`.
- Если Console на Pages: Builder открывать только через Tunnel + service token/Cloudflare Access, не «просто наружу».
- `AUTH_BYPASS=false` вне локальной разработки; `DEV_AUTH=false` для любого публичного доступа.
- Секреты — в `.env` (gitignored) или Cloudflare Secrets; не в заметках/чатах.
- Логи: `var\logs\`, не логировать содержимое клиентских документов и ключи.

---

## 6. Что нельзя обещать без VPS

- 24/7 и SLA.
- Клиентский портал и одновременную работу нескольких людей.
- Гарантированную выдачу отчёта, пока ПК выключен/нет интернета.
- Публичный API Builder для внешних интеграций.
- «Отказоустойчивость»: один ПК — одна точка отказа.

Если клиент требует SLA — это триггер возврата VPS (D-13).

---

## 7. Приёмка local-first

- [ ] После перезагрузки и входа пользователя `healthz` отвечает 200 ≤ 2 мин. (автозапуск установлен; reboot-drill ещё не делали)
- [x] Убить worker → watchdog поднимает ≤ 60 с (проверено 2026-11-30).
- [x] Убить API → watchdog поднимает ≤ 60 с (проверено 2026-11-30).
- [ ] Отключить интернет → `/demo` честно показывает ошибку, CRM не теряет заявки.
- [x] Backup создаётся (`scripts/backup-local.ps1`, проверено 2026-11-30); off-device copy — по `LOCAL_BACKUP_DIR`.
- [ ] Restore из backup проверен на копии.
- [ ] Builder не доступен с другого устройства в LAN/интернете (кроме localhost).
- [ ] `audit.narrativeintelligence.ru` работает через Tunnel после reboot.
