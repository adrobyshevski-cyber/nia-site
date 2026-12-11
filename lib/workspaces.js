/**
 * Клиенты и кейсы поверх CRM.
 *
 * leads — маркетинговая запись, clients — durable-клиент, workspaces — кейс.
 * workspaces.id = case_uid, который знает Builder. Локальный bridge создаёт
 * клиента в Builder и заполняет builder_client_id.
 *
 * Все функции ожидают env.DB (D1). API /api/bridge/* защищён BRIDGE_TOKEN:
 * Cloudflare не может достучаться до localhost, поэтому bridge работает
 * наоборот — локальный скрипт тянет pending и связывает записи.
 */

import { constantTimeEqual } from "./auth.js";

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

const fail = (status, error) => json({ ok: false, error }, status);

const nowIso = () => new Date().toISOString();
const clip = (value, limit) => (typeof value === "string" ? value.trim().slice(0, limit) : "");
const oneOf = (value, allowed, fallback) => (allowed.includes(clip(value, 40)) ? clip(value, 40) : fallback);

export const PROFILES = ["audit", "strategy", "program", "release"];

function requireDb(env) {
  if (!env?.DB) throw new Error("D1 не подключён: binding DB в wrangler.jsonc");
  return env.DB;
}

// Console живёт по другому адресу, чем Worker: база ссылки задаётся переменной
// BUILDER_CONSOLE_URL (локально 127.0.0.1:3000, для клиента — туннель).
const DEFAULT_CONSOLE_URL = "http://127.0.0.1:3000";

function consoleUrl(env, builderClientId) {
  if (!builderClientId) return null;
  const base = String(env?.BUILDER_CONSOLE_URL || DEFAULT_CONSOLE_URL).trim().replace(/\/+$/, "");
  return `${base}/clients/${encodeURIComponent(builderClientId)}`;
}

export function workspacePayload(row, env) {
  if (!row) return null;
  return {
    id: row.id,
    case_uid: row.id,
    client_id: row.client_id,
    builder_client_id: row.builder_client_id || null,
    title: row.title,
    profile: row.profile,
    status: row.status,
    builder_requested_at: row.builder_requested_at || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    console_url: consoleUrl(env, row.builder_client_id),
  };
}

function clientPayload(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name || null,
    email: row.email || null,
    phone: row.phone || null,
    site: row.site || null,
    status: row.status || "active",
    source_lead_id: row.source_lead_id || null,
    created_at: row.created_at,
    workspace_count: row.workspace_count ?? undefined,
    workspace_status: row.workspace_status ?? undefined,
    workspace_id: row.workspace_id ?? undefined,
    builder_client_id: row.builder_client_id ?? undefined,
  };
}

export async function stagesFor(env, workspaceId) {
  const rows = await requireDb(env)
    .prepare(
      `SELECT stage_no, status, revision, approved_at, updated_at
       FROM workspace_stages WHERE workspace_id = ? ORDER BY stage_no`,
    )
    .bind(workspaceId)
    .all();
  return rows.results || [];
}

async function workspaceWithStages(env, row) {
  const payload = workspacePayload(row, env);
  if (!payload) return null;
  payload.stages = await stagesFor(env, row.id);
  return payload;
}

/** Идемпотентно создаёт клиента и кейс из лида. */
export async function convertLeadToWorkspace(env, leadId, input = {}) {
  const db = requireDb(env);
  const lead = await db.prepare("SELECT * FROM leads WHERE id = ?").bind(leadId).first();
  if (!lead) throw new Error("Лид не найден.");
  if (!lead.email && !lead.phone && !lead.name && !lead.site) {
    throw new Error("У лида нет контактов для создания клиента.");
  }

  let client = await db
    .prepare("SELECT * FROM clients WHERE source_lead_id = ?")
    .bind(leadId)
    .first();
  let createdClient = false;
  if (!client) {
    const clientId = crypto.randomUUID();
    const stamp = nowIso();
    client = await db
      .prepare(
        `INSERT INTO clients
           (id, created_at, updated_at, name, email, phone, site, source_lead_id, status, consent_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
         RETURNING *`,
      )
      .bind(
        clientId,
        stamp,
        stamp,
        lead.name || null,
        lead.email || null,
        lead.phone || null,
        lead.site || null,
        leadId,
        lead.consent_at || null,
      )
      .first();
    createdClient = true;
  }

  let workspace = await db
    .prepare("SELECT * FROM workspaces WHERE client_id = ? ORDER BY created_at DESC LIMIT 1")
    .bind(client.id)
    .first();
  let createdWorkspace = false;
  if (!workspace) {
    const stamp = nowIso();
    const title = clip(input.title, 160) || lead.name || lead.site || "Кейс клиента";
    const profile = oneOf(input.profile, PROFILES, "program");
    workspace = await db
      .prepare(
        `INSERT INTO workspaces
           (id, client_id, title, profile, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'pending', ?, ?)
         RETURNING *`,
      )
      .bind(crypto.randomUUID(), client.id, title, profile, stamp, stamp)
      .first();
    createdWorkspace = true;
    await db
      .prepare(
        `INSERT INTO activities (id, lead_id, at, kind, text)
         VALUES (?, ?, ?, 'system', ?)`,
      )
      .bind(crypto.randomUUID(), leadId, stamp, `Кейс создан: ${title}`)
      .run();
  }

  await linkLeadAudits(env, leadId, client.id, workspace.id);

  return {
    client: clientPayload(client),
    workspace: workspacePayload(workspace, env),
    created: { client: createdClient, workspace: createdWorkspace },
  };
}

