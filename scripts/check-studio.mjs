/**
 * Тесты /studio: front matter, пароль, сессия, лимит попыток, маршруты.
 * Сеть подменяется заглушкой — GitHub не вызывается.
 *
 * Запуск: node scripts/check-studio.mjs
 */

import { createHash } from "node:crypto";
import { handleStudio } from "../lib/studio.js";
import { parseArticleFile, stringifyArticleFile, validateFrontMatter } from "../lib/frontmatter.js";
import { checkRateLimit, isSameOrigin, registerFailure, verifyPassword } from "../lib/auth.js";
import { CASE_SECTIONS, CASE_THEMES, stringifyCase, validateCase, validateCaseBody } from "../lib/case.js";

const PASSWORD = "test-password-123";
const SALT = Buffer.from("0123456789abcdef");
const HASH = createHash("sha256").update(Buffer.concat([SALT, Buffer.from(PASSWORD)])).digest("base64");
const ENV = {
  ADMIN_PASSWORD_HASH: `sha256$${SALT.toString("base64")}$${HASH}`,
  SESSION_SECRET: "test-session-secret",
  GITHUB_TOKEN: "test-github-token",
};

let failed = 0;
const calls = [];

async function check(name, fn) {
  try {
    await fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`  FAIL ${name}\n       ${error.message}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// ---------- заглушка GitHub ----------
const SAMPLE = `---
title: "Тестовая статья"
slug: "test-article"
description: Описание
  в две строки
lead: "Лид"
category: "Narrative Economics"
date: "2026-12-01"
author: "NIA Editorial"
featured: true
draft: true
practice: "/audit/"
practice_label: "Аудит"
---

Первый абзац.

## Подзаголовок

Текст статьи.`;

const realFetch = globalThis.fetch;
const CASE_META = {
  slug: "demo-case",
  section: "brand",
  title: "Демонстрационный кейс бренда",
  description: "Короткое, но достаточное описание кейса для карточки и поисковой выдачи в пределах лимита.",
  date: "2026-12-08",
  theme: "lime",
  visual: { kicker: "KICKER", wordmark: "ДЕМО\nКЕЙС", slogan: "Слоган.", meta: "META" },
  teaser: { heading: "Заголовок", intro: "Вступление.", cta: "Открыть", note: "Сноска.", steps: [] },
};
const CASE_BODY = `<h1>Демо</h1>${"<p>Текст кейса для проверки.</p>".repeat(12)}`;
let caseStore = {};

function mockGithub() {
  calls.length = 0;
  caseStore = {
    "content/cases/demo-case.json": stringifyCase(CASE_META),
    "content/cases/demo-case.html": CASE_BODY,
  };
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method || "GET";
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method, body });

    if (url.endsWith("/contents/content/articles") && method === "GET") {
      return new Response(JSON.stringify([{ name: "test-article.md", type: "file", sha: "sha1", size: SAMPLE.length }]), { status: 200 });
    }
    if (url.endsWith("/contents/content/articles/test-article.md") && method === "GET") {
      return new Response(
        JSON.stringify({ content: Buffer.from(SAMPLE, "utf8").toString("base64"), sha: "sha1" }),
        { status: 200 },
      );
    }

    if (url.includes("/contents/content/cases")) {
      const path = decodeURIComponent(url.split("/contents/")[1]);
      if (method === "GET" && path === "content/cases") {
        const entries = Object.keys(caseStore)
          .filter((name) => name.endsWith(".json"))
          .map((name) => ({ name: name.split("/").pop(), type: "file", sha: `sha-${name}`, size: caseStore[name].length }));
        return new Response(JSON.stringify(entries), { status: 200 });
      }
      if (method === "GET") {
        if (!(path in caseStore)) return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
        return new Response(
          JSON.stringify({ content: Buffer.from(caseStore[path], "utf8").toString("base64"), sha: `sha-${path}` }),
          { status: 200 },
        );
      }
      if (method === "PUT") {
        caseStore[path] = Buffer.from(body.content, "base64").toString("utf8");
        return new Response(JSON.stringify({ content: { sha: `sha-${path}` }, commit: { sha: "commit-case" } }), { status: 200 });
      }
      if (method === "DELETE") {
        delete caseStore[path];
        return new Response(JSON.stringify({ commit: { sha: "commit-del" } }), { status: 200 });
      }
    }

    if (method === "PUT") {
      return new Response(JSON.stringify({ content: { sha: "sha2" }, commit: { sha: "commit2" } }), { status: 200 });
    }
    if (method === "DELETE") {
      return new Response(JSON.stringify({ commit: { sha: "commit3" } }), { status: 200 });
    }
    return new Response(JSON.stringify({ message: "not found" }), { status: 404 });
  };
}

const cookies = {};
async function studio(path, { method = "GET", body, cookie, origin } = {}) {
  const headers = {};
  if (body) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  if (origin) headers.origin = origin;
  headers["cf-connecting-ip"] = "203.0.113.10";
  const request = new Request(`https://narrativeintelligence.ru${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const response = await handleStudio(request, ENV, {
    serveAsset: async () => new Response("<html>page</html>", { status: 200 }),
  });
  return response;
}

