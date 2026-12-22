/**
 * Точка входа Worker'а: сайт раздаётся из статических ассетов,
 * Worker перехватывает только /api/* и добавляет заголовки к ответам.
 *
 * `_headers` в Workers Assets не поддерживается (в отличие от Pages),
 * поэтому security-заголовки и политика кэша живут здесь.
 */

import { handleLead, json, notifyTelegram } from "./lib/lead.js";
import { handleStudio } from "./lib/studio.js";
import { handleAudit, handleLeadAudit, refreshManualAudits, handleReport } from "./lib/audit.js";
import { handleCrm, runReminders, applyRetention } from "./lib/crm.js";
import { handleBridge } from "./lib/workspaces.js";

const HSTS = "max-age=15552000"; // 180 дней, без includeSubDomains

/**
 * CSP без default-src и frame-src намеренно:
 * - инлайновые <style>/<script> есть на всех страницах (style-src/script-src 'unsafe-inline');
 * - модалка с примером отчёта на /audit/ — iframe srcdoc, а ограничение frame-src
 *   ломает about:srcdoc в части браузеров.
 * Директивы ниже всё равно закрывают внешние скрипты, шрифты и утечки через connect-src.
 */
const CSP = [
  "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://challenges.cloudflare.com",
  "font-src 'self'",
  "connect-src 'self' https://api.web3forms.com https://challenges.cloudflare.com",
  "form-action 'self' https://api.web3forms.com",
  "base-uri 'none'",
  "object-src 'none'",
  "frame-ancestors 'self'",
].join("; ");

const BASE_HEADERS = {
  "strict-transport-security": HSTS,
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "SAMEORIGIN",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "cross-origin-opener-policy": "same-origin",
  "content-security-policy": CSP,
};

function cachePolicy(pathname) {
  // имена без хешей: правки должны доезжать до посетителей сразу
  if (pathname.endsWith(".html") || pathname.endsWith("/")) return "no-cache";
  if (pathname.endsWith(".css") || pathname.endsWith(".js")) return "no-cache";
  if (pathname.endsWith(".png") || pathname.endsWith(".jpg") || pathname.endsWith(".svg") || pathname.endsWith(".ico")) {
    return "public, max-age=604800"; // неделя: картинки меняются редко
  }
  if (pathname.endsWith(".xml") || pathname.endsWith(".txt") || pathname.endsWith(".json")) {
    return "public, max-age=3600";
  }
  return "no-cache";
}