export async function getLeadWorkspace(env, leadId) {
  const db = requireDb(env);
  const client = await db
    .prepare("SELECT * FROM clients WHERE source_lead_id = ?")
    .bind(leadId)
    .first();
  if (!client) return { client: null, workspaces: [] };
  const rows = await db
    .prepare("SELECT * FROM workspaces WHERE client_id = ? ORDER BY created_at DESC")
    .bind(client.id)
    .all();
  const workspaces = [];
  for (const row of rows.results || []) workspaces.push(await workspaceWithStages(env, row));
  return { client: clientPayload(client), workspaces };
}

export async function getClientCard(env, clientId) {
  const db = requireDb(env);
  const client = await db.prepare("SELECT * FROM clients WHERE id = ?").bind(clientId).first();
  if (!client) return null;
  const rows = await db
    .prepare("SELECT * FROM workspaces WHERE client_id = ? ORDER BY created_at DESC")
    .bind(clientId)
    .all();
  const workspaces = [];
  for (const row of rows.results || []) workspaces.push(await workspaceWithStages(env, row));
  return { client: clientPayload(client), workspaces };
}

export async function listClients(env, { q = "", limit = 50, offset = 0 } = {}) {
  const db = requireDb(env);
  const lim = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const off = Math.max(Number(offset) || 0, 0);
  // D1/SQLite LIKE is ASCII-case-insensitive only, so Cyrillic names ("Бытхим")
  // never matched. Load the registry (small) and filter/paginate in JS instead.
  const rows = await db
    .prepare(
      `SELECT c.*, COUNT(w.id) AS workspace_count,
         (SELECT status FROM workspaces w2 WHERE w2.client_id = c.id ORDER BY created_at DESC LIMIT 1) AS workspace_status,
         (SELECT id FROM workspaces w2 WHERE w2.client_id = c.id ORDER BY created_at DESC LIMIT 1) AS workspace_id,
         (SELECT builder_client_id FROM workspaces w2 WHERE w2.client_id = c.id ORDER BY created_at DESC LIMIT 1) AS builder_client_id
       FROM clients c LEFT JOIN workspaces w ON w.client_id = c.id
       GROUP BY c.id
       ORDER BY c.created_at DESC, c.id DESC
       LIMIT 2000`,
    )
    .all();

  let items = (rows.results || []).map(clientPayload);
  const needle = clip(q, 120).trim().toLowerCase();
  if (needle) {
    items = items.filter((item) =>
      [item.name, item.email, item.phone, item.site, item.id]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(needle),
    );
  }
  const total = items.length;
  return { items: items.slice(off, off + lim), total, limit: lim, offset: off };
}

export async function requestBuilderProject(env, workspaceId) {
  const db = requireDb(env);
  const workspace = await db
    .prepare("SELECT * FROM workspaces WHERE id = ?")
    .bind(workspaceId)
    .first();
  if (!workspace) throw new Error("Кейс не найден.");
  if (workspace.builder_client_id) return workspacePayload(workspace, env);
  const stamp = nowIso();
  await db
    .prepare("UPDATE workspaces SET builder_requested_at = ?, updated_at = ? WHERE id = ?")
    .bind(stamp, stamp, workspaceId)
    .run();
  return workspacePayload({ ...workspace, builder_requested_at: stamp, updated_at: stamp }, env);
}

