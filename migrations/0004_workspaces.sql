-- Клиенты и кейсы: durable-слой поверх лидов.
--
-- leads остаются маркетинговой записью и обезличиваются по retention.
-- clients/workspaces не обезличиваются, пока есть активный кейс: иначе через
-- 180 дней связь «лид → кейс → стадии» потерялась бы.
--
-- workspaces.id = case_uid, который знает Builder. builder_client_id
-- заполняет локальный bridge после создания клиента в Builder.

CREATE TABLE IF NOT EXISTS clients (
  id             TEXT PRIMARY KEY,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  name           TEXT,
  email          TEXT,
  phone          TEXT,
  site           TEXT,
  source_lead_id TEXT REFERENCES leads(id) ON DELETE SET NULL,
  status         TEXT NOT NULL DEFAULT 'active',
  consent_at     TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_lead ON clients(source_lead_id)
  WHERE source_lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_clients_created ON clients(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_clients_name ON clients(name);

CREATE TABLE IF NOT EXISTS workspaces (
  id                TEXT PRIMARY KEY,
  client_id         TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  builder_client_id TEXT UNIQUE,
  title             TEXT NOT NULL,
  profile           TEXT NOT NULL DEFAULT 'program',
  status            TEXT NOT NULL DEFAULT 'pending',
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_workspaces_client ON workspaces(client_id);
CREATE INDEX IF NOT EXISTS idx_workspaces_created ON workspaces(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_workspaces_pending ON workspaces(created_at)
  WHERE builder_client_id IS NULL;

CREATE TABLE IF NOT EXISTS workspace_stages (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  stage_no     INTEGER NOT NULL,
  status       TEXT NOT NULL,
  revision     INTEGER,
  approved_at  TEXT,
  updated_at   TEXT NOT NULL,
  PRIMARY KEY (workspace_id, stage_no)
);
