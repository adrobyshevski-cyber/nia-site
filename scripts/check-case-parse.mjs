/**
 * Тесты разбора HTML кейса (public/studio/case-parse.js).
 * Скрипт браузерный, поэтому грузим его в песочницу с заглушкой window.
 *
 * Запуск: node scripts/check-case-parse.mjs
 */

import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";

const code = fs.readFileSync(path.join(import.meta.dirname, "..", "public", "studio", "case-parse.js"), "utf8");
const sandbox = { window: {}, console };
vm.runInNewContext(code, sandbox);
const { parseCaseHtml, slugify } = sandbox.window.NiaCaseParse;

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

const parse = (html, options = {}) => parseCaseHtml(html, { today: "2026-12-08", ...options });

const PAGE = `<!doctype html>
<html lang="ru"><head>
<meta charset="utf-8">
<title>НА СЛЕДУЮЩИЙ — концепция растворённого бренда | NIA</title>
<meta name="description" content="Концепция растворённого бренда: порошок для команд, карточка после игры и правки упаковки.">
<style>:root{--mint:#d4fc71;--dark:#172520}</style>
</head><body>
<header class="top"><a class="wordmark" href="#top">НА СЛЕДУЮЩИЙ</a></header>
<main>
<section class="hero">
  <p class="eyebrow">Концепция растворённого бренда</p>
  <h1>НА<br>СЛЕДУЮЩИЙ</h1>
  <p class="lead">Стиральный порошок для мужчин, которые сами стирают. <strong>Постирал. Готов к следующему.</strong></p>
  <div class="smallcaps">КАРТОЧКА ПОСЛЕ ИГРЫ · QR · СВОЙ ВАРИАНТ</div>
</section>
<section>
  <p class="eyebrow">Ядро смысла · Core Claim</p>
  <h2>Одежда готова к следующему делу.</h2>
  <p class="lead">После зала стирка остаётся незакрытой задачей.</p>
  <a class="button" href="#demo">Попробовать карточку сообщества ↗</a>
  <p class="note">Проектная концепция, не заявление о запуске.</p>
</section>
</main>
<footer class="footer">Методическая основа.</footer>
<script>const cards = {};</script>
</body></html>`;

console.log("разбор HTML кейса");

await check("title из <title>, суффикс | NIA снят", () => {
  const result = parse(PAGE);
  assert(result.meta.title === "НА СЛЕДУЮЩИЙ — концепция растворённого бренда", `title: ${result.meta.title}`);
});

await check("slug из имени файла, -brand отбрасывается", () => {
  const result = parse(PAGE, { fileName: "na-sleduyushchiy-brand.html" });
  assert(result.meta.slug === "na-sleduyushchiy", `slug: ${result.meta.slug}`);
});

await check("description берётся из meta", () => {
  const result = parse(PAGE);
  assert(result.meta.description.startsWith("Концепция растворённого бренда"), `description: ${result.meta.description}`);
  assert(result.meta.description.length >= 50 && result.meta.description.length <= 200, `длина ${result.meta.description.length}`);
});

await check("тело без head/body/title, стили из head перенесены", () => {
  const result = parse(PAGE);
  assert(!/<head\b|<body\b|<\/html>/i.test(result.body), "служебные теги остались");
  assert(result.body.includes("--mint:#d4fc71"), "стили из head потерялись");
  assert(result.body.includes("<h1>"), "разметка тела потерялась");
  assert(result.body.includes("const cards"), "скрипт из body потерялся");
});

await check("визуал: знак, слоган, мелкая строка", () => {
  const result = parse(PAGE);
  assert(result.meta.visual.wordmark === "НА\nСЛЕДУЮЩИЙ", `wordmark: ${JSON.stringify(result.meta.visual.wordmark)}`);
  assert(result.meta.visual.slogan === "Постирал. Готов к следующему.", `slogan: ${result.meta.visual.slogan}`);
  assert(result.meta.visual.meta.includes("КАРТОЧКА ПОСЛЕ ИГРЫ"), `meta: ${result.meta.visual.meta}`);
  assert(result.meta.visual.kicker === "Концепция растворённого бренда", `kicker: ${result.meta.visual.kicker}`);
});

await check("тизер: надзаголовок, h2, intro, кнопка, сноска", () => {
  const result = parse(PAGE);
  assert(result.meta.teaser.heading === "Одежда готова к следующему делу.", `heading: ${result.meta.teaser.heading}`);
  assert(result.meta.teaser.eyebrow === "Ядро смысла · Core Claim", `eyebrow: ${result.meta.teaser.eyebrow}`);
  assert(result.meta.teaser.intro.includes("Стиральный порошок"), `intro: ${result.meta.teaser.intro}`);
  assert(result.meta.teaser.cta === "Попробовать карточку сообщества", `cta: ${result.meta.teaser.cta}`);
  assert(result.meta.teaser.note.includes("Проектная концепция"), `note: ${result.meta.teaser.note}`);
  assert(Array.isArray(result.meta.teaser.steps) && result.meta.teaser.steps.length === 0, "шаги должны быть пустыми");
});

await check("тема угадывается по цветам", () => {
  assert(parse(PAGE).meta.theme === "lime", "lime не распознан");
  assert(parse("<h1>Кейс бренда</h1><style>:root{--x:#8d7bff}</style>").meta.theme === "violet", "violet не распознан");
  assert(parse("<h1>Кейс бренда</h1>").meta.theme === "violet", "по умолчанию violet");
});

await check("фрагмент без <head> работает", () => {
  const result = parse("<h1>Кейс бренда</h1><p class=\"lead\">Короткое описание работы.</p>", { fileName: "my-case.html" });
  assert(result.meta.slug === "my-case", `slug: ${result.meta.slug}`);
  assert(result.meta.title.startsWith("Кейс бренда"), `title: ${result.meta.title}`);
  assert(result.body.startsWith("<h1>"), "тело фрагмента потерялось");
});

await check("нет h1 → ошибка в предупреждениях", () => {
  const result = parse("<main><p class=\"lead\">Текст без заголовка.</p></main>");
  assert(result.warnings.some((item) => item.level === "error" && item.text.includes("<h1>")), "нет ошибки про h1");
});

await check("короткое описание добивается до валидной длины", () => {
  const result = parse("<h1>Кейс бренда</h1><p class=\"lead\">Коротко.</p>");
  assert(result.meta.description.length >= 50, `длина ${result.meta.description.length}`);
  assert(/[.!?»)]$/.test(result.meta.description), "нет точки в конце");
});

await check("длинное описание обрезается до 200", () => {
  const long = "Очень длинное предложение о смыслах бренда. ".repeat(10);
  const result = parse(`<h1>Кейс бренда</h1><meta name="description" content="${long}">`);
  assert(result.meta.description.length <= 200, `длина ${result.meta.description.length}`);
});

await check("slugify транслитерирует", () => {
  assert(slugify("Растворённый бренд") === "rastvorennyy-brend", slugify("Растворённый бренд"));
});

console.log(failed === 0 ? "\nвсе проверки прошли" : `\nпровалено: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