export async function listWorkspaces(env, { limit = 50 } = {}) {
  const lim = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const rows = await requireDb(env)
    .prepare(
      `SELECT w.*, c.name AS client_name
       FROM workspaces w JOIN clients c ON c.id = w.client_id
       ORDER BY w.created_at DESC, w.id DESC LIMIT ?`,
    )
    .bind(lim)
    .all();
  return {
    items: (rows.results || []).map((row) => ({
      ...workspacePayload(row, env),
      client_name: row.client_name || null,
    })),
  };
}

export async function workspacesForBridge(env, { limit = 100, offset = 0 } = {}) {
  const lim = Math.min(Math.max(Number(limit) || 100, 1), 200);
  const skip = Math.max(Number(offset) || 0, 0);
  const total = await requireDb(env)
    .prepare("SELECT COUNT(*) AS n FROM workspaces")
    .first();
  const rows = await requireDb(env)
    .prepare(
      `SELECT w.*, c.name AS client_name, c.site AS client_site, c.source_lead_id AS source_lead_id
       FROM workspaces w JOIN clients c ON c.id = w.client_id
       ORDER BY w.created_at DESC, w.id DESC LIMIT ? OFFSET ?`,
    )
    .bind(lim, skip)
    .all();
  const items = [];
  for (const row of rows.results || []) {
    const payload = await workspaceWithStages(env, row);
    items.push({
      ...payload,
      client_name: row.client_name || null,
      client_site: row.client_site || null,
      source_lead_id: row.source_lead_id || null,
    });
  }
  return { items, total: Number(total?.n) || 0, limit: lim, offset: skip };
}

export async function pendingWorkspaces(env, { limit = 20 } = {}) {
  const lim = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const rows = await requireDb(env)
    .prepare(
      `SELECT w.*, c.name AS client_name, c.site AS client_site, c.source_lead_id AS source_lead_id
       FROM workspaces w JOIN clients c ON c.id = w.client_id
       WHERE w.builder_client_id IS NULL
       ORDER BY w.created_at ASC, w.id ASC LIMIT ?`,
    )
    .bind(lim)
    .all();
  return {
    items: (rows.results || []).map((row) => ({
      ...workspacePayload(row, env),
      client_name: row.client_name || null,
      client_site: row.client_site || null,
      source_lead_id: row.source_lead_id || null,
    })),
  };
}

export async function linkWorkspace(env, workspaceId, { builder_client_id: builderClientId }) {
  const id = clip(builderClientId, 80);
  if (!id) throw new Error("builder_client_id обязателен.");
  const db = requireDb(env);
  // Перепривязка кейса к другому клиенту ломает встречный sync: старый клиент
  // остаётся «unlinked» и на каждом прогоне создаёт новый кейс в CRM.
  const current = await db
    .prepare("SELECT builder_client_id FROM workspaces WHERE id = ?")
    .bind(workspaceId)
    .first();
  if (!current) throw new Error("Кейс не найден.");
  if (current.builder_client_id && current.builder_client_id !== id) {
    throw new Error("Кейс уже связан с другим клиентом Builder, перепривязка запрещена.");
  }
  const row = await db
    .prepare(
      `UPDATE workspaces SET builder_client_id = ?, status = 'active', updated_at = ?
       WHERE id = ? RETURNING *`,
    )
    .bind(id, nowIso(), workspaceId)
    .first();
  if (!row) throw new Error("Кейс не найден.");
  return workspacePayload(row, env);
}

export async function applyWorkspaceStages(env, workspaceId, stages) {
  const db = requireDb(env);
  const list = Array.isArray(stages) ? stages : [];
  for (const stage of list) {
    const stageNo = Number(stage.stage_no);
    if (!Number.isInteger(stageNo) || stageNo < 1 || stageNo > 6) continue;
    await db
      .prepare(
        `INSERT INTO workspace_stages
           (workspace_id, stage_no, status, revision, approved_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(workspace_id, stage_no) DO UPDATE SET
           status = excluded.status,
           revision = excluded.revision,
           approved_at = excluded.approved_at,
           updated_at = excluded.updated_at`,
      )
      .bind(
        workspaceId,
        stageNo,
        clip(stage.status, 40) || "unknown",
        Number.isFinite(Number(stage.revision)) ? Number(stage.revision) : null,
        clip(stage.approved_at, 40) || null,
        nowIso(),
      )
      .run();
  }
  await db
    .prepare("UPDATE workspaces SET updated_at = ? WHERE id = ?")
    .bind(nowIso(), workspaceId)
    .run();
  const row = await db.prepare("SELECT * FROM workspaces WHERE id = ?").bind(workspaceId).first();
  if (row) await linkLeadAudits(env, null, row.client_id, row.id);
  return row ? workspaceWithStages(env, row) : null;
}

