/**
 * Тесты CRM: схема D1, дедупликация лидов, выборки, сделки, доступ.
 *
 * D1 подменён настоящим SQLite (node:sqlite) — миграция migrations/0001_init.sql
 * применяется как есть, поэтому проверяется и SQL, и схема. Сеть не используется.
 *
 * Запуск: node scripts/check-crm.mjs
 */

import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { createSessionToken } from "../lib/auth.js";
import {
  addActivity,
  createDeal,
  crmReady,
  deleteLead,
  applyRetention,
  attachReportToLead,
  leadsWithRunningAudit,
  setLeadAuditJob,
  dueReminders,
  exportDealsCsv,
  exportLeadsCsv,
  getLead,
  handleCrm,
  listLeads,
  recordLead,
  reminderMessage,
  runReminders,
  stats,
  updateDeal,
  updateLead,
} from "../lib/crm.js";
import { auditsForBridge, listAudits, recordAuditRun } from "../lib/audits.js";
import {
  applyWorkspaceStages,
  convertLeadToWorkspace,
  createWorkspaceFromBuilder,
  getLeadWorkspace,
  handleBridge,
  linkWorkspace,
  pendingWorkspaces,
  workspacesForBridge,
} from "../lib/workspaces.js";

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

const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

/** Мини-адаптер D1 поверх node:sqlite: prepare/bind/first/all/run/batch. */
function makeD1(sqlite) {
  return {
    prepare(sql) {
      const statement = { sql, params: [] };
      const api = {
        bind(...params) {
          statement.params = params;
          return api;
        },
        async first() {
          const row = sqlite.prepare(statement.sql).get(...statement.params);
          return row ? { ...row } : null;
        },
        async all() {
          const rows = sqlite.prepare(statement.sql).all(...statement.params);
          return { results: rows.map((row) => ({ ...row })), success: true };
        },
        async run() {
          const info = sqlite.prepare(statement.sql).run(...statement.params);
          return { success: true, meta: { changes: info.changes } };
        },
      };
      return api;
    },
    async batch(list) {
      const out = [];
      for (const item of list) out.push(await item.all());
      return out;
    },
  };
}

const MIGRATIONS = [
  "0001_init.sql",
  "0002_reminders.sql",
  "0003_lead_audit.sql",
  "0004_workspaces.sql",
  "0005_audit_runs.sql",
  "0006_backfill_audit_runs.sql",
  "0007_client_documents.sql",
  "0008_builder_request.sql",
].map((name) => ({
  name,
  sql: readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8"),
}));

function freshDb() {
  const sqlite = new DatabaseSync(":memory:");
  for (const migration of MIGRATIONS) sqlite.exec(migration.sql);
  return { sqlite, db: makeD1(sqlite) };
}

const ENV = { SESSION_SECRET: "test-secret", ADMIN_PASSWORD_HASH: "sha256$x$y", BRIDGE_TOKEN: "test-bridge" };

const DEMO_LEAD = {
  source: "demo",
  name: "Анна Смирнова",
  email: "Anna@Example.ru",
  phone: "+7 999 123-45-67",
  site: "example.ru",
  event: "conf-2026",
  reportToken: "tok_1",
  consentAt: "2026-11-27T10:00:00.000Z",
};

const FORM_LEAD = {
  source: "audit_form",
  name: "Иван Петров",
  email: "ivan@company.ru",
  site: "company.ru",
  event: "/audit/",
};

