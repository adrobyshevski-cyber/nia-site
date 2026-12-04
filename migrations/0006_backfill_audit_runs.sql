-- Бэкфилл реестра аудитов для отчётов, выданных до P6.
--
-- До P6 отчёт жил только в KV и в leads.report_token. Здесь создаём запись
-- audit_runs по каждому токену, которого ещё нет в реестре, и сразу привязываем
-- её к durable-клиенту/кейсу, если лид уже сконвертирован.
--
-- Идемпотентно: NOT EXISTS по report_token (он UNIQUE). external_id неизвестен
-- (KV-задача могла истечь) — оставляем NULL; mode=express, status=done,
-- report_url строится из токена. Дальше scripts/sync-audits.py подтянет такие
-- записи в Builder как evidence Stage 01 (текст берётся из /r/<token>/).

INSERT INTO audit_runs (
  id, lead_id, client_id, workspace_id, mode, external_id, report_token,
  site, event, status, report_url, created_at, updated_at
)
SELECT
  lower(hex(randomblob(16))),
  l.id,
  c.id,
  (
    SELECT w.id FROM workspaces w
     WHERE w.client_id = c.id
     ORDER BY w.created_at DESC
     LIMIT 1
  ),
  'express',
  NULL,
  l.report_token,
  l.site,
  l.event,
  'done',
  '/r/' || l.report_token || '/',
  COALESCE(l.created_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  COALESCE(l.created_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
FROM leads l
LEFT JOIN clients c ON c.source_lead_id = l.id
WHERE l.report_token IS NOT NULL
  AND trim(l.report_token) <> ''
  AND NOT EXISTS (
    SELECT 1 FROM audit_runs a WHERE a.report_token = l.report_token
  );
