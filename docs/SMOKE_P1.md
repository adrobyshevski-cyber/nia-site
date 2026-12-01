# P1 smoke — 2026-11-30

**Цель:** лид → кейс в D1 → bridge → Builder client → Console `/crm`.

## Деплой

| Шаг | Результат |
|---|---|
| D1 migration `0004_workspaces.sql` | применена на `nia-crm` (remote, EEUR) |
| Worker secret `BRIDGE_TOKEN` | загружен |
| Worker deploy | `broad-paper-a8b7`, финальная version `dd5fc73c-1d39-4253-92a5-3cdd9a217dca` (первый деплой `2a78a5b2…`, затем повторный после фикса stages в `/api/bridge/workspaces`) |
| Static assets | `/crm/index.html`, `/crm/crm.js` обновлены |

## Сетевой нюанс

С машины разработки домен `narrativeintelligence.ru` отдаёт **не Cloudflare**, а
локальный сетевой фильтр: HTTP 503 «Web Page Blocked», HTTPS — reset. Поэтому
smoke выполнялся через:

```powershell
npx wrangler dev --remote --port 8787 --ip 127.0.0.1
```

Это тот же Worker-код и **тот же remote D1**, но без проблемного TLS-пути домена.
После проверки dev-сессия остановлена.

## Сценарий

1. `POST /api/lead` (через remote-dev Worker) создал лид с уникальным email.
2. `POST /api/crm/leads/{id}/convert` с сессией `/studio` создал:
   - `clients.id = 57d26c73…`
   - `workspaces.id = case_uid = 64372eef…`, `builder_client_id = null`.
3. `python scripts/sync-cases.py` (Builder :8100, CRM :8787):
   ```text
   linked 64372eef -> 167618e9 (P1 Smoke)
   {"workspaces": 1, "linked": 1, "failed": 0}
   ```
4. D1 после bridge: `builder_client_id = 167618e9…`, статус `active`.
5. Builder summary: клиент `167618e9…`, `case_uid` и `crm_client_id` совпадают,
   стадии пустые (Stage 01 ещё не запускался).
6. `/api/bridge/clients` и `/api/bridge/workspaces` вернули клиента и кейс.
7. Console `/crm` отрендерил **P1 Smoke** и статус **Активен** (проверка с
   временным `AUTH_BYPASS=true`; затем `AUTH_BYPASS=false`, `/crm` снова 307).

## Проверки

- `node scripts/check-crm.mjs` — 58 проверок, все ok.
- Python: 337 passed, 4 skipped.
- `next build` — зелёный, route `/crm`.

## Очистка

Тестовые записи удалены из remote D1 (`leads`, `clients`, `workspaces`,
`workspace_stages`, `activities`) и из Builder (`Client` `167618e9…`).
Smoke не оставил данных в CRM.

## Что осталось

- Проверить домен из нормальной сети/браузера: `https://narrativeintelligence.ru/crm/`
  должен отдавать новый блок «Кейс».
- На машине разработки домен блокируется сетевым фильтром — это не ошибка Worker.
