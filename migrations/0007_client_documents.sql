-- Внутренние документы кейса (R02 market research и будущие отчёты).
-- Клиенту не показываются: доступ только через сессию /crm.
CREATE TABLE IF NOT EXISTS client_documents (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  client_id    TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL,
  title        TEXT NOT NULL,
  html         TEXT NOT NULL,
  sha256       TEXT NOT NULL,
  created_at   TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_client_documents_sha
  ON client_documents(workspace_id, sha256);
CREATE INDEX IF NOT EXISTS idx_client_documents_workspace
  ON client_documents(workspace_id, created_at DESC);
