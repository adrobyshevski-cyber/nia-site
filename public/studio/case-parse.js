/**
 * Разбор HTML-файла кейса: тело страницы + черновик полей тизера.
 * Браузерный скрипт без зависимостей. Ничего не сохраняет — заполняет форму.
 *
 * window.NiaCaseParse.parseCaseHtml(raw, { fileName, today })
 *   → { meta, body, sources, warnings, stats }
 */
(function () {
  const THEMES = [
    ["lime", /#d4fc71|#172520/i],
    ["violet", /#8d7bff|#7864f6|#c2b5ff|#9b6aff/i],
    ["teal", /#81c9c9|#1ba8b3/i],
    ["peach", /#ffc78a/i],
  ];

  const TRANSLIT = {
    а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y",
    к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
    х: "h", ц: "c", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
  };

  function slugify(text) {
    return String(text || "")
      .toLowerCase()
      .split("")
      .map((char) => (TRANSLIT[char] !== undefined ? TRANSLIT[char] : char))
      .join("")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60);
  }

  function decode(text) {
    const map = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };
    return String(text || "").replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, key) => map[key] || _);
  }

  function textOf(html) {
    let text = String(html || "")
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, "\n")
      .replace(/<[^>]+>/g, " ");
    text = decode(text);
    return text
      .split("\n")
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join("\n")
      .trim();
  }

  function oneLine(html) {
    return textOf(html).replace(/\s*\n\s*/g, " ").trim();
  }

  function first(re, html) {
    const match = re.exec(html);
    return match ? match[1] : "";
  }

  function all(re, html) {
    const out = [];
    let match;
    const global = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
    while ((match = global.exec(html))) out.push(match[1]);
    return out;
  }

  function elementByClass(html, className) {
    const re = new RegExp(`<([a-z0-9]+)\\b[^>]*class="[^"]*\\b${className}\\b[^"]*"[^>]*>([\\s\\S]*?)</\\1>`, "i");
    const match = re.exec(html);
    return match ? match[2] : "";
  }

  function normalizeDocument(raw) {
    const source = String(raw || "");
    const bodyMatch = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(source);
    const head = bodyMatch ? source.slice(0, bodyMatch.index) : "";
    let body = bodyMatch ? bodyMatch[1] : source;

    // Стили из head переносим в начало тела: build-cases.py сам поднимет их обратно в head.
    const styles = (head.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) || []).join("\n");
    if (styles) body = `${styles}\n${body}`;

    const title = oneLine(first(/<title\b[^>]*>([\s\S]*?)<\/title>/i, head) || first(/<title\b[^>]*>([\s\S]*?)<\/title>/i, source));
    const description = decode(
      first(/<meta\b[^>]*name="description"[^>]*content="([^"]*)"/i, head) ||
        first(/<meta\b[^>]*content="([^"]*)"[^>]*name="description"/i, head),
    ).trim();

    return { body: body.trim(), title, description, head };
  }

  function ensureSentence(text, fallback) {
    let value = String(text || "").replace(/\s+/g, " ").trim();
    if (!value) value = fallback;
    if (value.length > 200) {
      const cut = value.slice(0, 200);
      const stop = Math.max(cut.lastIndexOf("."), cut.lastIndexOf("!"), cut.lastIndexOf("?"));
      value = stop > 50 ? cut.slice(0, stop + 1) : `${cut.slice(0, cut.lastIndexOf(" ")).trim()}.`;
    }
    if (!/[.!?»)]$/.test(value)) value = `${value}.`;
    if (value.length < 50) value = `${value.replace(/\.$/, "")}. Пример концепции растворённого бренда NIA.`;
    return value;
  }

  function themeOf(html) {
    for (const [name, re] of THEMES) {
      if (re.test(html)) return name;
    }
    return "violet";
  }

  function parseCaseHtml(raw, options = {}) {
    const today = options.today || new Date().toISOString().slice(0, 10);
    const doc = normalizeDocument(raw);
    const body = doc.body;
    const markup = body.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "").replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
    const warnings = [];
    const sources = {};

    const h1html = first(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i, markup);
    const h1 = textOf(h1html);
    if (!h1html) warnings.push({ level: "error", text: "В файле нет <h1> — без него страница не пройдёт сборку." });

    let title = doc.title.replace(/\s*[|—–-]\s*NIA\s*$/i, "").trim();
    let titleSource = "file";
    if (!title) {
      title = h1 || "";
      titleSource = h1 ? "heuristic" : "default";
    }
    if (title && title.length < 10) {
      title = `${title} — концепция`;
      titleSource = "heuristic";
    }
    sources.title = titleSource;

    const fileSlug = String(options.fileName || "")
      .replace(/\.html?$/i, "")
      .replace(/[_\s]+/g, "-")
      .replace(/[-_]?(brand|branding)$/i, "")
      .replace(/\(\d+\)$/g, "");
    let slug = slugify(fileSlug) || slugify(h1) || "case";
    if (!slug || slug.length < 2) {
      slug = "case";
      warnings.push({ level: "warn", text: "Slug не выведен из имени файла — проверьте поле." });
    }
    sources.slug = fileSlug ? "file" : "heuristic";

    const lead = oneLine(elementByClass(markup, "lead") || first(/<p\b[^>]*>([\s\S]*?)<\/p>/i, markup));
    let description = doc.description;
    let descriptionSource = "file";
    if (!description) {
      description = ensureSentence(lead, `${title || "Кейс"} — пример работы NIA.`);
      descriptionSource = "heuristic";
    } else {
      description = ensureSentence(description, `${title || "Кейс"} — пример работы NIA.`);
    }
    sources.description = descriptionSource;

    const kicker = oneLine(elementByClass(markup, "kicker") || elementByClass(markup, "eyebrow"));
    const slogan = oneLine(
      elementByClass(markup, "slogan") ||
        first(/<strong\b[^>]*>([\s\S]*?)<\/strong>/i, elementByClass(markup, "lead")) ||
        "",
    );
    const meta = oneLine(elementByClass(markup, "smallcaps") || first(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i, markup));

    const eyebrows = all(/class="[^"]*\beyebrow\b[^"]*"[^>]*>([\s\S]*?)<\/(?:p|div|span)>/i, markup).map(textOf);
    const h2 = oneLine(first(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i, markup));
    const teaserEyebrow = eyebrows[1] || eyebrows[0] || "";
    const button = oneLine(elementByClass(markup, "button") || first(/<a\b[^>]*class="[^"]*button[^"]*"[^>]*>([\s\S]*?)<\/a>/i, markup)).replace(/↗$/, "").trim();
    const note = oneLine(elementByClass(markup, "note") || elementByClass(markup, "case-note"));

    if (!slogan) warnings.push({ level: "warn", text: "Слоган визуала не найден — заполните вручную." });
    if (!meta) warnings.push({ level: "warn", text: "Мелкая строка визуала не найдена — заполните вручную." });
    if (!h2) warnings.push({ level: "warn", text: "Заголовок тизера не найден — будет использован заголовок кейса." });
    warnings.push({ level: "warn", text: "Шаги тизера не выводятся из HTML — добавьте вручную (необязательно)." });
    warnings.push({ level: "warn", text: "Раздел кейса не выводится из HTML — выберите в поле «Раздел»." });

    const metaOut = {
      slug,
      title,
      description,
      date: today,
      theme: themeOf(raw),
      visual: {
        kicker: kicker || "NIA / CASE",
        wordmark: h1 || title || "КЕЙС",
        slogan: slogan || title || "Концепция бренда.",
        meta: meta || "NARRATIVE INTELLIGENCE AGENCY",
      },
      teaser: {
        eyebrow: teaserEyebrow || "NIA / CASE",
        heading: h2 || title || "Кейс",
        intro: ensureSentence(lead, `${title || "Кейс"} — пример работы NIA.`).slice(0, 320),
        steps: [],
        cta: button || "Смотреть полную концепцию",
        note:
          note ||
          "Проектная концепция. Описанные механики не являются заявлением о запуске или подтверждённых коммерческих результатах.",
      },
    };

    for (const key of ["kicker", "wordmark", "slogan", "meta"]) sources[`visual.${key}`] = kicker || meta ? "heuristic" : "default";
    for (const key of ["heading", "intro", "cta", "note"]) sources[`teaser.${key}`] = "heuristic";

    const words = textOf(markup).split(/\s+/).filter(Boolean).length;
    return { meta: metaOut, body, sources, warnings, stats: { words, chars: body.length } };
  }

  window.NiaCaseParse = { parseCaseHtml, normalizeDocument, slugify };
})();
