/**
 * Проверка /healthz: Worker отвечает 200, D1-сбой даёт 503.
 * Запуск: node scripts/check-health.mjs
 */

import worker from "../worker.js";

let failed = 0;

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

const assets = { fetch: async () => new Response("asset", { status: 200 }) };

function envWith(d1) {
  return { ASSETS: assets, ...(d1 ? { DB: d1 } : {}) };
}

console.log("GET /healthz");

await check("без D1 отдаёт 200 со status skipped", async () => {
  const response = await worker.fetch(
    new Request("https://narrativeintelligence.ru/healthz"),
    envWith(null),
  );
  assert(response.status === 200, `status ${response.status}`);
  const body = await response.json();
  assert(body.ok === true && body.worker === true, JSON.stringify(body));
  assert(body.db === "skipped", `db ${body.db}`);
  assert(response.headers.get("cache-control") === "no-store", "cache-control");
});

await check("живая D1 — 200 и db=ok", async () => {
  const d1 = {
    prepare: () => ({
      first: async () => ({ ok: 1 }),
    }),
  };
  const response = await worker.fetch(
    new Request("https://narrativeintelligence.ru/healthz"),
    envWith(d1),
  );
  assert(response.status === 200, `status ${response.status}`);
  assert((await response.json()).db === "ok", "db");
});

await check("сбой D1 — 503 и db=error", async () => {
  const d1 = {
    prepare: () => ({
      first: async () => {
        throw new Error("d1 down");
      },
    }),
  };
  const response = await worker.fetch(
    new Request("https://narrativeintelligence.ru/healthz"),
    envWith(d1),
  );
  assert(response.status === 503, `status ${response.status}`);
  const body = await response.json();
  assert(body.ok === false && body.db === "error", JSON.stringify(body));
});

await check("файл верификации отдаётся 200 без 307", async () => {
  const seen = [];
  const assets = {
    fetch: async (request) => {
      seen.push(new URL(request.url).pathname);
      return new Response("Verification: 4fa83fc68c671980", {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    },
  };
  const response = await worker.fetch(
    new Request("https://narrativeintelligence.ru/yandex_4fa83fc68c671980.html"),
    { ASSETS: assets },
  );
  assert(response.status === 200, `status ${response.status}`);
  assert(!response.headers.get("location"), "не должно быть редиректа");
  assert(seen[0] === "/yandex_4fa83fc68c671980", `asset path ${seen[0]}`);
  assert((await response.text()).includes("Verification: 4fa83fc68c671980"), "тело файла");
});

await check("обычные *.html по-прежнему идут через assets", async () => {
  const seen = [];
  const assets = {
    fetch: async (request) => {
      seen.push(new URL(request.url).pathname);
      return new Response("page", { status: 200 });
    },
  };
  await worker.fetch(new Request("https://narrativeintelligence.ru/insights/index.html"), {
    ASSETS: assets,
  });
  assert(seen[0] === "/insights/index.html", `asset path ${seen[0]}`);
});

console.log(failed ? `\ncheck-health: провалено ${failed}` : "\ncheck-health: все проверки пройдены");
if (failed) process.exit(1);
