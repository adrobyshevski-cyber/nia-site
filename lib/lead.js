/**
 * Приём заявок: Telegram-канал.
 *
 * Почему только Telegram: Web3Forms на бесплатном тарифе не принимает запросы с
 * серверов («Use our API in client side», allowlist IP — только Pro), поэтому
 * письмо отправляется из браузера напрямую (см. lead.js), а здесь — мгновенное
 * уведомление в Telegram, где токен бота нельзя отдавать в браузер.
 *
 * Нужны секреты TELEGRAM_BOT_TOKEN и TELEGRAM_CHAT_ID
 * (wrangler secret put / .dev.vars для локальной разработки).
 */

import { recordLead } from "./crm.js";

const LIMITS = { name: 100, email: 200, message: 2000, website: 300, page: 200, kind: 32 };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const MIN_FILL_MS = 1500; // быстрее человек такую форму не заполнит
const LEAD_RATE_SHORT_SECONDS = 600;
const LEAD_RATE_SHORT_MAX = 5;
const LEAD_RATE_DAY_SECONDS = 86400;
const LEAD_RATE_DAY_MAX = 20;
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

const clip = (value, limit) => (typeof value === "string" ? value.trim().slice(0, limit) : "");

const escapeHtml = (s) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function clientIp(request) {
  const direct = request.headers.get("cf-connecting-ip");
  if (direct) return direct.trim();
  const forwarded = request.headers.get("x-forwarded-for") || "";
  return forwarded.split(",")[0].trim();
}

async function hashKey(value) {
  const text = String(value);
  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

async function checkRateLimit(env, request) {
  const kv = env.AUDIT_KV;
  const ip = clientIp(request);
  if (!kv || !ip) return { allowed: true };
  const now = Date.now();
  const shortBucket = Math.floor(now / (LEAD_RATE_SHORT_SECONDS * 1000));
  const day = new Date(now).toISOString().slice(0, 10);
  const id = await hashKey(`${ip}|lead-rate|${env.SESSION_SECRET || ""}`);
  const shortKey = `lead-rate:${id}:s:${shortBucket}`;
  const dayKey = `lead-rate:${id}:d:${day}`;
  const [shortRaw, dayRaw] = await Promise.all([kv.get(shortKey), kv.get(dayKey)]);
  const shortCount = Number(shortRaw || 0);
  const dayCount = Number(dayRaw || 0);
  const shortMax = Number(env.LEAD_RATE_SHORT_MAX || LEAD_RATE_SHORT_MAX);
  const dayMax = Number(env.LEAD_RATE_DAY_MAX || LEAD_RATE_DAY_MAX);
  if (shortCount >= shortMax || dayCount >= dayMax) return { allowed: false };
  await Promise.all([
    kv.put(shortKey, String(shortCount + 1), { expirationTtl: LEAD_RATE_SHORT_SECONDS + 60 }),
    kv.put(dayKey, String(dayCount + 1), { expirationTtl: LEAD_RATE_DAY_SECONDS + 60 }),
  ]);
  return { allowed: true };
}

async function verifyTurnstile(env, request, raw) {
  const secret = String(env.TURNSTILE_SECRET || "").trim();
  if (!secret) return true;
  const token = clip(raw.turnstile_token, 2048);
  if (!token) return false;
  const payload = { secret, response: token };
  const ip = clientIp(request);
  if (ip) payload.remoteip = ip;
  try {
    const response = await fetch(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) return false;
    const data = await response.json().catch(() => null);
    return Boolean(data && data.success === true);
  } catch {
    return false;
  }
}

async function readBody(request) {
  const type = request.headers.get("content-type") || "";
  if (type.includes("application/json")) {
    try {
      return await request.json();
    } catch {
      return null;
    }
  }
  // прогрессивное улучшение: обычный submit формы без JS
  try {
    return Object.fromEntries(await request.formData());
  } catch {
    return null;
  }
}

/** Уведомление в Telegram произвольным HTML-текстом (используется /demo). */
export async function notifyTelegram(env, html) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) throw new Error("TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID не заданы");
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text: html, parse_mode: "HTML", disable_web_page_preview: true }),
  });
  if (!response.ok) throw new Error(`Telegram ${response.status}: ${(await response.text()).slice(0, 200)}`);
  return { ok: true };
}