const login = async (password = PASSWORD) => {
  const response = await studio("/studio/login", { method: "POST", body: { password }, origin: "https://narrativeintelligence.ru" });
  const setCookie = response.headers.get("set-cookie") || "";
  const token = /nia_studio=([^;]*)/.exec(setCookie)?.[1] || "";
  return { response, token, setCookie };
};

console.log("front matter");

await check("разбирает файл с folded-описанием", () => {
  const { frontMatter, body } = parseArticleFile(SAMPLE);
  assert(frontMatter.title === "Тестовая статья", `title: ${frontMatter.title}`);
  assert(frontMatter.description === "Описание в две строки", `description: ${frontMatter.description}`);
  assert(frontMatter.featured === true, "featured должен стать boolean");
  assert(frontMatter.draft === true, "draft должен стать boolean");
  assert(body.startsWith("Первый абзац."), "тело статьи потерялось");
});

await check("round-trip: строки с кавычками и переносами не ломаются", () => {
  const frontMatter = {
    title: 'Статья с "кавычками" и : двоеточием',
    slug: "x-1",
    description: "Описание",
    lead: "Лид",
    category: "C",
    date: "2026-12-01",
    author: "A",
    practice: "/audit/",
    practice_label: "P",
    draft: false,
    featured: true,
  };
  const parsed = parseArticleFile(stringifyArticleFile(frontMatter, "Тело"));
  assert(parsed.frontMatter.title === frontMatter.title, `title: ${parsed.frontMatter.title}`);
  assert(parsed.frontMatter.draft === false, "draft false потерялся");
  assert(parsed.frontMatter.featured === true, "featured true потерялся");
  assert(parsed.body === "Тело", "тело не совпало");
});

await check("валидация ловит пустые поля, кривой slug и дату", () => {
  const errors = validateFrontMatter({ slug: "Плохой Slug", date: "01.12.2026", title: "", description: "x" });
  assert(errors.some((e) => e.includes("slug")), "slug не проверен");
  assert(errors.some((e) => e.includes("date")), "date не проверен");
  assert(errors.some((e) => e.includes("title")), "пустой title не проверен");
});

console.log("\nаутентификация");

await check("верный пароль проходит", async () => {
  assert(await verifyPassword(PASSWORD, ENV.ADMIN_PASSWORD_HASH), "пароль не принят");
});

await check("неверный пароль и мусорный хеш отклоняются", async () => {
  assert(!(await verifyPassword("nope", ENV.ADMIN_PASSWORD_HASH)), "чужой пароль принят");
  assert(!(await verifyPassword(PASSWORD, "sha256$bad")), "битый хеш принят");
  assert(!(await verifyPassword(PASSWORD, "")), "пустой хеш принят");
});

