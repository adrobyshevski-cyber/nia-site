/**
 * Правила кейсов (content/cases/*.json|*.html) для /studio.
 * Дублируют scripts/case_meta.py: списки разделов сверяются тестом check-studio.mjs.
 */

export const CASE_SECTIONS = {
  brand: { prefix: "/brand/", label: "Dissolved Brand" },
  audit: { prefix: "/audit/", label: "Narrative Audit" },
  culture: { prefix: "/practices/culture/", label: "Narrative Culture" },
  economics: { prefix: "/practices/economics/", label: "Narrative Economics" },
  strategy: { prefix: "/practices/strategy/", label: "Narrative Strategy" },
  lab: { prefix: "/practices/lab/", label: "NIA Lab" },
};

export const CASE_THEMES = ["lime", "violet", "teal", "peach"];
export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_STEPS = 6;
const MIN_BODY_CHARS = 150;
const MAX_BODY_BYTES = 512 * 1024;

const text = (value) => String(value ?? "").trim();

export function caseUrl(section, slug) {
  return `${CASE_SECTIONS[section]?.prefix || "/"}` + `${slug}/`;
}

export function caseJson(meta) {
  const visual = meta.visual || {};
  const teaser = meta.teaser || {};
  return {
    slug: text(meta.slug),
    section: text(meta.section),
    title: text(meta.title),
    description: text(meta.description),
    date: text(meta.date),
    order: Number.isFinite(Number(meta.order)) ? Number(meta.order) : 0,
    theme: text(meta.theme) || "violet",
    visual: {
      kicker: text(visual.kicker),
      wordmark: String(visual.wordmark ?? "").trim(),
      slogan: text(visual.slogan),
      meta: text(visual.meta),
      image: text(visual.image),
      image_alt: text(visual.image_alt),
    },
    teaser: {
      eyebrow: text(teaser.eyebrow),
      heading: text(teaser.heading),
      intro: text(teaser.intro),
      steps: (Array.isArray(teaser.steps) ? teaser.steps : []).map((step) => ({
        title: text(step?.title),
        text: text(step?.text),
      })),
      cta: text(teaser.cta),
      note: text(teaser.note),
    },
  };
}

export function stringifyCase(meta) {
  return `${JSON.stringify(caseJson(meta), null, 2)}\n`;
}

export function validateCase(input) {
  const meta = caseJson(input || {});
  const errors = [];

  if (!meta.slug) errors.push("slug: заполните");
  else if (!SLUG_RE.test(meta.slug)) errors.push("slug: только a-z, 0-9 и дефисы");

  if (!meta.section) errors.push("section: выберите раздел");
  else if (!CASE_SECTIONS[meta.section]) errors.push(`section: допустимо ${Object.keys(CASE_SECTIONS).join(", ")}`);

  if (!meta.title) errors.push("title: заполните");
  else if (meta.title.length < 10 || meta.title.length > 120) errors.push("title: нужно 10–120 символов");

  if (!meta.description) errors.push("description: заполните");
  else {
    if (meta.description.length < 50 || meta.description.length > 200) errors.push("description: нужно 50–200 символов");
    if (!/[.!?»)]$/.test(meta.description)) errors.push("description: должен заканчиваться знаком конца предложения");
  }

  if (!meta.date) errors.push("date: заполните");
  else if (!DATE_RE.test(meta.date)) errors.push("date: формат YYYY-MM-DD");
  else if (Number.isNaN(Date.parse(`${meta.date}T00:00:00Z`))) errors.push("date: несуществующая дата");

  if (!CASE_THEMES.includes(meta.theme)) errors.push(`theme: допустимо ${CASE_THEMES.join(", ")}`);

  for (const key of ["kicker", "wordmark", "slogan", "meta"]) {
    if (!meta.visual[key]) errors.push(`visual.${key}: заполните`);
  }
  if (meta.visual.image && !meta.visual.image.startsWith("/")) {
    errors.push("visual.image: путь должен начинаться с /");
  }
  for (const key of ["heading", "intro", "cta", "note"]) {
    if (!meta.teaser[key]) errors.push(`teaser.${key}: заполните`);
  }
  if (meta.teaser.intro.length > 320) errors.push("teaser.intro: короче 320 символов");
  if (meta.teaser.steps.length > MAX_STEPS) errors.push(`teaser.steps: максимум ${MAX_STEPS}`);
  meta.teaser.steps.forEach((step, index) => {
    if (!step.title) errors.push(`teaser.steps[${index + 1}].title: заполните`);
    if (!step.text) errors.push(`teaser.steps[${index + 1}].text: заполните`);
  });

  return errors;
}

export function validateCaseBody(body) {
  const raw = String(body ?? "");
  const errors = [];
  if (raw.trim().length < MIN_BODY_CHARS) errors.push(`HTML: тело короче ${MIN_BODY_CHARS} символов`);
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) errors.push("HTML: тело больше 512 КБ");

  const lowered = raw.toLowerCase();
  for (const [needle, name] of [
    ["<iframe", "iframe"],
    ["<object", "object"],
    ["<embed", "embed"],
    ["<base", "base"],
    ['rel="import"', "HTML import"],
  ]) {
    if (lowered.includes(needle)) errors.push(`HTML: запрещён <${name}>`);
  }

  for (const tag of raw.match(/<[^>]+>/g) || []) {
    if (/\son[a-z]+\s*=/i.test(tag)) errors.push(`HTML: inline-обработчик в ${tag.slice(0, 60)}`);
    for (const attr of tag.match(/\bsrc\s*=\s*"([^"]+)"/gi) || []) {
      if (/^(https?:)?\/\//i.test(attr.replace(/^\s*src\s*=\s*"/i, "").replace(/"$/, ""))) {
        errors.push(`HTML: внешний ресурс ${attr.slice(0, 80)}`);
      }
    }
    if (!/^<a\b/i.test(tag)) {
      for (const attr of tag.match(/\bhref\s*=\s*"([^"]+)"/gi) || []) {
        if (/^(https?:)?\/\//i.test(attr.replace(/^\s*href\s*=\s*"/i, "").replace(/"$/, ""))) {
          errors.push(`HTML: внешний ресурс ${attr.slice(0, 80)}`);
        }
      }
    }
  }

  const h1 = (raw.match(/<h1\b/gi) || []).length;
  if (h1 !== 1) errors.push(`HTML: ожидается ровно один <h1>, найдено ${h1}`);

  return [...new Set(errors)];
}