/**
 * Отправляет файл в Telegram (sendDocument). Нужен, когда ссылка на отчёт у
 * клиента не открывается: файл приходит в чат и не зависит от доступности домена.
 */
export async function notifyTelegramDocument(env, { filename, bytes, caption, contentType = "application/pdf" }) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) throw new Error("TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID не заданы");

  const form = new FormData();
  form.set("chat_id", chatId);
  form.set("caption", (caption || "").slice(0, 1000));
  form.set("parse_mode", "HTML");
  form.set("document", new Blob([bytes], { type: contentType }), filename);

  const response = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
    method: "POST",
    body: form,
  });
  if (!response.ok) {
    throw new Error(`Telegram document ${response.status}: ${(await response.text()).slice(0, 200)}`);
  }
  return { ok: true };
}

async function sendTelegram(env, lead) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    return { ok: false, error: "TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID не заданы" };
  }

  const title = lead.kind === "audit" ? "🔍 Заявка на аудит" : "✉️ Запрос с сайта";
  const rows = [
    `<b>${escapeHtml(title)}</b>`,
    lead.name ? `<b>Имя:</b> ${escapeHtml(lead.name)}` : null,
    `<b>Email:</b> ${escapeHtml(lead.email)}`,
    lead.website ? `<b>Сайт:</b> ${escapeHtml(lead.website)}` : null,
    lead.message ? `\n${escapeHtml(lead.message)}` : null,
    `\n<i>${escapeHtml(lead.page || "—")}</i>`,
  ].filter(Boolean);

  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: rows.join("\n"),
      parse_mode: "HTML",
      disable_web_page_preview: true,
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    return { ok: false, error: `Telegram ${res.status}: ${text.slice(0, 200)}` };
  }
  return { ok: true };
}

/** POST /api/lead */
export async function handleLead(request, env) {
  const raw = await readBody(request);
  if (!raw) return json({ ok: false, error: "Некорректный формат запроса." }, 400);

  // honeypot: поле скрыто в CSS, человек его не заполнит
  if (clip(raw.botcheck, 100)) return json({ ok: true });

  // защита от мгновенных отправок ботами (без JS поле elapsed пустое — тогда не проверяем)
  const elapsed =
    raw.elapsed === undefined || raw.elapsed === null || raw.elapsed === "" ? NaN : Number(raw.elapsed);
  if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed < MIN_FILL_MS) return json({ ok: true });

  const lead = {
    kind: clip(raw.kind, LIMITS.kind) === "audit" ? "audit" : "contact",
    name: clip(raw.name, LIMITS.name),
    email: clip(raw.email, LIMITS.email).toLowerCase(),
    website: clip(raw.website, LIMITS.website),
    message: clip(raw.message, LIMITS.message),
    page: clip(raw.page, LIMITS.page),
  };

  if (!EMAIL_RE.test(lead.email)) {
    return json({ ok: false, error: "Проверьте адрес электронной почты." }, 400);
  }
  if (lead.kind === "audit" && !lead.website) {
    return json({ ok: false, error: "Укажите адрес сайта для аудита." }, 400);
  }
  if (lead.kind === "contact" && !lead.message) {
    return json({ ok: false, error: "Опишите задачу — хотя бы одним предложением." }, 400);
  }
  if (!(await verifyTurnstile(env, request, raw))) {
    return json({ ok: false, error: "Подтвердите, что вы не робот." }, 403);
  }
  const rate = await checkRateLimit(env, request);
  if (!rate.allowed) {
    return json({ ok: false, error: "Слишком много заявок подряд. Попробуйте через 10 минут." }, 429);
  }

  const result = await sendTelegram(env, lead);

  // CRM: тот же лид пишется в D1. Сбой записи не должен ломать заявку —
  // recordLead сам логирует и возвращает null, если базы ещё нет.
  await recordLead(env, {
    source: "audit_form",
    name: lead.name,
    email: lead.email,
    site: lead.website,
    event: lead.page,
  });

  if (!result.ok) {
    // письмо уходит из браузера отдельным запросом, поэтому это не потеря заявки,
    // но в лог пишем — пригодится при разборе «а мне ничего не пришло»
    console.error("telegram delivery failed", JSON.stringify({ lead, error: result.error }));
    return json({ ok: false, error: "Telegram-уведомление не доставлено." }, 502);
  }

  return json({ ok: true });
}
