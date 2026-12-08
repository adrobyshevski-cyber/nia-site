/**
 * Тонкий клиент GitHub Contents API для редакции.
 * Токен живёт только в секретах Worker'а и никогда не уходит в браузер.
 */

const OWNER = "adrobyshevski-cyber";
const REPO = "nia-site";
const BRANCH = "main";
const DIR = "content/articles";
const CASES_DIR = "content/cases";

const api = (path) => `https://api.github.com/repos/${OWNER}/${REPO}/contents/${path}`;

const headers = (env) => ({
  authorization: `Bearer ${env.GITHUB_TOKEN}`,
  accept: "application/vnd.github+json",
  "user-agent": "nia-studio",
  "content-type": "application/json",
  "x-github-api-version": "2022-11-28",
});

// Чанками: тело кейса бывает больше 100 КБ, spread на весь массив переполняет стек.
const toBase64 = (text) => {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
};
const fromBase64 = (value) => new TextDecoder().decode(Uint8Array.from(atob(value.replace(/\s/g, "")), (c) => c.charCodeAt(0)));

async function request(env, url, init = {}) {
  const response = await fetch(url, { ...init, headers: headers(env) });
  if (response.status === 404) return null;
  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const message = payload?.message || text.slice(0, 200) || `HTTP ${response.status}`;
    throw new Error(`GitHub: ${message}`);
  }
  return payload;
}

/** Список файлов статей: [{ name, slug, sha, size }] */
export async function listArticleFiles(env) {
  const entries = await request(env, api(DIR));
  if (!Array.isArray(entries)) return [];
  return entries
    // файлы на _ — шаблоны и выключенные заготовки, в редакции не показываем
    .filter((entry) => entry.type === "file" && entry.name.endsWith(".md") && !entry.name.startsWith("_"))
    .map((entry) => ({
      name: entry.name,
      slug: entry.name.replace(/\.md$/, ""),
      sha: entry.sha,
      size: entry.size,
    }))
    .sort((a, b) => a.slug.localeCompare(b.slug));
}

/** Содержимое файла: { content, sha } или null, если файла нет. */
export async function readArticleFile(env, slug) {
  if (!/^[a-z0-9-]+$/.test(slug)) throw new Error("Некорректный slug");
  const payload = await request(env, api(`${DIR}/${slug}.md`));
  if (!payload) return null;
  return { content: fromBase64(payload.content || ""), sha: payload.sha };
}

/** Создаёт или обновляет файл. Возвращает { sha, commit }. */
export async function writeArticleFile(env, slug, content, message, sha) {
  if (!/^[a-z0-9-]+$/.test(slug)) throw new Error("Некорректный slug");
  const payload = await request(env, api(`${DIR}/${slug}.md`), {
    method: "PUT",
    body: JSON.stringify({
      message,
      content: toBase64(content),
      branch: BRANCH,
      ...(sha ? { sha } : {}),
    }),
  });
  return { sha: payload?.content?.sha || "", commit: payload?.commit?.sha || "" };
}

/** Удаляет файл. */
export async function deleteArticleFile(env, slug, message, sha) {
  if (!/^[a-z0-9-]+$/.test(slug)) throw new Error("Некорректный slug");
  const payload = await request(env, api(`${DIR}/${slug}.md`), {
    method: "DELETE",
    body: JSON.stringify({ message, sha, branch: BRANCH }),
  });
  return { commit: payload?.commit?.sha || "" };
}

/** Переименование = создать новый файл и удалить старый. */
export async function renameArticleFile(env, fromSlug, toSlug, content, sha, message) {
  await writeArticleFile(env, toSlug, content, message, undefined);
  await deleteArticleFile(env, fromSlug, `chore: ${fromSlug}.md → ${toSlug}.md`, sha);
}


// --- кейсы: content/cases/<slug>.json + <slug>.html ---

const caseFile = (name, ext) => {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error("Некорректный slug кейса");
  return `${CASES_DIR}/${name}.${ext}`;
};

/** Список JSON-файлов кейсов: [{ name, slug, sha, size }] */
export async function listCaseFiles(env) {
  const entries = await request(env, api(CASES_DIR));
  if (!Array.isArray(entries)) return [];
  return entries
    .filter((entry) => entry.type === "file" && entry.name.endsWith(".json") && !entry.name.startsWith("_"))
    .map((entry) => ({
      name: entry.name,
      slug: entry.name.replace(/\.json$/, ""),
      sha: entry.sha,
      size: entry.size,
    }))
    .sort((a, b) => a.slug.localeCompare(b.slug));
}

/** Содержимое файла кейса: { content, sha } или null. */
export async function readCaseFile(env, slug, ext) {
  const payload = await request(env, api(caseFile(slug, ext)));
  if (!payload) return null;
  return { content: fromBase64(payload.content || ""), sha: payload.sha };
}

export async function writeCaseFile(env, slug, ext, content, message, sha) {
  const payload = await request(env, api(caseFile(slug, ext)), {
    method: "PUT",
    body: JSON.stringify({
      message,
      content: toBase64(content),
      branch: BRANCH,
      ...(sha ? { sha } : {}),
    }),
  });
  return { sha: payload?.content?.sha || "", commit: payload?.commit?.sha || "" };
}

export async function deleteCaseFile(env, slug, ext, message, sha) {
  const payload = await request(env, api(caseFile(slug, ext)), {
    method: "DELETE",
    body: JSON.stringify({ message, sha, branch: BRANCH }),
  });
  return { commit: payload?.commit?.sha || "" };
}