async function main() {
  console.log("check-crm: схема и миграция");

  await check("миграции создают таблицы CRM и кейсов", () => {
    const { sqlite } = freshDb();
    const names = sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((row) => row.name);
    for (const table of ["activities", "clients", "deals", "leads", "workspace_stages", "workspaces"]) {
      assert(names.includes(table), `нет таблицы ${table}`);
    }
  });

  await check("миграция идемпотентна (повторный запуск не падает)", () => {
    const { sqlite } = freshDb();
    sqlite.exec(MIGRATIONS[0].sql);
    sqlite.exec("DROP INDEX IF EXISTS idx_deals_remind");
    sqlite.exec(MIGRATIONS[1].sql.replace("ALTER TABLE deals ADD COLUMN reminded_at TEXT;", ""));
  });

  await check("миграция 0002 добавляет deals.reminded_at", () => {
    const { sqlite } = freshDb();
    const columns = sqlite.prepare("PRAGMA table_info(deals)").all().map((row) => row.name);
    assert(columns.includes("reminded_at"), `колонки: ${columns.join(", ")}`);
  });

  await check("report_token уникален, пустые значения не конфликтуют", () => {
    const { sqlite } = freshDb();
    const insert = sqlite.prepare(
      "INSERT INTO leads (id, created_at, source, email, report_token) VALUES (?, ?, 'manual', ?, ?)",
    );
    insert.run("a", "2026-01-01", "a@x.ru", null);
    insert.run("b", "2026-01-02", "b@x.ru", null);
    insert.run("c", "2026-01-03", "c@x.ru", "tok");
    let threw = false;
    try {
      insert.run("d", "2026-01-04", "d@x.ru", "tok");
    } catch {
      threw = true;
    }
    assert(threw, "дубль report_token должен падать");
  });

  console.log("check-crm: запись лидов");

  await check("без биндинга DB recordLead молча возвращает null", async () => {
    assert(crmReady({}) === false, "crmReady должен быть false без DB");
    assert((await recordLead({}, DEMO_LEAD)) === null, "ожидали null");
    assert((await recordLead(null, DEMO_LEAD)) === null, "ожидали null для null env");
  });

  await check("лид из /demo пишется со всеми полями", async () => {
    const { db } = freshDb();
    const id = await recordLead({ DB: db }, DEMO_LEAD);
    assert(typeof id === "string" && id.length > 10, "нет id");
    const card = await getLead({ DB: db }, id);
    assert(card.lead.email === "anna@example.ru", `email не нормализован: ${card.lead.email}`);
    assert(card.lead.phone === DEMO_LEAD.phone, "телефон потерян");
    assert(card.lead.site === "example.ru", "сайт потерян");
    assert(card.lead.event === "conf-2026", "событие потеряно");
    assert(card.lead.status === "new", "стадия по умолчанию не new");
    assert(card.lead.report_token === "tok_1", "report_token не сохранён");
    assert(card.lead.consent_at === DEMO_LEAD.consentAt, "согласие не сохранено");
  });

  await check("повторная заявка по тому же report_token обновляет лид, а не создаёт новый", async () => {
    const { db } = freshDb();
    const first = await recordLead({ DB: db }, DEMO_LEAD);
    const second = await recordLead({ DB: db }, { source: "audit_form", email: "new@example.ru", reportToken: "tok_1" });
    assert(first === second, `разные id: ${first} / ${second}`);
    const { items } = await listLeads({ DB: db });
    assert(items.length === 1, `ожидали 1 лид, получили ${items.length}`);
    assert(items[0].email === "new@example.ru", "email не обновился");
  });

  await check("лид без email и телефона не создаётся", async () => {
    const { db } = freshDb();
    assert((await recordLead({ DB: db }, { source: "demo", name: "Аноним" })) === null, "ожидали null");
    assert((await listLeads({ DB: db })).items.length === 0, "лишняя запись");
  });

  await check("неизвестный источник приводится к manual", async () => {
    const { db } = freshDb();
    const id = await recordLead({ DB: db }, { source: "spam", email: "x@y.ru" });
    const card = await getLead({ DB: db }, id);
    assert(card.lead.source === "manual", `источник: ${card.lead.source}`);
  });

  await check("запись лида не падает при сломанной базе", async () => {
    const broken = {
      prepare() {
        throw new Error("D1 недоступен");
      },
    };
    const errors = [];
    const realError = console.error;
    console.error = (...args) => errors.push(args.join(" "));
    const id = await recordLead({ DB: broken }, FORM_LEAD);
    console.error = realError;
    assert(id === null, "ожидали null");
    assert(errors.length === 1, "ошибка должна попасть в лог");
  });

  console.log("check-crm: список, карточка, поиск");

  async function seed() {
    const { db } = freshDb();
    const demo = await recordLead({ DB: db }, DEMO_LEAD);
    const form = await recordLead({ DB: db }, FORM_LEAD);
    return { db, demo, form };
  }

  await check("список сортирует по дате и считает total", async () => {
    const { db } = await seed();
    const { items, total } = await listLeads({ DB: db });
    assert(total === 2, `total: ${total}`);
    assert(items.length === 2, `items: ${items.length}`);
    assert(items[0].created_at >= items[1].created_at, "порядок не по убыванию даты");
  });

  await check("фильтр по стадии и по источнику", async () => {
    const { db } = await seed();
    const demo = await listLeads({ DB: db }, { source: "demo" });
    assert(demo.items.length === 1 && demo.items[0].email === "anna@example.ru", "фильтр по источнику сломан");
    const won = await listLeads({ DB: db }, { status: "won" });
    assert(won.items.length === 0, "фильтр по стадии сломан");
    const fresh = await listLeads({ DB: db }, { status: "new" });
    assert(fresh.items.length === 2, "фильтр new сломан");
  });

  await check("поиск идёт по имени, email и сайту", async () => {
    const { db } = await seed();
    for (const q of ["Анна", "anna@example", "company.ru"]) {
      const { items } = await listLeads({ DB: db }, { q });
      assert(items.length === 1, `поиск «${q}» дал ${items.length}`);
    }
    assert((await listLeads({ DB: db }, { q: "нет-такого" })).items.length === 0, "ложное совпадение");
  });

  await check("поиск по кириллице не зависит от регистра и ё", async () => {
    const { db } = freshDb();
    await recordLead({ DB: db }, { source: "manual", name: "Бытхим", email: "info@bythim.ru" });
    await recordLead({ DB: db }, { source: "manual", name: "Алёнка", email: "hello@alenka.ru" });
    for (const q of ["бытхим", "БЫТХИМ", "Бытхим", "алёнка", "АЛЕНКА", "аленка"]) {
      const { items, total } = await listLeads({ DB: db }, { q });
      assert(items.length === 1, `поиск «${q}» дал ${items.length}`);
      assert(total === 1, `total для «${q}»: ${total}`);
    }
    const lower = await listLeads({ DB: db }, { q: "бытх" });
    assert(lower.items[0].name === "Бытхим", "подстрока в нижнем регистре не нашлась");
  });

  await check("поиск по кириллице работает с limit/offset и не выходит за фильтры", async () => {
    const { db } = freshDb();
    for (const name of ["Практика 1", "практика 2", "Практика 3"]) {
      await recordLead({ DB: db }, { source: "demo", name, email: `${name.replace(/\s/g, "")}@example.ru` });
    }
    await recordLead({ DB: db }, { source: "manual", name: "Практика скрытая", email: "manual@example.ru" });
    const first = await listLeads({ DB: db }, { q: "ПРАКТИКА", limit: 2 });
    assert(first.total === 4, `total: ${first.total}`);
    assert(first.items.length === 2, `первая страница: ${first.items.length}`);
    const second = await listLeads({ DB: db }, { q: "ПРАКТИКА", limit: 2, offset: 2 });
    assert(second.items.length === 2, `вторая страница: ${second.items.length}`);
    const ids = new Set([...first.items, ...second.items].map((row) => row.id));
    assert(ids.size === 4, "пагинация дублирует или теряет лиды");
    const demo = await listLeads({ DB: db }, { q: "практика", source: "demo" });
    assert(demo.total === 3 && demo.items.length === 3, "поиск игнорирует фильтр источника");
  });

  await check("CSV лидов учитывает поиск по кириллице", async () => {
    const { db } = freshDb();
    await recordLead({ DB: db }, { source: "manual", name: "Бытхим", email: "info@bythim.ru" });
    await recordLead({ DB: db }, { source: "manual", name: "Другое", email: "other@example.ru" });
    const csv = await exportLeadsCsv({ DB: db }, { q: "бытхим" });
    const lines = csv.split("\r\n").filter(Boolean);
    assert(lines.length === 2, `строк в CSV: ${lines.length}`);
    assert(lines[1].includes("Бытхим"), "в CSV не тот лид");
  });

  await check("символы % и _ в поиске — буквальные", async () => {
    const { db } = await seed();
    assert((await listLeads({ DB: db }, { q: "%" })).items.length === 0, "% не должен совпадать со всеми");
    assert((await listLeads({ DB: db }, { q: "_" })).items.length === 0, "_ не должен совпадать со всеми");
    const literal = await recordLead({ DB: db }, { source: "manual", name: "Скидка 50%", email: "promo@example.ru" });
    assert(literal, "лид с % не создался");
    assert((await listLeads({ DB: db }, { q: "50%" })).items.length === 1, "% должен искаться как символ");
  });

  await check("limit и offset ограничены и работают", async () => {
    const { db } = await seed();
    const page = await listLeads({ DB: db }, { limit: 1, offset: 1 });
    assert(page.items.length === 1, "пагинация сломана");
    assert(page.limit === 1 && page.offset === 1, "эхо параметров");
    const big = await listLeads({ DB: db }, { limit: 100000 });
    assert(big.limit === 200, `limit не ограничен: ${big.limit}`);
  });

  await check("пагинация не теряет и не дублирует лиды с одинаковой датой", async () => {
    const { db } = freshDb();
    const stamp = "2026-11-27T12:00:00.000Z";
    for (let i = 0; i < 5; i += 1) {
      const id = await recordLead({ DB: db }, { source: "manual", email: `p${i}@example.ru` });
      await db.prepare("UPDATE leads SET created_at = ? WHERE id = ?").bind(stamp, id).run();
    }

    const seen = [];
    for (let offset = 0; offset < 5; offset += 2) {
      const page = await listLeads({ DB: db }, { limit: 2, offset });
      seen.push(...page.items.map((item) => item.id));
    }
    assert(seen.length === 5, `строк: ${seen.length}`);
    assert(new Set(seen).size === 5, "страницы дублируют лиды");
    assert((await listLeads({ DB: db }, { limit: 2, offset: 0 })).total === 5, "total неверный");
  });

  await check("карточка несуществующего лида — null", async () => {
    const { db } = await seed();
    assert((await getLead({ DB: db }, "nope")) === null, "ожидали null");
  });

  console.log("check-crm: изменения");

  await check("смена стадии лида пишет активность", async () => {
    const { db, demo } = await seed();
    const card = await updateLead({ DB: db }, demo, { status: "contacted" });
    assert(card.lead.status === "contacted", "стадия не изменилась");
    const stage = card.activities.find((act) => act.kind === "stage");
    assert(stage && stage.text.includes("new → contacted"), "активность стадии не записана");
  });

  await check("некорректный email и неизвестная стадия отклоняются", async () => {
    const { db, demo } = await seed();
    let emailError = "";
    try {
      await updateLead({ DB: db }, demo, { email: "не-адрес" });
    } catch (error) {
      emailError = error.message;
    }
    assert(emailError.includes("электронной почты"), `ожидали ошибку email, получили «${emailError}»`);

    let stageError = "";
    try {
      await updateLead({ DB: db }, demo, { status: "thinking" });
    } catch (error) {
      stageError = error.message;
    }
    assert(stageError.includes("стадия"), `ожидали ошибку стадии, получили «${stageError}»`);
  });

  await check("пустая заметка не пишется", async () => {
    const { db, demo } = await seed();
    let message = "";
    try {
      await addActivity({ DB: db }, demo, { kind: "note", text: "   " });
    } catch (error) {
      message = error.message;
    }
    assert(message.includes("Пустая заметка"), `получили «${message}»`);
  });

  await check("заметка добавляется и видна в карточке", async () => {
    const { db, demo } = await seed();
    await addActivity({ DB: db }, demo, { kind: "call", text: "Созвонились, ждут смету" });
    const card = await getLead({ DB: db }, demo);
    assert(card.activities.length === 1, "заметка не сохранилась");
    assert(card.activities[0].kind === "call", "тип заметки неверный");
  });

  await check("сделка создаётся с услугой и стадией", async () => {
    const { db, demo } = await seed();
    const deal = await createDeal({ DB: db }, demo, { service: "audit", stage: "contacted", next_step: "Отправить смету" });
    assert(deal && deal.service === "audit" && deal.stage === "contacted", "сделка не создана");
    const card = await getLead({ DB: db }, demo);
    assert(card.deals.length === 1, "сделка не привязана к лиду");
  });

  await check("неизвестная услуга отклоняется", async () => {
    const { db, demo } = await seed();
    let message = "";
    try {
      await createDeal({ DB: db }, demo, { service: "маркетинг" });
    } catch (error) {
      message = error.message;
    }
    assert(message.includes("услуг"), `получили «${message}»`);
  });

  await check("смена стадии сделки пишет активность и обновляет updated_at", async () => {
    const { db, demo } = await seed();
    const deal = await createDeal({ DB: db }, demo, { service: "brand" });
    const updated = await updateDeal({ DB: db }, deal.id, { stage: "proposal", next_step_at: "2026-12-01T09:00:00.000Z" });
    assert(updated.stage === "proposal", "стадия сделки не изменилась");
    assert(updated.next_step_at === "2026-12-01T09:00:00.000Z", "дата шага не сохранена");
    const card = await getLead({ DB: db }, demo);
    assert(card.activities.some((act) => act.deal_id === deal.id), "активность по сделке не записана");
  });

  await check("сумма сделки сохраняется, обновляется и валидируется", async () => {
    const { db, demo } = await seed();
    const deal = await createDeal({ DB: db }, demo, { service: "audit", amount: 120000 });
    assert(Number(deal.amount) === 120000, `сумма при создании: ${deal.amount}`);

    const updated = await updateDeal({ DB: db }, deal.id, { amount: "250000" });
    assert(Number(updated.amount) === 250000, `сумма не обновилась: ${updated.amount}`);

    const cleared = await updateDeal({ DB: db }, deal.id, { amount: null });
    assert(cleared.amount === null, `пустая сумма не обнулилась: ${cleared.amount}`);

    let negative = "";
    try {
      await updateDeal({ DB: db }, deal.id, { amount: -5 });
    } catch (error) {
      negative = error.message;
    }
    assert(negative.includes("Сумма"), `отрицательная сумма не отклонена: «${negative}»`);

    let garbage = "";
    try {
      await createDeal({ DB: db }, demo, { service: "brand", amount: "много" });
    } catch (error) {
      garbage = error.message;
    }
    assert(garbage.includes("Сумма"), `нечисловая сумма не отклонена: «${garbage}»`);
  });

  await check("запущенный аудит запоминается на лиде", async () => {
    const { db, demo } = await seed();
    assert((await setLeadAuditJob({ DB: db }, demo, "job-1", { note: "Аудит запущен: https://example.ru/" })) === demo, "не записался");

    const card = await getLead({ DB: db }, demo);
    assert(card.lead.audit_job === "job-1", `audit_job: ${card.lead.audit_job}`);
    assert(card.activities.some((act) => /Аудит запущен/.test(act.text)), "нет события о запуске");

    // повторный вызов с тем же id не дублирует событие
    assert((await setLeadAuditJob({ DB: db }, demo, "job-1")) === null, "ожидали null при повторе");
    const again = await getLead({ DB: db }, demo);
    assert(again.activities.length === card.activities.length, "событие продублировалось");
  });

  await check("cron видит только лиды с аудитом без отчёта", async () => {
    const { db, demo, form } = await seed();
    // у demo-лида из сида уже есть report_token: для проверки очереди он не нужен
    await db.prepare("UPDATE leads SET report_token = NULL WHERE id = ?").bind(demo).run();
    await setLeadAuditJob({ DB: db }, demo, "job-run");
    await setLeadAuditJob({ DB: db }, form, "job-done");
    await attachReportToLead({ DB: db }, form, "tok_done");

    const running = await leadsWithRunningAudit({ DB: db });
    assert(running.length === 1 && running[0].id === demo, `в очереди: ${JSON.stringify(running)}`);
    assert(running[0].audit_job === "job-run", "не тот id задачи");
    assert((await leadsWithRunningAudit({})).length === 0, "без D1 ожидали пустой список");
  });

  await check("отчёт аудита привязывается к лиду один раз", async () => {
    const { db, demo, form } = await seed();
    assert((await attachReportToLead({ DB: db }, demo, "tok_manual_1")) === demo, "не привязался");

    const card = await getLead({ DB: db }, demo);
    assert(card.lead.report_token === "tok_manual_1", `токен: ${card.lead.report_token}`);
    assert(card.activities.some((act) => act.kind === "system" && /Отчёт аудита готов/.test(act.text)), "нет события");

    // повторная запись того же токена не плодит события
    assert((await attachReportToLead({ DB: db }, demo, "tok_manual_1")) === null, "ожидали null при повторе");
    const again = await getLead({ DB: db }, demo);
    assert(again.activities.length === card.activities.length, "событие продублировалось");

    // тот же отчёт нельзя отдать другому лиду: report_token уникален
    assert((await attachReportToLead({ DB: db }, form, "tok_manual_1")) === null, "токен ушёл второму лиду");
    const other = await getLead({ DB: db }, form);
    assert(other.lead.report_token === null, "второй лид получил токен");

    assert((await attachReportToLead({}, demo, "tok")) === null, "без D1 ожидали null");
  });

  await check("удаление лида уносит сделки и активности", async () => {
    const { db, demo } = await seed();
    await createDeal({ DB: db }, demo, { service: "lab" });
    await addActivity({ DB: db }, demo, { kind: "note", text: "проверка каскада" });
    assert((await deleteLead({ DB: db }, demo)) === true, "лид не удалён");
    const card = await getLead({ DB: db }, demo);
    assert(card === null, "лид остался");
    const leftovers = await db.prepare("SELECT COUNT(*) AS n FROM deals WHERE lead_id = ?").bind(demo).first();
    assert(Number(leftovers.n) === 0, "сделки не удалились каскадом");
  });

  await check("сводка считает лиды, сделки и ближайшие шаги", async () => {
    const { db, demo } = await seed();
    const deal = await createDeal({ DB: db }, demo, { service: "strategy" });
    await updateDeal({ DB: db }, deal.id, { next_step_at: new Date(Date.now() + 86400_000).toISOString() });
    const summary = await stats({ DB: db });
    assert(Number(summary.totals.leads) === 2, `лидов: ${summary.totals.leads}`);
    assert(Number(summary.totals.open_deals) === 1, "открытых сделок не 1");
    assert(summary.sources.length >= 1, "разрез по источникам пуст");
    assert(summary.upcoming.length === 1, "ближайшие шаги не попали в сводку");
  });

  console.log("check-crm: CSV, события, срок хранения");

  await check("CSV лидов: BOM, заголовок, разделитель ;", async () => {
    const { db } = await seed();
    const csv = await exportLeadsCsv({ DB: db });
    assert(csv.startsWith("\uFEFF"), "нет BOM для Excel");
    const lines = csv.slice(1).split("\r\n").filter(Boolean);
    assert(lines[0].split(";")[0] === "id" && lines[0].includes("email"), `заголовок: ${lines[0]}`);
    assert(lines.length === 3, `строк: ${lines.length}`);
  });

  await check("CSV лидов: фильтры и экранирование кавычек и ;", async () => {
    const { db } = freshDb();
    await recordLead({ DB: db }, { source: "manual", email: "a@b.ru", name: 'ООО "Ромашка"; отдел' });
    const filtered = await exportLeadsCsv({ DB: db }, { source: "manual" });
    assert(filtered.includes('"ООО ""Ромашка""; отдел"'), `поле не экранировано: ${filtered}`);

    const empty = await exportLeadsCsv({ DB: db }, { source: "demo" });
    assert(empty.slice(1).split("\r\n").filter(Boolean).length === 1, "фильтр не применился к CSV");
  });

  await check("CSV сделок: лид, услуга, сумма, стадия", async () => {
    const { db, demo } = await seed();
    const deal = await createDeal({ DB: db }, demo, { service: "strategy", stage: "proposal", amount: 90000 });
    const csv = await exportDealsCsv({ DB: db });
    assert(csv.startsWith("\uFEFF"), "нет BOM");
    assert(csv.includes("lead_email"), "нет заголовка с email лида");
    assert(csv.includes(deal.id) && csv.includes("90000") && csv.includes("proposal"), `нет данных сделки: ${csv}`);
  });

  await check("сводка разбивает по событиям и считает отчёты", async () => {
    const { db } = await seed();
    const summary = await stats({ DB: db });
    const conf = summary.events.find((row) => row.event === "conf-2026");
    assert(conf && conf.n === 1 && conf.reports === 1, `события: ${JSON.stringify(summary.events)}`);
    const form = summary.events.find((row) => row.event === "/audit/");
    assert(form && form.reports === 0, `форма сайта не должна считаться отчётом: ${JSON.stringify(form)}`);
  });

  async function seedAged() {
    const { db, demo, form } = await seed();
    const old = new Date(Date.now() - 200 * 86400_000).toISOString();
    await db.prepare("UPDATE leads SET created_at = ? WHERE id = ?").bind(old, demo).run();
    await addActivity({ DB: db }, demo, { kind: "note", text: "старая заметка" });
    await db.prepare("UPDATE activities SET at = ? WHERE lead_id = ?").bind(old, demo).run();
    return { db, demo, form, old };
  }

  await check("срок хранения: dry-run только считает и ничего не меняет", async () => {
    const { db, demo } = await seedAged();
    const result = await applyRetention({ DB: db }, { days: 180 });
    assert(result.dryRun === true, "по умолчанию должен быть dry-run");
    assert(result.leads === 1, `лидов под обезличивание: ${result.leads}`);
    assert(result.activities === 1, `заметок к удалению: ${result.activities}`);

    const card = await getLead({ DB: db }, demo);
    assert(card.lead.email === "anna@example.ru", "dry-run изменил данные");
  });

  await check("срок хранения: обезличивает старый лид, свежий не трогает, заметки чистит", async () => {
    const { db, demo, form } = await seedAged();
    const result = await applyRetention({ DB: db }, { days: 180, dryRun: false });
    assert(result.leads === 1 && result.activities === 1, JSON.stringify(result));

    const old = await getLead({ DB: db }, demo);
    assert(old.lead.name === null && old.lead.email === null && old.lead.phone === null, "контакты не обезличены");
    assert(old.lead.report_token === null, "токен отчёта остался");
    assert(old.activities.length === 0, "старые заметки не удалены");
    assert(old.lead.site === "example.ru" && old.lead.event === "conf-2026", "аналитику потеряли");
    assert(old.lead.created_at < new Date(Date.now() - 180 * 86400_000).toISOString(), "дата создания изменилась");

    const fresh = await getLead({ DB: db }, form);
    assert(fresh.lead.email === "ivan@company.ru", "свежий лид обезличен");
  });

  await check("срок хранения не трогает лид с открытой сделкой", async () => {
    const { db, demo } = await seedAged();
    await createDeal({ DB: db }, demo, { service: "audit", stage: "proposal" });
    const result = await applyRetention({ DB: db }, { days: 180, dryRun: false });
    assert(result.leads === 0 && result.keptOpen === 1, JSON.stringify(result));
    const card = await getLead({ DB: db }, demo);
    assert(card.lead.email === "anna@example.ru", "лид с открытой сделкой обезличен");
  });

  console.log("check-crm: напоминания");

  const past = new Date(Date.now() - 3 * 3600_000).toISOString();
  const future = new Date(Date.now() + 3 * 3600_000).toISOString();

  async function seedDeal({ service = "audit", stage = "proposal", nextStep = "Отправить смету", when = past } = {}) {
    const { db, demo } = await seed();
    const deal = await createDeal({ DB: db }, demo, { service });
    await updateDeal({ DB: db }, deal.id, { stage, next_step: nextStep, next_step_at: when });
    return { db, demo, deal };
  }

  await check("в выборку попадают только наступившие шаги", async () => {
    const { db } = await seedDeal();
    assert((await dueReminders({ DB: db })).length === 1, "наступивший шаг не попал в выборку");

    const later = await seedDeal({ when: future });
    assert((await dueReminders({ DB: later.db })).length === 0, "будущий шаг не должен напоминаться");

    const won = await seedDeal({ stage: "won" });
    assert((await dueReminders({ DB: won.db })).length === 0, "закрытая сделка не должна напоминаться");

    const lost = await seedDeal({ stage: "lost" });
    assert((await dueReminders({ DB: lost.db })).length === 0, "проигранная сделка не должна напоминаться");
  });

  await check("шаг без даты не напоминается", async () => {
    const { db, demo } = await seed();
    await createDeal({ DB: db }, demo, { service: "brand", next_step: "Позвонить" });
    assert((await dueReminders({ DB: db })).length === 0, "сделка без next_step_at попала в напоминания");
  });

  await check("текст сообщения: услуга, шаг, контакт и deeplink", () => {
    const html = reminderMessage([
      {
        id: "d1",
        lead_id: "L-1",
        service: "audit",
        stage: "proposal",
        next_step: "Отправить <смету>",
        next_step_at: past,
        name: "Иван Петров",
        site: "company.ru",
      },
    ], past);
    assert(html.includes("audit · proposal"), "нет услуги и стадии");
    assert(html.includes("Отправить &lt;смету&gt;"), "нет шага или не экранирован HTML");
    assert(html.includes("Иван Петров") && html.includes("company.ru"), "нет контакта");
    assert(html.includes("/crm/?lead=L-1"), "нет deeplink на карточку");
  });

  await check("runReminders отправляет один раз и пишет в ленту", async () => {
    const { db, demo } = await seedDeal();
    const sent = [];
    const notify = async (html) => sent.push(html);

    const first = await runReminders({ DB: db }, notify);
    assert(first.sent === 1, `первый запуск: ${first.sent}`);
    assert(sent.length === 1, `сообщений: ${sent.length}`);
    assert(sent[0].includes("Отправить смету"), "в сообщении нет шага");

    const second = await runReminders({ DB: db }, notify);
    assert(second.sent === 0 && second.due === 0, "повторная отправка без нового срока");
    assert(sent.length === 1, "второе сообщение не должно уходить");

    const card = await getLead({ DB: db }, demo);
    assert(card.activities.some((act) => act.kind === "system"), "событие напоминания не попало в ленту");
  });

  await check("сбой Telegram не помечает шаг — уйдёт следующим запуском", async () => {
    const { db } = await seedDeal();
    const realError = console.error;
    console.error = () => {};
    const failed = await runReminders({ DB: db }, async () => {
      throw new Error("Telegram 500");
    });
    console.error = realError;

    assert(failed.sent === 0 && failed.due === 1, `итог: ${JSON.stringify(failed)}`);
    assert((await dueReminders({ DB: db })).length === 1, "шаг отмечен напомненным при сбое");
  });

  await check("новый next_step_at сбрасывает отметку и шаг напоминается снова", async () => {
    const { db, deal } = await seedDeal();
    let count = 0;
    const notify = async () => {
      count += 1;
    };
    await runReminders({ DB: db }, notify);
    assert(count === 1, "первое напоминание не ушло");
    assert((await dueReminders({ DB: db })).length === 0, "шаг не отмечен");

    await updateDeal({ DB: db }, deal.id, { next_step_at: past });
    assert((await dueReminders({ DB: db })).length === 1, "отметка не сброшена новым сроком");
    await runReminders({ DB: db }, notify);
    assert(count === 2, "повторное напоминание не ушло");
  });

  await check("без D1 runReminders не падает", async () => {
    const result = await runReminders({}, async () => {});
    assert(result.sent === 0 && result.skipped === "no-db", JSON.stringify(result));
  });

  console.log("check-crm: API и доступ");

  async function callCrm(env, { method = "GET", path = "/api/crm/leads", body, origin, cookie, deps } = {}) {
    const headers = { "content-type": "application/json" };
    if (origin) headers.origin = origin;
    if (cookie) headers.cookie = cookie;
    const request = new Request(`https://narrativeintelligence.ru${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    // третий аргумент — только pathname: query разбирается из request.url
    const response = await handleCrm(request, env, new URL(request.url).pathname, deps);
    const data = await response.clone().json().catch(() => ({}));
    return { status: response.status, data };
  }

  const cookieFor = async (env) => `nia_studio=${await createSessionToken(env)}`;

  await check("без сессии API отвечает 401", async () => {
    const { db } = freshDb();
    const { status, data } = await callCrm({ ...ENV, DB: db });
    assert(status === 401, `статус: ${status}`);
    assert(data.ok === false, "нет ok:false");
  });

  await check("чужой Origin для записи — 403", async () => {
    const { db } = freshDb();
    const cookie = await cookieFor({ ...ENV, DB: db });
    const { status } = await callCrm({ ...ENV, DB: db }, {
      method: "POST",
      path: "/api/crm/leads/1/activities",
      body: { text: "x" },
      origin: "https://evil.example",
      cookie,
    });
    assert(status === 403, `статус: ${status}`);
  });

  await check("без D1 API отвечает 503 с подсказкой", async () => {
    const env = { ...ENV };
    const cookie = await cookieFor(env);
    const { status, data } = await callCrm(env, { cookie });
    assert(status === 503, `статус: ${status}`);
    assert(/D1/.test(data.error || ""), `текст: ${data.error}`);
  });

  await check("список лидов и карточка доступны с сессией", async () => {
    const { db } = await seed();
    const env = { ...ENV, DB: db };
    const cookie = await cookieFor(env);
    const list = await callCrm(env, { cookie });
    assert(list.status === 200 && list.data.items.length === 2, `статус ${list.status}, items ${list.data.items?.length}`);

    const id = list.data.items[0].id;
    const card = await callCrm(env, { cookie, path: `/api/crm/leads/${id}` });
    assert(card.status === 200 && card.data.lead.id === id, "карточка не отдалась");
  });

  await check("PATCH лида меняет стадию, неизвестный id — 404", async () => {
    const { db, demo } = await seed();
    const env = { ...ENV, DB: db };
    const cookie = await cookieFor(env);
    const patched = await callCrm(env, { cookie, method: "PATCH", path: `/api/crm/leads/${demo}`, body: { status: "qualified" } });
    assert(patched.status === 200 && patched.data.lead.status === "qualified", "стадия не обновилась");

    const missing = await callCrm(env, { cookie, method: "PATCH", path: "/api/crm/leads/nope", body: { status: "won" } });
    assert(missing.status === 404, `статус: ${missing.status}`);
  });

  await check("невалидный лид вручную — 400", async () => {
    const { db } = freshDb();
    const env = { ...ENV, DB: db };
    const cookie = await cookieFor(env);
    const { status, data } = await callCrm(env, { cookie, method: "POST", path: "/api/crm/leads", body: { name: "Без контакта" } });
    assert(status === 400, `статус: ${status}`);
    assert(/email|телефон/i.test(data.error || ""), `текст: ${data.error}`);
  });

  await check("ручной лид с заметкой: создаётся, заметка в карточке", async () => {
    const { db } = freshDb();
    const env = { ...ENV, DB: db };
    const cookie = await cookieFor(env);
    const created = await callCrm(env, {
      cookie,
      method: "POST",
      path: "/api/crm/leads",
      body: { name: "Пётр Сидоров", phone: "+7 999 000-11-22", site: "petrov.ru", notes: "Познакомились на конференции" },
    });
    assert(created.status === 200, `статус: ${created.status}`);
    assert(created.data.lead.source === "manual", `источник: ${created.data.lead.source}`);
    assert(created.data.lead.notes === "Познакомились на конференции", `заметка: ${created.data.lead.notes}`);
    assert(created.data.lead.email === null, "email должен остаться пустым");

    const list = await callCrm(env, { cookie, path: "/api/crm/leads?source=manual" });
    assert(list.data.total === 1, `в списке: ${list.data.total}`);
  });

  await check("CSV и срок хранения через API: сессия, dry-run по умолчанию", async () => {
    const { db, demo } = await seedAged();
    const env = { ...ENV, DB: db };
    const cookie = await cookieFor(env);

    const anonymous = await callCrm(env, { path: "/api/crm/export.csv" });
    assert(anonymous.status === 401, `CSV без сессии: ${anonymous.status}`);

    const request = new Request("https://narrativeintelligence.ru/api/crm/export.csv?type=leads&source=demo", {
      headers: { cookie },
    });
    const response = await handleCrm(request, env, "/api/crm/export.csv");
    assert(response.status === 200, `CSV: ${response.status}`);
    assert((response.headers.get("content-type") || "").includes("text/csv"), "не text/csv");
    assert((response.headers.get("content-disposition") || "").includes("nia-crm-leads-"), "нет имени файла");
    const body = await response.text();
    assert(body.includes("anna@example.ru"), "фильтр source=demo не сработал");

    const retention = await callCrm(env, { cookie, method: "POST", path: "/api/crm/retention/run" });
    assert(retention.status === 200 && retention.data.dryRun === true, JSON.stringify(retention.data));

    const card = await getLead({ DB: db }, demo);
    assert(card.lead.email === "anna@example.ru", "API-запуск без dry=0 изменил данные");

    const real = await callCrm(env, { cookie, method: "POST", path: "/api/crm/retention/run?dry=0" });
    assert(real.data.dryRun === false && real.data.leads === 1, JSON.stringify(real.data));
  });

  await check("неизвестный маршрут — 404, health — 200", async () => {
    const { db } = freshDb();
    const env = { ...ENV, DB: db };
    const cookie = await cookieFor(env);
    const unknown = await callCrm(env, { cookie, path: "/api/crm/nothing" });
    assert(unknown.status === 404, `статус: ${unknown.status}`);
    const health = await callCrm(env, { cookie, path: "/api/crm/health" });
    assert(health.status === 200 && health.data.d1 === true, "health не отвечает");
  });

  await check("ручной запуск напоминаний: 401 без сессии, 503 без Telegram, отправка с каналом", async () => {
    const { db } = await seedDeal();
    const env = { ...ENV, DB: db };
    const cookie = await cookieFor(env);

    const anonymous = await callCrm(env, { method: "POST", path: "/api/crm/reminders/run" });
    assert(anonymous.status === 401, `без сессии: ${anonymous.status}`);

    const noChannel = await callCrm(env, { cookie, method: "POST", path: "/api/crm/reminders/run" });
    assert(noChannel.status === 503, `без notify: ${noChannel.status}`);

    const sent = [];
    const withChannel = await callCrm(env, {
      cookie,
      method: "POST",
      path: "/api/crm/reminders/run",
      deps: { notify: async (html) => sent.push(html) },
    });
    assert(withChannel.status === 200 && withChannel.data.sent === 1, JSON.stringify(withChannel.data));
    assert(sent.length === 1, "сообщение не ушло");

    const again = await callCrm(env, {
      cookie,
      method: "POST",
      path: "/api/crm/reminders/run",
      deps: { notify: async (html) => sent.push(html) },
    });
    assert(again.data.sent === 0, "повторный ручной запуск отправил дубль");
  });

  console.log("check-crm: клиенты и кейсы");

  await check("ссылка на Console берётся из BUILDER_CONSOLE_URL", async () => {
    const { db } = freshDb();
    const leadId = await recordLead({ DB: db }, DEMO_LEAD);
    const created = await convertLeadToWorkspace(
      { DB: db, BUILDER_CONSOLE_URL: "https://console.example.test/" },
      leadId,
    );
    const linked = await linkWorkspace(
      { DB: db, BUILDER_CONSOLE_URL: "https://console.example.test/" },
      created.workspace.id,
      { builder_client_id: "builder-console-1" },
    );
    assert(
      linked.console_url === "https://console.example.test/clients/builder-console-1",
      `console_url: ${linked.console_url}`,
    );
    const fallback = await getLeadWorkspace({ DB: db }, leadId);
    assert(
      fallback.workspaces[0].console_url === "http://127.0.0.1:3000/clients/builder-console-1",
      `дефолтный console_url: ${fallback.workspaces[0]?.console_url}`,
    );
  });

  await check("convertLeadToWorkspace создаёт клиента и кейс идемпотентно", async () => {
    const { db } = freshDb();
    const leadId = await recordLead({ DB: db }, DEMO_LEAD);
    const first = await convertLeadToWorkspace({ DB: db, BRIDGE_TOKEN: ENV.BRIDGE_TOKEN }, leadId);
    assert(first.client.id && first.client.source_lead_id === leadId, "клиент не создан");
    assert(first.workspace.case_uid === first.workspace.id, "case_uid не совпал с id");
    assert(first.workspace.builder_client_id === null, "builder_client_id должен быть пустым");
    assert(first.created.client === true && first.created.workspace === true, "created flags");

    const second = await convertLeadToWorkspace({ DB: db, BRIDGE_TOKEN: ENV.BRIDGE_TOKEN }, leadId);
    assert(second.client.id === first.client.id, "клиент задублирован");
    assert(second.workspace.id === first.workspace.id, "кейс задублирован");
    assert(second.created.workspace === false, "повторный convert создал кейс");

    const card = await getLeadWorkspace({ DB: db }, leadId);
    assert(card.client.id === first.client.id, "карточка не видит клиента");
    assert(card.workspaces.length === 1, "карточка не видит кейс");
  });

  await check("bridge: пагинация кейсов limit/offset", async () => {
    const { db } = freshDb();
    for (let i = 0; i < 3; i += 1) {
      const leadId = await recordLead({ DB: db }, {
        source: "manual",
        name: `\u041a\u0435\u0439\u0441 ${i}`,
        email: `k${i}@example.ru`,
      });
      assert(leadId, `лид ${i} не создался`);
      await convertLeadToWorkspace({ DB: db }, leadId);
    }
    const first = await workspacesForBridge({ DB: db }, { limit: 2, offset: 0 });
    assert(first.total === 3, `total: ${first.total}`);
    assert(first.items.length === 2, `страница 1: ${first.items.length}`);
    const second = await workspacesForBridge({ DB: db }, { limit: 2, offset: 2 });
    assert(second.items.length === 1, `страница 2: ${second.items.length}`);
    const ids = new Set([...first.items, ...second.items].map((row) => row.id));
    assert(ids.size === 3, "пагинация дублирует или теряет кейсы");
    const capped = await workspacesForBridge({ DB: db }, { limit: 1000 });
    assert(capped.limit === 200, `limit не ограничен: ${capped.limit}`);
  });

  await check("pending → link → stages обновляют read-model", async () => {
    const { db } = freshDb();
    const leadId = await recordLead({ DB: db }, FORM_LEAD);
    const created = await convertLeadToWorkspace({ DB: db }, leadId);

    const pending = await pendingWorkspaces({ DB: db });
    assert(pending.items.length === 1 && pending.items[0].source_lead_id === leadId, "pending сломан");

    const linked = await linkWorkspace({ DB: db }, created.workspace.id, {
      builder_client_id: "builder-case-1",
    });
    assert(linked.builder_client_id === "builder-case-1", "builder id не записан");
    assert(linked.status === "active", `статус: ${linked.status}`);
    assert((await pendingWorkspaces({ DB: db })).items.length === 0, "кейс остался pending");

    // Повторный link тем же id идемпотентен, а перепривязка к другому — запрещена:
    // иначе встречный sync каждый прогон плодит новые кейсы.
    const again = await linkWorkspace({ DB: db }, created.workspace.id, { builder_client_id: "builder-case-1" });
    assert(again.builder_client_id === "builder-case-1", "повторный link изменил id");
    let relinkError = null;
    try {
      await linkWorkspace({ DB: db }, created.workspace.id, { builder_client_id: "builder-case-2" });
    } catch (error) {
      relinkError = error;
    }
    assert(relinkError && /уже связан/.test(relinkError.message), "перепривязка должна быть запрещена");
    const after = await pendingWorkspaces({ DB: db });
    assert(after.items.length === 0, "после перепривязки кейс вернулся в pending");

    const stages = await applyWorkspaceStages({ DB: db }, created.workspace.id, [
      { stage_no: 1, status: "approved", revision: 2, approved_at: "2026-11-30T00:00:00Z" },
      { stage_no: 2, status: "draft_ready", revision: 1 },
    ]);
    assert(stages.stages.length === 2, `stages: ${stages.stages.length}`);
    assert(stages.stages[0].status === "approved", "stage 1 не записан");
  });

  await check("API convert создаёт кейс, карточка его видит", async () => {
    const { db, demo } = await seed();
    const env = { ...ENV, DB: db };
    const cookie = await cookieFor(env);

    const created = await callCrm(env, {
      cookie,
      method: "POST",
      path: `/api/crm/leads/${demo}/convert`,
      body: {},
    });
    assert(created.status === 200, `convert: ${created.status} ${JSON.stringify(created.data)}`);
    assert(created.data.workspace.case_uid, "нет case_uid");
    assert(created.data.client.source_lead_id === demo, "клиент не связан с лидом");

    const card = await callCrm(env, { cookie, path: `/api/crm/leads/${demo}` });
    assert(card.status === 200, `card: ${card.status}`);
    assert(card.data.workspaces.length === 1, "карточка не видит кейс");
    assert(card.data.workspaces[0].builder_client_id === null, "builder id не должен быть задан");
  });

  await check("createWorkspaceFromBuilder создаёт карточку и кейс идемпотентно", async () => {
    const { db } = freshDb();
    const env = { ...ENV, DB: db };
    const first = await createWorkspaceFromBuilder(env, {
      builder_client_id: "builder-1",
      display_name: "Бытхим",
      profile: "program",
    });
    assert(first.created.client && first.created.workspace, "не созданы client/workspace");
    assert(first.workspace.builder_client_id === "builder-1", "builder id не записан");
    assert(first.workspace.status === "active", "workspace должен быть active");

    const again = await createWorkspaceFromBuilder(env, {
      builder_client_id: "builder-1",
      display_name: "Бытхим 2",
      profile: "program",
    });
    assert(again.created.workspace === false, "повтор создал workspace");
    assert(again.workspace.id === first.workspace.id, "workspace задублирован");
    assert(again.client.id === first.client.id, "client задублирован");
  });

  await check("служебный лид builder скрыт из лидов, статистики и CSV", async () => {
    const { db } = freshDb();
    const env = { ...ENV, DB: db };
    await createWorkspaceFromBuilder(env, {
      builder_client_id: "builder-hidden-1",
      display_name: "Скрытый бренд",
      profile: "program",
    });

    const visible = await listLeads(env, {});
    assert(visible.total === 0, `builder-лид попал в список: ${visible.total}`);
    const explicit = await listLeads(env, { source: "builder" });
    assert(explicit.total === 1, `фильтр source=builder не работает: ${explicit.total}`);

    const summary = await stats(env);
    assert(summary.totals.leads === 0, `builder попал в totals: ${summary.totals.leads}`);
    assert(!summary.sources.some((row) => row.source === "builder"), "builder попал в sources");

    const csv = await exportLeadsCsv(env, {});
    assert(!csv.includes("Скрытый бренд"), "builder попал в CSV");
  });

  await check("bridge documents: сохранение, список, HTML под сессией", async () => {
    const { db } = freshDb();
    const leadId = await recordLead({ DB: db }, DEMO_LEAD);
    const created = await convertLeadToWorkspace({ DB: db }, leadId);
    const env = { ...ENV, DB: db };
    const workspaceId = created.workspace.id;
    const html = "<!doctype html><html><body><h1>R02</h1></body></html>";
    const sha256 = "a".repeat(64);
    const auth = { authorization: `Bearer ${ENV.BRIDGE_TOKEN}`, "content-type": "application/json" };

    const saved = await handleBridge(
      new Request(`https://narrativeintelligence.ru/api/bridge/workspaces/${workspaceId}/documents`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ title: "R02 · Рынок", kind: "market_research", html, sha256 }),
      }),
      env,
      `/api/bridge/workspaces/${workspaceId}/documents`,
    );
    assert(saved.status === 200, `save: ${saved.status}`);
    const savedData = await saved.json();
    assert(savedData.document.title === "R02 · Рынок", "title не сохранён");

    const repeated = await handleBridge(
      new Request(`https://narrativeintelligence.ru/api/bridge/workspaces/${workspaceId}/documents`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ title: "R02 · Рынок 2", kind: "market_research", html, sha256 }),
      }),
      env,
      `/api/bridge/workspaces/${workspaceId}/documents`,
    );
    assert(repeated.status === 200, `repeat: ${repeated.status}`);
    const list = await handleBridge(
      new Request(`https://narrativeintelligence.ru/api/bridge/workspaces/${workspaceId}/documents`, {
        headers: { authorization: `Bearer ${ENV.BRIDGE_TOKEN}` },
      }),
      env,
      `/api/bridge/workspaces/${workspaceId}/documents`,
    );
    const listData = await list.json();
    assert(listData.documents.length === 1, `дедупликация по sha: ${listData.documents.length}`);

    const cookie = await cookieFor(env);
    const response = await handleCrm(
      new Request(`https://narrativeintelligence.ru/api/crm/documents/${savedData.document.id}`, {
        headers: { cookie },
      }),
      env,
      `/api/crm/documents/${savedData.document.id}`,
    );
    assert(response.status === 200, `html: ${response.status}`);
    assert(response.headers.get("x-robots-tag")?.includes("noindex"), "нет noindex");
    assert((await response.text()).includes("<h1>R02</h1>"), "HTML не отдан");
  });

  await check("bridge API требует токен и отдаёт pending", async () => {
    const { db } = freshDb();
    const leadId = await recordLead({ DB: db }, DEMO_LEAD);
    await convertLeadToWorkspace({ DB: db }, leadId);
    const env = { ...ENV, DB: db };

    const anonymous = await handleBridge(
      new Request("https://narrativeintelligence.ru/api/bridge/pending"),
      env,
      "/api/bridge/pending",
    );
    assert(anonymous.status === 401, `без токена: ${anonymous.status}`);

    const ok = await handleBridge(
      new Request("https://narrativeintelligence.ru/api/bridge/pending", {
        headers: { authorization: `Bearer ${ENV.BRIDGE_TOKEN}` },
      }),
      env,
      "/api/bridge/pending",
    );
    assert(ok.status === 200, `с токеном: ${ok.status}`);
    const body = await ok.json();
    assert(body.items.length === 1, `pending: ${body.items.length}`);

    const all = await handleBridge(
      new Request("https://narrativeintelligence.ru/api/bridge/workspaces", {
        headers: { authorization: `Bearer ${ENV.BRIDGE_TOKEN}` },
      }),
      env,
      "/api/bridge/workspaces",
    );
    assert(all.status === 200, `workspaces: ${all.status}`);
    assert((await all.json()).items.length === 1, "workspaces не отдал кейс");
  });

  console.log(failed ? `\ncheck-crm: провалено ${failed}` : "\ncheck-crm: все проверки пройдены");
  console.log("check-crm: реестр аудитов");
  await check("recordAuditRun пишет и обновляет запись по external_id", async () => {
    const { db } = freshDb();
    const leadId = await recordLead({ DB: db }, DEMO_LEAD);
    const job = {
      id: "job-1",
      url: "https://example.ru/",
      host: "example.ru",
      ev: "conf-2026",
      createdAt: "2026-12-01T10:00:00.000Z",
      status: "queued",
    };
    const created = await recordAuditRun({ DB: db }, job, { leadId });
    assert(created.status === "queued", `status: ${created.status}`);
    assert(created.lead_id === leadId, "lead не записан");
    assert(created.report_token === null, "токен до отчёта");
    assert(created.report_url === null, "url до отчёта");

    const done = await recordAuditRun(
      { DB: db },
      { ...job, status: "done", reportToken: "tok_audit" },
      { leadId },
    );
    assert(done.id === created.id, "запись задублирована");
    assert(done.status === "done", `status: ${done.status}`);
    assert(done.report_token === "tok_audit", "токен не записан");
    assert(done.report_url === "/r/tok_audit/", `url: ${done.report_url}`);

    const again = await recordAuditRun({ DB: db }, { ...job, status: "failed" });
    assert(again.report_token === "tok_audit", "повторный upsert затёр токен");

    const rows = await listAudits({ DB: db }, { leadId });
    assert(rows.length === 1, `list: ${rows.length}`);
  });

  await check("convert и bridge связывают аудит с кейсом", async () => {
    const { db } = freshDb();
    const env = { ...ENV, DB: db };
    const leadId = await recordLead({ DB: db }, DEMO_LEAD);
    await recordAuditRun(
      env,
      { id: "job-2", url: "https://example.ru/", host: "example.ru", status: "done", reportToken: "tok_2" },
      { leadId },
    );

    const created = await convertLeadToWorkspace(env, leadId);
    const linked = await listAudits(env, { workspaceId: created.workspace.id });
    assert(linked.length === 1, `workspace audits: ${linked.length}`);
    assert(linked[0].client_id === created.client.id, "client не связан");
    assert(linked[0].report_token === "tok_2", "токен потерян");

    const bridge = await handleBridge(
      new Request("https://narrativeintelligence.ru/api/bridge/audits", {
        headers: { authorization: `Bearer ${ENV.BRIDGE_TOKEN}` },
      }),
      env,
      "/api/bridge/audits",
    );
    assert(bridge.status === 200, `audits: ${bridge.status}`);
    const body = await bridge.json();
    assert(body.count === 1, `bridge count: ${body.count}`);
    assert(body.audits[0].case_uid === created.workspace.id, "case_uid не совпал");
    assert(body.audits[0].report_url === "/r/tok_2/", "report_url");

    const audits = await auditsForBridge(env);
    assert(audits.length === 1, "auditsForBridge");
  });

  await check("бэкфилл 0006 поднимает старые отчёты и идемпотентен", async () => {
    const { db, sqlite } = freshDb();
    const leadId = await recordLead({ DB: db }, { ...DEMO_LEAD, reportToken: "tok_old_1" });
    const created = await convertLeadToWorkspace({ DB: db }, leadId);
    const backfill = MIGRATIONS.find((item) => item.name === "0006_backfill_audit_runs.sql");
    sqlite.exec(backfill.sql);
    sqlite.exec(backfill.sql);

    const rows = sqlite
      .prepare("SELECT * FROM audit_runs WHERE report_token = ?")
      .all("tok_old_1");
    assert(rows.length === 1, `bэкфилл создал ${rows.length} записей`);
    const row = rows[0];
    assert(row.status === "done", `status: ${row.status}`);
    assert(row.report_url === "/r/tok_old_1/", `url: ${row.report_url}`);
    assert(row.lead_id === leadId, "lead не связан");
    assert(row.client_id === created.client.id, "client не связан");
    assert(row.workspace_id === created.workspace.id, "workspace не связан");
  });

  await check("аудит без кейса не попадает в bridge", async () => {
    const { db } = freshDb();
    const env = { ...ENV, DB: db };
    await recordAuditRun(env, { id: "job-3", url: "https://x.ru/", host: "x.ru", status: "queued" });
    const bridge = await handleBridge(
      new Request("https://narrativeintelligence.ru/api/bridge/audits", {
        headers: { authorization: `Bearer ${ENV.BRIDGE_TOKEN}` },
      }),
      env,
      "/api/bridge/audits",
    );
    const body = await bridge.json();
    assert(body.count === 0, `count: ${body.count}`);
    assert((await listAudits(env)).length === 1, "listAudits должен видеть и несвязанный аудит");
  });

  if (failed) process.exit(1);
}

main();
