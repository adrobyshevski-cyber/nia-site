-- Клиент может запросить проект в Builder прямо из CRM-карточки.
-- Флаг читают sync-cases.py / bridge: пока builder_client_id пуст, CRM
-- показывает «ожидает Builder»; после link — «Открыть в Builder».
ALTER TABLE workspaces ADD COLUMN builder_requested_at TEXT;
