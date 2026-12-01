/**
 * Реестр аудитов в D1 (P6).
 *
 * Экспресс-аудит StoryAudit стартует и живёт в KV (`job:<id>`, `report:<token>`),
 * но оператору и Builder'у нужен устойчивый индекс: с каким кейсом связан
 * отчёт, какой у него токен, что с ним стало. Пишем в `audit_runs` на старте,
 * на переходах статуса и при выдаче отчёта. Все функции не бросают исключений:
 * приём заявок и аудит не должны зависеть от D1.
 */

const MODES = new Set(["express", "deep"]);

const nowIso = () => new Date().toISOString();
const newId = () => crypto.randomUUID();

function ready(env) {
  return Boolean(env?.DB);
}

function reportUrlFor(token, mode = "express") {
  if (!token) return null;
  return mode === "deep" ? `/r/${token}/full/` : `/r/${token}/`;
}

export function auditPayload(row) {
  if (!row) return null;
  return {
    id: row.id,
    mode: row.mode,
    external_id: row.external_id,
    report_token: row.report_token,
    report_url: row.report_url,
    site: row.site,
    event: row.event,
    status: row.status,
    lead_id: row.lead_id,
    client_id: row.client_id,
    workspace_id: row.workspace_id,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/**
 * Upsert по `external_id` (id задачи в KV). Повторный вызов обновляет статус,
 * site/event и токен отчёта, но никогда не затирает уже выданный токен пустым.
 */
export async function recordAuditRun(env, job, options = {}) {
  if (!ready(env) || !job?.id) return null;
  const mode = MODES.has(options.mode) ? options.mode : "express";
  const reportToken = job.reportToken || options.reportToken || null;
  try {
    const db = env.DB;
    const existing = await db
      .prepare("SELECT * FROM audit_runs WHERE external_id = ?")
      .bind(job.id)
      .first();
    if (existing) {
      const token = existing.report_token || reportToken;
      const url = token ? existing.report_url || reportUrlFor(token, existing.mode || mode) : null;
      await db
        .prepare(
          `UPDATE audit_runs
              SET status = ?, site = COALESCE(?, site), event = COALESCE(?, event),
                  report_token = ?, report_url = ?,
                  lead_id = COALESCE(?, lead_id),
                  client_id = COALESCE(?, client_id),
                  workspace_id = COALESCE(?, workspace_id),
                  updated_at = ?
            WHERE id = ?`,
        )
        .bind(
          job.status || existing.status,
          job.host || job.url || null,
          job.ev || null,
          token,
          url,
          options.leadId || null,
          options.clientId || null,
          options.workspaceId || null,
          nowIso(),
          existing.id,
        )
        .run();
      const row = await db.prepare("SELECT * FROM audit_runs WHERE id = ?").bind(existing.id).first();
      return auditPayload(row);
    }

    const row = {
      id: newId(),
      lead_id: options.leadId || null,
      client_id: options.clientId || null,
      workspace_id: options.workspaceId || null,
      mode,
      external_id: job.id,
      report_token: reportToken,
      site: job.host || job.url || null,
      event: job.ev || null,
      status: job.status || "queued",
      report_url: reportToken ? reportUrlFor(reportToken, mode) : null,
      created_at: job.createdAt || nowIso(),
      updated_at: nowIso(),
    };
    await db
      .prepare(
        `INSERT INTO audit_runs
           (id, lead_id, client_id, workspace_id, mode, external_id, report_token,
            site, event, status, report_url, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        row.id,
        row.lead_id,
        row.client_id,
        row.workspace_id,
        row.mode,
        row.external_id,
        row.report_token,
        row.site,
        row.event,
        row.status,
        row.report_url,
        row.created_at,
        row.updated_at,
      )
      .run();
    return auditPayload(row);
  } catch (error) {
    console.error("audit_runs upsert failed", String(error?.message || error));
    return null;
  }
}

/** Привязать аудиты лида к durable-клиенту и кейсу (при конверсии/связывании). */
export async function linkAuditsToWorkspace(env, { leadId, clientId, workspaceId }) {
  if (!ready(env) || (!leadId && !clientId)) return 0;
  try {
    const db = env.DB;
    const statement = leadId
      ? db
          .prepare(
            `UPDATE audit_runs
                SET client_id = COALESCE(?, client_id), workspace_id = COALESCE(?, workspace_id),
                    updated_at = ?
              WHERE lead_id = ? AND (workspace_id IS NULL OR workspace_id = ?)`,
          )
          .bind(clientId || null, workspaceId || null, nowIso(), leadId, workspaceId || "")
      : db
          .prepare(
            `UPDATE audit_runs
                SET workspace_id = COALESCE(?, workspace_id), updated_at = ?
              WHERE client_id = ? AND workspace_id IS NULL`,
          )
          .bind(workspaceId || null, nowIso(), clientId);
    const result = await statement.run();
    return result?.meta?.changes ?? 0;
  } catch (error) {
    console.error("audit_runs link failed", String(error?.message || error));
    return 0;
  }
}

export async function listAudits(env, { workspaceId, clientId, leadId, limit = 50 } = {}) {
  if (!ready(env)) return [];
  const db = env.DB;
  const capped = Math.min(Math.max(Number(limit) || 50, 1), 200);
  try {
    if (workspaceId) {
      const { results } = await db
        .prepare(
          "SELECT * FROM audit_runs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?",
        )
        .bind(workspaceId, capped)
        .all();
      return (results || []).map(auditPayload);
    }
    if (leadId) {
      const { results } = await db
        .prepare("SELECT * FROM audit_runs WHERE lead_id = ? ORDER BY created_at DESC LIMIT ?")
        .bind(leadId, capped)
        .all();
      return (results || []).map(auditPayload);
    }
    if (clientId) {
      const { results } = await db
        .prepare("SELECT * FROM audit_runs WHERE client_id = ? ORDER BY created_at DESC LIMIT ?")
        .bind(clientId, capped)
        .all();
      return (results || []).map(auditPayload);
    }
    const { results } = await db
      .prepare("SELECT * FROM audit_runs ORDER BY created_at DESC LIMIT ?")
      .bind(capped)
      .all();
    return (results || []).map(auditPayload);
  } catch (error) {
    console.error("audit_runs list failed", String(error?.message || error));
    return [];
  }
}

/**
 * Для локального bridge: аудиты, привязанные к кейсам, вместе с case_uid.
 * Сюда не попадают аудиты без workspace — они ещё не часть кейса.
 */
export async function auditsForBridge(env, { limit = 200 } = {}) {
  if (!ready(env)) return [];
  const capped = Math.min(Math.max(Number(limit) || 200, 1), 500);
  try {
    const { results } = await env.DB.prepare(
      `SELECT a.*, w.title AS workspace_title, c.name AS client_name
         FROM audit_runs a
         JOIN workspaces w ON w.id = a.workspace_id
         LEFT JOIN clients c ON c.id = a.client_id
        ORDER BY a.created_at DESC
        LIMIT ?`,
    )
      .bind(capped)
      .all();
    return (results || []).map((row) => ({
      ...auditPayload(row),
      case_uid: row.workspace_id,
      workspace_title: row.workspace_title,
      client_name: row.client_name,
    }));
  } catch (error) {
    console.error("audit_runs bridge failed", String(error?.message || error));
    return [];
  }
}