/** Связать аудиты лида с durable-клиентом и кейсом (P6). */
export async function linkLeadAudits(env, leadId, clientId, workspaceId) {
  if (!leadId || !clientId) return 0;
  try {
    const { linkAuditsToWorkspace } = await import("./audits.js");
    return await linkAuditsToWorkspace(env, { leadId, clientId, workspaceId });
  } catch (error) {
    console.error("linkLeadAudits failed", String(error?.message || error));
    return 0;
  }
}

export function bridgeAuthorized(request, env) {
  const expected = String(env?.BRIDGE_TOKEN || "");
  if (!expected) return false;
  const header = request.headers.get("authorization") || "";
  const bearer = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  const token = bearer || request.headers.get("x-bridge-token") || "";
  return Boolean(token) && constantTimeEqual(token, expected);
}

export async function saveWorkspaceDocument(env, workspaceId, input = {}) {
  const db = requireDb(env);
  const workspace = await db
    .prepare("SELECT id, client_id FROM workspaces WHERE id = ?")
    .bind(workspaceId)
    .first();
  if (!workspace) throw new Error("Кейс не найден.");
  const title = clip(input.title, 300);
  const kind = clip(input.kind, 40) || "document";
  const html = typeof input.html === "string" ? input.html : "";
  const sha256 = clip(input.sha256, 64);
  if (!title) throw new Error("title обязателен.");
  if (!html) throw new Error("html обязателен.");
  if (!/^[a-f0-9]{64}$/i.test(sha256)) throw new Error("sha256 обязателен (64 hex).");
  const id = crypto.randomUUID();
  const createdAt = clip(input.created_at, 40) || nowIso();
  // Same title, new content: replace the previous version instead of stacking
  // duplicates (stage reports are re-rendered on every gate).
  if (kind === "stage_report" || kind === "client_report") {
    await db
      .prepare(
        "DELETE FROM client_documents WHERE workspace_id = ? AND kind = ? AND title = ? AND sha256 <> ?",
      )
      .bind(workspaceId, kind, title, sha256)
      .run();
  }
  await db
    .prepare(
      `INSERT INTO client_documents (id, workspace_id, client_id, kind, title, html, sha256, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id, sha256) DO UPDATE SET
         title = excluded.title, kind = excluded.kind, html = excluded.html`,
    )
    .bind(id, workspaceId, workspace.client_id, kind, title, html, sha256, createdAt)
    .run();
  const row = await db
    .prepare("SELECT id, kind, title, sha256, created_at FROM client_documents WHERE workspace_id = ? AND sha256 = ?")
    .bind(workspaceId, sha256)
    .first();
  return documentPayload(row);
}

export async function listWorkspaceDocuments(env, workspaceId) {
  const rows = await requireDb(env)
    .prepare(
      `SELECT id, kind, title, sha256, created_at FROM client_documents
       WHERE workspace_id = ? ORDER BY created_at DESC`,
    )
    .bind(workspaceId)
    .all();
  return (rows.results || []).map(documentPayload);
}

export async function getDocument(env, id) {
  const row = await requireDb(env)
    .prepare("SELECT * FROM client_documents WHERE id = ?")
    .bind(id)
    .first();
  return row || null;
}

function documentPayload(row) {
  if (!row) return null;
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    sha256: row.sha256,
    created_at: row.created_at,
    url: `/crm/documents/${encodeURIComponent(row.id)}`,
  };
}

