-- Реестр аудитов: экспресс StoryAudit и глубокий Stage 01 в одном месте.
--
-- Раньше отчёт жил только в KV по token и в `leads.report_token`. Индекс в D1
-- нужен, чтобы: (1) связать отчёт с кейсом/клиентом, а не только с лидом;
-- (2) отдать evidence в Builder; (3) не потерять связь при retention лида.
--
-- external_id — id задачи в KV (job:<id>); report_token — токен /r/<token>/.

CREATE TABLE IF NOT EXISTS audit_runs (
  id           TEXT PRIMARY KEY,
  lead_id      TEXT REFERENCES leads(id) ON DELETE SET NULL,
  client_id    TEXT REFERENCES clients(id) ON DELETE SET NULL,
  workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
  mode         TEXT NOT NULL DEFAULT 'express',
  external_id  TEXT,
  report_token TEXT UNIQUE,
  site         TEXT,
  event        TEXT,
  status       TEXT NOT NULL DEFAULT 'queued',
  report_url   TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_audit_runs_external ON audit_runs(external_id);
CREATE INDEX IF NOT EXISTS idx_audit_runs_lead ON audit_runs(lead_id);
CREATE INDEX IF NOT EXISTS idx_audit_runs_workspace ON audit_runs(workspace_id);
CREATE INDEX IF NOT EXISTS idx_audit_runs_created ON audit_runs(created_at DESC);