function harden(response, pathname) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(BASE_HEADERS)) headers.set(name, value);
  headers.set("cache-control", cachePolicy(pathname));
  if (
    pathname.startsWith("/studio") ||
    pathname.startsWith("/demo") ||
    pathname.startsWith("/crm") ||
    pathname.startsWith("/privacy")
  ) {
    headers.set("x-robots-tag", "noindex, nofollow");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // www → без www: иначе два адреса отдают 200 и поисковик видит дубли
    if (url.hostname.startsWith("www.")) {
      const target = new URL(request.url);
      target.hostname = url.hostname.slice(4);
      target.protocol = "https:";
      return new Response(null, {
        status: 301,
        headers: { location: target.toString(), "cache-control": "public, max-age=3600" },
      });
    }

    // Публичный health для внешнего uptime-чекера: Worker + D1. Без кеша.
    if (url.pathname === "/healthz") {
      let db = "skipped";
      if (env.DB) {
        try {
          await env.DB.prepare("select 1 as ok").first();
          db = "ok";
        } catch (error) {
          db = "error";
          console.error("healthz d1 failed", String(error?.message || error));
        }
      }
      const ok = db !== "error";
      return new Response(
        JSON.stringify({ ok, worker: true, db, ts: new Date().toISOString() }),
        {
          status: ok ? 200 : 503,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
          },
        },
      );
    }

    // Файлы верификации поисковиков (google<token>.html, yandex<token>.html):
    // ассеты редиректят *.html → чистый URL (307), а поисковику нужен 200 по
    // точному адресу. Отдаём содержимое чистого пути без редиректа.
    if (/^\/(?:google|yandex)[A-Za-z0-9._-]*\.html$/.test(url.pathname)) {
      const clean = new URL(request.url);
      clean.pathname = url.pathname.replace(/\.html$/, "");
      const asset = await env.ASSETS.fetch(
        new Request(clean.toString(), { method: request.method, headers: request.headers }),
      );
      return harden(asset, url.pathname);
    }

    if (url.pathname === "/api/lead") {
      if (request.method === "POST") {
        const response = await handleLead(request, env);
        // Отправка обычной формой (без JS или до того, как скрипт подписался):
        // вместо JSON человек должен увидеть страницу с сервисным окном.
        const type = request.headers.get("content-type") || "";
        const nativeSubmit =
          type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data");
        if (!nativeSubmit) return response;

        const referer = request.headers.get("referer");
        let target = "https://narrativeintelligence.ru/";
        try {
          const parsed = new URL(referer || "/", "https://narrativeintelligence.ru/");
          parsed.searchParams.delete("sent");
          parsed.searchParams.delete("lead_error");
          parsed.searchParams.set(response.ok ? "sent" : "lead_error", "1");
          target = parsed.toString();
        } catch {
          /* оставляем главную */
        }
        return new Response(null, {
          status: 303,
          headers: { location: target, "cache-control": "no-store" },
        });
      }
      if (request.method === "OPTIONS") return new Response(null, { status: 204 });
      return json({ ok: false, error: "Метод не поддерживается." }, 405);
    }

    if (url.pathname.startsWith("/r/")) {
      return handleReport(request, env, url.pathname);
    }

    if (url.pathname.startsWith("/api/audit/")) {
      return handleAudit(request, env, url.pathname);
    }

    if (url.pathname === "/api/bridge" || url.pathname.startsWith("/api/bridge/")) {
      return handleBridge(request, env, url.pathname);
    }

    // статус ручного аудита из карточки: сначала этот маршрут, потом общий CRM API
    if (/^\/api\/crm\/leads\/[^/]+\/audit$/.test(url.pathname)) {
      return handleLeadAudit(request, env, url.pathname);
    }

    if (url.pathname === "/api/crm" || url.pathname.startsWith("/api/crm/")) {
      return handleCrm(request, env, url.pathname, { notify: (html) => notifyTelegram(env, html) });
    }

    if (url.pathname.startsWith("/api/")) {
      return json({ ok: false, error: "Неизвестный метод API." }, 404);
    }

    if (url.pathname === "/studio" || url.pathname.startsWith("/studio/")) {
      const response = await handleStudio(request, env, { serveAsset: (req) => env.ASSETS.fetch(req) });
      return harden(response, url.pathname);
    }

    const response = await env.ASSETS.fetch(request);
    return harden(response, url.pathname);
  },

  /**
   * Cron (wrangler.jsonc → triggers.crons): напоминания по next_step_at в тот
   * же чат, что и заявки. Дедупликация — deals.reminded_at, поэтому частый cron
   * безопасен: второй запуск ничего не отправит.
   */
  async scheduled(controller, env) {
    const when = new Date(controller?.scheduledTime || Date.now());
    try {
      const result = await runReminders(env, (html) => notifyTelegram(env, html));
      console.log("crm reminders", JSON.stringify({ cron: controller?.cron, ...result }));
    } catch (error) {
      console.error("crm reminders failed", String(error?.message || error));
    }

    // ручные аудиты из CRM: догнать статус, если карточку никто не открывал
    try {
      const audits = await refreshManualAudits(env);
      if (audits.checked) console.log("crm manual audits", JSON.stringify(audits));
    } catch (error) {
      console.error("crm manual audits failed", String(error?.message || error));
    }

    // срок хранения (152-ФЗ): обезличивание лидов и чистка заметок — раз в сутки, в 03:00 UTC
    if (when.getUTCHours() === 3 && when.getUTCMinutes() < 15) {
      try {
        const retention = await applyRetention(env, {
          days: Number(env.CRM_RETENTION_DAYS) || 180,
          dryRun: false,
        });
        console.log("crm retention", JSON.stringify(retention));
      } catch (error) {
        console.error("crm retention failed", String(error?.message || error));
      }
    }
  },
};