export async function createWorkspaceFromBuilder(env, input = {}) {
  const db = requireDb(env);
  const builderClientId = clip(input.builder_client_id, 64);
  if (!builderClientId) throw new Error("builder_client_id обязателен.");
  const displayName = clip(input.display_name, 200) || "Клиент Builder";
  const site = clip(input.site, 300) || null;
  const profile = oneOf(input.profile, PROFILES, "program");

  const existing = await db
    .prepare(
      `SELECT w.*, c.name AS client_name, c.site AS client_site
       FROM workspaces w JOIN clients c ON c.id = w.client_id
       WHERE w.builder_client_id = ?`,
    )
    .bind(builderClientId)
    .first();
  if (existing) {
    return {
      client: clientPayload({ ...existing, id: existing.client_id, name: existing.client_name, site: existing.client_site }),
      workspace: workspacePayload(existing, env),
      created: { client: false, workspace: false },
    };
  }

  const stamp = nowIso();
  const clientId = crypto.randomUUID();
  const workspaceId = crypto.randomUUID();
  const leadId = crypto.randomUUID();
  // CRM UI построен вокруг лидов: создаём технический лид, чтобы карточка
  // клиента из Builder была видна и к ней можно было прикрепить документы.
  await db
    .prepare(
      `INSERT INTO leads (id, created_at, source, name, email, phone, site, event, status, notes)
       VALUES (?, ?, 'builder', ?, NULL, NULL, ?, 'builder', 'won', ?)`,
    )
    .bind(leadId, stamp, displayName, site, "Создан из Builder")
    .run();
  await db
    .prepare(
      `INSERT INTO clients (id, name, email, phone, site, status, source_lead_id, created_at, updated_at)
       VALUES (?, ?, NULL, NULL, ?, 'active', ?, ?, ?)`,
    )
    .bind(clientId, displayName, site, leadId, stamp, stamp)
    .run();
  await db
    .prepare(
      `INSERT INTO workspaces
         (id, client_id, builder_client_id, title, profile, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
    )
    .bind(workspaceId, clientId, builderClientId, displayName, profile, stamp, stamp)
    .run();
  const client = await db.prepare("SELECT * FROM clients WHERE id = ?").bind(clientId).first();
  const workspace = await db
    .prepare("SELECT * FROM workspaces WHERE id = ?")
    .bind(workspaceId)
    .first();
  return {
    client: clientPayload(client),
    workspace: workspacePayload(workspace, env),
    created: { client: true, workspace: true },
  };
}

export async function handleBridge(request, env, pathname) {
  if (!bridgeAuthorized(request, env)) {
    return fail(401, "Нужен BRIDGE_TOKEN.");
  }
  const url = new URL(request.url);
  const path = pathname.replace(/\/+$/, "") || "/api/bridge";

  try {
    if (path === "/api/bridge/health") return json({ ok: true, bridge: true });

    if (path === "/api/bridge/workspaces/from-builder" && request.method === "POST") {
      const body = await request.json();
      return json({ ok: true, ...(await createWorkspaceFromBuilder(env, body)) });
    }

    if (path === "/api/bridge/audits" && request.method === "GET") {
      const { auditsForBridge } = await import("./audits.js");
      const audits = await auditsForBridge(env, { limit: url.searchParams.get("limit") });
      return json({ ok: true, audits, count: audits.length });
    }

    if (path === "/api/bridge/pending" && request.method === "GET") {
      return json({ ok: true, ...(await pendingWorkspaces(env, { limit: url.searchParams.get("limit") })) });
    }

    if (path === "/api/bridge/workspaces" && request.method === "GET") {
      return json({
        ok: true,
        ...(await workspacesForBridge(env, {
          limit: url.searchParams.get("limit"),
          offset: url.searchParams.get("offset"),
        })),
      });
    }

    if (path === "/api/bridge/clients" && request.method === "GET") {
      return json({
        ok: true,
        ...(await listClients(env, {
          q: url.searchParams.get("q") || "",
          limit: url.searchParams.get("limit"),
          offset: url.searchParams.get("offset"),
        })),
      });
    }

    const link = path.match(/^\/api\/bridge\/workspaces\/([^/]+)\/link$/);
    if (link) {
      if (request.method !== "POST") return fail(405, "Метод не поддерживается.");
      const body = await request.json();
      return json({ ok: true, workspace: await linkWorkspace(env, decodeURIComponent(link[1]), body) });
    }

    const documents = path.match(/^\/api\/bridge\/workspaces\/([^/]+)\/documents$/);
    if (documents) {
      const workspaceId = decodeURIComponent(documents[1]);
      if (request.method === "GET") {
        return json({ ok: true, documents: await listWorkspaceDocuments(env, workspaceId) });
      }
      if (request.method !== "POST") return fail(405, "Метод не поддерживается.");
      const body = await request.json();
      return json({ ok: true, document: await saveWorkspaceDocument(env, workspaceId, body) });
    }

    const stages = path.match(/^\/api\/bridge\/workspaces\/([^/]+)\/stages$/);
    if (stages) {
      if (request.method !== "POST") return fail(405, "Метод не поддерживается.");
      const body = await request.json();
      return json({
        ok: true,
        workspace: await applyWorkspaceStages(env, decodeURIComponent(stages[1]), body.stages),
      });
    }

    return fail(404, "Неизвестный метод bridge API.");
  } catch (error) {
    const message = String(error?.message || error);
    if (/уже связан/i.test(message)) return fail(409, message);
    return fail(/не найден|обязателен/i.test(message) ? 400 : 502, message);
  }
}
