/* NIA Studio — вкладка «Кейсы»: content/cases/<slug>.json|html через /studio/api/case. */
(() => {
  const $ = (id) => document.getElementById(id);
  let built = false;
  let ready = false;
  let tabsWired = false;
  let current = null; // { slug, section }
  let sections = [];
  let themes = ["lime", "violet", "teal", "peach"];
  let slugify = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const api = async (path, options = {}) => {
    const res = await fetch(path, { credentials: "same-origin", ...options });
    const data = await res.json().catch(() => ({ ok: false, error: "Нет ответа от сервера" }));
    if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  };

  const say = (text, kind = "") => {
    const node = $("case-status");
    if (!node) return;
    node.textContent = text;
    node.className = `case-status ${kind}`;
  };

  const sectionInfo = (key) => sections.find((item) => item.key === key) || { prefix: "/", label: "" };

  // ---------- форма ----------
  const FIELDS = {
    slug: "c-slug",
    title: "c-title",
    description: "c-description",
    date: "c-date",
    theme: "c-theme",
    "visual.kicker": "c-kicker",
    "visual.wordmark": "c-wordmark",
    "visual.slogan": "c-slogan",
    "visual.meta": "c-vmeta",
    "teaser.eyebrow": "c-eyebrow",
    "teaser.heading": "c-heading",
    "teaser.intro": "c-intro",
    "teaser.cta": "c-cta",
    "teaser.note": "c-note",
  };

  function field(labelText, input, wide) {
    const wrap = el("div", `field${wide ? " wide" : ""}`);
    const label = el("label", "", labelText);
    const id = input.id;
    label.setAttribute("for", id);
    wrap.append(label, input);
    return wrap;
  }

  function makeSteps() {
    const wrap = el("div", "field wide");
    wrap.append(el("label", "", "Шаги тизера"));
    const list = el("div", "steps");
    list.id = "c-steps";
    const add = el("button", "btn", "+ шаг");
    add.type = "button";
    add.id = "c-step-add";
    add.addEventListener("click", () => {
      if (list.children.length >= 6) return say("Максимум 6 шагов", "err");
      list.append(stepRow());
    });
    wrap.append(list, add);
    return wrap;
  }

  function stepRow(step = { title: "", text: "" }) {
    const row = el("div", "step-row");
    const title = el("input");
    title.placeholder = "Заголовок шага";
    title.value = step.title || "";
    const body = el("input");
    body.placeholder = "Что происходит";
    body.value = step.text || "";
    body.className = "step-text";
    const remove = el("button", "btn", "×");
    remove.type = "button";
    remove.title = "Удалить шаг";
    remove.addEventListener("click", () => row.remove());
    row.append(title, body, remove);
    row._title = title;
    row._body = body;
    return row;
  }

  function buildPanel() {
    if (built) return;
    built = true;
    slugify = (window.NiaImport && window.NiaImport.slugify) || slugify;

    const layout = el("div", "layout");
    layout.id = "cases-layout";
    layout.hidden = true;

    const side = el("aside", "side");
    const sideTop = el("div", "side-top");
    const newBtn = el("button", "btn primary", "+ Новый кейс");
    newBtn.type = "button";
    newBtn.id = "c-new";
    const reload = el("button", "btn", "⟳");
    reload.type = "button";
    reload.title = "Обновить список";
    reload.id = "c-reload";
    sideTop.append(newBtn, reload);
    const list = el("ul", "side-list");
    list.id = "c-list";
    side.append(sideTop, list);

    const editor = el("section", "editor");
    const importNote = el("div", "import-note");
    importNote.id = "case-import-note";
    importNote.hidden = true;
    editor.append(importNote);
    const grid = el("div", "ed-grid");

    const sectionSelect = el("select");
    sectionSelect.id = "c-section";
    grid.append(field("Раздел", sectionSelect));

    const slug = el("input");
    slug.id = "c-slug";
    slug.placeholder = "brand-case";
    grid.append(field("Slug", slug));

    const title = el("input");
    title.id = "c-title";
    title.placeholder = "Название кейса";
    grid.append(field("Заголовок", title, true));

    const date = el("input");
    date.type = "date";
    date.id = "c-date";
    grid.append(field("Дата", date));

    const theme = el("select");
    theme.id = "c-theme";
    grid.append(field("Тема OG", theme));

    const description = el("textarea");
    description.id = "c-description";
    description.maxLength = 200;
    description.placeholder = "50–200 символов, с точкой в конце";
    grid.append(field("Описание для поиска", description, true));

    const kicker = el("input");
    kicker.id = "c-kicker";
    kicker.placeholder = "СТИРАЛЬНЫЙ ПОРОШОК · КОНЦЕПЦИЯ";
    grid.append(field("Визуал: надпись", kicker));

    const slogan = el("input");
    slogan.id = "c-slogan";
    slogan.placeholder = "Короткий слоган";
    grid.append(field("Визуал: слоган", slogan));

    const wordmark = el("textarea");
    wordmark.id = "c-wordmark";
    wordmark.rows = 2;
    wordmark.placeholder = "НА\nСЛЕДУЮЩИЙ";
    grid.append(field("Визуал: знак (переносы строк сохраняются)", wordmark));

    const vmeta = el("input");
    vmeta.id = "c-vmeta";
    vmeta.placeholder = "МЕХАНИКА · КАНАЛЫ";
    grid.append(field("Визуал: мелкая строка", vmeta));

    const vimage = el("input");
    vimage.id = "c-vimage";
    vimage.placeholder = "/og/case-<slug>-shot.jpg";
    grid.append(field("Визуал: картинка (путь в public/, опционально)", vimage, true));

    const eyebrow = el("input");
    eyebrow.id = "c-eyebrow";
    eyebrow.placeholder = "02 / HOW IT WORKS · CONCEPT CASE";
    grid.append(field("Тизер: надзаголовок", eyebrow));

    const heading = el("input");
    heading.id = "c-heading";
    heading.placeholder = "Заголовок тизера";
    grid.append(field("Тизер: заголовок", heading, true));

    const intro = el("textarea");
    intro.id = "c-intro";
    intro.placeholder = "Вводный абзац тизера";
    grid.append(field("Тизер: вступление", intro, true));

    editor.append(grid);

    const steps = makeSteps();
    editor.append(steps);

    const grid2 = el("div", "ed-grid");
    const cta = el("input");
    cta.id = "c-cta";
    cta.placeholder = "Смотреть полную концепцию";
    grid2.append(field("Тизер: кнопка", cta));

    const note = el("input");
    note.id = "c-note";
    note.placeholder = "Проектная концепция, не заявление о запуске.";
    grid2.append(field("Тизер: сноска", note, true));
    editor.append(grid2);

    const bodyField = el("div", "field body");
    const bodyLabel = el("label", "", "HTML страницы");
    bodyLabel.setAttribute("for", "c-body");
    const fileRow = el("div", "case-file-row");
    const file = el("input");
    file.type = "file";
    file.accept = ".html,.htm";
    file.id = "c-file";
    const autoWrap = el("label", "check");
    const autoPublish = el("input");
    autoPublish.type = "checkbox";
    autoPublish.id = "c-autopublish";
    autoWrap.append(autoPublish, document.createTextNode("сразу опубликовать"));
    const fileNote = el("span", "case-file-note", "загрузите .html — поля и тело заполнятся сами");
    fileNote.id = "c-file-note";
    fileRow.append(file, autoWrap, fileNote);
    const body = el("textarea");
    body.id = "c-body";
    body.className = "code";
    body.spellcheck = false;
    body.placeholder = "<style>…</style>\n<header>…</header>\n<main><h1>…</h1>…</main>";
    bodyField.append(bodyLabel, fileRow, body);
    editor.append(bodyField);

    const actions = el("div", "actions");
    const parseAgain = el("button", "btn", "Разобрать HTML");
    parseAgain.type = "button";
    parseAgain.id = "c-parse";
    const save = el("button", "btn primary", "Опубликовать");
    save.type = "button";
    save.id = "c-save";
    const remove = el("button", "btn danger", "Удалить");
    remove.type = "button";
    remove.id = "c-remove";
    const view = el("a", "link", "Открыть на сайте ↗");
    view.id = "c-view";
    view.target = "_blank";
    view.rel = "noopener";
    const status = el("span", "case-status");
    status.id = "case-status";
    actions.append(parseAgain, save, remove, view, status);
    editor.append(actions);

    layout.append(side, editor);
    $("app").append(layout);

    // события
    newBtn.addEventListener("click", () => newCase());
    reload.addEventListener("click", () => loadCases().then(() => say("Список обновлён", "ok")));
    file.addEventListener("change", async (event) => {
      const picked = event.target.files && event.target.files[0];
      event.target.value = "";
      if (!picked) return;
      if (!/\.(html?|HTML?)$/i.test(picked.name)) return say("Нужен файл .html", "err");
      const raw = await picked.text();
      fileNote.textContent = `${picked.name} · ${Math.round(picked.size / 1024)} КБ`;
      applyParsed(raw, picked.name);
      if (autoPublish.checked) {
        const errors = lastParse && lastParse.warnings.filter((item) => item.level === "error");
        if (errors && errors.length) return;
        await saveCase(true);
      }
    });
    parseAgain.addEventListener("click", () => applyParsed($("c-body").value, $("c-slug").value || "case.html"));
    save.addEventListener("click", () => saveCase(false));
    remove.addEventListener("click", removeCase);
    title.addEventListener("input", () => {
      if (!current && !slug.value.trim()) slug.value = slugify(title.value);
    });
    slug.addEventListener("blur", () => {
      if (!slug.value.trim() && title.value.trim()) slug.value = slugify(title.value);
    });
    sectionSelect.addEventListener("change", () => {
      if (current) view.href = `${sectionInfo(sectionSelect.value).prefix}${slug.value.trim()}/`;
    });
    slug.addEventListener("input", () => {
      if (current) view.href = `${sectionInfo(sectionSelect.value).prefix}${slug.value.trim()}/`;
    });

    renderList([]);
  }

  // ---------- список ----------
  let cases = [];

  function renderList(items) {
    cases = items;
    const list = $("c-list");
    if (!list) return;
    list.innerHTML = "";
    if (!items.length) {
      list.append(el("li", "side-empty", "Кейсов пока нет"));
      return;
    }
    for (const item of items) {
      const li = el("li");
      const link = el("a");
      link.href = "#";
      const title = el("span", "", item.title || item.slug);
      const meta = el("span", "meta", `${item.date || "без даты"} · ${sectionInfo(item.section).label || item.section}`);
      if (item.broken) meta.append(el("span", "badge", "ошибка"));
      link.append(title, meta);
      link.addEventListener("click", (event) => {
        event.preventDefault();
        openCase(item.slug);
      });
      li.append(link);
      list.append(li);
    }
  }

  async function loadCases() {
    const data = await api("/studio/api/cases");
    sections = data.sections || sections;
    themes = data.themes || themes;
    fillSelect($("c-section"), sections.map((item) => [item.key, `${item.label} → ${item.prefix}`]));
    fillSelect($("c-theme"), themes.map((item) => [item, item]));
    renderList(data.cases || []);
  }

  function fillSelect(select, options) {
    const previous = select.value;
    select.innerHTML = "";
    for (const [value, label] of options) {
      const option = el("option", "", label);
      option.value = value;
      select.append(option);
    }
    if (previous && options.some(([value]) => value === previous)) select.value = previous;
  }

  // ---------- открытие ----------
  function setMeta(meta = {}) {
    const visual = meta.visual || {};
    const teaser = meta.teaser || {};
    $("c-slug").value = meta.slug || "";
    $("c-title").value = meta.title || "";
    $("c-description").value = meta.description || "";
    $("c-date").value = meta.date || "";
    $("c-section").value = meta.section || ($("c-section").value || "brand");
    $("c-theme").value = meta.theme || "violet";
    $("c-kicker").value = visual.kicker || "";
    $("c-wordmark").value = visual.wordmark || "";
    $("c-slogan").value = visual.slogan || "";
    $("c-vmeta").value = visual.meta || "";
    $("c-vimage").value = visual.image || "";
    $("c-eyebrow").value = teaser.eyebrow || "";
    $("c-heading").value = teaser.heading || "";
    $("c-intro").value = teaser.intro || "";
    $("c-cta").value = teaser.cta || "";
    $("c-note").value = teaser.note || "";
    const steps = $("c-steps");
    steps.innerHTML = "";
    for (const step of teaser.steps || []) steps.append(stepRow(step));
  }

  async function openCase(slug) {
    say("Загружаем…");
    try {
      const data = await api(`/studio/api/case?slug=${encodeURIComponent(slug)}`);
      current = { slug: data.slug, section: data.meta.section };
      setMeta(data.meta);
      $("c-body").value = data.body || "";
      $("c-file-note").textContent = data.body ? `текущее тело: ${Math.round(data.body.length / 1024)} КБ` : "тело не загружено";
      updateView();
      say(`Открыт «${data.meta.title || slug}»`);
    } catch (error) {
      say(error.message, "err");
    }
  }

  function newCase() {
    current = null;
    const today = new Date().toISOString().slice(0, 10);
    setMeta({ section: $("c-section").value || "brand", theme: "lime", date: today, teaser: { steps: [] } });
    $("c-steps").innerHTML = "";
    $("c-body").value = "";
    $("c-file-note").textContent = "можно загрузить .html — текст подставится ниже";
    updateView();
    say("Новый кейс — заполните поля и опубликуйте");
    $("c-title").focus();
  }

  function updateView() {
    const link = $("c-view");
    if (!link) return;
    const slug = $("c-slug").value.trim();
    if (!slug) {
      link.style.visibility = "hidden";
      return;
    }
    link.style.visibility = "visible";
    link.href = `${sectionInfo($("c-section").value).prefix}${slug}/`;
  }

  function collect() {
    const steps = [];
    for (const row of $("c-steps").children) {
      const title = row._title.value.trim();
      const text = row._body.value.trim();
      if (title || text) steps.push({ title, text });
    }
    return {
      meta: {
        slug: $("c-slug").value.trim(),
        section: $("c-section").value,
        title: $("c-title").value.trim(),
        description: $("c-description").value.trim(),
        date: $("c-date").value,
        theme: $("c-theme").value,
        visual: {
          kicker: $("c-kicker").value.trim(),
          wordmark: $("c-wordmark").value.replace(/\r\n/g, "\n").trim(),
          slogan: $("c-slogan").value.trim(),
          meta: $("c-vmeta").value.trim(),
          image: $("c-vimage").value.trim(),
          image_alt: $("c-wordmark").value.replace(/\r\n/g, "\n").trim().replace(/\n/g, " "),
        },
        teaser: {
          eyebrow: $("c-eyebrow").value.trim(),
          heading: $("c-heading").value.trim(),
          intro: $("c-intro").value.trim(),
          steps,
          cta: $("c-cta").value.trim(),
          note: $("c-note").value.trim(),
        },
      },
      body: $("c-body").value,
    };
  }

  let lastParse = null;

  const escapeHtml = (text) =>
    String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  function renderParseNote(result, fileName) {
    const note = $("case-import-note");
    const labels = { file: "из файла", heuristic: "авто", default: "по умолчанию" };
    const chips = Object.entries(result.sources)
      .map(([field, source]) => `<span class="chip ${source === "file" ? "file" : "auto"}">${escapeHtml(field)}: ${labels[source] || source}</span>`)
      .join("");
    const errors = result.warnings.filter((item) => item.level === "error");
    const warns = result.warnings.filter((item) => item.level !== "error");
    note.innerHTML =
      '<button class="close" type="button" title="Скрыть">×</button>' +
      `<h3>Разобрано: ${escapeHtml(fileName)} · ~${result.stats.words} слов · ${Math.round(result.stats.chars / 1024)} КБ</h3>` +
      `<div>Slug: <code>${escapeHtml(result.meta.slug)}</code>. Поля с пометкой «авто» и «по умолчанию» проверьте перед публикацией.</div>` +
      (chips ? `<div class="chips">${chips}</div>` : "") +
      (errors.length ? `<ul class="error">${errors.map((item) => `<li>${escapeHtml(item.text)}</li>`).join("")}</ul>` : "") +
      (warns.length ? `<ul class="warn">${warns.map((item) => `<li>${escapeHtml(item.text)}</li>`).join("")}</ul>` : "");
    note.hidden = false;
    note.querySelector(".close").addEventListener("click", () => {
      note.hidden = true;
    });
  }

  function applyParsed(raw, fileName) {
    if (!window.NiaCaseParse) return say("Парсер HTML не загрузился", "err");
    if (!String(raw || "").trim()) return say("Нет HTML для разбора", "err");
    const result = window.NiaCaseParse.parseCaseHtml(raw, { fileName });
    lastParse = result;
    const section = $("c-section").value || "brand";
    setMeta({ ...result.meta, section });
    $("c-body").value = result.body;
    renderParseNote(result, fileName || "HTML");
    updateView();
    const errors = result.warnings.filter((item) => item.level === "error");
    if (errors.length) say("Разобрано, но есть ошибки — см. подсказку сверху", "err");
    else say("HTML разобран: проверьте поля и нажмите «Опубликовать»", "ok");
  }

  async function saveCase(skipConfirm = false) {
    const payload = collect();
    if (!payload.meta.title) return say("Заполните заголовок", "err");
    if (!payload.meta.slug) return say("Заполните slug", "err");
    if (!payload.body.trim()) return say("Добавьте HTML страницы", "err");
    if (!skipConfirm && !confirm(`Опубликовать кейс «${payload.meta.title}»? Изменения уйдут коммитом и появятся после сборки.`)) return;

    say("Публикуем…");
    try {
      const data = await api("/studio/api/case", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ meta: payload.meta, body: payload.body, original: current }),
      });
      current = { slug: data.slug, section: data.section };
      $("c-slug").value = data.slug;
      updateView();
      await loadCases();
      say(`Опубликовано: ${data.url} — сайт обновится через минуту-две`, "ok");
    } catch (error) {
      say(error.message, "err");
    }
  }

  async function removeCase() {
    if (!current) return say("Сначала откройте кейс", "err");
    if (!confirm(`Удалить кейс «${current.slug}»? Файлы будут удалены коммитом.`)) return;
    say("Удаляем…");
    try {
      await api(`/studio/api/case?slug=${encodeURIComponent(current.slug)}`, { method: "DELETE" });
      const removed = current.slug;
      current = null;
      await loadCases();
      newCase();
      say(`Кейс ${removed} удалён`, "ok");
    } catch (error) {
      say(error.message, "err");
    }
  }

  // ---------- вкладки ----------
  function showTab(name) {
    document.querySelectorAll("#tabs button").forEach((button) => {
      button.classList.toggle("active", button.dataset.tab === name);
    });
    const articlesLayout = document.querySelector("#app > .layout:not(#cases-layout)");
    if (articlesLayout) articlesLayout.hidden = name !== "articles";
    const casesLayout = $("cases-layout");
    if (casesLayout) casesLayout.hidden = name !== "cases";
    if (name === "cases" && ready) loadCases().catch((error) => say(error.message, "err"));
  }

  document.addEventListener("nia:studio-ready", () => {
    buildPanel();
    ready = true;
    if (!tabsWired) {
      tabsWired = true;
      document.querySelectorAll("#tabs button").forEach((button) => {
        button.addEventListener("click", () => showTab(button.dataset.tab));
      });
    }
    loadCases()
      .then(() => {
        if (!current) newCase();
      })
      .catch((error) => say(error.message, "err"));
  });
})();