await check("cookie: HttpOnly, Secure, SameSite=Strict, Path=/", async () => {
  mockGithub();
  const { setCookie } = await login();
  assert(/HttpOnly/i.test(setCookie), "нет HttpOnly");
  assert(/Secure/i.test(setCookie), "нет Secure");
  assert(/SameSite=Strict/i.test(setCookie), "нет SameSite=Strict");
  assert(/Path=\//.test(setCookie), "нет Path=/");
});

await check("подделанная подпись сессии не принимается", async () => {
  mockGithub();
  const { token } = await login();
  const [expires, signature] = token.split(".");
  const forged = `${expires}.${signature.slice(0, -2)}xx`;
  const response = await studio("/studio/api/articles", { cookie: `nia_studio=${forged}` });
  assert(response.status === 401, `ожидали 401, получили ${response.status}`);
});

await check("истёкшая сессия не принимается", async () => {
  mockGithub();
  const { token } = await login();
  const [, signature] = token.split(".");
  const expired = `${Date.now() - 1000}.${signature}`;
  const response = await studio("/studio/api/articles", { cookie: `nia_studio=${expired}` });
  assert(response.status === 401, `ожидали 401, получили ${response.status}`);
});

await check("неверный пароль на /studio/login → 401", async () => {
  mockGithub();
  const { response, token } = await login("не тот пароль");
  assert(response.status === 401, `ожидали 401, получили ${response.status}`);
  assert(!token, "не должно быть cookie при ошибке");
});

await check("лимит попыток входа срабатывает", () => {
  const ip = "198.51.100.77";
  for (let i = 0; i < 8; i += 1) registerFailure(ip, Date.now());
  const limit = checkRateLimit(ip, Date.now());
  assert(!limit.allowed, "после 8 попыток должен быть блок");
  assert(limit.retryAfter > 0, "должен быть retryAfter");
});

await check("Origin: свой домен проходит, чужой — нет", () => {
  const make = (origin) =>
    new Request("https://example.com/studio/login", { method: "POST", headers: origin ? { origin } : {} });
  assert(isSameOrigin(make("https://narrativeintelligence.ru")), "свой домен должен проходить");
  assert(isSameOrigin(make("https://www.narrativeintelligence.ru")), "www должен проходить");
  assert(isSameOrigin(make("https://example.com")), "хост запроса должен проходить");
  assert(!isSameOrigin(make("https://evil.example")), "чужой домен должен отклоняться");
  assert(isSameOrigin(make(null)), "запрос без Origin (curl) не блокируем");
});

console.log("\nмаршруты");

await check("без сессии список статей → 401", async () => {
  mockGithub();
  const response = await studio("/studio/api/articles");
  assert(response.status === 401, `ожидали 401, получили ${response.status}`);
});

await check("с сессией список статей отдаётся", async () => {
  mockGithub();
  const { token } = await login();
  const response = await studio("/studio/api/articles", { cookie: `nia_studio=${token}` });
  const data = await response.json();
  assert(response.status === 200, `статус ${response.status}`);
  assert(data.articles.length === 1, `статей: ${data.articles.length}`);
  assert(data.articles[0].slug === "test-article", "slug не тот");
  assert(data.articles[0].draft === true, "draft не распознан");
});

await check("мутация с чужого origin → 403", async () => {
  mockGithub();
  const { token } = await login();
  const response = await studio("/studio/api/article", {
    method: "POST",
    cookie: `nia_studio=${token}`,
    origin: "https://evil.example",
    body: { frontMatter: { title: "x" }, body: "y", action: "draft" },
  });
  assert(response.status === 403, `ожидали 403, получили ${response.status}`);
});

await check("сохранение черновика создаёт коммит с draft: true", async () => {
  mockGithub();
  const { token } = await login();
  const response = await studio("/studio/api/article", {
    method: "POST",
    cookie: `nia_studio=${token}`,
    origin: "https://narrativeintelligence.ru",
    body: {
      frontMatter: {
        title: "Черновик",
        slug: "draft-one",
        description: "Описание",
        lead: "Лид",
        category: "C",
        date: "2026-12-01",
        author: "A",
        practice: "/audit/",
        practice_label: "P",
      },
      body: "Короткий текст черновика.",
      action: "draft",
    },
  });
  const data = await response.json();
  assert(response.status === 200 && data.ok, `статус ${response.status} ${JSON.stringify(data)}`);
  const put = calls.find((c) => c.method === "PUT");
  assert(put, "запрос в GitHub не ушёл");
  assert(put.url.includes("draft-one.md"), "неверный путь файла");
  const content = Buffer.from(put.body.content, "base64").toString("utf8");
  assert(content.includes("draft: true"), "в файле нет draft: true");
  assert(content.includes('title: "Черновик"'), "заголовок не записан");
});

await check("публикация требует текст ≥ 150 символов", async () => {
  mockGithub();
  const { token } = await login();
  const response = await studio("/studio/api/article", {
    method: "POST",
    cookie: `nia_studio=${token}`,
    origin: "https://narrativeintelligence.ru",
    body: {
      frontMatter: {
        title: "Мало текста",
        slug: "too-short",
        description: "Описание",
        lead: "Лид",
        category: "C",
        date: "2026-12-01",
        author: "A",
        practice: "/audit/",
        practice_label: "P",
      },
      body: "коротко",
      action: "publish",
    },
  });
  assert(response.status === 400, `ожидали 400, получили ${response.status}`);
  assert(!calls.some((c) => c.method === "PUT"), "коммит не должен создаваться");
});

await check("переименование slug: новый файл + удаление старого", async () => {
  mockGithub();
  const { token } = await login();
  const response = await studio("/studio/api/article", {
    method: "POST",
    cookie: `nia_studio=${token}`,
    origin: "https://narrativeintelligence.ru",
    body: {
      originalSlug: "test-article",
      frontMatter: {
        title: "Переименованная",
        slug: "renamed-article",
        description: "Описание",
        lead: "Лид",
        category: "C",
        date: "2026-12-01",
        author: "A",
        practice: "/audit/",
        practice_label: "P",
      },
      body: "Достаточно длинный текст для сохранения статьи.",
      action: "draft",
    },
  });
  assert(response.status === 200, `статус ${response.status}`);
  assert(calls.some((c) => c.method === "PUT" && c.url.includes("renamed-article.md")), "новый файл не создан");
  assert(calls.some((c) => c.method === "DELETE" && c.url.includes("test-article.md")), "старый файл не удалён");
});

console.log("\nкейсы");

const validCase = {
  meta: { ...CASE_META, teaser: { ...CASE_META.teaser, heading: "Новый кейс", intro: "Вступление тизера." } },
  body: CASE_BODY,
};

await check("без сессии список кейсов → 401", async () => {
  mockGithub();
  const response = await studio("/studio/api/cases");
  assert(response.status === 401, `ожидали 401, получили ${response.status}`);
});

await check("список, разделы и темы отдаются", async () => {
  mockGithub();
  const { token } = await login();
  const response = await studio("/studio/api/cases", { cookie: `nia_studio=${token}` });
  const data = await response.json();
  assert(response.status === 200 && data.ok, `статус ${response.status}`);
  assert(data.cases.length === 1 && data.cases[0].slug === "demo-case", "кейс не найден");
  assert(data.cases[0].url === "/brand/demo-case/", `url: ${data.cases[0].url}`);
  assert(data.sections.some((item) => item.key === "brand"), "нет раздела brand");
  assert(data.themes.includes("lime"), "нет темы lime");
});

await check("кейс открывается вместе с телом", async () => {
  mockGithub();
  const { token } = await login();
  const response = await studio("/studio/api/case?slug=demo-case", { cookie: `nia_studio=${token}` });
  const data = await response.json();
  assert(response.status === 200 && data.ok, `статус ${response.status}`);
  assert(data.meta.title === CASE_META.title, "метаданные не те");
  assert(data.body.includes("<h1>"), "тело не отдано");
});

await check("HTML без h1 отклоняется, коммита нет", async () => {
  mockGithub();
  const { token } = await login();
  const response = await studio("/studio/api/case", {
    method: "POST",
    cookie: `nia_studio=${token}`,
    origin: "https://narrativeintelligence.ru",
    body: { meta: validCase.meta, body: `<p>${"текст ".repeat(60)}</p>` },
  });
  assert(response.status === 400, `ожидали 400, получили ${response.status}`);
  assert(!calls.some((c) => c.method === "PUT"), "коммит не должен создаваться");
});

await check("валидация метаданных ловит короткое описание и пустой visual", async () => {
  assert(validateCase({}).length > 0, "пустой объект прошёл");
  assert(validateCase({ ...CASE_META, description: "коротко." }).some((e) => e.includes("description")), "описание не проверено");
  assert(validateCase({ ...CASE_META, visual: {} }).some((e) => e.includes("visual.kicker")), "visual не проверен");
  assert(validateCaseBody("<p>коротко</p>").some((e) => e.includes("короче")), "тело не проверено");
});

await check("публикация пишет html + json отдельными коммитами", async () => {
  mockGithub();
  const { token } = await login();
  const response = await studio("/studio/api/case", {
    method: "POST",
    cookie: `nia_studio=${token}`,
    origin: "https://narrativeintelligence.ru",
    body: { meta: { ...validCase.meta, slug: "new-case" }, body: validCase.body },
  });
  const data = await response.json();
  assert(response.status === 200 && data.ok, `${response.status} ${JSON.stringify(data)}`);
  const puts = calls.filter((c) => c.method === "PUT");
  assert(puts.some((c) => c.url.includes("new-case.html")), "нет коммита html");
  assert(puts.some((c) => c.url.includes("new-case.json")), "нет коммита json");
  const metaPut = puts.find((c) => c.url.includes("new-case.json"));
  const written = JSON.parse(Buffer.from(metaPut.body.content, "base64").toString("utf8"));
  assert(written.slug === "new-case" && written.teaser.heading === "Новый кейс", "метаданные записаны неверно");
  assert(caseStore["content/cases/new-case.html"].includes("<h1>"), "html не сохранён в сторе");
});

await check("занятый slug → 409", async () => {
  mockGithub();
  const { token } = await login();
  const response = await studio("/studio/api/case", {
    method: "POST",
    cookie: `nia_studio=${token}`,
    origin: "https://narrativeintelligence.ru",
    body: { meta: { ...validCase.meta, slug: "demo-case" }, body: validCase.body },
  });
  assert(response.status === 409, `ожидали 409, получили ${response.status}`);
});

await check("переименование: новые файлы + удаление старых", async () => {
  mockGithub();
  const { token } = await login();
  const response = await studio("/studio/api/case", {
    method: "POST",
    cookie: `nia_studio=${token}`,
    origin: "https://narrativeintelligence.ru",
    body: {
      meta: { ...validCase.meta, slug: "renamed-case" },
      body: validCase.body,
      original: { slug: "demo-case", section: "brand" },
    },
  });
  assert(response.status === 200, `статус ${response.status}`);
  assert(calls.some((c) => c.method === "PUT" && c.url.includes("renamed-case.html")), "новый html не создан");
  assert(calls.some((c) => c.method === "DELETE" && c.url.includes("demo-case.html")), "старый html не удалён");
  assert(calls.some((c) => c.method === "DELETE" && c.url.includes("demo-case.json")), "старый json не удалён");
});

await check("удаление кейса убирает html и json", async () => {
  mockGithub();
  const { token } = await login();
  const response = await studio("/studio/api/case?slug=demo-case", {
    method: "DELETE",
    cookie: `nia_studio=${token}`,
    origin: "https://narrativeintelligence.ru",
  });
  assert(response.status === 200, `статус ${response.status}`);
  assert(calls.filter((c) => c.method === "DELETE").length === 2, "должно быть два DELETE");
  assert(!caseStore["content/cases/demo-case.json"], "json остался в сторе");
});

await check("разделы JS и Python не разошлись", async () => {
  const { readFileSync } = await import("node:fs");
  const py = readFileSync(new URL("../scripts/case_meta.py", import.meta.url), "utf8");
  const block = /SECTIONS = \{([\s\S]*?)\n\}/.exec(py)?.[1] || "";
  const pySections = [...block.matchAll(/^    "([a-z]+)": \{/gm)].map((match) => match[1]);
  assert(pySections.length > 0, "не удалось прочитать SECTIONS из case_meta.py");
  assert(
    JSON.stringify(pySections.sort()) === JSON.stringify(Object.keys(CASE_SECTIONS).sort()),
    `Python: ${pySections} / JS: ${Object.keys(CASE_SECTIONS)}`,
  );
  const themes = /THEMES = \{([^}]*)\}/.exec(py)?.[1] || "";
  const pyThemes = [...themes.matchAll(/"([a-z]+)"/g)].map((match) => match[1]).sort();
  assert(JSON.stringify(pyThemes) === JSON.stringify([...CASE_THEMES].sort()), `темы: ${pyThemes}`);
});

await check("страница /studio отдаётся ассетом (вход в том же документе)", async () => {
  mockGithub();
  const response = await studio("/studio/");
  const html = await response.text();
  assert(response.status === 200, `статус ${response.status}`);
  assert(html.includes("page"), "ассет не запрошен");
});

await check("/studio редиректит на /studio/", async () => {
  mockGithub();
  const response = await studio("/studio");
  assert(response.status === 301, `статус ${response.status}`);
  assert(response.headers.get("location") === "/studio/", "неверный Location");
});

globalThis.fetch = realFetch;
console.log(failed === 0 ? "\nвсе проверки прошли" : `\nпровалено: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
